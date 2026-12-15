# Bug: PR links and references stop saving after a few uses on one connection

- Flow: `flow-bug`
- Found by: the S2 builder of work/0001, confirmed by the S2 goldfish verify (2026-12-15)
- Status: fixed; goldfish verify PASS (each revert turns its own test red); waiting for G3

## Symptom
`upsertLink` (`apps/server/src/integrations/index.ts`) and `upsertRef` (`apps/server/src/routes/integrations.ts`) fail with
"there is no unique or exclusion constraint matching the ON CONFLICT specification". This starts around the 6th run of the
statement on a pooled connection. Because of it, PR linking on job finish, webhooks, pushing an issue, link refresh and attaching
references all fail on a long-running server.

## Reproduce
`apps/server/test/link-upsert.test.ts` sets `plan_cache_mode = force_generic_plan` on the test database, so the first call already
uses the generic plan, then calls each upsert 8 times. Before the fix both tests failed with the error above.

## Cause
postgres.js prepares statements. Both statements passed the all-zero uuid as a bound parameter inside the ON CONFLICT target
(`coalesce(source_id, $n::uuid)`). Postgres matches that target to a unique index by expression, and the indexes in
`migrations/005_sources.sql` hold the literal `'0000…'::uuid`. A custom plan substitutes the value and matches. Once Postgres switches
to a generic plan (the default after 5 executions), the parameter stays a parameter, and nothing matches.

## Fix
Inline the literal in both ON CONFLICT targets, so they match the index text exactly. Remove the unused `ZERO` constant, and remove the
`freshConnections()` workaround from `apps/server/test/github-app-tokens.test.ts`.

## Learn
Other ON CONFLICT targets were checked: no other statement interpolates a value into one (`grep -rn "on conflict" src`).
Rule for review: never bind a parameter inside an ON CONFLICT target or a partial index predicate. Write it as a literal.
