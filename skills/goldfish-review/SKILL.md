---
name: goldfish-review
description: Review an artifact (brief, spec, UX states, plan, or a code diff) in a fresh context that has never seen the author's conversation. Four modes - explain (can a stranger explain it back?), critique (adversarial edge cases and gaps), ready (go/no-go for building), verify (does the change match its spec, with tests that really fail when broken). Use before any human approval gate and before marking a slice done.
---
# goldfish-review

Lineage: Google's Elephant-Goldfish Model (fresh-context reviewers), peer review as change control (DORA), ML holdout sets and StrongDM's hidden scenarios, N-version programming (Knight and Leveson showed independent versions still fail together, which is why model diversity matters).

## Hard rules
- Run in a FRESH context (the `goldfish` agent). If you cannot get one, stop and say so. Do not review in the author's session.
- Inputs: only the artifact, the files it references, the glossary, and for verify mode the diff and tests. Never the author's chat, plan or handoff.
- Prefer a different model from the author's when the tool allows it.
- You report. You do not fix.

## Modes
**explain**: Explain the artifact's intent, scope and design back in your own words in under 10 lines. List everything you had to guess. Any guess is a finding for the author.

**critique**: Hunt for edge cases, hidden dependencies, contradictions, missing failure modes, security or privacy gaps, and simpler alternatives. Use several lenses (user, operations, security, data, "zoom out": does it fit the surrounding system?).

**ready**: Go/no-go. Could a builder start with no questions? Are names, files, interfaces, data shapes and examples present and unambiguous?

**verify** (code):
1. Derive your own checks from the acceptance examples and run them.
2. Axis A, spec fidelity: does the diff do what the spec says and nothing more?
3. Axis B, quality: correctness, error handling, security, naming, structure.
4. Mutate one assertion or one line of logic: do the tests go red? If not, the tests are decorative.
5. Any deleted, skipped or weakened test is an automatic FAIL unless the spec says so.

## Output
`review/<mode>-<date>.md`: verdict (PASS / FAIL / GO / NO-GO), findings each with what, where, consequence, suggested fix, and severity (block / should / nit).

## Done when
The human owner has decided on every blocking finding.

## Guards against
Self-grading, plausible-but-wrong work, rubber-stamp approvals, tests that cannot fail.
