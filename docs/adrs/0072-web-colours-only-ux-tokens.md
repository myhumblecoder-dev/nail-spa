# 0072. Website colours come only from the ux tokens; Tailwind's default palette is removed

- Status: Accepted
- Date: 2026-11-30
- Deciders: server-engineer (S5.1), for orchestrator review
- Related: [0025](0025-tailwind-4-own-components-no-shadcn.md), [architecture "Website UI"](../architecture.md#website-ui), [ux-design §2.1](../ux-design.md#21-colour-tokens), [ux-design §7](../ux-design.md#7-accessibility)

## Context

ADR 0025 maps the ux colour tokens into Tailwind with `@theme`. Tailwind 4
also ships a default palette of a few hundred colours (`bg-pink-500`,
`text-gray-600`). If those stay available, a page can drift from the app's
look, and one of them can land in dark mode with no dark value and fail
contrast, because only our tokens are redefined for dark mode and checked
against WCAG AA.

## Decision

We will clear Tailwind's colour namespace (`--color-*: initial`) in
`src/app/globals.css` and define only the 13 ux tokens, under the ux names in
kebab-case (`accentWash` → `--color-accent-wash` → `bg-accent-wash`). Every
colour on the website is one of these tokens. `src/app/globals.test.ts` fails
if a colour beyond them is added, if a value drifts from ux §2.1 (and the iOS
asset catalog), or if a text pair the components use drops below 4.5:1 (3:1
for focus rings and input borders) in either theme.

## Consequences

- Positive: the website cannot pick a colour the app doesn't have; every colour
  has a dark value and a checked contrast; a token change is one edit plus the
  iOS asset catalog.
- Negative: a one-off colour needs a new ux token (and an iOS colour set), not
  a quick utility class. `bg-white`/`text-black` are gone; `transparent` and
  `currentColor` still work.
- Follow-ups: a new token goes into ux §2.1, the iOS asset catalog, `globals.css`
  and both test tables in the same change.

## Alternatives considered

- **Keep the default palette beside our tokens:** convenient, but nothing stops
  drift or an unchecked dark-mode colour.
- **A lint rule banning palette classes:** more machinery for the same result.
