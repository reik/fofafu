import { createHash } from 'node:crypto';
import { HERNANDEZ_POSTS, NEIGHBOR_POSTS, type FamilyKey, type PostEntry } from './activity-posts.js';
import { CHATS, REQUESTS, SLOTS, type Chat } from './activity-social.js';

export interface Actor {
  key: FamilyKey;
  userId: string;
  familyId: string;
}

type Lookup = (key: FamilyKey) => Actor;

const FAMILY_KEYS: readonly FamilyKey[] = ['hernandez', 'anderson', 'brooks', 'chen', 'davis'];
const REACTIONS = ['like', 'love', 'hug', 'celebrate', 'support'] as const;
const PHOTO_DATES = new Set(['10-04', '10-16', '10-24', '10-31', '11-28', '11-29', '12-02']);
/** Messages to Hernandez on or after this day stay unread. */
const UNREAD_FROM = '12-03';

/** Deterministic UUID, so re-runs skip existing rows and removal is exact. */
function rowId(table: string, index: number): string {
  const h = createHash('sha256').update(`fofafu-backfill-2026q4:${table}:${index}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Daytime-in-the-US timestamp on a 2026 MM-DD, varied by seed. */
function at(date: string, seed: number, plusMinutes = 0): string {
  const base = Date.parse(`2026-${date}T14:00:00.000Z`);
  const spread = (seed * 97) % 360;
  return new Date(base + (spread + plusMinutes) * 60_000).toISOString();
}

function authoredPosts(): { author: FamilyKey; entry: PostEntry; photo: boolean }[] {
  return [
    ...HERNANDEZ_POSTS.map((entry) => ({ author: 'hernandez' as const, entry, photo: PHOTO_DATES.has(entry[0]) })),
    ...NEIGHBOR_POSTS.map(([author, entry]) => ({ author, entry, photo: false })),
  ];
}

function buildAnnouncements(who: Lookup) {
  return authoredPosts().map(({ author, entry: [date, content], photo }, i) => {
    const id = rowId('announcements', i);
    const created_at = at(date, i);
    return {
      id, user_id: who(author).userId, content,
      media_url: photo ? `https://picsum.photos/seed/${id}/800/600` : null,
      media_type: photo ? 'image' : null,
      created_at, updated_at: created_at,
    };
  });
}

function buildComments(who: Lookup) {
  let n = 0;
  return authoredPosts().flatMap(({ entry: [date, , replies] }, i) =>
    replies.map(([commenter, content], r) => {
      const created_at = at(date, i, 25 + r * 40);
      return {
        id: rowId('comments', n++), announcement_id: rowId('announcements', i),
        user_id: who(commenter).userId, content, created_at, updated_at: created_at,
      };
    }));
}

/** Two reactions on each Hernandez post; one on 22 of the 36 neighbour posts. */
function reactorsFor(author: FamilyKey, index: number): FamilyKey[] {
  const others = FAMILY_KEYS.filter((k) => k !== author);
  const pick = (offset: number) => others[(index + offset) % others.length]!;
  if (author === 'hernandez') return [pick(0), pick(1)];
  const n = index - HERNANDEZ_POSTS.length;
  if ((n * 22) % NEIGHBOR_POSTS.length >= 22) return [];
  return [n % 3 === 0 ? pick(1) : 'hernandez'];
}

function buildReactions(who: Lookup) {
  let n = 0;
  return authoredPosts().flatMap(({ author, entry: [date] }, i) =>
    reactorsFor(author, i).map((reactor, r) => ({
      id: rowId('reactions', n), announcement_id: rowId('announcements', i),
      user_id: who(reactor).userId, type: REACTIONS[n++ % REACTIONS.length]!,
      created_at: at(date, i, 10 + r * 15),
    })));
}

function chatRows({ between: [a, b], date, lines }: Chat, chat: number, who: Lookup) {
  return lines.map((content, line) => {
    const [from, to] = line % 2 === 0 ? [a, b] : [b, a];
    return {
      id: rowId('messages', chat * 100 + line),
      sender_id: who(from).userId, receiver_id: who(to).userId, content,
      read: !(to === 'hernandez' && date >= UNREAD_FROM),
      created_at: at(date, chat, line * 7),
    };
  });
}

function buildSlots(who: Lookup) {
  return SLOTS.map(([owner, date, start_time, end_time, note, postedOn], i) => {
    const created_at = at(postedOn, i);
    return {
      id: rowId('availability_slots', i), family_id: who(owner).familyId,
      date: `2026-${date}`, start_time, end_time, status: 'free', note,
      created_at, updated_at: created_at,
    };
  });
}

function buildRequests(who: Lookup) {
  return REQUESTS.map(([requester, slot, status, message, sentOn], i) => {
    const created_at = at(sentOn, i, 120);
    return {
      id: rowId('playdate_requests', i), slot_id: rowId('availability_slots', slot),
      requester_family_id: who(requester).familyId, owner_family_id: who(SLOTS[slot]![0]).familyId,
      message, status, created_at, updated_at: created_at,
    };
  });
}

/** Keys are table names, listed in foreign-key-safe insert order. */
export function buildActivityPlan(actors: readonly Actor[]) {
  const who: Lookup = (key) => {
    const found = actors.find((a) => a.key === key);
    if (!found) throw new Error(`No actor for family "${key}"`);
    return found;
  };
  return {
    announcements: buildAnnouncements(who),
    comments: buildComments(who),
    reactions: buildReactions(who),
    messages: CHATS.flatMap((chat, i) => chatRows(chat, i, who)),
    availability_slots: buildSlots(who),
    playdate_requests: buildRequests(who),
  };
}

/**
 * Only the app admin may change a message's date, so this is run by hand in the
 * Supabase SQL editor. The table stays locked until the trigger is back on.
 */
export function buildMessageDateSql(rows: readonly { id: string; created_at: string }[]): string {
  const values = rows.map((r) => `  ('${r.id}', '${r.created_at}')`).join(',\n');
  return `begin;
alter table public.messages disable trigger messages_non_admin_readonly_columns;
update public.messages m set created_at = v.created_at::timestamptz
from (values
${values}
) as v(id, created_at)
where m.id = v.id::uuid;
alter table public.messages enable trigger messages_non_admin_readonly_columns;
commit;
`;
}
