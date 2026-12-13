---
name: flow-bug
description: Run the bug flow - reproduce, diagnose, fix with a regression test, verify independently, and learn if it was serious. Use only when the user asks for the bug flow, or for any defect that is not an obvious one-liner. QA, support or PO can start it with a report.
---
# flow-bug

## Entry
A report with: what happened, what was expected, where, how often. QA or support fills this in.

## Steps
1. Builder runs `debug-systematically`: red loop, minimize, hypotheses, bisect.
2. Fix the cause; the red loop becomes the regression test (`tdd-cycle`).
3. Goldfish: `goldfish-review` in **verify** mode.
4. **[Gate G3: merge]**
5. If severity is high (users hurt, data wrong, money or security involved): `postmortem`, then **[Gate: actions accepted]** by the owning lead.
6. QA: add a charter to `test-charter` if this area keeps breaking.

## Exit
The regression test is in the suite. For severe bugs, postmortem actions have owners.
