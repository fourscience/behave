# Spec: GitHub App connect

- Brief: [brief.md](brief.md) · Examples and UX states: [examples.md](examples.md) · Decision: [ADR 0003](../../docs/adr/0003-github-app-for-repository-access.md)
- Status: draft for G2 (ready). Goldfish review 1: not ready (4 blockers); this revision addresses them.

## Problem
To connect a GitHub **source** today, an admin pastes a token. The token usually reaches more repositories
than it should and never expires. Helion copies it into every source and hands it to every **runner** (see the brief).

## Users
- **Instance admin**: creates the **GitHub App** once per Helion instance.
- **Project admin**: connects repositories as sources (the role that adds sources today).
- **Runner** (machine): pushes a builder branch.

## Success measure
In the first 4 weeks after release, at least 70% of new GitHub sources added from the Sources page are
**installation sources**. Sources created by RepoSetup are left out of the count, because they stay **token sources**.

## Non-goals
- Creating repositories through the app. RepoSetup (`apps/server/src/routes/runners.ts:154-215`, `project_secrets.github_account`) keeps its token.
- Installing the app on GitHub Enterprise Server. Token sources cover it.
- Migrating existing token sources, or removing the token form.
- Acting on GitHub as the user. The user token is used only to build the connect offer, and then discarded.
- Fixing token exposure on the runner's git command line (`apps/server/runner/helion-runner.mjs:149`) and adding
  `APP_SECRET` rotation. Both problems exist today, and short-lived tokens shrink the first. Each is logged as a follow-up.
- Signing in to Helion with GitHub.

## Behavior
Rules R1 to R7, with examples E1.1 to E6.6, are in [examples.md](examples.md), along with the UX states.
Decisions settled there:
- The person always authorizes through OAuth as themselves, and the picker only offers repositories that this user can see (B2).
- An installation source can only be created or re-pointed through the connect flow (B3).
- The app is public by default, or private to one organization (B4).
- Sources are matched by repository id, not by name.
- Runner tokens include `workflows: write`.
- The old per-project webhook route ignores installation sources.

## Token use sites (every one must go through `tokenFor`)
All of these read `Source.token` from `getSource`/`getIntegration` (`apps/server/src/integrations/index.ts:24,33`).
That loader now fills the token with `tokenFor`:
- `routes/integrations.ts`: 44-47 (link), 146 (test), 154 (search), 162 (list PRs), 186 (refresh reference), 203 and 222 (create issue),
  243-245 (refresh link), 263-265 (sync PR)
- `integrations/index.ts`: 339 and 346 (fetchReference and searchSource, also reached from `mcp.ts:96,103`), 351 (testSource),
  360-361 (goldfish diff)
- `runners/jobs.ts`: 127-129 (dispatch), 163 and 173 (push token: minted separately, R5), 201-203 (ensurePR), 326-333 (comment), 344 (merge)
- `routes/runners.ts`: 101 (GitHub Actions runner source)
- Not changed: `routes/runners.ts`: 154-215 (RepoSetup, a non-goal)

## Modules touched
- `apps/server`:
  - config: the `APP_SECRET` guard (E1.4)
  - a new migration: `instance_secrets` for the app settings, `oauth_states`, `connect_offers`, and `integrations.status` and `status_reason`
  - `integrations/index.ts`: `tokenFor`, the JWT, minting, a cache keyed by installation, repository and permissions, and the loader change
  - a new `routes/github-app.ts`: the manifest flow, admin settings, the OAuth callback, the setup URL, the offer and its picker
  - `routes/integrations.ts`: the R3 guards, the E6.6 skip, and the app webhook
  - `runners/jobs.ts` and `routes/runners.ts`: per-claim tokens and the refresh endpoint
  - `runner/helion-runner.mjs`: refresh before push, redaction, and the version header
- `apps/web`: a new Admin › GitHub App page (instance admins, linked from Profile), and Sources (*Connect GitHub*, the picker, the disconnected state)
- Docs: README (setup), GLOSSARY (terms added), this ADR

## Slices (`slice-work` sets the detail after G2)
1. Instance admin creates the app (R1). Tier: risky.
2. Connect offer, picker and installation sources, with the R3 guards (R2, R3). Tier: risky.
3. `tokenFor` at every token use site (R4). Tier: risky.
4. Per-job runner tokens and refresh (R5). Tier: risky.
5. App webhooks, the disconnected state, and the old-route skip (R6). Tier: normal.

Flow: `flow-risky-release` for slices 1 to 4, and `flow-feature` for 5. Appetite: 2 weeks (raised from 1 after review).

## Risks (premortem)
- **Linking repositories the person can't see**: E2.2, E2.3 and E2.8. Offers are built server-side from the user's own view.
- **Forging a source through the plain API**: E3.1 to E3.3. Tokens are only ever sent to `api.github.com` and `github.com`.
- **A strange installation on a public app**: harmless. Without an offer it links to nothing, and its webhooks match no source.
- **Private key leak**: E1.2, E1.4 and E1.7. The key is encrypted, never returned, and refused with the default `APP_SECRET`.
- **A call path that skips `tokenFor`**: the loader is the only source of tokens. The fake GitHub server rejects anything
  except installation tokens for installation sources (E4.1).
- **Runs longer than an hour, and old runners**: E5.2 and E5.5.
- **No public URL on self-hosted instances**: API calls work, but webhooks don't arrive. The admin page warns about this.
- **Branch protection blocks the bot at G3**: GitHub's error is shown on the gate, the same way merge errors are today.

## Rollout
No flag is needed, because nothing changes until an instance admin creates the app. To roll back, delete the app settings (E1.8).
Token sources are not affected. `plan-rollout` runs for slices 1 to 4 before G4.

## Open questions
None left in the spec. The PO confirms the decisions listed under Behavior at G2.
