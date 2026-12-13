---
name: flow-migrate
description: Run the refactor and migration flow using Mikado, strangler or branch-by-abstraction, and expand/migrate/contract for data. Use only when the user asks for the migration flow, or for framework swaps, module moves, schema changes and large refactors.
---
# flow-migrate

## Steps
1. `premortem`, then `write-adr` (why, which strategy, how to roll back).
2. **[Gate: approach]** Tech lead approves the ADR.
3. `refactor-safely`: characterization tests, Mikado graph, leaves first, always green.
4. Data: expand -> backfill -> switch reads -> switch writes -> contract. Each step is a separate deploy with its own `plan-rollout`.
5. Goldfish **verify** on each step.
6. **[Gate: contract]** Removing the old path or old columns is a one-way door. A human decides, after the new path has run in production long enough.
7. `handoff` at every pause; `check-drift` at the end.

## Exit
The old path is deleted and docs match the code.
