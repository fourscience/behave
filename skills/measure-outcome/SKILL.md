---
name: measure-outcome
description: Check after release whether the change achieved its success measure, and decide keep, iterate or roll back. Use 1-4 weeks after a release, or when a PO or PM asks "did it work?". Closes the loop most delivery processes never close.
---
# measure-outcome

Lineage: Lean Startup build-measure-learn, OKRs done honestly, DORA outcome metrics, Goodhart's law.

## Steps
1. Read the success measure from `brief.md`. If there was none, say so plainly: this is a finding.
2. Gather the data: product metric, support tickets, user feedback, operational signals.
3. Compare against the baseline. State confidence honestly (sample size, seasonality, other changes).
4. Decide: keep, iterate (new pitch), or roll back or remove. Removing unused features is a valid outcome.

## Output
`outcome.md`: measure, baseline, result, confidence, decision.

## Done when
A decision is recorded with an owner.

## Guards against
Shipping as the finish line, feature graveyards, metrics turned into targets.
