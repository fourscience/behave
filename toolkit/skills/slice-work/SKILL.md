---
name: slice-work
description: Break a spec or story map into thin vertical slices as tickets with acceptance examples and blocking edges. Use after write-spec or map-stories, before implementation. Each slice must fit one fresh agent session or about one human day.
---
# slice-work

Lineage: tracer bullets, INVEST, #NoEstimates (count slices), Matt Pocock's to-tickets.

## Steps
1. Each slice cuts through all layers and can be demoed.
2. Size: one fresh agent session or about one human day. Bigger means split again.
3. Each ticket: title, why (link to spec), acceptance examples, blocked-by.
4. Order: riskiest assumption first, then the walking skeleton, then the rest.
5. Mark the risk tier of each slice: lite, standard or risky (see flow-lite / flow-feature / flow-risky-release).

## Output
Tickets in the tracker, or `slices.md`.

## Done when
No slice is layer-only, the dependency graph has no cycles, and every slice has examples.

## Guards against
Horizontal layers, giant tasks, agents losing the plot in long sessions.
