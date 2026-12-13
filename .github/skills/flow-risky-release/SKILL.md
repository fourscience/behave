---
name: flow-risky-release
description: Run the risky-release flow - risk assessment, staged rollout with automatic rollback, informed approval and follow-up. Use only when the user asks for it, or when a slice is tier "risky" (data, auth, money, public API, high traffic, one-way door).
---
# flow-risky-release

## Steps
1. `plan-rollout`: reversibility, blast radius, mechanism, numeric abort thresholds, comms note.
2. `premortem` on the release itself.
3. Goldfish: `goldfish-review` in **critique** mode on `rollout.md`.
4. **[Gate G4: release]** A peer approver who understands the change. In regulated settings, record this approval as the change record; the evidence is the plan, the review and the pipeline result.
5. Dark launch, then canary 1% -> 10% -> 50% -> 100%, with automatic rollback on thresholds.
6. QA exploratory session on each stage that changes user behavior.
7. **[Gate: full release]**, then remove the flag.
8. On failure: roll back, then `flow-bug` and `postmortem`.

## Exit
Fully released, flag removed, `measure-outcome` scheduled.
