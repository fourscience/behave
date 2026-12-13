---
name: postmortem
description: Write a blameless postmortem with a timeline, contributing factors and a few owned actions after an incident, failed release or costly bug. Use once service is restored. Works for non-technical failures too (a missed launch, a wrong requirement).
---
# postmortem

Lineage: Etsy and Google SRE blameless postmortems, Richard Cook's "How Complex Systems Fail", Safety-II, Toyota A3, critiques of 5 Whys.

## Steps
1. Timeline from logs and records, not memory.
2. Impact: who, how long, how bad.
3. Contributing-factor tree. No single root cause, and no person's name as a cause.
4. What went well and should be kept.
5. At most 5 actions (prevent, detect, mitigate), each with an owner and a date.

## Output
`postmortem.md`.

## Done when
Actions are tracked and the document was reviewed with the people involved.

## Guards against
Blame, single-cause stories, action lists nobody finishes.
