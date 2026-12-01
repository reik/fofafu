// GET /community/suggested?limit=N&now=YYYY-MM-DDTHH:MM:SS
// "Families to say hi to" on /messages (fofafu_vault/features/messages-two-pane.md).
//
// Ranked here rather than in the browser so the frontend never needs the
// viewer's own city/state: it gets back at most MAX_SUGGESTIONS rows, each
// with the one rule that put it there.
//
// Exclusions: the caller's own family; families blocked in either direction
// (see blocks.ts); families whose owner has any message with the caller,
// sent or received.
//
// Ranking, compared in order: same city AND same state as the caller's
// family; same state; has an upcoming free slot; families.updated_at, newest
// first. City/state compare trimmed and case-insensitively, and an empty
// value never matches. `reason` is the first rule the row meets; every row
// meets "recent", so the response is empty only when nothing is left after
// the exclusions.
//
// Bounded: the candidates are the SUGGESTION_POOL_SIZE most recently updated
// non-excluded families, ranked in memory. Each request makes 4 fixed queries
// (blocks, own family, blocked-by, pool), 1 to SUGGESTION_POOL_SIZE + 1
// messages reads (see threadPartners; usually 1), and one slot query per
// surviving candidate. That is bounded by the pool however many families or
// messages exist. A family outside the pool is never suggested, even if it
// shares the caller's city.
import { json } from "../_shared/client.ts";
import {
  type FamilyRow,
  type ListedFamily,
  type NextFreeSlot,
  nextFreeSlotsByFamily,
  parseLimit,
  toListedFamily,
} from "../_shared/familyListing.ts";
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { blockedFamilyIds, blockingFamilyIds, UUID_RE } from "./blocks.ts";

export const SUGGESTION_POOL_SIZE = 50;
export const MAX_SUGGESTIONS = 3;

export type SuggestionReason = "same_city" | "same_state" | "open_slot" | "recent";

export interface SuggestedFamily extends ListedFamily {
  reason: SuggestionReason;
}

interface ViewerFamily {
  id: string;
  city: string | null;
  state: string | null;
}

interface MessageEnds {
  sender_id: string;
  receiver_id: string;
}

function normalized(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

async function viewerFamily(supabase: SupabaseClient, userId: string): Promise<ViewerFamily | null> {
  const { data, error } = await supabase.from("families").select("id, city, state").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as ViewerFamily | null) ?? null;
}

async function excludedFamilyIds(
  supabase: SupabaseClient,
  viewer: ViewerFamily | null,
  serviceClient: () => SupabaseClient,
): Promise<string[]> {
  const mine = await blockedFamilyIds(supabase);
  // No family row means nobody can have blocked the caller: skip the
  // service-role client entirely.
  const theirs = viewer ? await blockingFamilyIds(serviceClient(), viewer.id) : [];
  return [...new Set([...mine, ...theirs])];
}

async function candidatePool(supabase: SupabaseClient, userId: string, excluded: string[]): Promise<FamilyRow[]> {
  let query = supabase
    .from("families")
    .select("*")
    .neq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(SUGGESTION_POOL_SIZE);
  if (excluded.length > 0) query = query.not("id", "in", `(${excluded.join(",")})`);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as FamilyRow[];
}

// One read of the caller's messages with any of `owners`, plus how many rows
// matched in total. Both ids are interpolated into PostgREST's .or() DSL, so
// the caller has already narrowed `owners` to UUIDs; `userId` comes from
// Supabase Auth.
async function messagesWith(supabase: SupabaseClient, userId: string, owners: string[]) {
  const list = owners.join(",");
  const { data, error, count } = await supabase
    .from("messages")
    .select("sender_id, receiver_id", { count: "exact" })
    .or(`and(sender_id.eq.${userId},receiver_id.in.(${list})),and(receiver_id.eq.${userId},sender_id.in.(${list}))`);
  if (error) throw new Error(error.message);
  if (typeof count !== "number") throw new Error("messages count missing");
  return { rows: (data ?? []) as MessageEnds[], total: count };
}

// Owners among `ownerIds` who share any message with the caller.
//
// PostgREST stops every response at max_rows (1000 on hosted Supabase)
// without an error, so one read can miss a partner whose messages fall past
// the cut. The exact count shows when that happened; then the read is
// repeated for the owners not yet known to be partners. A cut-off read is
// full of rows with remaining owners, so it always finds at least one new
// partner. That bounds the reads by the pool (at most ownerIds.length + 1),
// whatever the message volume. A cut-off read that finds no one new means
// the server isn't answering as expected, so it fails the request rather
// than suggest a family the caller already talks to.
async function threadPartners(supabase: SupabaseClient, userId: string, ownerIds: string[]): Promise<Set<string>> {
  const partners = new Set<string>();
  let remaining = ownerIds;
  while (remaining.length > 0) {
    const { rows, total } = await messagesWith(supabase, userId, remaining);
    for (const m of rows) partners.add(m.sender_id === userId ? m.receiver_id : m.sender_id);
    if (rows.length >= total) return partners;
    const unknown = remaining.filter((id) => !partners.has(id));
    if (unknown.length === remaining.length) throw new Error("messages read was cut off with no progress");
    remaining = unknown;
  }
  return partners;
}

function reasonFor(viewer: ViewerFamily | null, row: FamilyRow, slot: NextFreeSlot | undefined): SuggestionReason {
  const state = normalized(viewer?.state);
  const city = normalized(viewer?.city);
  const sameState = state !== "" && state === normalized(row.state);
  if (sameState && city !== "" && city === normalized(row.city)) return "same_city";
  if (sameState) return "same_state";
  return slot ? "open_slot" : "recent";
}

// same_city rows also meet same_state, so a same_city row with a slot still
// outranks one without: the three rules compare in order, not just the
// first that matched.
function rankKey(reason: SuggestionReason, slot: NextFreeSlot | undefined): number {
  const city = reason === "same_city" ? 4 : 0;
  const state = reason === "same_city" || reason === "same_state" ? 2 : 0;
  return city + state + (slot ? 1 : 0);
}

function updatedAt(row: FamilyRow): number {
  const t = Date.parse(row.updated_at);
  return Number.isNaN(t) ? -Infinity : t;
}

function rank(viewer: ViewerFamily | null, rows: FamilyRow[], slots: Map<string, NextFreeSlot>): SuggestedFamily[] {
  const scored = rows.map((row) => {
    const slot = slots.get(row.id);
    const reason = reasonFor(viewer, row, slot);
    return { row, slot, reason, key: rankKey(reason, slot), at: updatedAt(row) };
  });
  // Array.prototype.sort is stable, so equal timestamps keep the pool's
  // own updated_at-desc order.
  scored.sort((a, b) => b.key - a.key || (b.at > a.at ? 1 : b.at < a.at ? -1 : 0));
  return scored.map(({ row, slot, reason }) => ({ ...toListedFamily(row, false, slot), reason }));
}

export async function handleSuggested(
  supabase: SupabaseClient,
  userId: string,
  url: URL,
  serviceClient: () => SupabaseClient,
): Promise<Response> {
  const limit = Math.min(parseLimit(url.searchParams.get("limit"), MAX_SUGGESTIONS), MAX_SUGGESTIONS);
  try {
    const viewer = await viewerFamily(supabase, userId);
    const excluded = await excludedFamilyIds(supabase, viewer, serviceClient);
    // A row whose owner id isn't a UUID can't be checked against messages
    // safely, so it is dropped rather than risk suggesting an existing thread.
    const pool = (await candidatePool(supabase, userId, excluded)).filter((row) => UUID_RE.test(row.user_id));
    const partners = await threadPartners(supabase, userId, pool.map((row) => row.user_id));
    const candidates = pool.filter((row) => !partners.has(row.user_id));
    const slots = await nextFreeSlotsByFamily(supabase, candidates.map((row) => row.id), url.searchParams.get("now"));
    return json(rank(viewer, candidates, slots).slice(0, limit));
  } catch (e) {
    // The detail stays server-side: it can include the service-role query's
    // error text, which is no business of the caller's.
    console.error(
      JSON.stringify({ msg: "suggestions failed", message: e instanceof Error ? e.message.slice(0, 200) : "unknown" }),
    );
    return json({ error: "Could not load suggestions" }, 500);
  }
}
