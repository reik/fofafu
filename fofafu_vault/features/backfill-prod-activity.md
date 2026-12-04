---
slug: backfill-prod-activity
title: Backfill Prod Activity (Oct–Dec 2026)
owner: engineering
collaborators: []
status: drafting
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

- [ ] Exactly 300 new rows across posts, comments, reactions, messages, availability slots and playdate requests
- [ ] Authored only by the Hernandez Family and the four `@dummy.test` sample families; no other account writes or receives anything
- [ ] Re-running adds nothing; `--remove` deletes exactly these rows
- [ ] Dated between 2026-10-01 and 2026-12-03 (slot dates may be upcoming)

## Out of scope

Profile edits, new accounts, schema or UI changes.
