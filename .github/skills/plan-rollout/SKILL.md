---
name: plan-rollout
description: Assess change risk and write a staged rollout and rollback plan (feature flags, canary, expand/contract, dark launch). Use before releasing changes touching data, auth, money, public APIs, high traffic or anything hard to reverse.
---
# plan-rollout

Lineage: DORA change-approval research, progressive delivery, blue-green, expand/contract, SRE error budgets.

## Steps
1. Classify: reversible or one-way door? Blast radius? Data change?
2. Choose the mechanism. Schema changes are always expand, migrate, contract, as separate deploys.
3. Define health signals, numeric abort thresholds and automatic rollback.
4. Name a peer approver who understands the change. That person, plus the pipeline, is the control.
5. Write the comms note: who needs to know (support, ops, stakeholders) and when.
6. Create the ticket that removes the flag after release.

## Output
`rollout.md`.

## Done when
Rollback has been tested, thresholds are numeric, and the flag-removal ticket exists.

## Guards against
Big-bang releases, approval boards that don't understand the change, zombie flags.
