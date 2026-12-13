---
name: status-brief
description: Write a short status update from the artifacts (tickets, forecasts, reviews, risks), not from memory. Use when a PM, PO or lead needs a weekly update, a steering-committee note, or a stakeholder answer to "where are we".
---
# status-brief

Lineage: Toyota A3 reports, Kanban flow metrics, "show, don't tell" status.

## Steps
1. Outcome we are aiming for (from the brief).
2. Progress: slices done / remaining, and the current forecast range (from `forecast.md`).
3. Risks: changes since last update, with tripwires that fired.
4. Decisions needed, each with an owner and a deadline.
5. Keep it to 10-15 lines. Link to artifacts instead of copying them.

## Output
`status.md`, or a message ready to paste.

## Done when
A reader knows what changed, what is at risk, and what they must decide.

## Guards against
Watermelon reporting (green outside, red inside), status meetings that only read out the board.
