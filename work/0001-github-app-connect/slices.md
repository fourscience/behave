# Slices: GitHub App connect

Spec: [spec.md](spec.md). The order puts the riskiest assumption first: one `tokenFor` must serve every source kind without
breaking today's token sources. Each slice runs in its own fresh builder context, test-first, and then goes through goldfish
verify and G3. Flaky baseline: `apps/server/test/flow.test.ts` (around :156) failed once in 3 runs before any change.

## S1. Admin creates the GitHub App (tier: risky). G3 approved 2026-12-15
- Why: R1. Nothing else can be demoed without an app.
- Server:
  - migration: `instance_secrets` and `oauth_states`
  - config: `GITHUB_URL` and `GITHUB_API_URL`, read at call time, plus the `APP_SECRET` guard
  - `routes/github-app.ts`: manifest, manifest callback, GET and DELETE
- Web: the Admin › GitHub App page, linked from Profile for instance admins.
- Examples: E1.1 to E1.7. E1.8 is limited to removing the settings and the reminder, because sources come in S3.
- Blocked by: none.
- Notes from goldfish verify:
  - The web page has no automated test, because `apps/web` has no test setup; E1.1's form post is covered only on the server.
  - In the E1.7 state the page offers *Delete* but not *Try again*, on purpose.
  - Removing used and expired `oauth_states` rows is a follow-up.

## S2. `tokenFor`, lazy clients, base URLs and R3 guards (tier: risky). Goldfish verify: PASS
- Why: R3 and R4. This is the riskiest change, because it touches every source kind. Token sources must behave exactly as today.
- Server:
  - `tokenFor(source, use)` returning `{token, expires_at}`, the JWT, minting and the cache
  - `Source.token` and the `& {token?}` parameter types are removed
  - every use site in the spec
  - the `/repositories/{id}` paths
  - the R3 guards on POST and PUT
  - the RepoSetup explicit token, with the fake checking `authorization`
- Examples: E3.1 to E3.4 and E4.1 to E4.8. Installation sources are seeded directly in the database for tests.
- Blocked by: S1 (the app's private key and id).

- Notes from S2 verify:
  - E4.4 returns 502, and marking the source *disconnected* waits for S3 (`TODO(S3)` in `mint()`).
  - An empty `secret` on PUT is ignored, and an omitted `base_branch` clears it, as for token sources.
  - RepoSetup's token is checked in `github-app-tokens.test.ts`; `runners.test.ts` is left unchanged.
  - The pre-existing upsert bug is fixed under work/0002.

## S3. Connect offer, picker and installation sources (tier: risky)
- Carried over from S2 verify, must do:
  - `DELETE /api/github-app` calls `dropTokenCache()` (E1.8).
  - Mark sources *disconnected* on E4.4 and replace the "not set up" message with the E1.8 reason.
  - Until S5 ships, installation sources can receive unsigned events on the old webhook route, so pull the E6.6 filter into S3.
- Why: R2. This is the walking skeleton: a person can connect a repository end to end.
- Server:
  - migration: `connect_offers`, `integrations.status` and `status_reason`
  - connect, the OAuth callback, setup, the offer, and adding sources from it (including reattach, E6.5)
  - `source.added` detail
  - the sources list gains `github_app`
- Web: *Connect GitHub*, the picker, the source card (connected, disconnected, *Reconnect*), and the edit form for installation sources.
- Examples: E2.1 to E2.12, E6.5, and the rest of E1.8.
- Blocked by: S2.

## S4. Runner push tokens and refresh (tier: risky)
- Why: R5.
- Server: `push` tokens at claim time, `POST runner/jobs/:id/token`, the E5.5 error, and the workflow-error mapping.
- Runner: refresh before push, redaction, `VERSION` 2.
- Examples: E5.1 to E5.5.
- Blocked by: S2.

## S5. App webhooks and lifecycle (tier: standard)
- Why: R6.
- Server: `/api/hooks/github-app`, the installation and repository events, the cache drops, and the old-route filter.
- Web: hide the old webhook URL on installation source cards.
- Examples: E6.1 to E6.4 and E6.6.
- Blocked by: S3.

## Graph
S1 → S2 → S3 → S5, and S2 → S4. There are no cycles.
