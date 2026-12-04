import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildActivityPlan, buildMessageDateSql, type Actor } from '../scripts/activity-plan.js';

const actor = (key: Actor['key']): Actor => ({ key, userId: `user-${key}`, familyId: `family-${key}` });
const actors = (['hernandez', 'anderson', 'brooks', 'chen', 'davis'] as const).map(actor);
const plan = buildActivityPlan(actors);
const hero = actor('hernandez');
const allRows = Object.values(plan).flat();
const START = '2026-10-01T00:00:00.000Z';
const END = '2026-12-04T00:00:00.000Z';

describe('buildActivityPlan', () => {
  it('should_build_exactly_300_rows', () => {
    assert.equal(allRows.length, 300);
  });

  it('should_give_every_row_a_unique_id', () => {
    assert.equal(new Set(allRows.map((r) => r.id)).size, 300);
  });

  it('should_return_identical_rows_when_rebuilt', () => {
    assert.deepEqual(buildActivityPlan(actors), plan);
  });

  it('should_date_every_row_inside_the_window', () => {
    assert.deepEqual(allRows.filter((r) => r.created_at < START || r.created_at >= END), []);
  });

  it('should_make_hernandez_author_the_most_posts', () => {
    assert.equal(plan.announcements.filter((p) => p.user_id === hero.userId).length, 24);
  });

  it('should_involve_hernandez_in_44_messages', () => {
    const mine = plan.messages.filter((m) => [m.sender_id, m.receiver_id].includes(hero.userId));
    assert.equal(mine.length, 44);
  });

  it('should_involve_hernandez_in_8_playdate_requests', () => {
    const mine = plan.playdate_requests.filter((r) =>
      [r.requester_family_id, r.owner_family_id].includes(hero.familyId));
    assert.equal(mine.length, 8);
  });

  it('should_never_message_oneself', () => {
    assert.deepEqual(plan.messages.filter((m) => m.sender_id === m.receiver_id), []);
  });

  it('should_comment_and_react_only_after_the_post_exists', () => {
    const posted = new Map(plan.announcements.map((p) => [p.id, p.created_at]));
    const early = [...plan.comments, ...plan.reactions].filter(
      (r) => !(r.created_at > (posted.get(r.announcement_id) ?? END)));
    assert.deepEqual(early, []);
  });

  it('should_allow_one_reaction_per_family_per_post', () => {
    const pairs = plan.reactions.map((r) => `${r.announcement_id}:${r.user_id}`);
    assert.equal(new Set(pairs).size, pairs.length);
  });

  it('should_point_each_request_at_a_slot_owned_by_its_owner', () => {
    const slots = new Map(plan.availability_slots.map((s) => [s.id, s.family_id]));
    const wrong = plan.playdate_requests.filter(
      (r) => slots.get(r.slot_id) !== r.owner_family_id || r.requester_family_id === r.owner_family_id);
    assert.deepEqual(wrong, []);
  });

  it('should_leave_pending_requests_only_on_upcoming_slots', () => {
    const dates = new Map(plan.availability_slots.map((s) => [s.id, s.date]));
    const stale = plan.playdate_requests.filter(
      (r) => r.status === 'pending' && (dates.get(r.slot_id) ?? '') < '2026-12-04');
    assert.deepEqual(stale, []);
  });
});

describe('buildMessageDateSql', () => {
  const sql = () => buildMessageDateSql(plan.messages);

  it('should_set_a_date_for_every_message', () => {
    assert.deepEqual(plan.messages.filter((m) => !sql().includes(`('${m.id}', '${m.created_at}')`)), []);
  });

  it('should_reenable_the_trigger_inside_the_same_transaction', () => {
    assert.match(sql(), /^begin;[\s\S]*disable trigger[\s\S]*enable trigger[\s\S]*commit;\n$/);
  });
});
