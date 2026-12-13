---
name: handoff
description: Compact the current session into a one-page handoff so a fresh session, agent or person can continue. Use when context is long or noisy, before switching agents or roles, at the end of a session, or when handing work between departments.
---
# handoff

Lineage: Dex Horthy's frequent intentional compaction, shift handover, Matt Pocock's handoff.

## Write (one page, facts only)
- Goal
- Decisions so far (link ADRs and the brief)
- Current state: what works, what does not
- Files and artifacts touched
- Next 3 steps
- Traps: what was tried and failed
- Open questions and who can answer them

## Output
`handoff.md`.

## Done when
A fresh agent or person can resume from the handoff plus the repo, without the old chat.

## Guards against
Context rot, knowledge stuck in one chat or one head.
