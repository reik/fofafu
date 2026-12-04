import 'dotenv/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { buildActivityPlan, buildMessageDateSql, type Actor } from './activity-plan.js';

// Backfills Oct–Dec 2026 demo activity. Dry run by default.
//   --apply        insert the rows (re-running adds nothing)
//   --remove       delete exactly the rows this script creates
//   --message-sql  print the SQL that backdates the seeded messages
const FAMILIES = [
  { key: 'hernandez', name: 'Hernandez Family', domain: 'fofafu.app' },
  { key: 'anderson', name: 'The Anderson Family', domain: 'dummy.test' },
  { key: 'brooks', name: 'The Brooks Family', domain: 'dummy.test' },
  { key: 'chen', name: 'The Chen Family', domain: 'dummy.test' },
  { key: 'davis', name: 'The Davis Family', domain: 'dummy.test' },
] as const;

const say = (line: string) => process.stdout.write(`${line}\n`);

function admin(): SupabaseClient {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Refuses to act as any account outside the known demo email domains. */
async function loadActor(db: SupabaseClient, family: (typeof FAMILIES)[number]): Promise<Actor> {
  const { data, error } = await db.from('families').select('id, user_id').eq('name', family.name);
  if (error) throw error;
  if (data.length !== 1) throw new Error(`Expected one "${family.name}", found ${data.length}.`);
  const { id, user_id: userId } = data[0]!;
  const user = await db.auth.admin.getUserById(userId);
  if (user.error) throw user.error;
  if (!user.data.user.email?.endsWith(`@${family.domain}`)) {
    throw new Error(`"${family.name}" is not a @${family.domain} demo account; aborting.`);
  }
  return { key: family.key, userId, familyId: id };
}

async function insert(db: SupabaseClient, table: string, rows: object[]): Promise<number> {
  const { data, error } = await db.from(table)
    .upsert(rows, { onConflict: 'id', ignoreDuplicates: true }).select('id');
  if (error) throw new Error(`${table}: ${error.message}`);
  return data.length;
}

/**
 * An insert trigger stamps messages with now(), so they go in one at a time,
 * oldest first, to keep each conversation in order. --message-sql sets dates.
 */
async function insertMessages(db: SupabaseClient, rows: { created_at: string }[]): Promise<number> {
  const ordered = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at));
  let count = 0;
  for (const row of ordered) count += await insert(db, 'messages', [row]);
  return count;
}

async function remove(db: SupabaseClient, plan: Record<string, { id: string }[]>) {
  for (const [table, rows] of Object.entries(plan).reverse()) {
    const { data, error } = await db.from(table).delete().in('id', rows.map((r) => r.id)).select('id');
    if (error) throw new Error(`${table}: ${error.message}`);
    say(`${table}: removed ${data.length}`);
  }
}

async function main() {
  const db = admin();
  const actors = await Promise.all(FAMILIES.map((f) => loadActor(db, f)));
  const plan = buildActivityPlan(actors);
  if (process.argv.includes('--remove')) return remove(db, plan);
  if (process.argv.includes('--message-sql')) {
    process.stdout.write(buildMessageDateSql(plan.messages));
    return;
  }
  const apply = process.argv.includes('--apply');
  for (const [table, rows] of Object.entries(plan)) {
    if (!apply) {
      say(`${table}: would insert up to ${rows.length}`);
      continue;
    }
    const count = table === 'messages'
      ? await insertMessages(db, plan.messages)
      : await insert(db, table, rows);
    say(`${table}: inserted ${count} of ${rows.length}`);
  }
  if (!apply) say('Dry run. Re-run with --apply to write.');
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : JSON.stringify(err)}\n`);
  process.exit(1);
});
