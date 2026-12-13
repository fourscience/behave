---
name: write-spec
description: Turn a resolved brief (and examples or UX states if they exist) into a one-page spec. Use after grill or shape-pitch when someone asks for a PRD, spec or requirements. Never interviews - run grill first if decisions are open.
---
# write-spec

Lineage: lean PRDs, Google-style design docs, Matt Pocock's to-spec, EGM's design draft.

## Sections (one page)
- Problem (link to brief)
- Users
- Success measure
- Non-goals
- Behavior, as Given/When/Then examples (link `examples.md`, `ux.md`)
- Modules or systems touched
- Risks (link premortem)
- Open questions: must be empty before approval

Use glossary terms only. No implementation steps beyond naming the modules touched.

## Output
`spec.md`.

## Done when
Every requirement has an example that could become a test, and the spec passes `goldfish-review` in explain mode.

## Guards against
Unread 20-page specs, specs that are really implementation plans (the MDA/waterfall trap).
