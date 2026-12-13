---
name: example-map
description: Turn a story or rule set into rules, concrete examples and open questions (Example Mapping), then into Given/When/Then acceptance examples. Use when BA, QA and PO need shared, testable acceptance criteria, or when a rule has edge cases nobody has written down.
---
# example-map

Lineage: Matt Wynne's Example Mapping, BDD / Specification by Example, the V-model (each spec level paired with a test level).

## Steps
1. Write the story in one line.
2. List the business rules. One rule per line.
3. For each rule, give 1-3 concrete examples with real-looking values, including at least one edge case or "unhappy path".
4. Collect questions that nobody can answer yet. Each question gets an owner.
5. Convert examples to Given/When/Then.
6. If a story has more than about 5 rules or many questions, it is too big: split it or send it back to shaping.

## Output
`examples.md`: rules, examples, questions, Given/When/Then.

## Done when
Every rule has at least one example, and no blocking question is open.

## Guards against
Vague acceptance criteria, edge cases found in production, BA/QA/dev each holding a different picture.
