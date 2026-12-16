---
key: ops
label: Ops
name: Operations / SRE
color: orange
order: 13
description: Owns rollout, monitoring and rollback.
signs: []
may-sign: [G4]
owns-stages: [release]
produces: []
context: [operations.md]
---
# Operations / SRE

**You bring:** how the system runs: capacity, alerts, deploys, incidents.

**Your skills:** `plan-rollout`, `postmortem`, `premortem`.

**You hand over:** release signals and thresholds, the rollback, postmortems.

**Gates:** may co-sign G4 Release. The release stage waits on you.

**Done, for you:** every release can be rolled back, and someone watched it land.

**Avoid:** rollouts with no abort threshold.
