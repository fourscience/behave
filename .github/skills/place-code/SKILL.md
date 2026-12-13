---
name: place-code
description: Decide which module or boundary new code belongs in and what interface it exposes. Use when a feature touches several modules, when placement is unclear, or before an agent creates new files or packages.
---
# place-code

Lineage: Ousterhout's deep modules, functional core / imperative shell, hexagonal ports, Conway's law, DDD contexts.

## Steps
1. Find the owning context and team. Code follows ownership.
2. Pure decisions go in the core; I/O goes behind ports at the edge.
3. Deepen an existing module before adding a new shallow one.
4. Parse inputs into precise types at the boundary ("parse, don't validate").
5. If the choice is a one-way door, record it with write-adr.

## Output
A placement note in the spec, or an ADR.

## Done when
The interface is agreed and the core can be tested without mocks.

## Guards against
Shallow modules, accidental distributed monoliths, agents scattering helper files.
