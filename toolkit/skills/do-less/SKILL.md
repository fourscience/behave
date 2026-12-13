---
name: do-less
description: Climb the smallest-change ladder before writing code or adding anything. Use on every coding task, and whenever a solution, spec or design feels big.
---
# do-less

Lineage: YAGNI, KISS, Lean waste. Credit: DietrichGebert/ponytail ("the smallest change that fully solves the task").

## Ladder
1. Is it needed at all?
2. Can existing code, a library or a platform feature do it?
3. Is it configuration?
4. The minimal code. Never cut validation, error handling, security or tests to get there.

End the reply with what was skipped and any risk that creates.

## Done when
Nothing can be removed without failing a requirement.

## Guards against
Over-engineering, speculative abstractions, agent code bloat.
