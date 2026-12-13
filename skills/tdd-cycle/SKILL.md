---
name: tdd-cycle
description: Implement behavior with strict red-green-refactor, one test at a time, starting from acceptance examples. Use for any slice or bug fix with testable behavior, whether a human or an agent writes the code.
---
# tdd-cycle

Lineage: XP and Kent Beck's TDD (test list), Beck's augmented coding, Fucci et al. (short uniform cycles matter most).

## Steps
1. Write a test list from the acceptance examples.
2. RED: one failing test through the public interface. See it fail for the right reason.
3. GREEN: the least code that passes. Run the whole suite.
4. REFACTOR while green. Commit structure changes and behavior changes separately.
5. Repeat until the test list is empty.

## Hard rule
Never delete, skip or weaken a test to make it pass. If a test looks wrong, stop and ask the human.

## Output
Small commits and a green suite.

## Done when
Every acceptance example has a passing test.

## Guards against
Test-cheating, coding ahead of tests, huge unreviewable diffs.
