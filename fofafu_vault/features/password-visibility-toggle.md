---
slug: password-visibility-toggle
title: Show/hide password toggle
owner: engineering
collaborators: []
status: shipped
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

- [x] Every password field has an eye button: login, register, and the two fields on `/reset-password` (PR #97, see [[features/auth-password-reset-ui]]).
- [x] Fields start hidden. Each button toggles only its own field and keeps the typed value.
- [x] The button never submits the form and works by keyboard.
- [x] The button is at least 44×44px and the field keeps its current height.
- [x] Screen readers hear "Show password" or "Hide password" (the reset page's two buttons say "Show new password" and "Show confirm new password").
- [x] Password managers still work (`autoComplete` values unchanged; not tried with a real one).
- [x] Password errors are linked to their field (`aria-invalid`, `aria-describedby`).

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
  1. `PasswordInput`, eye icons, this note and the mock. Merged as #98.
  2. Wire login and register. Merged as #99. Before/after screenshots are `docs/screenshots/password-visibility-toggle/{before,after}.png` (login, 1280px).
  3. Wire the two `/reset-password` fields, each button named after its field (a11y N1) and each error linked to its field. PR #100.

Mock: [password-visibility-toggle.html](../mocks/password-visibility-toggle.html)

## Engineering — Acceptance

### Code review

**Summary.** Reviewed `origin/master...HEAD` (580b53b..7f850f8): `PasswordInput`, the two eye icons, the login and register wiring, tests and e2e selectors. No backend or API contract changes. The code is ready: no bugs, security issues or `any` found. `tsc --noEmit` is clean and the `PasswordInput`, `LoginForm` and `RegisterForm` tests pass (18/18). A temporary Tailwind build confirmed that `pr-12`, the focus outline and the Edge `::-ms-reveal` rule are generated. ESLint is not installed in this repo, so it was not run; the full unit and Playwright suites were not run either. Delivery note: `PasswordInput` is open as PR #98, and this branch sits on top of it. After #98 is squash-merged, replay 7f850f8 and the later commits onto current `master` before opening the second PR.

**Must-fix**
- None.

**Nice-to-have**
- `frontend/src/components/PasswordInput/PasswordInput.tsx:9` — a revealed password stays revealed after submit, for example after a failed sign-in. Consider returning to hidden when the form is submitted, which limits on-screen exposure and keeps the field `type="password"` when the browser or password manager reads it. This file belongs to PR #98.
- `frontend/src/components/PasswordInput/PasswordInput.tsx:23` — the toggle stays active when the input is `disabled`. No caller passes `disabled` today.
- `frontend/src/features/auth/components/LoginForm.test.tsx:15`, `RegisterForm.test.tsx:14` — the error-link tests check the description but not `aria-invalid`, which the acceptance criteria also name.
- `frontend/src/features/auth/components/RegisterForm.tsx:49` — `'password-error'` repeats the id that `Field` builds at line 88, so the two can drift. The other fields now get error ids that nothing references; linking them would be a small follow-up.
- `frontend/e2e/` — only existing selectors changed; no Playwright spec exercises the toggle. For the tech-lead, since the engineering charter asks for one on user-facing changes.
- `docs/screenshots/password-visibility-toggle/` — the app screenshots cover login at 1280px only (the 375px and 768px images are of the mock), and `before.png` is focused while `after.png` is not. Add register and phone-width shots if those were not checked by hand.
- `LoginForm.tsx`, `RegisterForm.tsx` — both components were already over 40 lines and grew a little.

**Acceptance criteria spot-check**
- [ ] Every password field has an eye button — login and register done; the two `/reset-password` fields are deliberately deferred until PR #97 merges.
- [x] Starts hidden, toggles only its own field, keeps the value — covered by `PasswordInput.test.tsx`.
- [x] Never submits, works by keyboard — `type="button"`; non-submission and Enter are tested.
- [x] At least 44×44px, field height unchanged — `h-11 w-11`; the field measures 42px in both screenshots, so the button overhangs by 1px top and bottom.
- [x] Screen readers hear "Show password" / "Hide password" — `aria-label` follows state; icons are `aria-hidden`.
- [x] Password managers still work — `autoComplete` values unchanged; not tried with a real password manager.
- [x] Errors linked to their field — done on login and register; reset fields still pending.

### E2E coverage

Spec: `frontend/e2e/password-visibility-toggle.spec.ts` (10 scenarios, no seeded data needed). axe-core runs on the form in each state; the pages around the forms have older failures tracked in [[features/auth-pages-a11y-fixes]].

- login: shows and hides the password and keeps what was typed
- login: toggling does not submit the form
- login: works from the keyboard, and the button is at least 44×44px
- login: the empty-password error is linked to the field
- register: shows and hides the password and keeps what was typed
- register: the short-password error is linked to the field
- reset password: each of the two fields toggles on its own
- reset password: the two buttons have different names and are at least 44×44px
- reset password: shows and hides the confirmation field
- reset password: the mismatch error is linked to the confirmation field only

Checked that the spec can fail: with the toggle's `type` and the login error link deliberately broken, 6 of the 10 scenarios failed; the other 4 do not depend on those two things. Source restored afterwards.

## Design — Spec

### Accessibility

**Verdict (WCAG 2.2 AA, `origin/master...HEAD` at 7f850f8).** This change introduces **0 blocking** findings and 2 non-blocking ones. `/login` and `/register` still do **not** conform to AA because of 5 blocking issues that predate it. "Predates" is judged from the diff; no baseline build was run.

#### Blocking (all predate this change)

| # | Where | Finding | Suggested fix |
|---|---|---|---|
| B1 | "Create an account" (`/login`), "Sign in" (`/register`), "Back to sign in" (register success) | 1.4.3: `text-brand-primary` on `surface.warm` is 3.55:1 (needs 4.5:1). The design system already disallows it. | `text-brand-primary-pressed` (4.71:1). |
| B2 | Every input on both pages | 1.4.11: resting border is 1.35:1 on card, 1.31:1 on page. Also leaves the field around the eye button barely visible. Already listed in Open questions. | Own feature, as noted there. |
| B3 | Email (both pages); Your name, City, State (register) | 1.3.1 / 3.3.1: error text is not linked to its field and there is no `aria-invalid`. Password is now correct. | Same pattern as the password field; `Field` already builds the error ids. |
| B4 | Register success | 4.1.3: the form is replaced by "Check your email", focus drops to `body`, and nothing has a status role or receives focus. | Focus the new heading, or announce through a live region that is already mounted. |
| B5 | Both pages | 2.4.2: the document title is "fofafu" on every route. Low impact. | Per-route titles. |

#### Non-blocking

| # | Origin | Finding | Suggested fix |
|---|---|---|---|
| N1 | **This change** (shared component) | `aria-label` is hard-coded to "Show password" / "Hide password" with no way to override it. Harmless with one field per page; on `/reset-password` it gives two identically named buttons (2.4.6 risk, ambiguous in screen-reader button lists and voice control). | Before layer 3, add a prop so the names can be "Show new password" and "Show confirm new password", and update the acceptance criterion to match. |
| N2 | **This change** (shared component) | The toggle stays enabled when the input is `disabled`. No caller does this today. | Pass `disabled` to the button too. |
| N3 | Predates; only partly closed here | Field errors have no live region. On submit, focus moves to the first invalid field *before* `aria-invalid` and `aria-describedby` are applied (checked in the DOM at `focusin`), so the error may not be read. Pressing Enter while already in the field moves no focus, so nothing is announced. The new link is read on later focus. | Announce errors, or move focus after the error has rendered. |
| N4 | Predates | The submit button is disabled while pending, so focus drops to `body` (2.4.3). A failed sign-in is still announced (`role="alert"`). | `aria-disabled` plus a submit guard, or restore focus. |
| N5 | Predates | Input focus is only a 1px border colour change (2.70:1 against the resting border). Meets 2.4.7; weak (2.4.13 is AAA). | Add a focus ring like the toggle's. |
| N6 | Predates | Register shows raw validator text ("Invalid email", "String must contain at least 1 character(s)") (3.3.3, wording). | Plain-language messages in `RegisterPayload`. |
| N7 | Predates | The 8-character minimum and required fields are not stated before submit (3.3.2, advisory). | Hint text linked with `aria-describedby`. |

#### Contrast

No Visual subsection exists, so pairs come from the code.

| Pair | Ratio | Verdict |
|---|---|---|
| Eye icon `ink.muted` on `surface.card` (new) | 7.46:1 | Pass (3:1 non-text) |
| Eye icon hover `ink.lead` on `surface.card` (new) | 17.10:1 | Pass |
| Toggle focus ring `brand.primary.pressed` on card / page (new) | 4.86:1 / 4.71:1 | Pass (3:1 non-text) |
| Labels `ink.lead` on page; typed or revealed text on card | 16.58:1 / 17.10:1 | Pass AA and AAA |
| Field error `feedback.error` on page | 5.47:1 | Pass AA, fail AAA |
| Submit label white on `brand.primary.pressed` | 4.86:1 | Pass AA, fail AAA |
| "Forgot password?" `brand.primary.pressed` on page | 4.71:1 | Pass AA, fail AAA |
| Account links `brand.primary` on page | 3.55:1 | **Fail AA** (B1) |
| Input resting border on card / page | 1.35:1 / 1.31:1 | **Fail 1.4.11** (B2) |
| Input focus border on card / page | 3.66:1 / 3.55:1 | Pass (3:1 non-text) |

#### Keyboard

- **Pass.** Order on `/login`: Email, Password, Show password, Forgot password?, Sign in, Create an account. On `/register`: Your name, Email, Password, Show password, City, State, Create my account, Sign in. The skip link comes first. No trap.
- Enter and Space both toggle, focus stays on the button, the typed value is kept, and Shift+Tab returns to the field. Enter inside a revealed field still submits the form.
- The toggle's focus ring is visible, including under Chromium's forced-colors emulation.

#### Semantics and screen-reader names

- Native `button type="button"`, name follows the action, icons `aria-hidden`. Leaving out `aria-pressed` is correct because the name changes; do not add both. No extra live region is needed for the toggle.
- Password field name is "Password". With an error it has `aria-invalid="true"` and the error as its description, on both pages.
- 3.3.8 Accessible Authentication: pass. `autocomplete` values are unchanged and nothing blocks paste.
- 2.5.8 Target Size: pass. The button is 44×44px, overhangs the 42px field by 1px each side, and overlaps neither the label nor "Forgot password?".

#### Build audit

- axe-core (WCAG 2.0 to 2.2 A/AA and best-practice rules) on both pages: empty, revealed, field errors, and after a mocked server response. Each run reported one violation, `color-contrast` on the account link (B1), and none on the new control.
- No horizontal scroll at 320, 375 or 768px with a long revealed password, or at 320px with WCAG text-spacing overrides. The text stays clear of the button.
- The `::-ms-reveal` hiding rule is present in the served CSS.
- **Not tested:** real screen readers (including whether the Show/Hide name change is announced on the focused button), voice control, password managers, Edge, real Windows high contrast, physical phones.

#### For layer 3 (`/reset-password`, PR #97 still open)

- Resolve N1 first.
- `ResetPasswordForm` as it stands in PR #97 has no `aria-invalid` or `aria-describedby` on either field; add both with the swap, with a separate error id per field.

## Layer 3: reset password

- `PasswordInput` takes a `fieldName` so each button is named after its field: "Show new password" and "Show confirm new password" (resolves a11y N1).
- `ResetPasswordForm` uses it for both fields, with `aria-invalid` and `aria-describedby` and one error id per field.
- Screenshot: `docs/screenshots/password-visibility-toggle/reset-after.png` (1280px); the "before" is `docs/screenshots/auth-reset-password/after.png` from #97.
- Browser check at 320, 375, 768 and 1280px: each eye toggles only its own field, buttons are 44×44px, fields stay 42px tall, no sideways scroll. axe flags only the navbar logo (`.-space-x-0.5`, colour contrast), which predates this change.
- Not covered: no Playwright spec exists for this feature yet (see Open questions on the PR).
