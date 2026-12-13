---
name: debug-systematically
description: Diagnose a bug or regression with a reproduce, minimize, hypothesize, test and bisect loop. Use for any bug that is not an obvious one-line fix, flaky tests, and performance regressions.
---
# debug-systematically

Lineage: Zeller's scientific and delta debugging, git bisect, Kepner-Tregoe IS / IS NOT, Matt Pocock's diagnosing-bugs.

## Steps
1. Build a fast loop that goes red on this bug. No loop, no fix.
2. Minimize the reproduction. Write down what IS and IS NOT affected.
3. List hypotheses. Each gets a prediction and a cheap experiment.
4. If a known-good version exists, bisect.
5. Fix the cause, not the symptom. Keep the loop as a regression test.

## Output
`debug-log.md`.

## Done when
The test is red before the fix and green after, and the cause is explained in one paragraph.

## Guards against
Shotgun changes, symptom fixes, "works on my machine".
