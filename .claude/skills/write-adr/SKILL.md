---
name: write-adr
description: Record an architecturally significant or costly-to-reverse decision as a short ADR. Use when a grill session settles a design question, when choosing between technologies, or when a decision would otherwise be relitigated.
---
# write-adr

Lineage: Michael Nygard's ADRs (2011).

## Template
- Title
- Status (proposed, accepted, superseded by NNNN)
- Context
- Options: at least 2, each with trade-offs
- Decision
- Consequences (good and bad)
- Revisit when: the condition that should reopen it

One decision per ADR, under one page. Supersede old ADRs; never edit an accepted one.

## Output
`docs/adr/NNNN-title.md`.

## Done when
A newcomer understands why, not only what.

## Guards against
Lost rationale, the same debate every six months.
