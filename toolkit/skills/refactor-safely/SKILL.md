---
name: refactor-safely
description: Change structure without changing behavior in small always-green steps using parallel change, the Mikado method or a strangler. Use for refactors, library or framework swaps, large type changes and module moves.
---
# refactor-safely

Lineage: Fowler's refactoring, Mikado method, strangler fig, branch by abstraction, Beck's "parallels".

## Steps
1. Pin current behavior with characterization tests.
2. Try the change naively. If things break, revert and write down the prerequisites (the Mikado graph).
3. Work from the leaves of the graph. Every step is green and committed.
4. For big swaps: build the new path beside the old one, route traffic or callers gradually, delete the old path last.

## Output
`mikado.md` plus small commits.

## Done when
Tests are unchanged and green, and the old path is gone.

## Guards against
Big-bang rewrites, the complexity cliff agents fall off on large changes.
