# Spec: GitHub App connect

- Brief: [brief.md](brief.md) · Examples and UX states: [examples.md](examples.md) · Decision: [ADR 0003](../../docs/adr/0003-github-app-for-repository-access.md)
- Status: G1 and G2 approved by the PO on 2026-12-15 (goldfish ready, review 6). Revision 6. Reviews: [reviews.md](reviews.md). Slices: [slices.md](slices.md)

## Problem
To connect a GitHub **source** today, an admin pastes a token. The token usually reaches more repositories than it should,
never expires, is copied into every source, and is handed to every **runner** (see the brief).

## Users
- **Instance admin**: creates the **GitHub App** once per Helion instance.
- **Project admin**: connects repositories as sources (the role that adds sources today).
- **Runner** (machine): pushes a builder branch.

## Success measure
At least 70% of new GitHub sources are added through the app in the 28 days after release. Query on `activity` in that window,
counting `action = 'source.added'` and `detail->>'kind' = 'github'`: the rows with `detail->>'via' = 'app'` divided by all of them (E2.11).
RepoSetup logs `repo.created`, and reattaches log `source.reconnected`; neither is counted.

## Non-goals
- Creating repositories through the app. RepoSetup (`apps/server/src/routes/runners.ts:137-219`) keeps its account token.
- Installing the app on GitHub Enterprise Server. Token sources cover that case. `GITHUB_URL`/`GITHUB_API_URL` exist for tests and
  are not a supported GHES path.
- Migrating existing token sources, or removing the token form.
- Acting on GitHub as the user. The user token only builds the connect offer, and then it is revoked.
- Fixing token exposure on the runner's git command line (`apps/server/runner/helion-runner.mjs:149`) or adding `APP_SECRET` rotation.
  Both problems exist today, and short-lived tokens make the first one smaller. Each is logged as a follow-up.
- Signing in to Helion with GitHub.

## Behavior
Rules R1 to R7 with examples E1.1 to E6.6 are in [examples.md](examples.md), along with the UX states. Decisions settled there:
- OAuth always runs as the person, and offers are built from what that user can see on GitHub (E2.2, E2.3).
- *work* and *tracker* need `push` on GitHub (E2.4, E3.3, E6.5). Token permissions follow purposes: *context* gets read, *tracker* also gets issues write,
  and *work* gets everything (E4.7, E4.8). The app asks for no Workflows permission (R7).
- Installation sources can't be forged or re-pointed through the plain source API (R3).
- GitHub base URLs are instance settings only (R3).
- `tokenFor` is lazy and is the only way to get a credential for any source kind. `push` tokens are never cached and get no workflows permission (R4, R5).
- Repository id, not name (E4.6).
- Reattaching works within the same project only (E6.5).
- The old webhook route never reaches installation sources (E6.6).

## Interfaces
Routes, all under `/api`:
- `POST github-app/manifest` takes `{organization?}` and returns the form target and manifest
- `GET github-app/manifest/callback`
- `GET github-app` and `DELETE github-app` (instance admin). GET returns `{status: 'none'}`, `{status: 'ready', slug, owner, html_url}` or
  `{status: 'unreadable', error}` (E1.7). `POST github-app/manifest` returns 409 while any app settings exist. The app is named `Helion <random>`,
  because GitHub app names must be unique. Callback errors redirect to the admin page with a fixed code (`expired`, `exists`, `secret`,
  `forbidden` or `conversion`), never free text from the query, except GitHub's own
  conversion error, which is shown after a fixed prefix and cut to 200 characters.
- `GET projects/:key/sources` (existing) gains `github_app: {slug} | null`, and `status` and `status_reason` on each source
- `GET github-app/oauth/callback`
- `GET github-app/setup`
- `POST projects/:key/github-app/connect`
- `GET projects/:key/github-app/offers/:id`
- `POST projects/:key/github-app/offers/:id/sources`, which takes a body of `[{repository_id, name, purposes, notes?, base_branch?}]` and is one batch that uses up the offer
- `POST runner/jobs/:id/token` returns `{push_token, push_token_expires_at}`. The runner's `VERSION` becomes `'2'`
- `POST hooks/github-app`

Tables (one migration):
- `instance_secrets(key pk, value_enc, meta jsonb, updated_at)`, which holds the app (`key = 'github_app'`)
- `oauth_states(id pk, hash, user_id, project_id null, step, expires_at, used_at)`
- `connect_offers(id pk, user_id, project_id, installations jsonb, expires_at, used_at)`
- `integrations.status` (`connected` | `disconnected`, default `connected`) and `integrations.status_reason`

## Token use sites (every one goes through `tokenFor` once the source token is gone)
- `apps/server/src/integrations/index.ts`: 24 and 33 (loaders stop decrypting), 56-67 (`gh()` base URL and token), 109 and 339 (hard-coded
  `https://github.com`, which becomes `GITHUB_URL` for installation sources), 192-194 (Jira), 246-248 (Confluence), 298-302 (Bitbucket), 339 and 346 (fetchReference, searchSource;
  also reached from `mcp.ts`:96 and 103), 351 (testSource), 360-361 (goldfish diff)
- `apps/server/src/routes/integrations.ts`: 44-49 (attach link and fetchReference), 75 and 78 (`trackerFor`), 146 (test), 154 (search), 162 (list PRs),
  186 (import), 203 and 222 (create issue), 243-247 (refresh link), 263-265 (sync PR)
- `apps/server/src/runners/jobs.ts`: 64-65 (`repoFor` with an explicit source: E4.7 refuses non-work installation sources), 65 and 70 (must not mint, E4.5), 74-84 (`cloneUrl`, R3), 127-129 (dispatch), 163 and 173 (push token, `use = push`),
  201-203 (ensurePR), 326-333 (comment), 344 (merge)
- `apps/server/src/routes/runners.ts`: 101 (GitHub Actions runner source, must not mint, E4.5)
- `apps/server/src/routes/runners.ts`: 215 (RepoSetup's `commitFiles` passes the account token explicitly, because the lazy client finds no
  stored token on the `returning` row; the fake GitHub server in `runners.test.ts:39` starts checking `authorization` on these paths, and
  the test at :251-254 asserts that there is no `warning`). The rest of RepoSetup (137-219) is unchanged.

## Modules touched
- `apps/server`:
  - config: `GITHUB_URL`, `GITHUB_API_URL` (read at call time), the `APP_SECRET` guard
  - the migration above
  - `integrations/index.ts`: `tokenFor`, JWT, minting, cache, lazy client, `/repositories/{id}` paths
  - a new `routes/github-app.ts`
  - `routes/integrations.ts`: R3 guards, E6.6 filter, the app webhook, `source.connected` logging
  - `runners/jobs.ts` and `routes/runners.ts`: push tokens, refresh endpoint, E5.5 error
  - `runner/helion-runner.mjs`: refresh before push, redaction, version bump
- `apps/web`:
  - new Admin › GitHub App page, linked from Profile for instance admins
  - Sources: *Connect GitHub*, picker, disconnected state, an installation-source edit form with only name, purposes, notes and base branch, no webhook URL on installation cards
- Docs: README setup section, `.env.example` (`GITHUB_URL`/`GITHUB_API_URL`, commented out with their defaults), GLOSSARY

## Slices (`slice-work` sets detail after G2)
1. Instance admin creates the app (R1). Tier: risky.
2. `tokenFor`, lazy client, base-URL settings and R3 guards, with no behavior change for token sources (R3, R4). Tier: risky.
3. Connect offer, picker and installation sources (R2). Tier: risky.
4. Per-job runner tokens and refresh (R5). Tier: risky.
5. App webhooks, the disconnected state and the old-route filter (R6). Tier: normal.

Flow: `flow-risky-release` for slices 1 to 4, `flow-feature` for 5. Appetite: 2 weeks.

## Risks (premortem)
- **Linking what you can't see, or writing where you can only read:** E2.3, E2.4, E3.3, E2.9.
- **Forging or re-pointing a source:** E3.1 to E3.4. Tokens only go to `GITHUB_API_URL` and `GITHUB_URL`.
- **Strangers installing a public app:** harmless. Without an offer, nothing is linked, and their webhooks match no source.
- **Private key leak:** E1.2, E1.4, E1.7.
- **A call path that skips `tokenFor`:** `Source.token` and the `Integration & { token?: string }` parameter types (integrations/index.ts:84-153, 192, 298-326)
  are removed, so the compiler finds every leftover except `as never` casts (runners.ts:215 is the known one).
  The fake rejects non-installation tokens (E4.1).
- **A prompt-injected builder adds a workflow that runs with repository secrets:** runner push tokens have no workflows permission (E5.1).
- **A context source used for writes:** read-only tokens (E4.7).
- **Tokens that live on after a disconnect:** caches are dropped on E1.8, E4.4, E6.3 and E6.4. Tokens already handed out stay valid on GitHub until they expire (at most 1 hour).
- **Runs over an hour, and old runners:** E5.2, E5.5.
- **No public URL:** API calls work but webhooks don't arrive. The admin page warns about this.
- **Branch protection blocks the bot at G3:** GitHub's error is shown on the gate, as today.

## Rollout
No flag is needed, because nothing changes until an instance admin creates the app. Rollback is E1.8. Token sources are unaffected.
Slice 2 changes the token path for every source, so its tests must pass unchanged on token sources before merge.
`plan-rollout` runs for slices 1 to 4 before G4.

## Open questions
None in the spec. At G2 the PO confirms the decisions listed under Behavior.
