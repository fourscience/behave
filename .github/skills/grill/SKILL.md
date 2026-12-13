---
name: grill
description: Interrogate an idea, plan or design one question at a time until every decision branch is resolved. Use before any spec, pitch or non-trivial change, or when someone says "grill me", "poke holes", "what am I missing". Works for any role (PO, UX, BA, dev). Not for small, obvious fixes.
---
# grill

Lineage: Socratic method, Polya ("understand the problem"), Matt Pocock's grill-me.

## Steps
1. Restate the goal in one sentence. Get it confirmed before going on.
2. Sketch the decision tree: who it is for, scope, constraints, risks, success signal.
3. Ask ONE question at a time. Always offer your recommended answer, so the person can just say "yes".
4. If the repo, docs or glossary can answer a question, look it up instead of asking.
5. Record each answer as a decision the moment it is made.
6. Stop when no branch is open. Do not invent extra questions to look thorough.

## Questions worth asking
- Who exactly has this problem, and what do they do today?
- What happens if we do nothing?
- What is explicitly out of scope?
- What observable signal proves it worked?
- What is the riskiest assumption, and how could we test it cheaply?

## Output
`brief.md`, Decisions section: numbered decisions plus open questions (should be empty).

## Done when
The person confirms the decisions and there are zero open branches.

## Guards against
Building the wrong thing, questionnaires of 20 questions at once, silent assumptions.
