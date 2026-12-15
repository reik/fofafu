---
slug: auth-pages-a11y-fixes
title: Accessibility fixes for the sign-in and sign-up pages
owner: engineering
collaborators: [design]
status: building
priority: P1
created: 2026-12-10
target: null
links:
  kanban: "[[kanban/engineering]]"
  designs: null
---

# Accessibility fixes for the sign-in and sign-up pages

## Problem

The accessibility audit of [[features/password-visibility-toggle]] found that `/login` and `/register` do not meet WCAG 2.2 AA, for reasons that were there before that feature. Our rules say AA failures block merge, so these need fixing, and they belong in their own feature rather than in the password work. The full findings are in that note under `### Accessibility` (ids B1 to B5 and N3 to N7 below refer to it).

## Acceptance criteria

- [x] **B1** Account links ("Create an account", "Sign in", "Back to sign in") use `text-brand-primary-pressed` and pass 4.5:1. axe reports no `color-contrast` violation on `/login` or `/register`.
- [x] **B3** The error under every field (email on both pages; name, city and state on register) is linked to its field with `aria-describedby`, and the field has `aria-invalid` while it is wrong. Password is already done.
- [x] **B4** After a successful sign-up, a screen-reader user is told to check their email: focus moves to the new heading, or a live region that was already on the page announces it.
- [x] **B5** Each route has its own document title (for example "Sign in – fofafu").
- [ ] **B2** Input borders reach 3:1 against their background (see the open question on scope).
- [ ] The pages still pass axe-core with no violations, and keyboard use, 375px, 768px and 1280px layouts are unchanged apart from the fixes.

## Out of scope

- The non-blocking findings N3 to N7 (error announcements, focus after a pending submit, stronger input focus ring, plain-language register errors, hints before submit). Worth a follow-up feature once these land.
- Pages other than `/login`, `/register` and their success state.

## Open questions

- **B2 scope.** The faint border (about 1.3:1) comes from one shared input style that other forms copy. Fix it on the auth pages only, or app-wide through a shared token? App-wide is more correct but touches many screens and needs design sign-off.
- Does the new border colour need a design-system token? If so, design-lead owns it.

## Mock

Not needed for B1, B3, B4 and B5 (no visible change beyond link colour and field outlines). B2 changes what people see, so it needs a mock and your approval before any code.

<!-- The sections below are written by team-leads during dispatch. -->

## Engineering — Acceptance

### Frontend
*(filled by frontend-dev)*

### Test plan
*(filled by qa-engineer)*

### E2E coverage

Spec: `frontend/e2e/auth-pages-a11y-fixes.spec.ts` (7 scenarios, no seeded data; sign-up is answered by `page.route`). axe-core runs on the whole page.

- B5: login says it is the sign-in page; register says it is the sign-up page
- B1: `/login` and `/register` have no axe violations at 375, 768 and 1280px
- B3: every register field links its error and is marked invalid; login links the email error
- B4: after sign-up, focus is on the "Check your email" heading, the title changes, and the page is axe clean

Checked that it can fail: on the old pages all 7 scenarios fail; on the fixed pages all 7 pass.

### Code review
*(filled by code-reviewer)*

## Design — Spec

### Visual
*(filled by ui-designer)*

### Microcopy
*(filled by ux-writer)*

### Accessibility
*(filled by a11y-auditor)*

## Progress

- **Shipped 2026-12-15 (#104):** B1, B3, B4 and B5. Unit tests 508/508; whole-page axe clean on `/login` and `/register` at 320, 375, 768 and 1280px, with field errors showing and on the sign-up confirmation; Playwright spec above 7/7.
- **Still open:** B2 (input borders). It needs the scope decision in Open questions and, because it changes what people see, a mock approved before any code.
- Not fixed, outside this feature's stated scope: `VerifyEmail.tsx` and the other auth pages still use the old link colour.
