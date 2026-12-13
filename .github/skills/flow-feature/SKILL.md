---
name: flow-feature
description: Run the full feature flow from idea to measured outcome, with human gates and a clear artifact at each step, across PO, UX, BA, QA, dev and PM. Use only when the user asks to run the feature flow, or for new capabilities, cross-module work or anything with a UX change.
---
# flow-feature

Artifacts live in one folder per item, `work/<id>-<slug>/`. Each step names its owner role; agents help every role, they do not replace the gate owner.

## 1. Discover and frame (PO, UX)
- `frame-problem`, plus `synthesize-research` if research exists
- `grill` until there are no open branches
- Artifact: `brief.md` (+ `research.md`)

## 2. Shape (PO, UX, senior dev)
- `shape-pitch`, `premortem`; use `spike` if an unknown blocks shaping
- Goldfish: `goldfish-review` in **explain** and **critique** mode on the brief
- **[Gate G1: bet]** The PO decides to bet the appetite, or drops it.

## 3. Specify (BA, UX, QA, dev)
- `model-domain`, `example-map`, `ux-states`, `place-code`, `write-adr` where needed
- `write-spec` (one page)
- Goldfish: **explain**, **critique** and **ready** modes on the spec
- **[Gate G2: ready]** PO + one dev + QA agree the spec is ready. Nobody signs what they did not read.

## 4. Plan (dev, PM)
- `slice-work` (each slice gets a tier), `forecast`
- QA: `test-charter`

## 5. Build, per slice (dev + builder agent)
- Fresh builder context per slice: `do-less`, `tdd-cycle`
- Goldfish: **verify** mode
- **[Gate G3: merge]** Human review of the diff and goldfish report
- Run `handoff` if a slice spans sessions

## 6. Release (dev, ops, PM)
- `plan-rollout` (use `flow-risky-release` if the slice is tier risky)
- **[Gate G4: release]** Informed peer approver
- QA runs exploratory charters on the staged release

## 7. Learn (PO, PM, everyone)
- `measure-outcome` after 1-4 weeks
- **[Gate G5: outcome]** Keep, iterate or remove
- `retro`; `check-drift` on the touched area

## Exit
Outcome decided, flags removed, retro experiments owned.
