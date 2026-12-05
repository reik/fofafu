---
slug: password-visibility-toggle
title: Show/hide password toggle
owner: engineering
collaborators: []
status: building
priority: P2
created: 2026-12-04
target: null
links:
  kanban: "[[kanban/engineering]]"
  designs: ../mocks/password-visibility-toggle.html
---

# Show/hide password toggle

## Problem

Password fields only show dots, so people can't check what they typed. Every password field should have an eye button that reveals the text and hides it again.

## Acceptance criteria

- [ ] Every password field has an eye button: login, register, and the two fields on `/reset-password` (PR #97, see [[features/auth-password-reset-ui]]).
- [ ] Fields start hidden. Each button toggles only its own field and keeps the typed value.
- [ ] The button never submits the form and works by keyboard.
- [ ] The button is at least 44×44px and the field keeps its current height.
- [ ] Screen readers hear "Show password" or "Hide password".
- [ ] Password managers still work (`autoComplete` values unchanged).
- [ ] Password errors are linked to their field (`aria-invalid`, `aria-describedby`).

## Out of scope

- Password strength meter, backend or auth changes, mobile app.

## Open questions

- Mock approved 2026-12-04.
- Input borders are well under 3:1 contrast across the app (predates this feature); needs its own feature.

## Approaches

1. **Shared `PasswordInput` component (proposed).** One place for behaviour and accessibility; each form swaps one line.
2. Inline toggle in each form. No new component, but four copies.
3. A UI library field. A new dependency for one button.

## Design notes

- `frontend/src/components/PasswordInput/` with its test and `index.ts`; forwards the ref so React Hook Form `register` keeps working.
- Eye icon while hidden, crossed-out eye while visible; both go in `components/icons.tsx`.
- Hide Edge's built-in reveal button so there are not two eyes.
- Existing tests use `getByLabelText(/password/i)`, which would also match the button; they need a narrower query.
- Delivery, to stay under 16 files per PR:
  1. `PasswordInput`, eye icons, this note and the mock.
  2. Wire login and register (branch `feat/password-visibility-toggle-forms`).
  3. Wire the two `/reset-password` fields after PR #97 merges.

Mock: [password-visibility-toggle.html](../mocks/password-visibility-toggle.html)
