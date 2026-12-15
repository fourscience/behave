---
name: flow-lite
description: Run the lite flow for a small, reversible change - a one-line fix, copy change, small refactor or a slice already fully specified. Use only when the user asks for the lite flow, or when a ticket is marked tier "lite". Not for anything touching data migrations, auth, money, public APIs or UX behavior changes.
---
# flow-lite

Most work should go through this flow. Process cost must match risk: EGM's own guide warns against design-first for a bug you could one-shot.

It is the whole sunrise to midnight, only small: hours, not weeks.

## Entry
A ticket with one line under `## Why` (sunrise: what this is for; a slice takes it from its parent) and at least one acceptance example. If either is missing, write it first.

## Steps
1. `do-less`: is there an even smaller change?
2. Builder (fresh context) runs `tdd-cycle`.
3. Goldfish runs `goldfish-review` in **verify** mode.
4. **[Human gate G3: merge]** A dev who reads the diff and the goldfish report approves.
5. Check it in use (sunset): after merge, look at it running and write one line under `## Checked in use`. If it does not do what the example says, iterate.

## Exit
Merged, tests green, checked in use, ticket closed. If anything surprised you, run `retro` in 3 lines (midnight).

## Escalate
If the change grows past about a day, or turns out to touch data, auth, money or UX behavior, stop and switch to `flow-feature` or `flow-risky-release`.
