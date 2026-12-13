---
name: test-charter
description: Plan risk-based testing for a slice or release - which risks need automated checks, which need exploratory sessions, and the charters for those sessions. Use when QA prepares for a feature, a release, or after an incident in an area. Complements, never replaces, automated tests.
---
# test-charter

Lineage: risk-based testing, Elisabeth Hendrickson's exploratory testing charters, the testing pyramid and its alternatives.

## Steps
1. List the risks from the spec, examples, premortem and past incidents in this area.
2. For each risk decide: automated check (and at which level), exploratory session, or accepted risk (with who accepted it).
3. Write charters: "Explore <target> with <resources> to discover <information>." Timebox 30-90 minutes.
4. After each session, log findings, bugs and new questions. Feed repeat bugs back into automated tests.

## Output
`test-plan.md` with the risk table, charters and session notes.

## Done when
Every high risk has an automated check or a completed charter, or an explicit owner who accepted it.

## Guards against
Testing only the happy path, QA as a final gate that finds everything too late, test plans that copy the spec.
