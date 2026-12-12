---
slug: auth-pages-a11y-fixes
title: Accessibility fixes for the sign-in and sign-up pages
owner: engineering
collaborators: [design]
status: drafting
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

- [ ] **B1** Account links ("Create an account", "Sign in", "Back to sign in") use `text-brand-primary-pressed` and pass 4.5:1. axe reports no `color-contrast` violation on `/login` or `/register`.
- [ ] **B3** The error under every field (email on both pages; name, city and state on register) is linked to its field with `aria-describedby`, and the field has `aria-invalid` while it is wrong. Password is already done.
- [ ] **B4** After a successful sign-up, a screen-reader user is told to check their email: focus moves to the new heading, or a live region that was already on the page announces it.
- [ ] **B5** Each route has its own document title (for example "Sign in – fofafu").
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
*(filled by e2e-test-writer)*

### Code review
*(filled by code-reviewer)*

## Design — Spec

### Visual
*(filled by ui-designer)*

### Microcopy
*(filled by ux-writer)*

### Accessibility
*(filled by a11y-auditor)*
