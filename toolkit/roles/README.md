# One way of working, six ways in

Everyone follows the same chain of artifacts and the same five gates. What differs by role is what you bring in, which skills you use, and what you hand over. Agents help every role; the gate owner is always a human.

Each card here is the single definition of its role. Its frontmatter (key, label, name, color, description) is what Helion shows, and its rules (`signs`, `may-sign`, `owns-stages`, `produces`, `flows`) put the role into flows: for example, the architect co-signs G2 and writes `architecture.md` while specifying. `context` names the context docs the role keeps (the architect keeps `context/architecture.md`): everyone and every agent reads them, only that role changes them. The six columns below are the preset; the other cards (lead, architect, sec, ops, data, legal, stake) are added per project.

## The shared chain
`brief` -> `research` -> `examples` + `ux` -> `spec` -> `slices` + `forecast` -> `test-plan` -> code -> `review/` -> `rollout` -> `outcome` -> `retro`

All of it lives in `work/<id>-<slug>/` as short markdown files, so people and agents read the same thing. If your team keeps them in a wiki or tracker instead, keep the same names and link from the ticket.

## Who does what

| Artifact / gate | PO | PM | BA | UX | QA | Dev |
|---|---|---|---|---|---|---|
| brief.md (frame, decisions, pitch) | **owns** | adds | adds | adds | reads | adds |
| research.md | reads | | reads | **owns** | reads | |
| examples.md | adds | | **owns** | adds | adds | adds |
| ux.md | reads | | reads | **owns** | adds | reads |
| spec.md | approves | | adds | adds | adds | **drafts** |
| slices + forecast.md | reads | **owns forecast** | | | adds | **owns slices** |
| test-plan.md | reads | | adds | | **owns** | adds |
| review/ (goldfish) | reads | | reads | reads | reads | reads |
| rollout.md | reads | adds comms | | | adds | **owns** |
| outcome.md | **owns** | adds | adds | adds | | |
| status.md | reads | **owns** | | | | |
| retro.md | all | all | all | all | all | all |
| **G1 Bet** | **decides** | advises | | advises | | advises |
| **G2 Ready** | signs | | signs if rules involved | signs if UX changes | **signs** | **signs** |
| **G3 Merge** | | | | | | **decides** |
| **G4 Release** | informed | informed | | | advises | **peer approver** |
| **G5 Outcome** | **decides** | advises | | advises | | |

Ops and support: they start `flow-bug` with a report, get the comms note from `rollout.md`, and join postmortems.

## How non-developers run skills
You do not need an IDE. Any assistant that supports Agent Skills (Claude, GitHub Copilot Chat) can run them; say "run grill on this idea" or "use example-map on this story". Attach or link the artifacts it needs, and save the output back to the work item.
