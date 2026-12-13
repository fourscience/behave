---
name: check-drift
description: Compare docs (specs, ADRs, glossary, UX states, AGENTS.md) with the current code and report where they disagree. Use monthly, before a big change in an area, or when someone suspects the docs lie.
---
# check-drift

Lineage: EGM's drift report, docs-as-code, the MDA lesson that unmaintained models become a second codebase.

## Steps
1. Pick the scope: one folder, one spec, or all ADRs.
2. For each claim in the docs, find the code that implements it.
3. Report each mismatch: doc says, code does, which is probably right.
4. A human decides per item: update the doc, change the code, or delete the doc.

## Output
`review/drift-<date>.md`.

## Done when
Every mismatch has a decision.

## Guards against
Docs that lie, agents following stale instructions.
