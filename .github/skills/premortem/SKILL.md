---
name: premortem
description: Imagine the work has already failed and explain why, to surface risks before committing. Use before work bigger than a day, migrations, risky releases or big decisions. Works for any role.
---
# premortem

Lineage: Gary Klein's premortem (prospective hindsight), Boehm's spiral risk analysis.

## Steps
1. Say: "It is <deadline>. This failed. Why?"
2. Generate at least 8 causes across technical, people, scope, dependency and operations.
3. Rate each on likelihood x impact.
4. Give each of the top 3 a mitigation or a tripwire (an early signal that triggers a decision).

## Output
`premortem.md`.

## Done when
The top risks have concrete mitigations or tripwires with owners.

## Guards against
Optimism bias, groupthink, risks that everyone knew about but nobody said.
