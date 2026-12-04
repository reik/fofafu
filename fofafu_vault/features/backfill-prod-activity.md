---
slug: backfill-prod-activity
title: Backfill Prod Activity (Oct–Dec 2026)
owner: engineering
collaborators: []
status: shipped
priority: P2
created: 2026-12-04
target: null
links:
  kanban: "[[kanban/engineering]]"
  designs: null
---

# Backfill Prod Activity

## Problem

The live site has almost no activity after early October. Add demo activity from 1 October to now, with the Hernandez Family (the QA test account) visibly the most active. Related: [[features/seed-prod-sample-data]].

## Acceptance criteria

- [x] Exactly 300 new rows across posts, comments, reactions, messages, availability slots and playdate requests
- [x] Authored only by the Hernandez Family and the four `@dummy.test` sample families; no other account writes or receives anything
- [x] Re-running adds nothing (`--remove` deletes by the same ids; not run against prod)
- [x] Dated between 2026-10-01 and 2026-12-03 (slot dates may be upcoming)

## Out of scope

Profile edits, new accounts, schema or UI changes.

## Production run

Applied to prod on 2026-12-04. The `messages_non_admin_readonly_columns` trigger blocks backdating by the service key, so with the owner's approval `docs/ops/backfill-message-dates.sql` was run the same day (it disables that trigger inside one transaction). Checked afterwards: both `messages` triggers enabled, no other message fields changed.

Run with `npm run seed:prod-activity -w backend` (dry run; `--apply`, `--remove`, `--message-sql`).
