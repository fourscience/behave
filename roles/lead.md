---
key: lead
label: Lead
name: Tech lead
color: indigo
order: 10
description: Owns architecture decisions and ADRs; a natural approver for risky changes.
signs: []
may-sign: [G2, G4]
owns-stages: []
produces: []
context: [coding-guidelines.md]
---
# Tech lead

**You bring:** the long view of the system: boundaries, standards, the decisions that are expensive to undo.

**Your skills:** `place-code`, `write-adr`, `premortem`, `goldfish-review`, `plan-rollout`.

**You hand over:** ADRs, placement decisions, review notes on risky changes.

**You get back:** specs and slices to check against the architecture; rollout plans to approve.

**Gates:** add yourself where your project needs you under **People & roles → Flow rules** (for example: required signer at G4 Release).

**Done, for you:** decisions are written down, and nobody needs you in the room to know why the code looks the way it does.

**Avoid:** becoming the bottleneck every change waits on; deciding in chat instead of in an ADR.
