---
name: forecast
description: Produce probabilistic delivery ranges from historical throughput or reference classes. Use when someone asks "when will it be done", "how much fits in this quarter", or wants a date for a plan. Never gives a single date.
---
# forecast

Lineage: Monte Carlo forecasting, reference class forecasting (Kahneman, Flyvbjerg), Little's Law.

## Steps
1. Count the remaining slices. If the work is not sliced, slice it first or use a reference class.
2. Take recent weekly throughput (finished slices per week), at least 8 weeks if available.
3. Simulate about 10,000 runs by sampling those weeks. Report the 50%, 85% and 95% dates.
4. State the assumptions and what triggers a re-forecast (scope grows by 20%, throughput drops, etc.).

## Output
`forecast.md`.

## Done when
There are ranges with confidence levels, stated assumptions and a re-forecast trigger.

## Guards against
Story-point theatre, the planning fallacy, dates promised from gut feel.
