---
key: sec
label: Sec
name: Security
color: rose
order: 12
description: Reviews auth, data and public API changes before release.
signs: []
may-sign: [G4]
owns-stages: []
produces: []
context: [security.md]
---
# Security

**You bring:** threat models, the rules for auth, secrets and personal data, and what attackers did last time.

**Your skills:** `premortem`, `goldfish-review` (critique), `plan-rollout`, `test-charter`.

**You hand over:** threat notes on risky work, release conditions.

**Gates:** may co-sign G4 Release; make it required for risky flows under **Flow rules**.

**Done, for you:** risky changes shipped with their risks named and a way back.

**Avoid:** reviewing at the end only; join at shape when auth, data or money is involved.
