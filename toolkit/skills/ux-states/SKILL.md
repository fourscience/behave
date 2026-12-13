---
name: ux-states
description: Specify a user flow screen by screen with every state (empty, loading, error, partial, success), content, and accessibility needs. Use when UX hands a design to developers or agents, or when someone asks "what happens if it fails" for a screen. Stack-agnostic, no pixel specs.
---
# ux-states

Lineage: interaction design state inventories, WCAG, "design for the unhappy path".

## Steps
1. List the flow: entry points, steps, exits (including cancel and back).
2. For each screen, fill in the states table:
   - empty (first use vs "no results for this filter")
   - loading (what stays visible)
   - error (what the user can do next)
   - partial data, offline or slow network
   - success
3. For each state: the content (real copy, not lorem ipsum) and the main action.
4. Accessibility: focus order, labels, contrast needs, text scaling, non-color cues.
5. Link to the design file or prototype. Note which parts are fixed and which are open to the builder.

## Output
`ux.md`: flow, states table per screen, content, a11y notes, design links.

## Done when
No screen has an undefined state, and every error state offers a next action.

## Guards against
Happy-path-only designs, devs or agents inventing error copy, accessibility bolted on at the end.
