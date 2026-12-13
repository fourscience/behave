---
name: model-domain
description: Build and sharpen the shared domain glossary and context boundaries by challenging terms with edge cases. Use when terms are ambiguous, a concept is new, different departments use different words for the same thing, or agents keep misnaming things.
---
# model-domain

Lineage: DDD ubiquitous language and bounded contexts, Event Storming, Matt Pocock's grill-with-docs.

## Steps
1. Extract the terms and domain events from the brief, examples or code.
2. For each term: definition, example, counter-example, owning context or team.
3. Stress-test with edge cases. Split overloaded terms ("account" meaning two things becomes two terms).
4. Update `GLOSSARY.md`. Record contested choices with `write-adr`.

## Output
`GLOSSARY.md` changes.

## Done when
Names in tickets, designs and code match the glossary.

## Guards against
Synonyms, translation loss between business and tech, agents inventing vocabulary.
