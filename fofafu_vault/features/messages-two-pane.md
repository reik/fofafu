---
slug: messages-two-pane
title: Messages Two Pane
owner: engineering            # primary team: engineering | design | marketing
collaborators: []             # additional teams; dispatcher infers if empty
status: review                # drafting | speced | building | review | shipped | blocked | abandoned
priority: P2                  # P0 | P1 | P2
created: 2026-11-27
target: null                  # YYYY-MM-DD or null
links:
  kanban: "[[kanban/engineering]]"
  designs: "docs/screenshots/messages-two-pane/mock.png"
---

# Messages Two Pane

## Problem

`/messages` is a single narrow column (the thread list) with large empty space on both sides at desktop widths, and reading or replying to a thread means navigating away to `/messages/:userId`. Families should be able to read and reply without leaving the list, see who they are talking to (bio, open playdates), and be nudged toward new connections. Success: a desktop user can switch between conversations, reply, and request a playdate from one page. Approved layout mock: `docs/screenshots/messages-two-pane/mock.png`.

## Acceptance criteria

- [ ] At `md` and wider, `/messages` uses the same three-column grid as Home and Search (`240px | main | 240px`).
- [ ] Left column: conversation list (avatar, family name, last message preview, timestamp, unread count), a "Search conversations" filter, and "+ New message".
- [ ] Center column: the selected conversation renders in place (header, message bubbles, composer). Selecting a thread updates the URL to `/messages/:userId` so links and back/forward keep working; with no thread selected the center shows an empty state.
- [ ] Right column, "About this family": the selected family's avatar, name, location, bio, upcoming open playdate slots each with a Request action, and a "View family page" link.
- [ ] Right column, "Families to say hi to", selection rules (approved by the user 2026-11-27):
  - [ ] Exclude: the viewer's own family; blocked families in either direction; families the viewer already has a thread with (match family `ownerId` against thread `partnerId`).
  - [ ] Rank: same city first, then same state; then families with an upcoming open playdate slot; then most recently active.
  - [ ] Show at most 3, each with a one-line reason (e.g. "Also in Oakland", "Open Sat 10am") and a Message action.
  - [ ] **If no family qualifies, the "Families to say hi to" section is not rendered at all**: no heading, no empty-state card, no placeholder.
- [ ] Below `md`: today's behavior is unchanged (list page, then a separate thread page); the side rails are hidden.

## Out of scope

- Matching or ranking on household makeup (e.g. number of kids). Excluded deliberately as sensitive in a foster-family context.
- Real-time typing indicators and read receipts.
- The `/family/me` side rails (separate feature).

## Open questions

- Location ranking needs the viewer's city/state, which the frontend `FamilyDTO` does not expose today. Either extend `family/me` to return `city`/`state`, or have the server rank suggestions (e.g. a `community/suggested` endpoint). This is a backend change, so it ships as its own PR before the frontend one.
- "Most recently active" currently means `families.updated_at` (last profile edit). Is that good enough, or should it be last post or message?

<!-- The sections below are written by team-leads during dispatch. -->

## Engineering — Acceptance

### Backend

Targets the Supabase Edge Functions stack (`supabase/functions/`), not legacy `backend/`. No migration, no new dependency. Ships as its own PR before the frontend one.

**`GET /community/suggested?limit=N&now=YYYY-MM-DDTHH:MM:SS`**: `supabase/functions/community/suggested.ts`, routed from `community/index.ts` (`handleRequest`; any other path still answers as `/recent`).
- Auth required: 401 `{ error: "Not authenticated" }` otherwise. Non-GET: 404.
- `limit`: default 3, clamped to 1..3. Anything that isn't a whole number ≥ 1 falls back to 3 (same as `parseLimit`). `now`: same floating-local semantics as `/community/recent` (`_shared/familyListing.ts`).
- Response: JSON array with the `/community/recent` row shape (`id, ownerId, name, bio, kidCount, avatarUrl, isOwner, updatedAt, city, state, nextFreeSlotId, nextFreeSlotStart`) plus `reason: "same_city" | "same_state" | "open_slot" | "recent"`. `kidCount` is always null and `isOwner` always false. `city`/`state` here pass through as stored (`""` when blank), the same as `/recent`. Only `/family/:id` turns blank into null.
- Excludes: the caller's own family (`neq user_id`); families the caller blocked (caller's own client, as `/recent` does); **families that blocked the caller**; families whose owner has any message with the caller, sent or received.
- Ranking compares these in order: same city AND same state as the caller's family → same state → has a `nextFreeSlotStart` → `families.updated_at` desc. Comparison trims and ignores case, and a blank value on either side never matches. A city match needs the state to match too ("Portland, OR" ≠ "Portland, ME"). No family row, or no city/state, means the location rules never fire. Because the rules compare in order, a same-city family with an open slot ranks above a same-city family without one. `reason` = the first rule the row meets. Every remaining row meets `recent`, so `[]` only when nothing is left after the exclusions.
- Bounded: the candidate pool is the 50 most recently updated non-excluded families (`SUGGESTION_POOL_SIZE = 50`, ordered `updated_at desc`), ranked in memory. Each request makes 4 fixed queries (own blocks, own family row, blocked-by, pool), 1 to 51 messages reads (usually 1, see below), and one slot query per surviving candidate. That is bounded by the pool however many families or messages exist. Trade-off: a same-city family outside the 50 most recently updated is never suggested.
- **Messages lookup (fix for code review MF-1, 2026-12-01).** Each read is one `.or(...)` covering the caller and the pool owners not yet known to be partners, in both directions, with `select("sender_id, receiver_id", { count: "exact" })`.
  - PostgREST silently stops a response at `max_rows` (1000 on hosted Supabase). When the exact count shows more rows than came back, `threadPartners` reads again for the owners not yet known to be partners.
  - A cut-off read is full of rows with remaining owners, so every repeat removes at least one owner. That means at most 51 reads, and the bound doesn't depend on message volume or on what `max_rows` is set to.
  - It fails closed with a 500 if the count is missing, or if a cut-off read finds no new partner (the server isn't answering as expected). It never falls back to suggesting a family the caller already talks to.
- Fails closed: if the pool, messages or blocked-by lookup fails, the response is a 500, never a list that might include a blocker or an existing thread. The 500 body is a generic `{ "error": "Could not load suggestions" }`. The detail goes only to the function log, as one JSON line capped at 200 chars, the same shape as the existing slot-lookup warning. A failed slot lookup still degrades quietly (no slot → that row may rank as `recent`), as on `/recent`.

**Block direction (finding).** `blockedFamilyIds` only covers *caller → blocked*: `blocks` RLS lets a family read only the rows where it is the blocker, by design, so a blocked family cannot see who blocked them. To satisfy "blocked families in either direction", `community/blocks.ts#blockingFamilyIds` reads `blocks.blocker_family_id WHERE blocked_family_id = <caller's family id>` through a **service-role client**. The caller's family id is read with the caller's own client, and the filter is a parameterized `eq`. Those ids only remove rows from the response and are never returned, logged or counted back. The service client is created only on `/suggested`, and only when the caller has a family row. This follows `admin/index.ts`'s narrow service-role precedent. `/community/recent` and `/search` still exclude one direction only (unchanged, out of scope here).

**`GET /family/:id` and `/family/me`** (and the PATCH response, which shares `toDTO`): add `city: string | null` and `state: string | null`. Values are trimmed, and a blank stored value (`''`, the column default) becomes null. Additive only. `family/index.ts` now exports `handleRequest(req, supabase)` behind an `import.meta.main` guard, like `community`/`search`. Frontend `FamilyDTO` should add `city`/`state` as `.nullish()`.

**Tests**: `community/suggested.test.ts` (43): 401/404, each exclusion and the exact filters sent, each ranking tier and `reason`, case/whitespace matching, the city-needs-state rule, no-family and blank-location callers, slot-within-tier, the updated_at tiebreak, `now`, limit default/clamp/fallback, pool size/order, slot lookups only for survivors, `[]`, row keys, the fail-closed 500s and the generic 500 body. MF-1 cases: the fake messages table applies the owner filter, cuts off silently at `max_rows`, and returns the exact count only when asked. They cover a partner whose messages lie past the cut (still excluded), the re-read narrowed to unknown owners, a single read when nothing is cut, the `count: "exact"` request, and 500 on a missing count or on a cut-off read with no progress. `family/index.test.ts` (10): city/state present/blank/missing/trimmed, owner-id lookup, key set, kidCount still owner-only, 404, `/me`, 401. Full suite: `deno test --allow-env` in `supabase/functions` → 212 passed, 0 failed (2026-12-01). `deno check` is clean on the changed files.

### Frontend

*frontend-dev, 2026-11-27. Built against the 10:51 dispatcher rulings, which win over Visual/Microcopy where they differ (md = list + pane, lg adds the right column; no header "⋯"; suggestion name is plain text with one Message tab stop; each right-column card is its own `<aside>`; "joined {year}" omitted).*

**Two PRs, both against `master`, A first.** One PR can't hold it under the 16-file limit once screenshots and vault files ride along.

| PR | Files (frontend + screenshots) | What it ships |
|---|---|---|
| **A: building blocks** (13) | `api/community.ts`, `api/family.ts`, `hooks/useMediaQuery.ts`, `features/messages/components/{MessageBubble,MessageComposer,AboutFamilyCard,SuggestedFamiliesCard}.tsx` + their 4 `.test.tsx`, `docs/screenshots/messages-two-pane/{before-mobile,after-mobile}.png` | `GET /community/suggested` client (`SuggestedFamilyDTO`, unknown `reason` → null via `.catch(null)`, `communityKeys.suggested`); `FamilyDTO.city/state` `.nullish()` + `familyLocation()`; shared bubble/composer restyle and a11y fixes, visible today on the existing thread page; the two right-column cards (built and tested, not mounted until B). |
| **B: the page** (12, plus the e2e spec) | `router.tsx`, `pages/Messages.tsx`, `pages/Messages.test.tsx`, deleted `pages/MessageThread.tsx` + `pages/MessageThread.test.tsx` (its two blocked-partner tests moved into `Messages.test.tsx`), `tests/a11y.test.tsx`, `hooks/useFocusMainOnRouteChange.ts`, `features/messages/components/{ConversationList,ConversationPane}.tsx`, `features/messages/hooks/useConversationPane.ts`, `docs/screenshots/messages-two-pane/{before,after}.png` | Both routes mount `MessagesPage`. At md+ it's one page: `<nav>` list, centre `<section>`, and at lg the right column. Below md it's still two pages (list, or conversation with "← All messages"). |

**How it works**
- `useMediaQuery` (`useSyncExternalStore` on `matchMedia`) picks what *mounts*, not just what shows. Below md the rails and the md+ layout aren't in the DOM, and below lg the cards don't fetch. The grid keeps the 240px right track at lg even when both cards render nothing, so the centre never changes width.
- Focus (reqs 15–16): `useFocusMainOnRouteChange` skips `/messages(/:id)?` ↔ `/messages(/:id)?` at md+. `useConversationPane` focuses the centre `<section tabIndex=-1>` when `partnerId` changes, never on first mount. The section's name comes from the thread list, then `family/:id`, then the messages. While none of those has answered it is just "Conversation" (composer: "Message"). It becomes "A former member" only once that's confirmed: a 404 or a null thread-list name (N-B1). So the section has a name in every state, including while loading.
- History: `<ol>`/`<li>` per message. Each TimeDivider is `aria-hidden` and sits inside the next message's `<li>`. The bubble has an sr-only "You:" / "{name}:" and an sr-only `<time>` (`showTime={false}`). The scroll region is `role="region" aria-label="Messages" tabIndex=0` and has no live region. It's pinned to the newest message with `scrollTop` (no `flex-col-reverse`, no smooth scroll).
- One persistent `role="status"` per open conversation: "New message from {name}" / "{n} new messages from {name}", only for inbound arrivals after load, never on a switch. "Message sent" after a send. It's worked out while rendering against the last message list seen, not synced in an effect.
- Filter status is mounted from the start, empty while the box is empty, and settles 500ms after typing. The no-match text goes through it. The filter text survives choosing a conversation (same page instance).
- "Families to say hi to" renders **only** when the query succeeded with ≥1 row. Tests cover pending (`delay('infinite')`), 500 and `[]`, each asserting no heading and an empty container. Sending a first message invalidates `communityKeys.suggested`.
- About card: `getFamily(partnerId)` + `getAvailability(ownerId)`. Free slots that haven't started yet, soonest first, max 3. Open playdates wait until the block list has settled, so a blocked partner never flashes Request chips and availability is never fetched for them. 404 → "hasn't set up their page" (or "no longer available" when the thread name is null).

**Deviations, for design-lead**
1. **Row time is compact, not `formatTimestamp`**: "10:53am" today, "Thu" within 6 days, "Nov 18", then "Nov 18, 2025". At 240px the full `11/26/2026 9:10am` cut family names down to one letter (first after-capture). This matches the mock's "Mon" / "Oct 2". `<time dateTime>` keeps the exact value.
2. Composer auto-grow uses `[field-sizing:content]` (Chromium today). Other browsers keep a one-row field that scrolls up to `max-h-40`. No JS resize.
3. Selected-row non-colour cue (a11y req 4): `border-l-4 border-brand-primary-pressed` (other rows get a transparent 4px border so nothing shifts).
4. The input border is `/70` and the placeholder is `text-ink-muted` on both inputs (a11y reqs 2–3, which override Visual's `/30`).
5. Header avatar, location line and the mobile thread page: PaneHeader replaces "Conversation / With {name}" below md (Visual N-2). The page keeps one h1 "Messages", sr-only there and at md+.
6. Search's `GRID` isn't moved into a shared export (budget). The messages grid is a local copy with the lg track and `textarea` added to the scroll-margin list.
7. **Names wrap in both 240px rails; they are no longer cut to one line** (dispatcher follow-up after the first after-capture cut them to a few letters).
   - ConversationList row: the name gets the full text width, `line-clamp-2 break-words`. The last-message preview stays one line with `truncate`. The compact time or unread badge now sits beside the preview, not the name.
   - SuggestedFamiliesCard row: the name is `line-clamp-2 break-words` and the reason line wraps (`break-words`). Message moved under the text (`-ml-2` keeps the label aligned) and keeps its 44px target. Rows are taller, but the name and reason are readable at 240px.

**Not done / gaps**
- Suggestion errors aren't logged: the repo has no logger util, and `console.*` is banned. Create one under its own feature if wanted.
- Req 17 (re-activating the selected row re-focuses the centre) isn't built (NON-BLOCKING).
- Enter-to-send isn't added (composer submits via the button as before), so the IME clause of req 25 doesn't apply.
- `frontend/e2e/messages-pages.spec.ts` will break in PR B: it expects "No messages yet.", an h1 "Conversation", and the exact label "Message". Owned by e2e-test-writer. e2e isn't in CI.
- **Pre-existing bug (not from this feature):** `useFocusMainOnRouteChange` never fires between *different* pages. Each page renders its own `<Layout>`, so a page change remounts it and the first-render guard skips. I checked with a throwaway `createMemoryRouter` probe: HomeStub → FeedStub leaves focus on `body`. So a11y req 15 test (d) ("/messages/u1 → / focuses #main") can't pass anywhere today. It needs its own feature (e.g. call the hook from a persistent route layout). The skip rule here only matters inside `MessagesPage`, which is persistent.

**Follow-up 2026-12-01** (dispatcher, after code review and the a11y build-stage check). Each change says which PR it lands in.
- **Deploy-order guard (PR A, `api/community.ts`).** `getSuggestedFamilies` now drops any row whose `reason` is missing, null or unknown. `SuggestedFamilyDTO.reason` is therefore non-null. If every row is dropped, the card renders nothing, the same as for `[]`. This makes PR B safe if the old community function is still deployed: it answers `/suggested` as `/recent`, without `reason` and without the thread-partner and blocked-by exclusions. The earlier test "unknown reason shows no line" was replaced by "unknown reason drops the row", per the ruling.
- **N-B1 (PR B: `useConversationPane.ts` and `ConversationPane.tsx`; PR A: the `| undefined` prop widening in `MessageBubble`/`MessageComposer`).** The hook exposes `knownName`, which is undefined until the thread list or `family/:id` has answered. While it is undefined:
  - the region is named "Conversation";
  - the composer label is plain "Message";
  - bubbles fall back to the message's own `fromName`.
- **N-B1 seed (PR A, `SuggestedFamiliesCard`).** Clicking a suggestion's Message link seeds `familyKeys.byId(ownerId)` from the row the card already holds. It never overwrites fetched data, and the real request still refetches. A conversation opened from a suggestion is therefore named on arrival, even with the family request still pending.
- **Slot start times (PR A, `AboutFamilyCard`).** The "already started" filter, the sort and `<time dateTime>` now use a zero-padded `slotStart()`, so "9:00" becomes "09:00", matching `composeSlotStart`. "9:00" sorts before "10:00", and a slot that started earlier today isn't offered.
- **N-B4 (PR A, `AboutFamilyCard`).** The family name is `line-clamp-2 break-words` like the other rails, no longer `truncate`.
- **Not taken in this pass:** the other review nice-to-haves (function lengths, moving logic into hooks/utils, co-located smoke tests for ConversationList/Pane, barrel, shared `BONE`/rail-card constants). The dispatcher is turning them into follow-ups.

**Tests.** Written first and confirmed red, then made green. 2026-12-01 follow-up: 9 tests added, 1 replaced. 8 of the new ones failed before the fix; the 404 → "A former member" test passed already and stays as a guard. Net +8 against HEAD's 492. `npx vitest run`: **53 files, 500 passed**. Earlier figure, kept for history: **53 files, 475 passed** (before the wave-3 QA tests). `npx tsc --noEmit` is clean. `npm run build` is clean. There is no `lint` script. New or changed: SuggestedFamiliesCard 16, AboutFamilyCard 12, MessageBubble +5, MessageComposer +6, Messages page 30 (2 old list tests, 2 moved blocked-partner tests, 3 below-md, 18 md+, 5 focus: deep link, row click, while loading, back ×2, from a suggestion). The two rail-wrapping tests were added for the follow-up and seen red first. The a11y sweep's `MessageThread` case now renders a real thread through `<Routes>` instead of "Missing conversation".

**Screenshots.** Owned by the dispatcher (follow-up ruling):
- `before.png` / `before-mobile.png` are the dispatcher's captures from an `origin/master` export.
- The dispatcher captures `after.png` / `after-mobile.png` itself, with the same data.
- frontend-dev does not write to `docs/screenshots/`. My earlier composites were superseded because their "before" thread panels already showed the restyled bubbles and composer.
- I checked the rail fix locally with a scratch capture in `/tmp` (1280px `/messages`): family names show in full in both rails.
- Not checked in a real screen reader, or in Firefox or Safari.

### Test plan

*qa-engineer, 2026-11-27.* Every acceptance criterion maps to at least one test below. Rows marked **(qa +)** are gaps I filled. They extend existing test files only, so no PR's file count changes. Type: **U** = component/unit (Vitest + RTL + msw at the network boundary), **I** = page-level integration (real router + QueryClient, msw), **H** = handler test (Deno, fake Supabase client that answers like Postgres + RLS for the filters sent). Paths are under `frontend/src/` or `supabase/functions/`. E2E is in `### E2E coverage`.

**Acceptance criteria → tests**

| # | Criterion | Type | File (PR) | Assertion |
|---|---|---|---|---|
| 1 | md+ grid (`240px \| main \| 240px`; per the 10:51 ruling the right track is added at lg) | I | `pages/Messages.test.tsx` (B) | **(qa +)** `should_use_the_rail_main_rail_grid_with_a_scroll_margin_for_focusables`: the grid has the md/lg `grid-cols-[240px_…]` classes and `scroll-my-20`. Also `should_lay_out_conversations_then_the_conversation_then_the_family_card` (DOM order nav → region → aside) and `should_leave_out_the_right_column_between_md_and_lg`. |
| 2 | Left column: avatar, name, preview, timestamp, unread, filter, "+ New message" | I | `pages/Messages.test.tsx` (B) | Unread read at the end of the link (`/^Kuratars.*3 unread$/`); compact `<time dateTime>` on a read row; long name wraps, preview truncates; filter by name with the debounced status ("1 conversation", no-match text); "New message" → `/search`; "No conversations yet." **(qa +)** filter placeholder and border classes; New message is `text-brand-primary-pressed min-h-6`. |
| 3 | Center renders in place; selecting updates the URL; back/forward work; empty state with nothing selected | I | `pages/Messages.test.tsx` (B) | **(qa +)** `should_put_the_chosen_conversation_in_the_url`: click a row → `router.state.location.pathname === '/messages/u2'`. Back ×2 restores u1 and then "Pick a conversation" (focus tests). The filter text survives a selection. "Pick a conversation" / "Start your first conversation" + "Find a family". New thread from a family page: "No messages yet — say hi.", no row `aria-current`. |
| 4 | Right column "About this family": avatar, name, location, bio, upcoming open slots with Request, "View family page" | U | `features/messages/components/AboutFamilyCard.test.tsx` (A) | Name, "Oakland, CA", bio; empty-bio line; ≤3 free upcoming slots soonest first, busy/past dropped, Request `href` + spoken name; no-slots and slot-error lines; View-family link name/href; blocked partner → no slots and **no availability fetch**; 404 and former-member copy; family error. **(qa +)** city-only shows "Oakland" with no stray comma; View-family link is pressed-green + `min-h-6` with no subtle fill; each slot time is a `<time dateTime>`. Page-level: About appears only with a selection. |
| 5a | Exclude own family | H | `community/suggested.test.ts` (backend) | Own row dropped; pool query sends `neq user_id <caller>`. |
| 5b | Exclude blocked families, both directions | H | `community/suggested.test.ts` (backend) | Caller-blocked row dropped; blocked-by row dropped; the blocked-by lookup filters on `blocked_family_id = <caller family>` only; no service client without a family row; 500 if that lookup fails (fails closed). |
| 5c | Exclude families with an existing thread | H + U | `community/suggested.test.ts` (backend); `features/messages/components/MessageComposer.test.tsx` (A) | Messages either direction drop the owner's family. The `.or()` filter covers only the caller + pool owners, both directions. 500 if messages fails. **(qa +)** After a successful send, `communityKeys.suggested` is invalidated, so the new partner drops off without a reload. A failed send leaves it alone. |
| 6 | Rank: same city → same state → open slot → most recent | H | `community/suggested.test.ts` (backend) | Four-tier order with `reason`; case/whitespace-insensitive; city needs the state to match (Portland OR ≠ ME) and needs a state on both sides; no family / blank location never matches; open slot first within a tier; `updated_at` tiebreak; a slot already started by `now` doesn't count; pool = 50 newest; slot lookups only for survivors. |
| 6′ | Client sends local `now` for slot ranking | U | `SuggestedFamiliesCard.test.tsx` (A) | **(qa +)** `now` query param matches `YYYY-MM-DDTHH:MM:SS` (floating, no `Z`). |
| 7 | At most 3, one-line reason each, Message action | H + U | `community/suggested.test.ts` (backend); `SuggestedFamiliesCard.test.tsx` (A) | Server: default 3, clamp >3, fallback for 0/-1/abc/1.5. Client: slices 4 → 3 rows; one link per row named "Message {name}" → `/messages/{ownerId}`. Reason lines: "Also in {city}" (falls back to the state), "Also in {state}", "Recently updated their page", unknown reason → none *(superseded 2026-12-01: unknown/missing reason now drops the row, see Frontend follow-up)*, open slot <7 days → "Open {Sat} 10am" (aria-hidden) + sr twin, ≥7 days → "Open {Mon d}, …", past → none. **(qa +)** null start → none; the 6-day / 7-day boundary on both sides. |
| 8 | **Hide when empty: no heading, no card, no placeholder** | U + I | `SuggestedFamiliesCard.test.tsx` (A); `pages/Messages.test.tsx` (B) | Card: pending (`delay('infinite')`), 500 and `[]` each give no heading and an **empty container**. Page: `[]` with nothing selected → no `complementary` at all and no heading text. **(qa +)** Page: 500 with a thread open → About renders, "Families to say hi to" text absent. |
| 9 | Below md unchanged (list page, then thread page; rails hidden) | I | `pages/Messages.test.tsx` (B); `tests/a11y.test.tsx` (B) | Visible h1 + subtitle, rows link to `/messages/:id`, "A former member" fallback, no region/aside on the list; thread page has "← All messages" and no nav/aside; list → thread focuses `#main`; blocked-partner tag/banner (moved from `MessageThread.test.tsx`); axe on both narrow pages. |

**Accessibility requirements with tests** (BLOCKING ones in bold)

| Req | Covered by |
|---|---|
| **1, 32** pressed-green text, 24px targets | (qa +) New message and View family link class checks; MessageAction `min-h-11` via the Visual class (not asserted; it's a static class) |
| **2, 3** placeholder and border | `MessageComposer.test.tsx` (A); (qa +) filter input in `Messages.test.tsx` (B) |
| **4** selected-row cue | (qa +) `should_mark_the_selected_row_with_a_leading_bar_as_well_as_a_fill` (B) |
| **6, 7** headings, landmarks | one h1 (sr-only at md+); nav / region / complementary names (B); card asides (A) |
| **8** not rendered while pending/empty/error | row 8 above |
| **9** DOM order, no reversed flex | landmark `compareDocumentPosition` (B); (qa +) no `flex-*-reverse` / `order-*` class inside the center region (B) |
| **11, 12, 13, 14** | aria-current one/none, unread at the end, searchbox + status, filter survives selection (B) |
| **15, 16** focus | deep link keeps `body`; row click, still loading, back ×2, from a suggestion → named center region; below md → `#main` (B). 15(d) is not testable (pre-existing bug, see Frontend). |
| **20, 21, 22** | spoken sender ("You:" / "{name}:"; fallbacks in `MessageBubble.test.tsx`, A); `<ol>`, 3 items, no `role=log` / `aria-live` up the tree; scroll region `tabindex=0` (B) |
| 23, 24 | new inbound → "New message from Kuratars", silent on switch; "Message sent" (B) |
| **25** composer label and error | "Message to {name}", "Message" fallback, `aria-invalid` + described by "Type a message." (A) |
| **26, 27** | Request spoken name; "Message {name}" / "View family page for {name}" (A) |
| **19** | (qa +) grid `scroll-my-20` (B); Send `focus-visible:ring-offset-2` (A) |
| axe, md+ | (qa +) `should_have_no_axe_violations_with_all_three_columns_and_a_thread_of_only_my_messages` (B): lg viewport, three columns, both cards, a mine-only thread. I confirmed it fails when an alt-less `<img>` is injected into the suggestions card. |

**Gap tests added: 18, all in existing files.**
- PR A (+10):
  - `SuggestedFamiliesCard.test.tsx` +5: null start, 6-day, 7-day, `now` param.
  - `AboutFamilyCard.test.tsx` +3.
  - `MessageComposer.test.tsx` +2: invalidate on success, not on failure.
- PR B (+8): `Messages.test.tsx`.

I checked that each targeted test fails when its behaviour is broken: dropping the suggested invalidation, `< 7` → `<= 7`, removing the selected-row bar, and removing `scroll-my-20` each turned exactly its test red (4 failed / 86 passed), then the source was restored.

**Not covered / known gaps**
- *(tech-lead, 2026-12-01: closed. MF-1 fixed in `suggested.ts#threadPartners` with the test below. See the `max_rows (code review MF-1)` block in `community/suggested.test.ts` and `### Backend`.)* **5c hole, from code-review's must-fix (11:24 log):** if the messages query is truncated by PostgREST `max_rows`, an existing thread partner can be suggested (fails open). No test covers this today, because the fake returns every row. The fix should land with a test whose fake messages responder returns only the first `max_rows` rows and puts the partner's message past that cap. The test asserts the partner is still excluded (or that the handler fails closed).
- Req 17 (re-activating the selected row re-focuses the center) is not built. NON-BLOCKING.
- Req 15(d) (`/messages/u1` → `/` focuses `#main`) is a pre-existing bug and needs its own feature.
- Req 22's axe `scrollable-region-focusable` can't fire in jsdom (no layout). The `tabindex=0` attribute is asserted instead. Real-browser coverage belongs to E2E.
- Contrast is a manual check (axe `color-contrast` is off in jsdom).
- Backend tests use a fake Supabase client, not a real Postgres, against the global "real DB at the boundary" rule. This is the repo-wide pattern for `supabase/functions`. RLS on `blocks` (the reason for the service-role lookup) is therefore not exercised. Recommend a local-Supabase integration lane under its own feature.
- No coverage numbers: `@vitest/coverage-v8` isn't installed and there's no `lint` script / ESLint config in `frontend/`.

**Sweep (2026-11-27)**
- HEAD + gap tests: `npx vitest run` **503 passed / 54 files**. That includes an untracked `src/tests/zz-scratch-a11y-build.test.tsx` from a parallel specialist (10 tests); without it, 493 / 53. `npx tsc --noEmit` clean. `npm run build` clean. `deno test --allow-env` **205 passed, 0 failed**.
- **PR A alone** (scratch worktree at `d0fa07f`, whose frontend is `origin/master` + exactly PR A's 11 files, plus the PR A gap tests): vitest **458 passed / 54 files**, tsc clean, build clean.
- *(tech-lead re-run, 2026-12-01 at `7f60fe5`, after the MF-1 and follow-up fixes: vitest **500 passed / 53 files**, `tsc --noEmit` clean, `deno test --allow-env` **212 passed, 0 failed**.)*

### E2E coverage

*e2e-test-writer, 2026-11-27.* The old single-column `frontend/e2e/messages-pages.spec.ts` is rewritten, not extended. It expected "No messages yet.", an h1 "Conversation" and the exact "Message" label, and it used seeded data. The new version mocks every `/functions/v1/` call with `page.route`: threads, thread, read, send, `family/:id`, `family/me`, `playdates/availability/:userId`, `community/suggested` and `moderation/blocks`. That means it needs **no seeded project and no `frontend/.env`**. Auth is left alone, so real credentials still sign in for real. Slot dates are computed relative to today, so the specs don't go stale. Viewports: md = 800px, lg = 1280px, below md = 390px.

| Scenario | Spec | Status |
|---|---|---|
| md+: list in the left column, "Pick a conversation" empty centre when none is selected | `frontend/e2e/messages-pages.spec.ts` | pass |
| md+: choosing a row opens it in place, the URL becomes `/messages/:userId`, focus moves to the "Conversation with {name}" pane, and the row gets `aria-current="page"` | `frontend/e2e/messages-pages.spec.ts` | pass |
| md+: back/forward between two conversations restores the URL and thread | `frontend/e2e/messages-pages.spec.ts` | pass |
| md+: a reply sent from the pane ("Message to {name}") shows in the thread without leaving the page | `frontend/e2e/messages-pages.spec.ts` | pass |
| md to lg: no right column (no "About this family") | `frontend/e2e/messages-pages.spec.ts` | pass |
| md+, no threads: "No conversations yet." plus "Start your first conversation" | `frontend/e2e/messages-pages.spec.ts` | pass |
| lg: About this family shows name, location, bio, one Request slot and "View family page" → `/family/:familyId` | `frontend/e2e/messages-pages.spec.ts` | pass |
| lg: Families to say hi to shows 3 of 4 returned rows with reason lines ("Also in Portland", "Also in OR", "Open {Wkd} 10am"); the 4th row is dropped | `frontend/e2e/messages-pages.spec.ts` | pass |
| lg: a suggestion's Message action opens that family in the centre (URL, focus, "No messages yet — say hi.") | `frontend/e2e/messages-pages.spec.ts` | pass |
| lg: `community/suggested` → `[]` means no "Families to say hi to" heading at all (asserted after the response lands; mutation-checked red with rows) | `frontend/e2e/messages-pages.spec.ts` | pass |
| below md: list page with a visible h1 and no rails | `frontend/e2e/messages-pages.spec.ts` | pass |
| below md: row → separate thread page (list gone) → "← All messages" → list | `frontend/e2e/messages-pages.spec.ts` | pass |

Not E2E-covered, on purpose: the filter's results-count announcement, the status announcements for new or sent messages, and the blocked-partner states. These are timing and aria details that the RTL tests in `Messages.test.tsx` already cover. Exact ranking and exclusions are tested server-side (`suggested.test.ts`). The old spec's "start a conversation from a family profile" flow belongs to `profile-pages.spec.ts` and the seeded project, so it was dropped here.

### Code review

*code-reviewer, 2026-11-27, 11:24. Reviewed `origin/master...HEAD` (merge base `d549348`). Local `master` is stale: diffing against it also pulls in #89–#91, so cut each PR from `origin/master`. Commits in scope: `93aaaac` (backend), `d0fa07f` (PR A), `e7938ab` (PR B).*

**Summary.** Reviewed 27 code files (+2665/−308). The service-role usage holds up: it passes every check the dispatcher set (details below). The ranking, exclusions, max 3, `reason`, and the "no section on loading / error / []" rule are all implemented and tested on both sides. The backend/frontend contract matches: `SuggestedFamilyDTO = ListedFamilyDTO + reason`, and `FamilyDTO.city/state` is `.nullish()` against a backend that sends null. The diff adds no `any`, `@ts-ignore`, `console.*`, inline styles, or commented-out code. PR A builds and passes on its own: I applied `d0fa07f` to an `origin/master` export with no backend commit, and got `tsc` clean and vitest 54 files / 449 passed. Its cards aren't mounted, so it has no build-time dependency on `93aaaac`. HEAD: `tsc --noEmit` clean. `deno test` on the 2 new suites: 46/46. One must-fix: a silent row cap that can let an existing thread partner through. Also one escalation about block privacy, which is a product decision, not a code defect.

**Service-role check (dispatcher's conditional approval).** Every condition holds:
- **One use only.** The service client is created only in `handleSuggested → excludedFamilyIds`, and only when the caller has a family row. It is used for one query: `blocks.select("blocker_family_id").eq("blocked_family_id", viewer.id)`. Every other query in `suggested.ts` and `index.ts` takes the caller's `supabase` client. Tests assert the client is never created on `/recent` or for a caller with no family.
- **Filter value comes from the caller.** `viewer.id` is read through the caller's own client, `families.eq("user_id", <auth.getUser id>)`. It is a parameterized `eq` behind a UUID guard, and no request input reaches it.
- **Nothing returned or logged.** Results go only into `excluded`, which drops rows before the pool's `limit(50)`, so the row count doesn't reveal a gap either. Nothing is logged.
- **Key handling matches `admin/index.ts`.** Same `createClient(SUPABASE_URL!, SUPABASE_SERVICE_ROLE_KEY!)`, injected as a factory. A missing key throws inside the `try`, so the request fails closed with a 500.

**Must-fix**
- `supabase/functions/community/suggested.ts:96-108` (`threadPartners`): **the exclusion fails open once the messages query hits PostgREST's row cap.** Hosted Supabase caps every response at `max_rows`, 1000 by default, and returns no error. This query has no order or pagination, and its row count grows with the caller's message history.
  - **How it fails:** a viewer has 1,200 messages with family A and 3 old messages with family B, and both are in the 50-family pool. The response stops at 1000 arbitrary rows, B's rows aren't among them, so B is suggested even though a thread exists.
  - **Why it's must-fix:** it breaks the user-approved rule "families the viewer already has a thread with". It also contradicts the spec's "fails closed … never a list that might include … an existing thread". The spec's argument that a capped version "would risk false negatives" applies to this uncapped query too; the cap is just implicit.
  - **Fix:** page with `.range()` until a page comes back short, or ask for `{ count: 'exact' }` and return 500 when `count > data.length`. Add a test where the fake returns a full page.

**Escalate to tech-lead / user (not counted as must-fix: it follows from the approved AC, not from the code)**
- **Excluding blockers lets a blocked family work out who blocked it.** The `blocks` migration's design goal is that a blocked family can't find out who blocked them, and messaging keeps that hidden (sends to a blocker succeed silently). `/community/recent` and `/search` still list blockers, with the same row shape (`city`, `state`, `nextFreeSlotStart`, `updatedAt`). `/suggested` is fully deterministic and returns `reason`.
  - **How it can be used:** a caller sees family X in the Community rail with the caller's own city, an open slot, and no thread. X is missing from "Families to say hi to", while a lower-ranked `same_state` or `recent` family is shown. So X has blocked the caller.
  - **Easier with a forged location:** the caller can make this sharper by setting their own `families.city` to X's, if RLS allows owner updates of that column (`/family/me` PATCH doesn't expose it).
  - **What I suggest:** the user should explicitly accept this. The alternative is to exclude only the caller's own blocks, as `/recent` does. There's no partial fix that keeps the either-direction rule.

**Nice-to-have**
- **Deploy order (PR B vs backend).** The `master` community function answers any unknown path as `/recent`. If PR B ships before `93aaaac`'s function is deployed, `/community/suggested` returns `/recent` rows with no `reason`, and `.catch(null)` accepts them. The card would then suggest thread partners and blockers. CI doesn't deploy Edge Functions, so treat "backend deployed" as a manual gate before PR B merges. Optional hardening: drop rows whose `reason` is null.
- `suggested.ts:164`: the 500 body returns the raw `e.message`, which includes the service-role query's error text. It carries no row data, but a generic `"Couldn't load suggestions"` would be safer. Same pattern as `/recent`.
- `suggested.ts:86`: the `.not("id","in",(…))` list has no bound. A caller blocked by hundreds of families gets a URL over PostgREST's limit and a 500. That's safe (fails closed) but means no suggestions at all.
- `AboutFamilyCard.tsx:23-28`: `upcomingFreeSlots` compares and sorts `${date}T${startTime}` as plain strings. `start_time` isn't validated (playdates POST stores any string), and `_shared/familyListing.ts` pads it for exactly this reason. So a `"9:00"` slot sorts as later than `"10:30"` and stays "upcoming" after it has started. That offers a Request chip for a past slot. Pad first, like `composeSlotStart`.
- **Function length over 40 lines:** `ConversationList` (about 59), `ConversationPane` (about 49), `SuggestedFamiliesCard` (about 46), `MessagesPage` (about 45), `ConversationRow` (about 43). Possible splits: `ListBody`, `RightRail`, `SuggestionRow`.
- **Logic in component files** (rules: logic lives in hooks):
  - `reasonLine` and `openSlotLine` (SuggestedFamiliesCard).
  - `upcomingFreeSlots` (AboutFamilyCard).
  - The filter, `rowTime` and `useSettledValue` (ConversationList).

  Move these to `features/messages/hooks/` (for example `useSuggestedFamilies`, `useConversationFilter`) or `utils/`, with unit tests.
- **No co-located tests:** `ConversationList`, `ConversationPane`, `useConversationPane` and `useMediaQuery` are covered only through `Messages.test.tsx`. The rule is one co-located smoke test per component.
- **No barrel:** `features/messages/` has no `index.ts`, so `Messages.tsx` imports four deep paths. Pre-existing for this folder.
- **Repeated constants:** `BONE` (3 files), `TEXT_LINK` (2), `EYEBROW` and the rail-card classes. Extract shared skeleton and rail-card components instead of copying the strings.
- **Screenshot in the wrong PR:** `docs/screenshots/messages-two-pane/after-mobile.png` is committed in PR A (`d0fa07f`), but it shows PR B's PaneHeader, location line and TimeDivider. With PR A alone, the mobile thread page still shows "Conversation / With {name}" and per-bubble times. Move it to PR B, or recapture PR A's mobile "after".
- The live filter in `ConversationList` is a `useState` controlled input, not RHF. That's fine as an exception: it has no submit and no validation. Noted only so it isn't flagged later.

**Resolution (tech-lead, 2026-12-01, verified at `7f60fe5`).** must_fix_count is now **0**.
- **MF-1 fixed.** `threadPartners` (`suggested.ts:119-131`) reads with `{ count: "exact" }`. When `count > rows`, it re-reads only the owners not yet known to be partners. If the count is missing, or a cut-off read makes no progress, it throws and the request returns a 500, so it fails closed. That matches the reviewer's second suggested fix. The red-first tests are in the `max_rows (code review MF-1)` block of `suggested.test.ts`.
- **Nice-to-haves also closed in this pass:**
  - Generic 500 body ("Could not load suggestions").
  - Deploy-order guard: rows with no reason or an unknown reason are dropped client-side.
  - `AboutFamilyCard` zero-padded `slotStart()`.
- **Still open:** the escalation above (kept as user-approved by the dispatcher) and the `after-mobile.png` PR placement. The remaining nice-to-haves become follow-ups.

**Acceptance criteria spot-check**
- [x] **Three-column grid at md and wider:** met, as amended by the 10:51 ruling. md is list + pane, and lg adds the 240px right track. Search's grid is copied, not shared.
- [x] **Left column:** avatar, name, one-line preview, compact time, unread badge plus sr-only count, "Search conversations" filter, "+ New message" → `/search`.
- [x] **Center column:** the thread renders in place. Both routes mount `MessagesPage`, so selecting a thread changes the URL and back/forward work. The empty state covers "has threads" and "no threads".
- [x] **About this family:** avatar, name, location, bio, up to 3 upcoming free slots with Request, and "View family page". Slots are hidden for a blocked partner (N-7). One edge case: unpadded start times (see nice-to-have).
- [ ] **Exclusions:** self (`neq user_id`) and blocked in both directions are correct. Thread partners are matched by `ownerId` against message ends, but **can fail open past the 1000-row cap (must-fix)**.
- [x] **Ranking:** `rankKey` is lexicographic: same_city (+slot) > same_city > same_state (+slot) > same_state > open_slot > recent, with `updated_at desc` as the tiebreak. City matches require the state to match too.
- [x] **Max 3, each with a reason line and a Message action:** the server clamps `limit` to 1..3 and the client also slices to 3. Reason lines follow the Microcopy table. Message → `/messages/:ownerId`.
- [x] **Not rendered when no family qualifies:** `SuggestedFamiliesCard` returns `null` unless `data.length > 0`. That means no `<aside>`, heading or placeholder while pending, on error, or on `[]`. Covered by card tests (pending with `delay('infinite')`, 500 with an empty container, `[]`) and by page tests.
- [x] **Below md unchanged:** still a list page, then a thread page with "← All messages". The rails aren't mounted (`useMediaQuery`, not CSS). The header and bubble restyle was accepted by ruling (5).

## Design — Spec

### Visual

*ui-designer, 2026-11-27. Source of truth: the user-approved mock `docs/screenshots/messages-two-pane/mock.png`. The dashed gold outlines, the "NEW · CONVERSATION STAYS ON THIS PAGE" / "NEW" tabs, and the black "MOCK · NOT LIVE" pill are mock annotations. Do not build them. **No new tokens.** Everything below uses existing tokens and Tailwind classes already in the codebase. One existing token gets a new usage (V-1), which needs design-lead sign-off. Copy is referenced by the string keys in `### Microcopy` (reconciled against ux-writer's table after it landed); final wording belongs to ux-writer.*

#### 1. Layout and grid (md and wider)

```
<Layout wide>  max-w-[1100px] px-6 py-6
┌──────────── 240 ────────────┬──────────── minmax(0,1fr) ────────────┬──────────── 240 ────────────┐
│ <aside> ConversationList    │ <section> ConversationPane             │ <aside> right rail          │
│ ┌─────────────────────────┐ │ ┌────────────────────────────────────┐ │ ┌─────────────────────────┐ │
│ │ CONVERSATIONS           │ │ │ (K) Kuratars                       │ │ │ ABOUT THIS FAMILY       │ │
│ │ ( Search conversations )│ │ │     Oakland, CA                    │ │ │ (K) Kuratars            │ │
│ │ ┌─────────────────────┐ │ │ ├────────────────────────────────────┤ │ │     Oakland, CA         │ │
│ │ │(K) Kuratars      (3)│ │ │ │          Aug 18 · 11:02am          │ │ │ bio, max 4 lines …      │ │
│ │ │    let me know if … │ │ │ │ ┌──────────────┐                   │ │ │ OPEN PLAYDATES          │ │
│ │ └─────────────────────┘ │ │ │ │ incoming     │                   │ │ │ ─────────────────────── │ │
│ │ (A) Anderson Family  Mon│ │ │ └──────────────┘ ┌──────────────┐  │ │ │ Sat, Aug 22 · 10am [Req]│ │
│ │     Pizza night was …   │ │ │                  │ outgoing ███ │  │ │ │ ─────────────────────── │ │
│ │ (R) Rivera Family  Oct 2│ │ │                  └──────────────┘  │ │ │ Sun, Aug 23 · 2pm  [Req]│ │
│ │ …  (scrolls)            │ │ │ …  (scrolls, pinned to bottom)     │ │ │ View family page →      │ │
│ │ ─────────────────────── │ │ ├────────────────────────────────────┤ │ └─────────────────────────┘ │
│ │ + New message           │ │ │ ( Write a message…         ) (Send)│ │ ┌─────────────────────────┐ │
│ └─────────────────────────┘ │ └────────────────────────────────────┘ │ │ FAMILIES TO SAY HI TO   │ │
│  height = pane height       │  height = calc(100dvh - 8rem)          │ │ (N) Nguyen Fam.  Message│ │
│                             │                                        │ │     <reason line>       │ │
│                             │                                        │ │ (O) Okafor Fam.  Message│ │
│                             │                                        │ └─────────────────────────┘ │
└─────────────────────────────┴────────────────────────────────────────┴─────────────────────────────┘
```

- **Grid:** reuse Search's `GRID` constant exactly (`grid grid-cols-1 gap-6 md:grid-cols-[240px_minmax(0,1fr)_240px] [&_:is(a,button,input)]:scroll-my-20`). Recommendation for frontend-dev: move it into one shared export rather than copying it a third time. Home has its own copy, which is missing the `scroll-my` part. Inside `<Layout wide>`, as on Search and Home.
- **Column heights:** the left card and center pane both use `md:h-[calc(100dvh-8rem)] md:min-h-[32rem]`. The 8rem is the navbar (`h-16` + `border-b-2` = 66px), plus main's `py-6` (48px), plus 14px of slack at the bottom. Both columns are the same height, as in the mock. Each scrolls internally: the list's rows and the pane's message area. The page itself doesn't scroll at typical desktop heights. The `min-h` stops short viewports from crushing the pane; below it the page scrolls normally.
- **Right rail:** natural height, `space-y-4` between cards (16px, the mock's gap). It doesn't scroll internally.
- **Empty right rail:** if neither card renders (no conversation selected and no suggestions), don't render the `<aside>` element at all, so there's no empty landmark. The grid template keeps the 240px track, so the center width never jumps.
- **Cards** follow the existing rail-card recipe: `rounded-lg bg-surface-card shadow-lift`. That's `radius.16`, `color.surface.card`, `shadow.lift`.
- **Eyebrow headings** (CONVERSATIONS, ABOUT THIS FAMILY, OPEN PLAYDATES, FAMILIES TO SAY HI TO) reuse the existing rail heading classes: `text-xs font-bold uppercase tracking-wide text-ink-muted`. They're sans, not mono, matching Home/Search rails and the mock.
- **Hairline rules:** the mock has inner dividers (pane header/body/composer, list footer, slot rows), so this departs from the "no inner borders" card note on purpose. Use `border-ink-muted/20`, which is the opacity `MessageComposer` already uses. Don't introduce a new border color.

#### 2. ConversationList (left column)

**Anatomy**

```
ConversationList  <section> card: flex h-full flex-col p-4
├── ListHeading           h2 eyebrow  [messages.list.heading]
├── ConversationFilter    label(sr-only) [messages.list.search.label] + input [messages.list.search.placeholder]
├── ConversationRows      <ul role="list"> flex-1 overflow-y-auto, mt-3 space-y-1
│   └── ConversationRow   <li><Link to=/messages/:partnerId>
│       ├── Avatar        Avatar size="sm" (40px), name = partnerName
│       └── RowText       min-w-0 flex-1
│           ├── NameLine      flex justify-between gap-2
│           │   ├── PartnerName   truncate text-base font-semibold   (formatAuthor; italic text-ink-muted when null, as today)
│           │   └── RightSlot     UnreadBadge if unreadCount > 0, else Timestamp
│           └── PreviewLine   truncate text-sm   (text-ink-lead if unread, text-ink-muted if read)
└── ListFooter            mt-3 border-t border-ink-muted/20 pt-3
    └── NewMessageLink    [messages.list.new] → /search ("+" glyph aria-hidden)
```

- **Filter input:** a pill, `type="search"`. No custom × clear button, so `messages.list.search.clear` is unused. `w-full rounded-full border border-ink-muted/30 bg-surface-card px-4 py-2 text-sm placeholder:text-ink-muted outline-none focus-visible:border-brand-primary focus-visible:ring-2 focus-visible:ring-brand-primary`. It filters client-side and case-insensitively on partner name. No submit button.
- **Row:** `flex items-center gap-3 rounded px-3 py-2` (`radius.8`, `space.12`/`space.8`).
- **UnreadBadge:** reuse today's badge unchanged: `rounded-full bg-brand-primary-pressed px-2 py-0.5 text-xs font-semibold text-white`. The brand-contrast guard passes because of the `-pressed` suffix. The digit is `aria-hidden`, and an sr-only [messages.list.row.unread] goes inside the row link.
- **Timestamp:** `text-xs text-ink-muted`, using `formatTimestamp`. It's sans, as in the mock. Today's row uses `font-mono text-[10px]`, which goes away here.
- **RightSlot follows the mock:** the badge takes the timestamp's place while a thread has unread messages. Today's code puts the badge on the preview line. This change is deliberate, to match the mock.
- **NewMessageLink:** `text-sm font-semibold text-brand-primary-pressed underline-offset-4 hover:underline rounded-sm focus-visible:ring-2 focus-visible:ring-brand-primary` (see V-1). It targets `/search`, as ux-writer confirmed.

**States**

| State | Treatment |
|---|---|
| default | As anatomy. A read row has no fill. |
| hover | Row: `hover:bg-surface-warm`, the same as Home's Community rail rows. Link: underline. |
| focus | Row link: `focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-primary`. It's inset because the scroll container clips an outer ring. Input: border + ring as above. |
| selected | The row whose `partnerId` equals `:userId` gets `bg-surface-subtle` and `aria-current="page"`. It stays filled on hover. Text on this fill: `ink.lead` and `ink.muted` both pass (ink.muted on surface.subtle is about 6.4:1). |
| disabled | None. Rows are links and the filter input is never disabled. |
| loading | Heading and filter input render. The rows area shows **5** skeleton rows using the `CommunityRowSkeleton` bone recipe (`bg-surface-subtle`, `animate-pulse`, `motion-reduce:animate-none`, plus the `usePrefersReducedMotion` hook). Each has a **40px** circle (`h-10 w-10`), matching the real Avatar so nothing jumps when rows load, plus 2 lines. Recommend adding an `avatarSizeClass` prop to `CommunityRowSkeleton` rather than forking it. The bones are `aria-hidden`, with an sr-only [messages.list.loading] and `aria-busy` on the rows container. |
| empty, no threads | One line, `text-sm italic text-ink-muted` [messages.list.empty]. The footer's NewMessageLink still shows. |
| empty, filter has no match | One line, `text-sm italic text-ink-muted` [messages.list.search.noMatch]. The footer still shows. Plus an sr-only `aria-live="polite"` [messages.list.search.resultsCount]. |
| error | One line, `text-sm text-feedback-error` [messages.list.error] in the rows area. The heading, input, and footer still render. Optional: an inline [messages.list.retry] text button after it, styled like NewMessageLink, if frontend-dev wires `refetch`. |

#### 3. ConversationPane (center column)

**Anatomy**

```
ConversationPane  <section> card: flex h-full flex-col overflow-hidden
├── PaneHeader        flex items-center gap-3 border-b border-ink-muted/20 px-4 py-3
│   ├── Avatar            Avatar size="sm" (40px)
│   └── HeaderText        min-w-0 flex-1
│       ├── PartnerName       h2, truncate text-lg font-semibold, Link to /family/:userId (as today)
│       │   └── ThreadHeaderBlockedTag   (existing, unchanged)
│       └── LocationLine      text-sm text-ink-muted [messages.thread.header.location] (omitted when both city and state are missing)
├── MessageScroll     flex-1 overflow-y-auto bg-surface-warm px-4 py-4, flex-col gap-3; opens scrolled to the newest message
│   ├── TimeDivider       text-center text-xs font-mono text-ink-muted   (e.g. "Aug 18 · 11:02am")
│   └── MessageBubble     (restyled, see below)
├── BlockedThreadBanner   (existing, unchanged, between scroll and composer as today) px-4
└── ComposerBar       border-t border-ink-muted/20 bg-surface-card px-4 py-3
    └── MessageComposer   (restyled to one row, see below)
```

- **Header kebab:** per the dispatcher's decision (10:48), the mock's "⋯" at the header's right is the **existing `ModerationMenu`** component, unchanged. Its own trigger and menu styling are reused, positioned `ml-auto shrink-0`, with a trigger hit area of at least `size.hitTarget.min` (44px). See N-4 for what it targets.
- **MessageBubble** (the shared component, so this restyle applies to every breakpoint):
  - Incoming: unchanged (`bg-surface-card shadow-lift`, `ink.lead`). Its ModerationMenu kebab keeps the hover/focus reveal.
  - Outgoing: becomes `bg-brand-primary-pressed text-white`, the mock's solid green with white text. Contrast is 4.86:1 (passes 1.4.3), and the brand-contrast guard passes. This replaces `bg-brand-primary/10`.
  - Both: `max-w-[80%] rounded-lg px-4 py-3 text-sm`.
- **TimeDivider:** render one before the first message, and before any message that's on a different calendar day or 60+ minutes after the previous one. Its text is `formatTimestamp(createdAt)` of the first message in the group, so no new copy key and no new date format. This replaces the visible per-bubble timestamp, as in the mock. Keep each bubble's `<time>` in the DOM as `sr-only` so screen-reader users still get per-message times. The a11y-auditor needs to confirm this (N-5). Mono here matches the existing bubble timestamp style.
- **MessageComposer** (shared): `flex items-end gap-2`.
  - Textarea: `rows={1}`, `min-h-11 max-h-40 flex-1 resize-none rounded-lg border border-ink-muted/30 bg-surface-card px-4 py-2.5 text-sm`. It auto-grows up to `max-h-40`, then scrolls. Focus: `focus-visible:border-brand-primary focus-visible:ring-2 focus-visible:ring-brand-primary`.
  - Send pill: unchanged classes, plus `min-h-11` for `size.hitTarget.min`.
  - Field and server error lines stay below the row, as today.
  - The mock shows a full pill input. `rounded-lg` (16px) on a 44px field reads nearly the same and stays sane once the field grows past one line. `radius.9999` on a growing textarea looks broken.

**States**

| State | Treatment |
|---|---|
| default | As anatomy. |
| hover | PartnerName link: underline. Bubbles: the existing kebab reveal. Send: unchanged. |
| focus | Every link, button, and textarea uses `focus-visible:ring-2 focus-visible:ring-brand-primary`. Inside the `overflow-hidden` card, use `ring-inset` on elements that sit flush with the card edge. |
| disabled | Send: `disabled:opacity-60` while the message is sending (existing), with its existing "Sending…" label (`messages.composer.*`). The textarea stays editable. |
| loading, thread | The real PaneHeader renders once partner data arrives. Until then, show header bones: a 40px circle and 2 lines. MessageScroll shows 4 bubble bones that alternate left and right (`h-10 rounded-lg`, widths `w-2/3`, `w-1/2`, `w-3/5`, `w-2/5`), using the same bone recipe. The bones are `aria-hidden`, with an sr-only [messages.thread.loading] and `aria-busy` on MessageScroll. The composer renders and is usable. |
| empty, no selection (`/messages` at md+), viewer has threads | The same card frame and height, with no header and no composer. Content is centered vertically and horizontally: `MessageIcon` `h-8 w-8 text-ink-muted`, then a heading `mt-3 text-base font-semibold` [messages.center.none.heading], then a body `mt-1 max-w-[32ch] text-center text-sm text-ink-muted` [messages.center.none.body]. No CTA, because the list is right there. |
| empty, no selection, viewer has **no** threads | Same layout with [messages.center.noThreads.heading] / [messages.center.noThreads.body]. Add a pill CTA below, `mt-4`: [messages.center.noThreads.cta] → `/search`, using the Send pill's classes (`rounded-full bg-brand-primary-pressed px-4 py-2 min-h-11 text-sm font-semibold text-white shadow-lift`). |
| empty, selected but no messages (for example, arriving from a "Message" action) | Header and composer render. MessageScroll shows one centered line, `text-sm italic text-ink-muted` [messages.thread.empty]. No row is highlighted in the list until the first send creates the thread. |
| error | MessageScroll shows `text-sm text-feedback-error` [messages.thread.error]. The header falls back to `formatAuthor(null)`. The composer stays rendered, so the user can still send. |
| blocked partner | Existing `ThreadHeaderBlockedTag` and `BlockedThreadBanner`, unchanged. |

#### 4. AboutFamilyCard (right rail, top)

**Anatomy**

```
AboutFamilyCard  <section> card: p-4   (rendered ONLY when :userId is set)
├── CardHeading       h2 eyebrow [messages.about.heading]
├── Identity          mt-3 flex items-center gap-3
│   ├── Avatar            Avatar size="sm" className="h-12 w-12 text-xl" (48px, on the space scale)
│   └── IdentityText      min-w-0
│       ├── FamilyName        truncate text-base font-semibold
│       └── MetaLine          text-xs text-ink-muted, [messages.about.location], plus " · " [messages.about.joined] only if backend ever exposes a created date (ux-writer: omit for now). The line is omitted when there's no location.
├── Bio               mt-3 text-sm text-ink-lead line-clamp-4 whitespace-pre-line; empty bio → text-sm italic text-ink-muted [messages.about.bio.empty]
├── OpenSlots         mt-4
│   ├── SubHeading        h3 eyebrow [messages.about.slots.heading]
│   └── <ul role="list"> mt-2 divide-y divide-ink-muted/20 border-t border-ink-muted/20
│       └── SlotRow           flex items-center justify-between gap-2 py-2
│           ├── <time>            text-sm text-ink-lead [messages.about.slots.row] (formatShortDate + formatTime; "Sat, Aug 22 · 10am")
│           └── RequestChip       PlaydateBadge, to=/family/:familyId?requestSlot=<slotId>, label [messages.about.slots.request], accessibleLabel [messages.about.slots.request.a11y]
└── ViewFamilyLink    mt-4 block text-sm font-semibold text-brand-primary-pressed underline-offset-4 hover:underline rounded-sm focus-visible:ring-2 focus-visible:ring-brand-primary, visible [messages.about.viewFamily], aria-label [messages.about.viewFamily.a11y], to /family/:familyId
```

- **Slots:** show the partner's `status: 'free'` slots dated today or later, sorted ascending. **Max 3** (N = 3). Anything beyond that is reachable through ViewFamilyLink.
- **RequestChip:** reuse `PlaydateBadge` unchanged, so it's identical to the Search rail's Request chip, including its 45px `after:` hit area. The mock's chip has no 🗓 glyph. Keeping the glyph means no component change and consistency with Search. If design-lead wants it gone, it's a one-prop variant (`showGlyph={false}`). Flagged as N-6.

**States**

| State | Treatment |
|---|---|
| default | As anatomy. |
| hover | RequestChip: existing `hover:bg-brand-warm/30`. ViewFamilyLink: underline. |
| focus | RequestChip: existing ring with `ring-offset-2`. ViewFamilyLink: ring as above. |
| disabled | None. All actions are links. |
| loading | The real CardHeading renders, and the bones get an sr-only [messages.about.loading] (slots: [messages.about.slots.loading]). Below the heading, bones: a 48px circle and 2 lines (`h-3 w-3/4`, `h-2.5 w-1/2`), 3 bio lines (`w-full`, `w-[92%]`, `w-[64%]`), then 2 slot rows (line `h-3 w-1/2` + pill `h-5 w-16 rounded-full`). Same bone recipe; `aria-busy` on the card body. If the family data arrives before the slots, the slot rows stay as bones until the slots load. |
| empty | **No selection:** the card isn't rendered. **No bio:** the muted italic [messages.about.bio.empty]. **No city/state:** the MetaLine is omitted. **0 upcoming free slots:** the sub-heading stays, and in place of the rows goes one line, `mt-2 text-sm italic text-ink-muted` [messages.about.slots.none]. ViewFamilyLink still leads to their full calendar. |
| partner has no family row | Identity shows the fallback Avatar and name. Below it, `text-sm italic text-ink-muted` [messages.about.noFamily]. No Bio, OpenSlots, or ViewFamilyLink. |
| partner is a former member (null name) | Same treatment with [messages.about.formerMember]. |
| error, family | Below the heading: `text-sm text-feedback-error` [messages.about.error]. Nothing else renders. |
| error, slots only | Identity, Bio, and ViewFamilyLink render. In place of the rows: `text-sm text-ink-muted` [messages.about.slots.error]. Muted rather than red, because it's secondary. |
| blocked partner | Omit OpenSlots, because Request actions shouldn't be offered to a blocked family. Identity, Bio, and ViewFamilyLink still render. Flagged as N-7. |

#### 5. SuggestedFamiliesCard (right rail, below About)

**Anatomy**

```
SuggestedFamiliesCard  <section> card: p-4   (rendered ONLY when the query succeeded with ≥1 row)
├── CardHeading       h2 eyebrow [messages.suggest.heading]
└── <ul role="list"> mt-3 space-y-2   (max 3 <li>, sliced defensively on the client)
    └── SuggestionRow     flex items-center gap-3
        ├── Avatar            Avatar size="sm" className="h-8 w-8 text-sm" (32px, as in the Community/OpenPlaydates rail rows)
        ├── RowText           min-w-0 flex-1
        │   ├── FamilyName        Link to /family/:id [messages.suggest.row.name], block truncate text-sm font-semibold text-ink-lead
        │   │                     underline-offset-4 hover:underline rounded-sm focus-visible:ring-2 focus-visible:ring-brand-primary
        │   └── ReasonLine        block truncate text-xs text-ink-muted; reason-line table in ### Microcopy (omitted when no string applies)
        └── MessageAction     Link to /messages/:ownerId
                              inline-flex min-h-11 items-center rounded-full px-2 text-sm font-semibold text-brand-primary-pressed
                              underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-brand-primary
                              visible [messages.suggest.message], aria-label [messages.suggest.message.a11y]
```

- **Two links per row,** per ux-writer: the name goes to the family page and Message goes to the thread. The name stays `ink.lead`, as in the mock; only the action is green. If the reason line is omitted, the row is just the name, vertically centered against the avatar.
- **ReasonLine:** the mock's "Alameda" / "Berkeley" lines are placeholder text. The line is driven by `reason` and interpolated, for example "Also in Oakland" or "Open Sat 10am". For `open_slot`, the short line is `aria-hidden`, with an sr-only spoken twin.
- **After a Message click:** you land on `/messages/:ownerId`, and the pane shows its "selected but no messages" state. Once the first message sends, invalidate the suggestions query. The server excludes existing thread partners, so the family drops off the card.

**States**

| State | Treatment |
|---|---|
| default | As anatomy. |
| hover | FamilyName and MessageAction: underline only. **Not** a `surface.subtle` fill: `brand.primary.pressed` text on `surface.subtle` is about 4.15:1, which fails 1.4.3. |
| focus | FamilyName and MessageAction rings, as above. |
| disabled | None. |
| loading | **Not rendered. No skeleton.** This deliberately departs from "skeleton for every block". The user-approved rule says that with no qualifying family there's no heading, card, or placeholder. A heading and skeleton that then vanish on an empty result would briefly show exactly that placeholder. This is the last element in the rail, so the card appearing late shifts nothing below it. |
| empty (0 rows) | **Not rendered at all.** No heading, no empty-state copy, no placeholder. This is the approved acceptance criterion. |
| error | **Not rendered.** It's a nudge, not core content. The error isn't surfaced in the UI. Frontend-dev logs it via the logger util. |

#### 6. Responsive rule

- **md (768px) and wider:** the three-column layout above. `/messages` shows the list, the no-selection pane state, and the right rail with only the suggestions card (when non-empty). `/messages/:userId` shows the list with that row selected, the conversation, and both cards. Selecting a row changes the URL to `/messages/:userId`, so back and forward work, and the grid never remounts.
- **Below md:** the navigation model is unchanged. Both right-rail cards stay out of the DOM below md (`hidden md:block` on the `<aside>`, as on Search and Home).
  - `/messages` shows ConversationList alone, full width, with natural height. No `calc` height and no internal scroll.
  - `/messages/:userId` shows ConversationPane alone, full width, with natural height.
  - Page-level strings stay as today, per ux-writer. The list page keeps its visible `h1` [messages.page.title] and [messages.page.subtitle] above the list card. The thread page keeps today's "← All messages" back link, `md:hidden`, above the PaneHeader, with today's classes except that `text-brand-primary` becomes `text-brand-primary-pressed` (V-1).
  - The PaneHeader replaces today's "Conversation / With {name}" header block on the mobile thread page. That's a visible copy change below md (N-2).
  - The visual restyle (rows, bubbles, composer) therefore also shows on mobile. Before/after screenshots must cover both mobile pages as well as desktop (see N-2).
- **Risk at exactly md:** at 768px, the content box is 720px. 240 + 240 + 2×24 leaves the center at **192px**, which is cramped for a chat pane. Search and Home have the same squeeze today, and the dispatcher fixed md as the breakpoint, so I've specced md as instructed. Recommendation N-1 below.

#### 7. Token usage summary (no new tokens)

| Token | Where |
|---|---|
| `color.surface.warm` | page bg, MessageScroll bg, row hover |
| `color.surface.card` | all three cards, incoming bubble, composer bar, input fills |
| `color.surface.subtle` | selected ConversationRow, all skeleton bones |
| `color.ink.lead` | names, bio, slot times, unread preview |
| `color.ink.muted` | eyebrows, read preview, timestamps, meta lines, reasons, empty/italic lines, hairlines at /20–/30 |
| `color.brand.primary` | focus rings and focused input borders only (non-text) |
| `color.brand.primary.pressed` | outgoing bubble fill, unread badge fill, Send pill, **green text links** (V-1) |
| `color.brand.warm` (+ existing `#8a5a12` in PlaydateBadge) | RequestChip, reused unchanged |
| `color.feedback.error` | list, pane, and About error lines |
| `radius.8` / `radius.16` / `radius.9999` | rows / cards, bubbles, textarea / pills, badge, search input |
| `shadow.lift` | cards, incoming bubbles (existing) |
| `size.hitTarget.min` (44px) | Send, MessageAction, textarea min height |
| space `4/8/12/16/24` | as specified per component |

**V-1: new usage of an existing token, needs design-lead sign-off.** The mock's green text ("+ New message", "View family page →", "Message", and the mobile back link) uses `brand.primary.pressed` as a **text** color. Per the 2026-09-07 recurrence note, `text-brand-primary` fails as text (about 3.1–3.6:1). `pressed` as text is the same pair as white-on-pressed, which works because contrast is symmetric:

| Background | Contrast | Result |
|---|---|---|
| white | 4.86:1 | passes |
| `surface.warm` | about 4.57:1 | passes, narrowly |
| `surface.subtle` | about 4.15:1 | **fails** |

Green text must therefore never sit on `surface.subtle`. That's why MessageAction's hover is an underline, not a fill. Suggest design-lead adds this as an allowed usage on the `color.brand.primary.pressed` row in `standards/design-system.md`.

#### 8. Data the visuals assume (for backend-dev / frontend-dev)

- **`GET /community/suggested` row:** verified against backend-dev's `supabase/functions/community/suggested.ts`. Each row is `ListedFamily & { reason }`, so it carries everything the visuals need:
  - `id`, **`ownerId`** (the Message link targets `/messages/:ownerId`), `name`, and `avatarUrl`.
  - The reason-line interpolation data: `city`, `state`, and the floating `nextFreeSlotStart`.
  - `MAX_SUGGESTIONS = 3`.
- **`family/:id`:**
  - Optional `city`/`state` (already in the contract).
  - "joined YYYY" from the mock is **omitted** (dispatcher decision, 10:48): no created date is exposed, so the MetaLine is location only.
- **ThreadDTO:** has no partner `avatarUrl`, so list rows show the Avatar initial fallback, which is what the mock shows anyway. Adding `partnerAvatarUrl` would be optional polish.
- **Open slots:** existing `getAvailability(userId)`, filtered to free + upcoming on the client.

#### 9. Open notes for design-lead / dispatcher

- **N-1:** consider `lg` (1024px) for the third column only. That would be `md:grid-cols-[240px_minmax(0,1fr)]` plus `lg:grid-cols-[240px_minmax(0,1fr)_240px]`, giving the pane at least 432px at md. Not adopted, because it conflicts with the dispatcher's constraint.
- **N-2:** the MessageBubble and MessageComposer restyles are global because they're shared components, so mobile pages change visually. The navigation model is unchanged. If "below md unchanged" must mean pixel-identical, frontend-dev needs a `variant` prop instead. I don't recommend that: two bubble colors for the same message across a resize reads as a bug.
- **N-3:** resolved. "+ New message" goes to `/search`, as ux-writer confirmed in `### Microcopy`.
- **N-4:** the dispatcher says the header "⋯" keeps the existing moderation menu. Visually that's settled: it's the `ModerationMenu` component, unchanged. Functionally, `ModerationMenu`'s `targetType` only accepts `announcement | comment | message`, and `canBlock` is false for `message`, so there's no family- or thread-level target today. Frontend-dev/tech-lead must decide what the header instance reports and blocks against. If nothing valid exists, render no trigger at all. Never ship a trigger with an empty menu.
- **N-5:** a11y-auditor to confirm sr-only per-bubble `<time>` plus visual TimeDividers, landmarks (two `<aside>`s with distinct labels, the pane as a labelled `<section>`, and an sr-only `h1` [messages.page.title] at md+, since the mock has no visible page title), and focus moving to the pane when a list row is selected. One mismatch to settle: ux-writer's `messages.about.landmark` ("Family details") labels the right `<aside>`, but with no selection that aside holds only "Families to say hi to". Either drop the aside's own label and rely on each card's heading-labelled `<section>`, or switch the label by state.
- **N-6:** RequestChip keeps its 🗓 glyph, unlike the mock. One-prop change if design-lead prefers it glyph-less.
- **N-7:** OpenSlots is hidden for a blocked partner. Backend and a11y to confirm that's the desired policy.
- **N-8:** resolved. "joined YYYY" is omitted (dispatcher decision).
- **Token-drift finding, pre-existing and not introduced here:** `PlaydateBadge` (and Home's inline copy) hardcode `text-[#8a5a12]`, a hex that isn't in the token table. It's reused unchanged here. Candidate for a future `color.brand.warm.ink` token via `/sanity-check design`.

#### Design-lead sign-off (2026-12-01)

*design-lead, added after the build. The text above is ui-designer's spec as written on 2026-11-27 and is left as is. Where it differs from what shipped, the rulings below and the dispatcher's 10:51 rulings win.*

**Superseded parts of the spec above.** The left column is `<nav>`, not `<aside>` (a11y req 7). The right column is a plain `<div>` holding two `<aside>`s. The header ⋯ is not built (N-4 closed by ruling 1). The right column mounts at `lg`, not `md` (N-1 adopted). Input borders are `/70`, not `/30`. Row times are compact, not `formatTimestamp`. Suggestion names are plain text, not links. Rail names wrap with `line-clamp-2` instead of `truncate`.

**Rulings.**
- **V-1: accepted.** `text-brand-primary-pressed` is now an allowed use for green text links in [[standards/design-system]] (on `brand.primary.pressed`'s row). Re-computed ratios: 4.86:1 on card, **4.71:1** on `surface.warm` (the "about 4.57" above was an estimate; a11y-auditor's 4.71 is right), 4.14:1 on `surface.subtle` (fails). Checked against HEAD `7f60fe5`: none of the 6 green-text sites in `features/messages` or `pages/Messages.tsx` sits on a `bg-surface-subtle` fill. "Back home" (`Messages.tsx:43`) also moved from `text-brand-primary` (failed) to pressed, which is outside V-1's list but passes on `surface.warm`.
- **Deviation 1 (compact row times): accepted.** It matches the mock ("Mon", "Oct 2"), and `<time dateTime>` keeps the exact value.
- **Deviation 3 (selected-row bar in `brand.primary.pressed`): accepted.** It meets a11y req 4 (4.86:1 vs card, 4.14:1 vs fill, non-text). Recorded as a non-text allowed use in the canon.
- **Deviation 4 (input borders `/70`, placeholders `ink-muted`): accepted.** a11y override, same as the shipped `SearchForm` and the [[features/search-browse-directory]] ruling.
- **Deviation 2 (`[field-sizing:content]`, Chromium only): accepted** as progressive enhancement. Other browsers keep a usable field that scrolls. No JS resize.
- **Deviation 7 (rail names wrap, Message under the suggestion text): accepted.** A readable name matters more than a one-line row. The cost, visible in `after.png`, is that list previews shrink to a few words ("let me know i…") because the time or badge now sits beside the preview. Accepted for now; noted as polish below.
- **Deviation 5 (below md: sr-only h1 "Messages" + partner h2 on the thread page; "No messages yet." → "No conversations yet."): accepted.** The navigation model below md is unchanged, which is what the acceptance criterion protects. The mobile list page keeps its visible h1 and subtitle (`Messages.tsx:38-39`). The new empty string is ux-writer's own `messages.list.empty`.
- **N-6: keep the 🗓 glyph** on the Request chip, consistent with Search.

**Built vs approved mock** (`mock.png` vs `after.png` at 1280px and `after-mobile.png` at 390px). The layout, card recipe, eyebrows, green sent bubble, unread badge, selected row, About card and suggestions card all match the mock's structure and hierarchy. Weight, not size, carries the hierarchy, CTAs are pills, and there are no heavy shadows. Differences, all accepted:
- by ruling: no header ⋯, no "joined 2026";
- by a11y: darker input borders, a left bar on the selected row;
- by Deviation 7: wrapped names;
- `formatTime` gives "10am", not "10:00am" (as on Search);
- the composer is `rounded-lg`, not a pill (Visual §3);
- "+ New message" sits at the card's foot, not straight under the rows (per the anatomy);
- the TimeDivider reads "11/26/2026 3:02am" where the mock has "Aug 18 · 11:02am" (Visual chose `formatTimestamp`; see follow-ups).

Below md, `after-mobile.png` keeps the two-page model, with the restyled bubbles and composer, and the PaneHeader instead of "Conversation / With …". `after.png` was captured at `e7938ab`, before the 2026-12-01 fixes (N-B1, N-B4, the reason guard). None of them changes this capture's data visibly. N-B4 (`AboutFamilyCard.tsx:50`, `line-clamp-2`) and N-B1 (`ConversationPane.tsx:145`, "Conversation" until the name is known) were checked by reading the code at `7f60fe5`, not re-captured.

**Follow-ups (listed, not fixed here; each needs a feature file):**
- The shared `Avatar` initial shows "T" for every "The …" family (visible on every row in `after.png`).
- `text-[#8a5a12]` hardcoded in `PlaydateBadge` and Home: candidate `color.brand.warm.ink` token.
- N-B2: a repeated status message ("Message sent", "New message from …") isn't re-announced.
- N-B3: `ModerationMenu` sets `aria-controls` while closed.
- N-B6: "← All messages" and "Back home" fall back to the browser's default focus outline instead of the project ring.
- Also observed (pre-existing, site-wide): JetBrains Mono is never loaded (no `@font-face` or font link in `frontend/`), so every `font-mono` label, including the TimeDivider, renders in the system monospace. A friendlier divider format like the mock's "Aug 18 · 11:02am" is low-priority polish, as is giving the list preview more room at 240px.

### Microcopy

Voice: [[standards/design-system]] Voice & Tone. Rail headings are written in sentence case. The `uppercase tracking-wide` class does the capitalising, matching the existing rail headings ("Community", "Open for playdates this week"). `{…}` marks an interpolation. `…` is the single ellipsis character, matching the composer's "Write a message…". Strings marked *(reuse)* already ship and must stay byte-identical. Strings marked *(sr)* are visually hidden or are accessible names only.

**Page shell (md+)**

| key | string | notes |
|---|---|---|
| messages.page.title | Messages | `<h1>`, sr-only at md+ (the mock has no visible page title). Below md the existing visible `h1` and its subtitle stay as they are. |
| messages.page.subtitle | Your private conversations with other foster families. | *(reuse)*, below md only. |

**Left rail: conversation list**

| key | string | notes |
|---|---|---|
| messages.list.heading | Conversations | Rail `<h2>`. The rail is labelled by this heading (`aria-labelledby`). |
| messages.list.search.label | Search conversations | *(sr)* `<label>` for the filter input. A placeholder does not count as a label. |
| messages.list.search.placeholder | Search conversations… | |
| messages.list.search.clear | Clear search | *(sr)* name of the clear (×) button, if ui-designer adds one. |
| messages.list.search.noMatch | No conversations match "{query}". | Use curly quotes (“ ”) in code. Shown in place of the rows. Leave "+ New message" visible underneath. |
| messages.list.search.resultsCount | {count} conversations / 1 conversation | *(sr)* `aria-live="polite"` status after filtering. Pluralise properly. Say nothing while the input is empty. |
| messages.list.empty | No conversations yet. | Shown when the viewer has no threads at all. Replaces the old "No messages yet." "+ New message" stays below it. |
| messages.list.loading | Loading conversations… | *(sr)* The skeleton rows are `aria-hidden`. Same pattern as OpenPlaydatesRail. |
| messages.list.error | We couldn't load your conversations. | Replaces the old "Could not load threads." Show this string, never `error.message`. Matches "We couldn't load open playdates." |
| messages.list.retry | Try again | Button next to the error, if the frontend adds a refetch. |
| messages.list.row.unread | {count} unread / 1 unread | *(sr)* Goes inside the row link next to the visible badge number, so the link reads "Kuratars, let me know…, 3 unread". The badge digit is `aria-hidden`. |
| messages.list.row.partnerFallback | A former member | *(reuse)* `AUTHOR_FALLBACK` from `formatAuthor`. |
| messages.list.new | + New message | Links to `/search`, whose `h1` is "Find a family". **Confirmed: the label fits.** You start a message by choosing a family, and that is what the next page asks you to do. The "+" is a decorative glyph (`aria-hidden`), so the accessible name is "New message". Don't rename it to "Find a family": that is the job of the Discover nav item. |

The selected row uses `aria-current="page"` and has no extra copy. Timestamps keep `formatTimestamp` with no change.

*Design-lead, 2026-12-01: list row times shipped compact ("10:53am", "Thu", "Nov 18") per frontend Deviation 1, accepted. `formatTimestamp` still drives the pane's TimeDivider.*

**Center: open conversation**

| key | string | notes |
|---|---|---|
| messages.thread.landmark | Conversation with {familyName} | *(sr)* `aria-label` on the center `<section>`. Use `formatAuthor` for a missing name. |
| messages.thread.header.location | {city}, {state} | Show only what exists: "{city}", "{state}" or nothing. Never show a lone comma. |
| messages.thread.loading | Loading conversation… | *(sr)*, with a skeleton. |
| messages.thread.error | We couldn't load this conversation. | Replaces "Could not load thread." Show this string, never `error.message`. |
| messages.thread.empty | No messages yet — say hi. | *(reuse)* from MessageThread. Shown when you open a family from "Families to say hi to" before anyone has written. |
| messages.composer.* | Write a message… / Send / Sending… / Type a message. / Could not send. / Message (sr label) | *(reuse)* MessageComposer, unchanged. Copy follow-up, outside this feature: "Could not send." could become "We couldn't send that. Try again." |
| messages.thread.blocked.* | (BlockedThreadBanner, ThreadHeaderBlockedTag strings) | *(reuse)*, unchanged. |

**Center: empty states (md+, no conversation selected)**

| key | string | notes |
|---|---|---|
| messages.center.none.heading | Pick a conversation | Shown when the viewer has at least one thread. |
| messages.center.none.body | Choose a family on the left to read and reply here. | |
| messages.center.noThreads.heading | Start your first conversation | Shown when the viewer has no threads at all. |
| messages.center.noThreads.body | Say hello to a family nearby, or find one by name or city. | |
| messages.center.noThreads.cta | Find a family | Links to `/search`. Uses the same words as the Search page `h1`. |

**Right rail: About this family**

Render this card only when a conversation is selected. It has no "nothing selected" copy. ui-designer to confirm the column is blank, or shows only "Families to say hi to", in that case.

| key | string | notes |
|---|---|---|
| ~~messages.about.landmark~~ | ~~Family details~~ | **Removed** (dispatcher ruling, Accessibility req 7). The right column has no wrapper label. Each card is its own `<aside aria-labelledby>` pointing at its heading ("About this family" / "Families to say hi to"). |
| messages.about.heading | About this family | Card `<h2>`. |
| messages.about.location | {city}, {state} | Same fallback rules as the thread header. |
| messages.about.joined | joined {year} | **Omit for now.** The mock shows "· joined 2026", but `FamilyDTO` has no created date. Add it only if backend-dev exposes one. Never invent it. |
| messages.about.bio.empty | This family hasn't added a bio yet. | Muted, italic. |
| messages.about.noFamily | This family hasn't set up their page yet. | Shown when the partner has no family row (`/family/:id` fails to resolve). Hide the slots and the "View family page" link. |
| messages.about.formerMember | This family's page is no longer available. | Shown when the partner name is null ("A former member"). |
| messages.about.loading | Loading family details… | *(sr)*, with a skeleton. |
| messages.about.error | We couldn't load this family's details. | |
| messages.about.slots.heading | Open playdates | `<h3>` subheading. |
| messages.about.slots.row | {shortDate} · {time} | e.g. "Sat, Aug 22 · 10am". Use `formatShortDate` and `formatTime` on the two halves of the floating start, never converted to another time zone. Note: the mock shows "10:00am", but the shipped `formatTime` writes "10am". Stay consistent with Search. |
| messages.about.slots.request | Request | *(reuse)* chip label from OpenPlaydatesRail. |
| messages.about.slots.request.a11y | Request a playdate with {familyName} on {spokenDate} at {time} | *(reuse)* Same template as OpenPlaydatesRail. `{spokenDate}` = "Saturday, August 22" (weekday, month, day in full). |
| messages.about.slots.none | No open playdates coming up. | Muted, italic. The "View family page" link below still leads to their full calendar. |
| messages.about.slots.loading | Loading open playdates… | *(reuse)* *(sr)* |
| messages.about.slots.error | We couldn't load open playdates. | *(reuse)* |
| messages.about.viewFamily | View family page → | The arrow is `aria-hidden`. |
| messages.about.viewFamily.a11y | View family page for {familyName} | *(sr)* The accessible name starts with the visible text (WCAG 2.5.3 Label in Name). |

**Right rail: Families to say hi to**

| key | string | notes |
|---|---|---|
| messages.suggest.heading | Families to say hi to | Card `<h2>`. The section is labelled by this heading. |
| messages.suggest.empty | — *(none, intentionally)* | **No empty-state copy.** User-approved rule (2026-11-27): when no family qualifies, the section is not rendered at all. No heading, no card, no placeholder. |
| messages.suggest.loading | — *(none)* | Recommended: render nothing until the data arrives, so the heading never appears and then vanishes when the list turns out empty. If ui-designer keeps a skeleton anyway, use the *(sr)* string "Loading families to say hi to…". |
| messages.suggest.error | — *(none)* | Recommended: hide the section on error. It is an optional nudge, and an error card would draw more attention than the feature deserves. If it must show: "We couldn't load suggestions right now." |
| messages.suggest.row.name | {familyName} | Plain text, not a link (dispatcher ruling 10:51: one tab stop per row, the Message action). |
| messages.suggest.message | Message | Action link to `/messages/{ownerId}`. |
| messages.suggest.message.a11y | Message {familyName} | *(sr)* `aria-label`. The visible "Message" sits at the start of the name, as WCAG 2.5.3 requires. |

**Reason line: one per row, chosen by backend `reason`**

| reason | string | example | rules |
|---|---|---|---|
| `same_city` | Also in {city} | Also in Oakland | `{city}` is the suggested family's city, which equals the viewer's. If `city` is missing, fall back to the `same_state` string, then to no line. |
| `same_state` | Also in {state} | Also in CA | Show `{state}` exactly as stored. If it is missing, show no reason line. |
| `open_slot` | Open {weekday} {time} | Open Sat 10am | Use the date and clock halves of `nextFreeSlotStart` (floating, never converted to another time zone). `{weekday}` = short weekday (`en-US`), `{time}` = `formatTime`. **If the slot is 7 or more days away**, use "Open {Mon d}, {time}" (e.g. "Open Dec 12, 10am"), because a bare weekday would point to the wrong week. If `nextFreeSlotStart` is null or in the past, show no line. |
| `open_slot` *(sr)* | Open for a playdate {spokenDate} at {time} | Open for a playdate Saturday, December 12 at 10am | Visually hidden twin of the short line. The short line is `aria-hidden`. Gives screen-reader users the full day name instead of "Sat". |
| `recent` | Recently updated their page | — | Accurate: `recent` means `families.updated_at` (a recent profile edit). Do **not** say "Active now", "New to fofafu" or "Online". If the Open Question changes "recently active" to mean the last post or message, this string needs a new review. |
| *(unknown / missing)* | — | — | Show no reason line. Don't show a generic filler line. |

Everything below `md` keeps today's strings. Per the dispatcher's 10:51 breakpoint ruling, the right rail appears only at `lg`+, so the "About this family" and "Families to say hi to" strings render only at `lg`+. The list and center strings render at `md`+.

**Addendum: strings requested by Accessibility (reqs 20–25)**

| key | string | notes |
|---|---|---|
| messages.bubble.sender.mine | You: | *(sr)* req 20. `sr-only` prefix inside each of your own bubbles, followed by a space before the body. Goes in the shared `MessageBubble`, so it also applies below `md`. |
| messages.bubble.sender.theirs | {familyName}: | *(sr)* req 20. Same name source as `messages.thread.landmark` (thread list, then `family/:id`, then `formatAuthor(null)`), so it reads "A former member:" when the name is missing. Never "undefined:". |
| messages.thread.scroll.label | Messages | *(sr)* req 22. `aria-label` on the MessageScroll `role="region"`. It sits inside the "Conversation with {familyName}" region, so it needs no family name. |
| messages.thread.announce.one | New message from {familyName} | *(sr)* req 23. Goes in the persistent `role="status"`. No full stop, no message body. |
| messages.thread.announce.many | {n} new messages from {familyName} | *(sr)* req 23. Use when n ≥ 2 inbound messages arrive in one refetch. Digits, e.g. "3 new messages from Kuratars". |
| messages.composer.sent | Message sent | *(sr)* req 24. Goes in the same `role="status"` after a successful send. "Message sent" rather than a bare "Sent", because a status heard on its own needs its subject. Errors keep the shipped `role="alert"` strings. |
| messages.composer.label | Message to {familyName} | *(sr)* req 25. Replaces the *(reuse)* "Message" label in `messages.composer.*` on the md+ pane, and below `md` too if the component is shared. Starts with "Message", so the test `getByRole('textbox', { name: /^Message/ })` holds. Chosen over the a11y draft's "Message {familyName}", which is already the accessible name of the "Families to say hi to" action links. Using the same name on a textbox would make it sound like a button. Same name source and fallback as above. |
| messages.thread.header.menu.* | — **NOT NEEDED** | Dispatcher ruling: the center header "⋯" is not built (this settles Accessibility req 28). No strings. The `ModerationMenu` on inbound bubbles keeps its shipped strings, unchanged. |

### Accessibility

#### Spec-stage audit (2026-11-27)

Audited against WCAG 2.2 AA. Inputs: the approved mock (colours sampled from the PNG pixels, not guessed), the acceptance criteria, `### Microcopy` as written at 10:45, [[standards/design-system]], and the shipped code this page grows out of (`Messages.tsx`, `MessageThread.tsx`, `MessageBubble.tsx`, `MessageComposer.tsx`, `Layout.tsx`, `useFocusMainOnRouteChange.ts`, `Search.tsx`, `PlaydateBadge.tsx`, `OpenPlaydatesRail.tsx`). `### Visual` landed while this audit was running. It has been read in full, and every requirement below is reconciled against its class strings. Nothing is built yet, so these are requirements for frontend-dev, not findings against a page. Where this section is stricter than Visual or Microcopy, this section wins (same rule as [[features/search-browse-directory]]).

**32 requirements: 24 BLOCKING (one of them, 28, applies only if the header "…" is built), 8 NON-BLOCKING.** BLOCKING means the page fails a WCAG 2.2 A or AA criterion if the requirement is not met. NON-BLOCKING items should still be built, but they do not hold the ship. Each requirement ends with a test that frontend-dev or qa-engineer can write.

**For ui-designer (Visual).** Visual already meets several of these. Requirement 1 is met by V-1, which I endorse: `brand.primary.pressed` text gives 4.86:1 on card and 4.71:1 on `surface.warm`, and is never used on `surface.subtle`. Requirement 8 is met by Visual's "not rendered" rules for loading, empty and error and its "no empty `<aside>`" rule. The MessageAction `min-h-11`, the underline-only hover and the `PlaydateBadge` reuse also pass. Six changes are still needed. None needs a new token:
- **Requirement 2:** the composer textarea needs `placeholder:text-ink-muted`.
- **Requirement 3:** `border-ink-muted/30` on both inputs is 1.61:1. Use `/70`.
- **Requirement 4:** the selected row shows its state by the `surface.subtle` fill alone.
- **Requirement 32:** ViewFamilyLink and NewMessageLink need `min-h-6`.
- **Requirement 7:** the left column is `<nav>`, not `<aside>`.
- **Requirement 21:** TimeDivider is `aria-hidden`. This answers N-5 (the sr-only `<time>` in each bubble is confirmed).

**For ux-writer (Microcopy):** new strings are needed for requirements 20 (sender prefix), 22 (the "Messages" scroll-region label), 23 (new-message announcement), 24 ("Sent") and 28 (only if the "…" is built), plus the composer label in 25 (recommended). Requirement 7 replaces `messages.about.landmark` ("Family details").

**For frontend-dev:** requirements 15 and 16 change `useFocusMainOnRouteChange`. Requirement 20 changes the shared `MessageBubble`. That fixes the thread page below `md` too, so the layout there stays the same, but screen readers will read one extra word per message.

##### Contrast

Computed by script with the WCAG relative-luminance formula. Translucent colours are flattened onto the surface under them first. The mock is drawn at 2× scale, so none of its coloured text is large enough for the 3:1 allowance (large means 24px, or 18.66px bold). Text needs 4.5:1. Non-text parts needed to find or operate a control, or to show its state, need 3:1 (1.4.11).

| Where | Foreground on background | Ratio | Needs | Verdict |
|---|---|---|---|---|
| Names, message text, selected-row text | `ink.lead` `#1F1B18` on `surface.card`; on `surface.subtle` `#F4ECDF` (selected row); on `surface.warm` | 17.10; 14.58; 16.58 | 4.5 | Pass, also AAA |
| Previews, timestamps, eyebrows, location, date separator | `ink.muted` `#5E534B` on card; on `surface.subtle` (selected row) | 7.46; 6.36 | 4.5 | Pass, also AAA |
| Sent bubble (mock), Send button, unread badge | white on `brand.primary.pressed` `#3F7E54` | 4.86 | 4.5 | Pass AA, fail AAA |
| Sent bubble (shipped `MessageBubble`) | `ink.lead` on `brand.primary/10` over card (`#EDF4EF`) | 15.30 | 4.5 | Pass, also AAA. Either treatment is fine |
| Request chip at rest; on hover | `#8A5A12` on `brand.warm/20` over card (`#FCF0DC`, mock samples `#FDF1DC`); on `brand.warm/30` | 5.25 (mock 5.29); 4.92 | 4.5 | Pass AA. Same pair as the shipped `PlaydateBadge` |
| "Message", "View family page →", "+ New message" as mocked | `brand.primary` `#4D9463` on card | 3.66 | 4.5 | **Fail AA.** Requirement 1 |
| The same links as Visual specifies (V-1); the mobile "← All messages" link | `brand.primary.pressed` on card; on `surface.warm` | 4.86; 4.71 | 4.5 | Pass AA |
| V-1 green text on a `surface.subtle` fill (Visual forbids this) | `#3F7E54` on `#F4ECDF` | 4.14 | 4.5 | **Fail AA** if it ever happens. Requirement 1 |
| Input borders as Visual specifies (non-text) | `ink.muted/30` (`#CFCBC9`) against card | 1.61 | 3 | **Fail AA.** Requirement 3 |
| Hairlines (`ink.muted/20`) | against card | 1.35 | none | Decorative dividers, exempt |
| Time divider | `ink.muted` on `surface.warm` | 7.24 | 4.5 | Pass, also AAA |
| Input placeholders as mocked; Tailwind default (shipped composer) | `#8C8078` on card; `#9CA3AF` on card | 3.84; 2.54 | 4.5 | **Fail AA.** Requirement 2 |
| Search and composer input borders as mocked (non-text) | `#E5DACB` against card; against page | 1.38; 1.34 | 3 | **Fail AA.** Requirement 3 |
| Shipped `SearchForm` border, the fix (non-text) | `ink.muted/70` (`#8E8781`) against card | 3.54 | 3 | Pass |
| Selected row fill as the only state cue (non-text) | `surface.subtle` against card | 1.17 | 3 | **Fail AA.** Requirement 4 |
| Avatar initial as mocked | `brand.primary.pressed` on `#E6F0E8` | 4.16 | 4.5 | Exempt as decoration (the initial is `aria-hidden` and the name sits next to it). Requirement 5 |
| Errors | `feedback.error` `#B83B3B` on card; on page | 5.63; 5.47 | 4.5 | Pass AA |
| Focus ring (non-text) | `brand.primary` on card; on page; on selected row | 3.66; 3.55; 3.12 | 3 | Pass. Thin margin on the selected row |
| Focus ring against a `brand.primary.pressed` fill (Send, sent bubble) | `#4D9463` against `#3F7E54` | 1.33 | n/a | Needs `ring-offset-2`, as the shipped Search button has. Requirement 19 |
| Navbar badge (shipped, unchanged) | white on `feedback.error` | 5.63 | 4.5 | Pass |

Not required to reach 3:1: the Request chip outline (1.41, the label identifies the pill), white cards on the cream page (1.03), the row hover fill, and skeleton bones (decorative). The "NEW" ribbons and dashed outlines in the mock are annotations, not UI. Do not build them.

##### Requirements

**Contrast**

1. **BLOCKING** (1.4.3). "Message", "View family page →", "+ New message" and the mobile back link must not use `brand.primary` as their text colour. **Met by Visual V-1** (`brand.primary.pressed`: 4.86:1 on card, 4.71:1 on `surface.warm`), on one condition: no `surface.subtle` fill ever goes under that text (4.14:1). `ink.lead` is the fallback if a fill is ever needed. Test: these four elements carry `text-brand-primary-pressed` and no plain `text-brand-primary`. No hover or focus class adds `bg-surface-subtle` to them.
2. **BLOCKING** (1.4.3). Both placeholders ("Search conversations…", "Write a message…") use `placeholder:text-ink-muted` (7.46:1), the same class `SearchForm` ships. This also fixes the composer below `md`, which uses the Tailwind default today (2.54:1). Test: both inputs carry `placeholder:text-ink-muted`.
3. **BLOCKING** (1.4.11). The search and composer input borders must reach 3:1 against the card. The mock's border (1.38:1) and Visual's `border-ink-muted/30` (1.61:1) both fail. Use `SearchForm`'s shipped `border-ink-muted/70` (3.54:1). `/60` is 2.85:1 and also fails. Test: both inputs carry a border class from this table, or one ui-designer has checked at 3:1 or more.
4. **BLOCKING** (1.4.11, 1.4.1). The selected conversation row needs a visible cue other than the `surface.subtle` fill (1.17:1). It must reach 3:1 against both the card and the fill. For example, a 3–4px leading bar in `brand.primary.pressed` (4.86:1 on card, 4.14:1 on the fill), or a weight or border change that meets the same ratio. ui-designer picks the cue. Test: the `aria-current` row carries the cue's class.
5. NON-BLOCKING. Avatar initials: prefer `ink.lead` on the tint (14.50:1), as [[features/search-browse-directory]] did. Exempt today only because the initial is `aria-hidden` and the name sits next to it.

**Structure and landmarks**

6. **BLOCKING** (1.3.1, 2.4.6). Exactly one `<h1>` ("Messages", may be `sr-only` at `md`+, per Microcopy). These eyebrows are real `<h2>` elements, not styled paragraphs: "Conversations"; the center's partner name (or the empty-state heading when nothing is selected); "About this family"; "Families to say hi to". "Open playdates" is an `<h3>`. Test: one level-1 heading; `getByRole('heading', { level: 2, name: 'Conversations' })` and the same for each of the others.
7. **BLOCKING** (1.3.1; axe `landmark-unique`). Landmarks, all with unique names:
   - The left column is `<nav aria-labelledby={conversationsHeadingId}>`, not Visual's `<aside>`. This list is the page's main way to move between conversations, and its rows are links that change the URL. A `nav` landmark says that; "complementary" does not.
   - The center column is `<section aria-label="Conversation with {familyName}">` (Microcopy `messages.thread.landmark`). With nothing selected, it is labelled by its empty-state `<h2>`.
   - In the right column, **each card is its own `<aside aria-labelledby={cardHeadingId}>`**. This matches Visual N-5's "two `<aside>`s with distinct labels". The column itself is a plain `<div className="hidden md:block">`, not a landmark. That replaces the single wrapping `<aside>` in Visual's anatomy.

   This also replaces Microcopy's `messages.about.landmark` wrapper ("Family details"). With nothing selected, a wrapper with that name would contain only "Families to say hi to", which is wrong. With neither card rendered, it would be an empty landmark. Test: `getByRole('navigation', { name: 'Conversations' })`, `getByRole('region', { name: /^Conversation with/ })`, `getByRole('complementary', { name: 'About this family' })`.
8. **BLOCKING** (acceptance criterion; 1.3.1, 2.4.6). "Families to say hi to" is not rendered at all when no family qualifies. That means no `<aside>`, no heading, no `sr-only` text and no live region. It is also not rendered while loading or on error (this agrees with Microcopy's recommendation), so a landmark never appears and then disappears. Likewise, "About this family" is not rendered when no conversation is selected. Test: with an empty suggestions response, `queryByRole('complementary', { name: 'Families to say hi to' })` and `queryByText('Families to say hi to')` are both null, and the same holds while the request is pending.
9. **BLOCKING** (1.3.2, 2.4.3). DOM order matches visual order: left, then center, then right. Inside the center: header, messages, blocked banner, composer. **Do not use `flex-col-reverse` or CSS `order` to keep the message list pinned to the bottom.** Doing so makes screen readers and Tab read the newest message first. Pin to the bottom by scrolling the container instead. Test: `compareDocumentPosition` order of the three landmarks; no `flex-col-reverse` or `order-` class in the center column.
10. **BLOCKING** (acceptance criterion: below `md` unchanged). Anything hidden below `md` uses `hidden md:block` (`display: none`), never `sr-only`, `opacity-0`, `invisible` or an off-screen transform. Below `md`, the accessibility tree of `/messages` and `/messages/:userId` must match today's two pages, including "← All messages", and the existing `Messages.test.tsx`, `MessageThread.test.tsx` and `a11y.test.tsx` cases must still pass. Test: the existing suites stay green; at a mocked narrow viewport, `queryByRole('complementary')` is null.

**Conversation list**

11. **BLOCKING** (1.3.1, 4.1.2). The selected row's link carries `aria-current="page"`. No other row carries it, and no row carries it at `/messages`. Test: at `/messages/u1`, exactly one link has `aria-current="page"` and its name starts with u1's family name. At `/messages`, there are none.
12. **BLOCKING** (1.3.1). The unread badge digit is `aria-hidden`, and the row link contains the `sr-only` "{count} unread" (Microcopy `messages.list.row.unread`). The link text order is name, preview, unread, so a screen-reader list of links starts each entry with the family name. Test: `getByRole('link', { name: /^Kuratars.*3 unread$/ })`.
13. **BLOCKING** (1.3.1, 3.3.2, 4.1.3). The filter is an `<input type="search">` with a `<label>` ("Search conversations", may be `sr-only`). The results-count status (`role="status"`, Microcopy `messages.list.search.resultsCount`) is mounted from first render and kept empty while the input is empty. Don't render it conditionally, or screen readers won't announce it. Debounce updates (about 500ms) so it does not speak on every keystroke. The "No conversations match…" text must reach screen readers through the same status. Test: `getByRole('searchbox', { name: 'Search conversations' })`; typing a query that matches nothing puts the no-match text in `getByRole('status')`.
14. NON-BLOCKING (2.4.3). Selecting a conversation must not remount the list. Mount both `/messages` and `/messages/:userId` on the same page component at `md`+, so the filter text, the list's scroll position and the keyboard user's place survive the selection. Test: type in the filter, click a row, and the filter value is unchanged.

**Focus management**

15. **BLOCKING** (2.4.3). This governs focus when the URL moves between `/messages` and `/messages/:userId` at `md`+, however that happens: clicking a row, Enter on a row, a "Message" action under "Families to say hi to", programmatic `navigate()`, or browser back and forward. Focus does **not** go to `<main>`, because that would throw keyboard users back to the top of the list. It goes to the center column container. Rules:
   - The container has `tabIndex={-1}` and `focus:outline-none` (the same precedent as `<main>`). Its accessible name from requirement 7 is what gets announced, for example "Conversation with Kuratars, region". The next Tab reaches the first control in the conversation header.
   - Initial page load and deep links: no focus move. This is the existing rule from [[features/focus-reset-on-route-change]].
   - Below `md`, and when leaving the `/messages*` routes: the existing focus-to-`<main>` reset is unchanged.

   Implementation constraint: React runs child effects before parent effects, so a focus call in the page runs first and Layout's hook would then steal focus back to `<main>`. `useFocusMainOnRouteChange` therefore needs a skip rule. Skip when both the previous and next pathnames match `^/messages(/[^/]+)?$` and `matchMedia('(min-width: 768px)')` matches. The page then focuses the center itself, keyed on `userId`, skipping first mount. Don't use `navigate` state as the only signal: entries opened by deep link have no state when reached by back and forward. Tests, each asserting the final `document.activeElement` after effects settle: (a) clicking row u2 from `/messages/u1` focuses the center region named "Conversation with {u2}", not `#main`; (b) `navigate(-1)` back to `/messages/u1` focuses the region for u1; (c) back to `/messages` focuses the center region labelled by the empty-state heading; (d) from `/messages/u1` to `/` focuses `#main`; (e) a deep-link load of `/messages/u1` leaves focus on `body`; (f) at a narrow viewport, `/messages` to `/messages/u1` focuses `#main`.
16. **BLOCKING** (2.4.3). The center focus target exists and keeps its name in every state: loading, error, empty thread, nothing selected, and blocked partner. The center container renders in every state, even while Visual's header bones show. Its `aria-label` takes the name from the thread list (already cached) when there is one, then from the `family/:id` result (needed for a new conversation opened from "Families to say hi to"), then from `formatAuthor(null)`. It is never empty and never "Conversation with undefined". Focus never falls to `<body>` because the element it was on was removed, for example a suggestion row that drops out once a thread exists. If that happens, move focus to that card's heading container or to the center. Test: with the thread query pending, the focused element after selection is the named region.
17. NON-BLOCKING. Activating the row that is already selected (same pathname, so no route change) also moves focus to the center, so the behaviour is the same every time.
18. **BLOCKING** (2.1.1, 2.1.2). No keyboard traps. Every control is a native `<a>`, `<button>`, `<input>` or `<textarea>`. Menus (the header "…" and `ModerationMenu` on inbound bubbles) close on Escape and return focus to their trigger. NON-BLOCKING: do not autofocus the composer when a conversation is selected. It skips the history for screen-reader users, and focus is already in the right pane. Test: Escape on an open header menu closes it and `activeElement` is its trigger.
19. **BLOCKING** (2.4.7, 2.4.11). Every interactive element shows a `focus-visible` ring in `brand.primary` (contrast in the table above). Use `ring-offset-2` on `brand.primary.pressed` fills (Send). The grid carries Search's `[&_:is(a,button,input,textarea)]:scroll-my-20` (add `textarea` to Search's list) so nothing focused lands under the sticky navbar. If the center has a sticky header or composer inside its own scroll container, give that container a `scroll-padding` at least as tall as the sticky parts, so a focused bubble's menu is never hidden under them. Test: the grid has the `scroll-my-20` variant; Send has `focus-visible:ring-offset-2`.

**Conversation pane**

20. **BLOCKING** (1.3.1, 1.4.1). Each message states its sender in text, not only through left or right alignment and colour. Today's `MessageBubble` fails this. Add an `sr-only` prefix: "You:" for your own messages, "{familyName}:" for theirs (ux-writer to confirm the wording). Fix it in the shared `MessageBubble` so the thread page below `md` gets it too. Test: `getAllByRole('listitem')[i]` has text starting with "You:" or the partner's name.
21. **BLOCKING** (1.3.1). The history is an `<ol>` with one `<li>` per message, in time order. **The history must not have `role="log"` (which turns on `aria-live="polite"` automatically) or any `aria-live`.** Otherwise switching threads or refetching reads out the whole conversation. This answers Visual N-5: each bubble keeps its own `sr-only` `<time dateTime>`, and the visual TimeDivider is `aria-hidden="true"`, so screen readers don't hear the time twice. Render the divider inside the `<li>` of the message that follows it, so the list's item count equals the message count. Test: `within(centerRegion).getAllByRole('list')` includes the history `<ol>`; no ancestor of the history has `role="log"` or `aria-live`.
22. **BLOCKING** (2.1.1, 1.4.4, 1.4.10). Visual's MessageScroll and the list's rows area are internal scroll containers, so both must be keyboard-scrollable. MessageScroll gets `tabIndex={0}`, `role="region"` and `aria-label` "Messages" (ux-writer string), because a thread of only your own messages has nothing focusable in it (axe `scrollable-region-focusable`). The list's rows area always holds links, so it passes without extra attributes. Visual's `overflow-hidden` on the pane card is acceptable only because MessageScroll scrolls. No text container may clip. With a larger browser font size the composer must still be reachable; Visual's `md:min-h-[32rem]` plus normal page scroll covers that. Test: axe has no `scrollable-region-focusable` violation for a thread containing only `mine` messages.
23. NON-BLOCKING (new-message announcement policy; not a 4.1.3 status message, but a noisy region would make the page unusable with a screen reader):
   - Use one persistent `sr-only` `role="status"` element. Mount it from first render, outside any `aria-busy` wrapper.
   - Announce only when inbound messages are appended to the **open** thread after it has loaded. Group each refetch into one announcement: "New message from {familyName}" or "{n} new messages from {familyName}" (ux-writer to add the strings).
   - Never announce on first load, on a thread switch, for your own sends, for preview or unread changes in the list, or for other threads (the navbar badge covers those). Never read message bodies.
   - Test: seed a thread, refetch with one more inbound message, and the status text is the announcement. Switching threads leaves the status empty.
24. NON-BLOCKING. After a successful send the textarea clears with no other cue. Put a short "Sent" in the same status region (ux-writer string). Errors keep the shipped `role="alert"`.
25. **BLOCKING** (1.3.1, 3.3.1, 4.1.2). The composer:
   - Keeps a real `<label>` (`sr-only` is fine). Get the id from `useId()` instead of the hard-coded `message-content`.
   - Links the field error to the textarea with `aria-describedby` and sets `aria-invalid="true"` while it shows. Today the error is not linked to the field.

   NON-BLOCKING:
   - Name the recipient in the label ("Message {familyName}") so it is clear which family you are replying to when the pane changes in place. This differs from Microcopy's *(reuse)* "Message".
   - If Enter sends, Shift+Enter must add a new line, and Enter must not send while an IME composition is in progress (`event.nativeEvent.isComposing`).

   Test: `getByRole('textbox', { name: /^Message/ })`; submitting empty sets `aria-invalid` and `toHaveAccessibleDescription('Type a message.')`.

**Right rail and actions**

26. **BLOCKING** (2.5.3, 1.1.1). Each Request chip reuses `PlaydateBadge` with `to`. Its accessible name is Microcopy's `messages.about.slots.request.a11y`, which starts with the visible word "Request", and the 🗓 glyph stays `aria-hidden`. Slots go in a `<ul>`, each time in `<time dateTime>`. Test: `getByRole('link', { name: /^Request a playdate with Kuratars on Saturday, August 22 at/ })`.
27. **BLOCKING** (2.5.3). The accessible names "Message {familyName}" and "View family page for {familyName}" both start with their visible text, as Microcopy specifies. The → arrow is `aria-hidden`. Keep that order: names like "Say hi to {familyName}" or "Open the {familyName} page" would fail. Test: `getByRole('link', { name: 'Message Nguyen Family' })`.
28. **BLOCKING if built** (4.1.2, 2.4.6). Visual N-4 leaves out the center header "…". The dispatcher's 10:48 log line says the header "…" keeps the existing moderation menu. Design-lead needs to settle which one holds. If it is built:
   - It needs a name, `aria-haspopup`, `aria-expanded`, and a 44×44 size (`size.hitTarget.min`). `ModerationMenu`'s trigger already has all of these.
   - Its name must differ from the "More actions" kebabs on the inbound bubbles in the same pane. Otherwise a screen-reader user hears several identical "More actions" buttons and can't tell the conversation-level one apart. Use "More actions for {familyName}" (ux-writer string).

   Test: `getByRole('button', { name: /^More actions for Kuratars/ })` has `aria-expanded="false"`.
29. NON-BLOCKING. The "+" in "+ New message" is `aria-hidden`, so the name is "New message" (Microcopy says the same). Avatars stay `alt=""` or `aria-hidden`, as the shipped `Avatar` does.

**Loading, motion, target size**

30. NON-BLOCKING (the project's skeleton pattern, from `OpenPlaydatesRail`). Each column that loads wraps its rows in `aria-busy={loading}`. Skeleton bones are `aria-hidden`. An `sr-only` loading line (Microcopy `*.loading`) sits inside each column. Put `aria-busy` where Visual puts it: the list `<ul>`, MessageScroll, and the About card body. Never put it on `<main>`, on the center focus target, or on any ancestor of the requirement 23 status region. Test: while pending, the list wrapper has `aria-busy="true"` and the "Loading conversations…" text is present.
31. NON-BLOCKING (2.3.3 is AAA; project convention). Bones use `motion-reduce:animate-none`. Scrolling to the newest message uses `behavior: 'auto'` when `usePrefersReducedMotion()` is true, never `smooth`. Any pane-switch transition is turned off under reduced motion. Test: bones carry `motion-reduce:animate-none`.
32. **BLOCKING** (2.5.8). Every target is at least 24×24 CSS px.
   - Request chips: reusing `PlaydateBadge` unchanged (Visual) passes. Its `after:` hit area is about 45px tall. At Visual's slot-row pitch of about 36px, neighbouring hit areas overlap by a few px, which still leaves each chip well over 24px of target it owns. Don't shrink the slot rows below `py-2`.
   - ViewFamilyLink and NewMessageLink are `text-sm` blocks, about 20px tall. Add `min-h-6`, as Search's rail footer link does. Visual doesn't have this yet.
   - MessageAction (`min-h-11`), Send (`min-h-11`), the textarea (`min-h-11`) and conversation rows (about 56px, full width) pass as Visual specifies.
   - A clear (×) button in the filter, if added, is icon-only, so it gets `size.hitTarget.min` (44px). Test: class assertions on each of the above, as in [[features/search-browse-directory]].

#### Build-stage verification (2026-11-27)

Checked against commits `d0fa07f` and `e7938ab` (frontend), the 10:51 dispatcher rulings (no header ⋯; md = list + pane, lg adds the right column), and `after.png` / `after-mobile.png`. Paths below are relative to `frontend/src/`.

**Result: 23 of 23 applicable BLOCKING requirements pass, 0 fail.** Requirement 28 does not apply because the header ⋯ was not built (ruling 1). Requirement 15 passes; its test (d) is carved out below because the bug behind it predates this feature. Six new NON-BLOCKING findings are listed at the end.

**axe-core.**
- `npx vitest run src/tests/a11y.test.tsx src/pages/Messages.test.tsx src/features/messages`: 6 files, 84 tests, all pass, including the Messages list and MessageThread axe cases.
- The committed sweep only covers the layout below md, with no data. `tests/setup.ts` stubs `matchMedia` as always false, so the three-column layout never runs under axe in CI (finding N-B5).
- To cover it, I ran a temporary axe suite (deleted afterwards, nothing committed). It used the real route shape, populated data and `color-contrast` off, as the sweep does. **0 violations in every state:**
  - lg `/messages` with nothing selected
  - lg `/messages/u1` with the About card, slots and suggestions
  - lg, a thread containing only my own messages
  - lg, blocked partner
  - md `/messages/u1`
  - below md, the list
  - below md, a thread
- The only "incomplete" result is `aria-valid-attr-value` on the shipped `ModerationMenu` trigger: `aria-controls` points at a menu that isn't in the DOM while it is closed. That component predates this feature (N-B3).
- jsdom does no layout, so axe can't really test `scrollable-region-focusable`. Requirement 22 passes on code inspection instead.

**Contrast.** Checked by class against the spec-stage token ratios. The screenshot was not pixel-sampled because no imaging library is installed. `after.png` matches what the classes say. The new colour pairs are white on `brand.primary.pressed` for the sent bubble and the unread badge (4.86, pass) and the `brand.primary.pressed` selected-row bar (4.86 against the card, 4.14 against the fill, pass for non-text). The mobile "← All messages" link changes from `text-brand-primary` (3.66, which failed on master) to pressed (4.71), so it now passes.

| # | Verdict | Evidence |
|---|---|---|
| 1 | PASS | `text-brand-primary-pressed` on "Message" (`SuggestedFamiliesCard.tsx:93`), "View family page" (`AboutFamilyCard.tsx:20,136`), "+ New message" (`ConversationList.tsx:13,169`) and "← All messages" (`ConversationPane.tsx:141`). None of them gets a `bg-surface-subtle` fill. |
| 2 | PASS | `placeholder:text-ink-muted` on both fields (`ConversationList.tsx:140`, `MessageComposer.tsx:73`). Test: `should_use_a_readable_placeholder_and_a_visible_field_border`. |
| 3 | PASS | `border-ink-muted/70` (3.54) on both fields, at the same lines. Same test. |
| 4 | PASS | Selected row has `border-l-4 border-brand-primary-pressed`, and other rows get a transparent 4px border (`ConversationList.tsx:72-74`). Visible in `after.png`. |
| 6 | PASS | One h1, "Messages" (`Messages.tsx:34,54`). The h2s, in order, are Conversations, {partner}, About this family, Families to say hi to; the h3 is "Open playdates". The empty state's h2 is "Pick a conversation" or "Start your first conversation". Confirmed in my temporary run. |
| 7 | PASS | `<nav aria-labelledby>` (`ConversationList.tsx:128`). Centre `<section aria-label="Conversation with …">` (`ConversationPane.tsx:145`), or labelled by its h2 when nothing is selected (`:35`). Each card is its own `<aside aria-labelledby>` (`AboutFamilyCard.tsx:160`, `SuggestedFamiliesCard.tsx:70`). The right column is a plain `<div>` (`Messages.tsx:59`). |
| 8 | PASS | `SuggestedFamiliesCard.tsx:66` returns null unless the request succeeded with at least one row. Tests: `should_render_nothing_while_the_request_is_pending` / `…_when_the_request_fails` / `…_when_no_family_qualifies` and `should_render_no_right_column_landmark_with_nothing_selected_and_no_suggestions`. The About card isn't mounted without a `userId` (`Messages.tsx:60`). |
| 9 | PASS | `should_lay_out_conversations_then_the_conversation_then_the_family_card`. My temporary run confirmed the order nav → section → About → Suggestions with `compareDocumentPosition`, and found no `flex-col-reverse` or `order-` classes. The list is pinned to the newest message by setting `scrollTop` (`useConversationPane.ts:64-71`). |
| 10 | PASS (WCAG substance), with deviations noted | Below md, the rails are never mounted (`Messages.tsx:29-49`, `useMediaQuery`). That is stronger than `hidden md:block`, and there is no `sr-only`, opacity or transform hiding. The `below md` tests and both a11y sweep cases pass. Below md, the tree now differs from master on purpose: the h1 changes from "Conversation" to an sr-only "Messages" plus an h2 with the partner name (frontend Deviation 5), and there are sender prefixes, a "Messages" region and a "Message to {name}" label. The list's empty text changes from "No messages yet." to "No conversations yet." None of this fails WCAG, and every change is a gain or neutral. Design-lead needs to accept Deviation 5, and e2e-test-writer owns `e2e/messages-pages.spec.ts`. |
| 11 | PASS | `ConversationList.tsx:70`. Tests: `should_mark_only_the_selected_row_as_the_current_page` and `should_mark_no_row_as_current_with_nothing_selected`. |
| 12 | PASS | The badge is `aria-hidden` (`:94`) and the sr-only "{n} unread" comes last (`:101`). Test: `should_read_the_unread_count_at_the_end_of_the_row_link`. `/^Kuratars.*3 unread$/` also matched in my temporary run. |
| 13 | PASS | `type="search"` with a label (`:133-141`). `role="status"` is mounted from the first render (`:142`). The status text settles after 500ms (`useSettledValue`), and the no-match line goes through it (`filterResultLine`). Test: `should_filter_conversations_by_name_and_announce_the_result`. |
| 15 | PASS ((d) carved out, see below) | The skip rule is at `hooks/useFocusMainOnRouteChange.ts:14-16,42`. The centre takes focus on a change and not on the first mount (`useConversationPane.ts:46-57`), and has `tabIndex=-1` plus `focus:outline-none`. Tests: (a) `should_focus_the_new_conversation_when_a_row_is_clicked`; (b)+(c) `should_focus_the_conversation_again_on_back_and_the_empty_state_at_the_list`; (e) `should_leave_focus_alone_on_a_deep_link`; (f) `should_focus_main_when_moving_from_the_list_to_a_thread`; plus `should_focus_the_conversation_opened_from_a_suggestion`. In my temporary run, Tab from the focused centre went header link → "Messages" region → "More actions" → textarea → Send → the Request chips, as specified. |
| 16 | PASS (see N-B1) | The section renders in every state. The name comes from the thread list, then `family/:id`, then the messages, then `formatAuthor` (`useConversationPane.ts:112-114`). Header bones are `aria-hidden` inside the section. Test: `should_focus_the_conversation_while_its_messages_are_still_loading`. No focused element gets removed: a suggestion row only drops out after a send, and focus is in the composer by then. |
| 18 | PASS | Every control is native. In my temporary run, Escape on the bubble "More actions" menu returned focus to its trigger with `aria-expanded="false"`. Nothing sets `autoFocus` in the messages feature (NON-BLOCKING part met). The header ⋯ test doesn't apply (not built). |
| 19 | PASS | `focus-visible:ring-2 ring-brand-primary` on rows (inset), the filter, text links, the header link, the scroll region (inset), the textarea and Message. Send and "Find a family" have `ring-offset-2` (test `should_give_send_a_44px_target_and_an_offset_focus_ring`). The grid has `scroll-my-20`, `textarea` included (`Messages.tsx:15`). Nothing inside the centre's scroll container is sticky. |
| 20 | PASS | `MessageBubble.tsx:20,32`. Tests: `should_prefix_my_own_message_with_a_visually_hidden_you` and `should_prefix_a_received_message_with_the_given_sender_name`. The page test checks "Kuratars: Hi there" and "You: Hello back". |
| 21 | PASS | `<ol>` with one `<li>` per message. The divider is `aria-hidden` inside the next message's `<li>`, and each bubble keeps an sr-only `<time>` (`ConversationPane.tsx:57-70`, `MessageBubble.tsx:35-43`). Test `should_list_messages_in_order_with_spoken_senders_and_no_live_region_on_the_history` checks 3 items for 3 messages, with no `role="log"` and no `aria-live` on any ancestor. |
| 22 | PASS | `role="region" aria-label="Messages" tabIndex=0` at md+ (`ConversationPane.tsx:147-153`). Below md there's no inner scroll, so no tab stop is needed. axe is clean for a thread with only my own messages. |
| 25 | PASS | `useId` label and error ids, `aria-invalid` and `aria-describedby` (`MessageComposer.tsx:27-28,60-70`). Tests: `should_link_the_empty_message_error_to_the_field` and `should_name_the_composer_after_the_partner`. The recipient label is met (NON-BLOCKING). The IME clause doesn't apply because Enter-to-send wasn't added. |
| 26 | PASS | `PlaydateBadge` with `to` and an `accessibleLabel` that starts "Request a playdate with …". The glyph is `aria-hidden` (`PlaydateBadge.tsx:25`). Slots are in a `<ul>` with `<time dateTime>` (`AboutFamilyCard.tsx:99-114`). Test: `should_list_up_to_three_upcoming_free_slots_soonest_first_with_request_links`. |
| 27 | PASS | "Message {name}" (`SuggestedFamiliesCard.tsx:92`) and "View family page for {name}" with the → `aria-hidden` (`AboutFamilyCard.tsx:136-137`). Tests: `should_offer_one_message_link_per_row_to_the_owner_thread` and `should_link_to_the_family_page_with_a_label_that_starts_with_the_visible_text`. |
| 28 | N/A | Header ⋯ not built (ruling 1). |
| 32 | PASS | `min-h-6` on "+ New message", "View family page" and "Try again". `min-h-11` on Message, Send and the textarea. Rows are at least 56px. Slot rows keep `py-2`. |

**NON-BLOCKING requirements.**
- 14: PASS (`should_keep_the_filter_text_when_a_conversation_is_selected`).
- 17: not built, as frontend-dev reported. Still NON-BLOCKING.
- 23: PASS (`should_announce_new_inbound_messages_in_the_open_thread_only`), see N-B2.
- 24: PASS (`should_say_message_sent_after_a_send`), see N-B2.
- 29: PASS.
- 30: PASS. `aria-busy` is on the list wrapper, the scroll region, the About body and the slots, and never on `<main>`, the centre, or anything containing a status region.
- 31: PASS. Bones have `motion-reduce:animate-none`, and the scroll pin sets `scrollTop` directly instead of scrolling smoothly.
- 5: not met. The shared `Avatar` still draws the initial in `text-brand-primary` on its tint (`components/Avatar/Avatar.tsx:36`). It is exempt because it's `aria-hidden`, and the component is shared and unchanged here.

**Ruling on requirement 15 (d): the bug predates this feature, it is not a regression, and it does not block this feature.**
- On `master`, `useFocusMainOnRouteChange` is the same apart from the new skip rule. Every page renders its own `<Layout>` (for example `pages/Home.tsx`), so any move between pages remounts Layout, and the `isInitialRender` ref then skips the focus move.
- My temporary run had two distinct stub pages that each render `<Layout>`, with no messages code involved. Navigating `/` → `/feed` left focus on `body`, and `/messages/u1` → `/` did the same.
- `useFocusMainOnRouteChange.test.tsx` only navigates inside one persistent Layout, so it never catches this.
- On master, `/messages/u1` was a different component (`MessageThreadPage`), so leaving it also remounted Layout. Requirement 15 says the reset when leaving `/messages*` stays "unchanged", and it is unchanged.
- Below md, this feature actually fixes one case: `/messages` → `/messages/u1` now shares one page instance, so focus goes to `#main`. On master it stayed wherever the click left it.
- It is still a 2.4.3 gap across the whole site and needs its own feature file, for example `fix/route-focus-persistent-layout`: call the hook once from a route layout that stays mounted. The messages skip is pathname-based, so it keeps working after that move.

**New findings (all NON-BLOCKING)**
- **N-B1: wrong name announced on arrival for a new conversation.**
  - What happens: when a conversation has no thread yet (opened from "Families to say hi to"), the centre takes focus before `family/:id` has loaded. Screen readers announce "Conversation with A former member", and the composer is labelled "Message to A former member" until the family loads. My temporary run, with the family response delayed, showed that name at the moment focus landed. The name corrects itself later, but focus has already been announced.
  - Cause: the spec, not the build. Requirement 16 put `formatAuthor(null)` last in the fallback chain, but that string means "deleted account".
  - Fix (frontend-dev, small): while `!partnerKnown`, label the region "Conversation" or "Loading conversation…", and use the plain "Message" label. Or seed `familyKeys.byId(ownerId)` from the suggestion row before navigating. Keep "A former member" for a confirmed null name or a 404.
  - The existing test `should_focus_the_conversation_opened_from_a_suggestion` hides this because `findByRole` waits until the name is final.
  - Requirement 16 is amended to match: the `formatAuthor(null)` fallback applies only once nothing else can supply a name.
- **N-B2: repeated status messages aren't re-announced.**
  - `useConversationStatus` sets the same string again. Two single inbound messages arriving in separate refetches both give "New message from {name}", and two sends in a row both give "Message sent". The DOM text doesn't change, so screen readers stay silent the second time.
  - Fix: clear the status before setting it, or key the text node per event.
- **N-B3: `ModerationMenu` `aria-controls` while closed (shared component, predates this feature).** The trigger's `aria-controls` points at a menu id that isn't in the DOM while the menu is closed, which is why axe reports `aria-valid-attr-value` as incomplete. Set `aria-controls` only while the menu is expanded.
- **N-B4: long names cut off in the About card (for ui-designer).** The family name in About this family's Identity row still uses `truncate` (`AboutFamilyCard.tsx:40`) in the 240px column. The 11:17 rail-wrap follow-up gave the other two rails `line-clamp-2`; this one wasn't changed. The full name stays in the accessibility tree.
- **N-B5: CI axe sweep doesn't cover md/lg (for qa-engineer).** `tests/a11y.test.tsx` renders `/messages` below md only, with no data. Add md and lg cases with threads, a selected thread, the About card with slots, and suggestions (mock `matchMedia` as `Messages.test.tsx` does). Otherwise the three-column page has no axe coverage in CI.
- **N-B6: mobile links rely on the browser's default focus outline.** "← All messages" (`ConversationPane.tsx:141`) and "Back home" (`Messages.tsx:43`) have no `focus-visible` ring class, so they show the browser's default outline. That still passes 2.4.7, and both pass 2.5.8 through its spacing exception, but they don't match the project's focus ring.

*Design-lead, 2026-12-01: N-B1 and N-B4 were fixed in the 2026-12-01 follow-up (checked in code at `7f60fe5`: `ConversationPane.tsx:145`, `AboutFamilyCard.tsx:50`). N-B5 is engineering's. Deviation 5 (req 10) is accepted. N-B2, N-B3 and N-B6 are listed as follow-ups in `### Visual` → Design-lead sign-off.*

## Marketing — Spec

### Launch copy
*(filled by content-writer)*

### SEO
*(filled by seo-specialist)*

### Growth
*(filled by growth-analyst)*

## Delivery

- 2026-12-15: #93 (backend) and #94 (bubble, composer, rail cards) had merged, but the page layer (PR B) was never opened although the status read `review`. Ported to current `master` on `feat/messages-two-pane-page`.
- Verified on that branch: vitest 545/545, typecheck and build clean, `messages-pages.spec.ts` 12/12.
- Not green: feed, skeleton, community rail, composer and profile specs fail the same way on `master` (most have no network mocks and expect seeded Supabase data). `community-search` checkbox specs are flaky on `master` too. `header-nav-redesign`, `moderation-report-block` and `playdates` were not run (they need real Supabase credentials).
