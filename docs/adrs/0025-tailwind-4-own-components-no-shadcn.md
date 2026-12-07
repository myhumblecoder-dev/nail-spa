# 0025. Website UI: Tailwind CSS 4, shared design tokens, our own components, no shadcn/ui

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture "Website UI"](../architecture.md#website-ui), [ux-design §2](../ux-design.md#2-visual-direction)

## Context

The website is a handful of mobile screens that must look like the iOS app.
Roughly adopted shadcn/ui and later removed it: its theme became "a hundred-odd
design tokens ... for components that no longer exist".

## Decision

- Tailwind CSS 4. The UX colour, type, radius and spacing tokens are CSS custom
  properties in `src/app/globals.css`, mapped into Tailwind with `@theme`
  (`bg-surface`, `text-accent`), the same names the iOS `Theme` uses. Dark mode
  redefines the properties, not the classes.
- Small components of our own in `src/components/` (button, field, card, slot
  grid, message bubble), native elements first (`<button>`, `<dialog>`,
  `<input type="tel">`).
- **No shadcn/ui** or other component kit in v1.

## Consequences

- Positive: tiny CSS surface; web and iOS share one token vocabulary.
- Negative: accessible complex widgets must be built by hand.
- Follow-ups: if a genuinely complex widget appears (e.g. a combobox), add that
  one component, mapped onto our tokens, rather than adopting a kit.

## Alternatives considered

- **shadcn/ui:** large theme and component tree to own; Roughly removed it.
- **CSS modules without Tailwind:** fine, but loses Roughly's conventions.
