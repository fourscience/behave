---
name: prioritize
description: Rank candidate work items by value, urgency and cost of delay using explicit, written reasoning. Use when a PO or PM has to choose between several pitches, bugs or requests, or says "what should we do next".
---
# prioritize

Lineage: Reinertsen's cost of delay, Kanban "pull", Now/Next/Later roadmaps.

## Steps
1. List the candidates with a one-line outcome each.
2. For each, estimate value (who gains, how much) and urgency (does it lose value if late? hard deadline?). Use ranges, not fake precision.
3. Estimate size only roughly (S/M/L appetite). Do not use story points.
4. Rank by cost of delay divided by size. Explain any rank you override by judgment.
5. Put the result into Now (committed), Next (shaped), Later (ideas). Only Now has dates.

## Output
`priorities.md`: ranked table plus Now/Next/Later.

## Done when
Every item in Now has a stated reason, and Now fits the team's WIP limit.

## Guards against
HiPPO decisions (highest paid person's opinion), everything marked "priority 1", velocity theatre.
