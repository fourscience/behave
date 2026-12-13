# How we work here

This repo uses a small set of Agent Skills, five agents and a few flows. Read `docs/METHOD.md` for the reasoning; this file is the short version.

## Pick a flow (process cost follows risk)
| Situation | Flow |
|---|---|
| Small, reversible, already clear | `flow-lite` |
| New capability, UX change, cross-module | `flow-feature` |
| Something is broken | `flow-bug` |
| Refactor, framework swap, schema change | `flow-migrate` |
| Data, auth, money, public API, one-way door | `flow-risky-release` |
| An unknown blocks the work | `spike` |

## Where things live
- Work items: `work/<id>-<slug>/` (brief, examples, ux, spec, reviews, rollout, outcome, retro)
- Vocabulary: `GLOSSARY.md`. Decisions: `docs/adr/`.

## Agents
- **elephant**: the main session; holds context, runs skills with the human, delegates.
- **scout**: read-only research, returns facts with file:line references.
- **builder**: one slice per fresh context, test-first.
- **goldfish**: fresh-context reviewer; explain / critique / ready / verify; never edits.
- **scribe**: handoffs, status, drift checks; docs only.

## Non-negotiables
1. No artifact passes a human gate without a goldfish review.
2. Never delete, skip or weaken a test to make it pass.
3. One slice per builder context. Long or noisy context means `handoff` and start fresh.
4. Smallest change that fully solves the task (`do-less`), and say what was skipped.
5. Use glossary terms. New terms go into `GLOSSARY.md`.
6. Humans own the gates: G1 Bet (PO), G2 Ready (PO + dev + QA), G3 Merge (dev), G4 Release (peer approver), G5 Outcome (PO).

## Project commands
<!-- Fill in per repo: how to build, test, lint, run. Keep this file under 100 lines. -->
