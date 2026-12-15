# Examples: GitHub App connect

Rules, then concrete examples as Given/When/Then. Each example is meant to become a test. In tests, GitHub is the fake GitHub server in
`apps/server/test/runners.test.ts:39`, extended with app, OAuth and installation endpoints. Helion reaches it through the
instance settings `GITHUB_URL` and `GITHUB_API_URL` (R3). Helion reads these at call time, so a test sets them once the fake's port is known.
Time comes from an injectable clock. Runner tests for installation sources stop at the claim payload, the token endpoint and the
runner's refresh logic. Pushing end to end is still covered by today's token-source test, which uses a local bare repository.
Terms (GLOSSARY): **GitHub App**, **installation**, **installation source**, **token source**, **connect offer**, **disconnected**,
**instance admin**, **project admin**.

## R1. An instance admin creates the GitHub App once
Manifest fields: `name`, `url`, `redirect_url` = `/api/github-app/manifest/callback`,
`callback_urls` = [`/api/github-app/oauth/callback`], `setup_url` = `/api/github-app/setup`, `setup_on_update: true`,
`request_oauth_on_install: false`, `hook_attributes.url` = `/api/hooks/github-app`, `default_events` = [`pull_request`],
`default_permissions` from R7, and `public` from E1.6. Every URL is built from `PUBLIC_API_URL` (or the request host, as today).
- **E1.1** Given no GitHub App is configured, when an instance admin opens Admin › GitHub App and presses *Create GitHub App*,
  then the browser posts a form to `<GITHUB_URL>/settings/apps/new?state=<state>` whose `manifest` field holds exactly the fields above.
- **E1.2** Given GitHub redirects to `redirect_url` with a manifest `code` and a valid `state`, when Helion converts the code,
  then it stores the app id, slug, owner, client id, client secret, webhook secret and private key encrypted, and the page shows
  "GitHub App `<slug>` is ready". No API response ever contains the client secret, webhook secret or private key.
- **E1.3** Given a `state` that is unknown, already used, older than 10 minutes, issued to another user, or issued for another step,
  when any callback in R1 or R2 arrives, then nothing is stored and the page shows "This link expired. Start again."
  (The setup URL with no `state` is E2.7.)
- **E1.4** Given `NODE_ENV=production` and the default `APP_SECRET`, when an instance admin tries to create the app, or Helion
  needs an installation token, then it is refused with "Set APP_SECRET before using the GitHub App".
- **E1.5** Given a user who is not an instance admin, when they call `POST /api/github-app/manifest` (body `{organization?}`), `GET /api/github-app`
  or `DELETE /api/github-app`, then they get 403.
- **E1.6** Given the instance admin leaves *Organization* empty, then the form goes to `<GITHUB_URL>/settings/apps/new` with
  `public: true`. Given they enter `acme`, then it goes to `<GITHUB_URL>/organizations/acme/settings/apps/new` with `public: false`.
- **E1.7** Given the stored app settings can't be decrypted (for example, `APP_SECRET` changed), when the admin page loads, then it
  shows "Helion can't read the GitHub App settings. Delete them and create the app again", and every installation source fails with that message.
- **E1.8** Given a configured app, when the instance admin deletes the app settings (after confirming), then they are removed,
  the token cache is cleared, every installation source becomes *disconnected* with reason "GitHub App removed", and the page reminds the admin to delete the app on GitHub too.

## R2. A project admin connects repositories they can see on GitHub
The person always authorizes on GitHub as themselves (`/login/oauth/authorize`), and the connect offer is built with that user token.
- **E2.1** Given the app exists, when a project admin presses *Connect GitHub* on Sources (`POST /api/projects/:key/github-app/connect`),
  then Helion creates a `state` for the step `oauth`, bound to that user and project (single use, 10 minutes; steps are `manifest`, `oauth` and `install`), and redirects to
  `<GITHUB_URL>/login/oauth/authorize` with the app's client id and that `state`.
- **E2.2** Given GitHub redirects to the OAuth callback with `code` and a valid `state`, and the user still is a project admin, then
  Helion exchanges the code for a user token and lists `GET /user/installations`. For each installation of this app it lists
  `GET /user/installations/{id}/repositories`, using the user token. It stores the result as a **connect offer**: installation id,
  repository id, full name, and `push` (the repository's `permissions.push`), bound to the user and project for 10 minutes. It then revokes the user token
  (`DELETE /applications/{client_id}/token`), discards it and its refresh token, and redirects to the picker.
- **E2.3** Given the user can see `acme/api` but not `acme/secret` (both in installation 42), when the picker loads
  (`GET /api/projects/:key/github-app/offers/:id`), then it lists `acme/api` only, and adding `acme/secret` with that offer is refused with 403.
- **E2.4** Given the user has read but not `push` on `acme/docs`, then the picker shows it with only the *context* purpose available,
  and adding it with *work* or *tracker* is refused with 403 "You need write access on GitHub to make acme/docs a work or tracker source".
- **E2.5** Given an offer, when the admin adds `acme/api` as `backend` (purposes context and work) and `acme/web` as `frontend` in one request
  (`POST /api/projects/:key/github-app/offers/:id/sources`), then two installation sources are created with `config.installation_id = "42"`,
  `config.repository_id`, owner and repo, and no stored secret. The offer is then used up, and a second request with it gets 410.
- **E2.6** Given the offer has no repositories, when the picker loads, then it shows "No repositories are shared with Helion yet" and
  *Install on GitHub*, which links to `<GITHUB_URL>/apps/<slug>/installations/new?state=<state>`, a new `state` for the step `install`
  bound to the user and project.
- **E2.7** Given GitHub redirects to `setup_url` with `setup_action=install` or `update` and a valid `install` state, then Helion starts
  E2.1 again for that project. It ignores the `installation_id` query value. Given `setup_action=request`, then the page shows
  "An owner of the organization has to approve the install. Try again once they have." Given no `state` (installed straight from GitHub),
  then the page shows "Installed. Open a project's Sources and press Connect GitHub."
- **E2.8** Given no GitHub App is configured, when a project admin opens Sources, then *Connect GitHub* is not shown, the token form
  is shown as today, and a line says "Ask an instance admin to set up the GitHub App for one-click connect."
- **E2.9** Given `acme/api` is already an installation source in project A, when an admin of project B adds it from their own offer,
  then B gets its own source. Each project's link rests on its own admin's check.
- **E2.10** After the connect tests, no table row, job log or server log contains the fake's user token or refresh token value.

- **E2.11** Given sources are added, then each new source logs one `source.added` activity with `detail: {kind: 'github', via: 'app'}`
  (token sources log `via: 'token'`; reattaches log `source.reconnected`). These rows feed the success measure.
- **E2.12** Given the app is configured, when a project admin chooses *Use a token instead* and submits owner, repo and a token, then a token
  source is created exactly as today (same form, same fields, same `POST /sources`), and it behaves as today (E4.3). Connecting by hand
  stays available for every project, whether or not an app exists (PO decision at S1 G3, 2026-12-15).

## R3. Installation sources can't be forged or re-pointed
`GITHUB_URL` (default `https://github.com`) and `GITHUB_API_URL` (default `https://api.github.com`) are instance settings
(environment variables). Helion uses them for the manifest, OAuth, token minting, every call on an installation source and its clone URL.
For installation sources they are never read from `config`. Token sources keep `config.api_url` and `clone_url`, and their defaults, exactly as today (GHES).
- **E3.1** Given any `POST /api/projects/:key/sources` whose `config` contains `installation_id` or `repository_id`, then it is refused
  with 400 "Use Connect GitHub to add app sources".
- **E3.2** Given any source, token or installation, when `PUT /sources/:id` sends an `installation_id` or `repository_id` that differs from
  the stored value (including adding one to a token source), then it is refused with 400.
- **E3.3** Given an installation source, when `PUT` sends `owner`, `repo`, `api_url` or `clone_url` with a value that differs from the stored one,
  or sends a `secret`, then it is refused with 400. Protected keys that are left out are kept as stored: the server always keeps `owner`, `repo`,
  `installation_id` and `repository_id`, and applies only `name`, `purposes`, `notes` and `base_branch`. Adding *work* or *tracker* through `PUT`
  is refused with "Reconnect to make this a work or tracker source", because only a fresh offer showing `push` grants them (E2.4, E6.5).
  Removing purposes is allowed, as long as at least one is left.
- **E3.4** Given an installation source with `api_url: https://evil.example` stored in `config`, then API calls still go to `GITHUB_API_URL`
  and the clone URL is still `<GITHUB_URL>/<owner>/<repo>.git`.

## R4. Every token comes from `tokenFor`
`tokenFor(source, use)` is the only way to get a source's credential, for every kind. For token sources (GitHub, Bitbucket, Jira and
Confluence) it returns the stored secret. For installation sources, `use` is `api` or `push` (R5), and the permissions follow the source's purposes:
every installation source gets contents, pull requests and issues read, plus metadata read. *tracker* adds issues write, and *work*
gets all R7 permissions.
`push` is refused without *work*. `tokenFor` returns `{token, expires_at}`, where `expires_at` is null for token sources. Clients call it lazily,
right before each request. Loading a source never decrypts or mints, so `Source.token` goes away. The call sites are listed in the spec.
- **E4.1** Given an installation *work* source, when any listed call site runs, then the fake receives an installation token minted with
  `repository_ids: [<repository_id>]` and R7 permissions, on `/repositories/{id}/...` paths. Code search (`/search/code?q=repo:owner/name`) and
  the ensurePR lookup (`head=owner:branch`) are the two exceptions, and they use the stored owner and repo. The fake rejects any other token for that repository.
- **E4.2** Given a cached `api` token (cached by installation, repository id and permission set) with more than 5 minutes left, when another
  call is made, then nothing new is minted. With 5 minutes or less left, a new token is minted first. `push` tokens are never cached.
- **E4.7** Given an installation source with only *context* (`acme/docs`), when someone opens a sync PR to it (`POST export/github`), starts a builder
  run with `source: docs`, or adds a GitHub Actions runner on it, then the action is refused with 403 "docs is not a work source".
  Pushing a work item as an issue to any installation source without *tracker* (including a *work*-only one) is refused with
  403 "docs is not a tracker source". Reads (references,
  search, PR list) work with a read-only token.
- **E4.8** Given an installation source with *context* and *tracker*, when a work item is pushed to it as an issue, then the token has
  issues write but no contents or pull requests write, and the issue is created.
- **E4.3** Given a token source, then every call uses the stored token, as today.
- **E4.4** Given minting answers 404 (uninstalled), 403 (suspended) or 422 (repository not shared), then the call fails with
  "GitHub App can't reach acme/api (uninstalled, suspended or not shared). Reconnect in Sources." and the source becomes *disconnected*
  with that reason, and its cached tokens are dropped. A *disconnected* source still tries to mint, and a successful mint marks it connected again.
- **E4.5** Given a job is queued for a polling runner (local or self-hosted), or a source is loaded by `repoFor`, then nothing is minted.
  (Dispatching to a GitHub Actions runner does mint, because it calls GitHub.)
- **E4.6** Given the repository was renamed on GitHub, then calls still work, because paths use the repository id. The next webhook (E6.2) updates owner and repo.

## R5. Runners get short-lived push tokens
- **E5.1** Given a job on an installation source, when a runner claims it, then `push_token` is `tokenFor(source, 'push')`, a new token for that
  repository with only `contents: write` and `metadata: read`, and the payload has `push_token_expires_at`. If a builder push changes
  `.github/workflows`, GitHub rejects it, and the runner sends git's stderr with the failure. The server maps GitHub's "refusing to allow a
  GitHub App to create or update workflow" to the job error "Builders can't change workflows on app sources; change them by hand"
  (a unit test on the mapping function).
- **E5.2** Given a claimed job whose `push_token_expires_at` is 10 minutes away or less (clock stub), when the runner is about to push,
  then it calls `POST /api/runner/jobs/:id/token` (response `{push_token, push_token_expires_at}`, always newly minted), pushes with the
  new token, and adds it to its redaction list.
- **E5.3** Given a runner asks for a token for a job it did not claim, or one that has finished or was cancelled, then it gets 404.
- **E5.4** Given a token source, when a runner claims a job, then the payload is the same as today, and the token endpoint returns the stored token with `push_token_expires_at: null`.
- **E5.5** Given a runner whose reported `VERSION` (from hello, `apps/server/runner/helion-runner.mjs:19`, today `'1'`) is below 2 (compared as numbers),
  the first version with refresh, when its job fails after `push_token_expires_at`, then the job error says "Push token expired. Download the runner again from Runners."

## R6. App webhooks are always signed and routed by repository id
- **E6.1** Given a delivery to `/api/hooks/github-app` with no valid `x-hub-signature-256` from the app's webhook secret, then it is rejected
  with 401. With no app configured, it gets 404. Nothing changes.
- **E6.2** Given a signed `pull_request` event for repository id 7 and two projects with an installation source for id 7, then the PR link
  is updated in both, using today's work item matching, and owner and repo are refreshed from the payload.
- **E6.3** Given a signed `installation` event with action `deleted` or `suspend`, then every source on that installation becomes *disconnected*.
  With `unsuspend` they become connected. Other actions change nothing.
- **E6.4** Given a signed `installation_repositories` event that removes repository id 8, then sources for id 8 on that installation become
  *disconnected*. Added repositories do not create sources. In E6.3 and E6.4, cached tokens for the affected sources are dropped.
- **E6.5** Given an installation source in project A, *disconnected* or connected, when an admin of project A adds the same repository id from
  a new offer (even on a new installation or a re-created app), then that source is updated, not duplicated. It keeps its name and links
  (a `name` in the request is ignored), gets the new installation id, and is connected. Its purposes become the ones in the request.
  *work* and *tracker* are allowed only if the new offer has `push`, and are dropped otherwise. If nothing is left, it falls back to *context*.
  This is also how a source gains *work* (E3.3). The picker labels it "Reconnects backend". The same repository from project B's offer creates B's own source (E2.9).
- **E6.6** Given the old per-project route `/api/hooks/github/:projectId`, then installation sources are removed from the candidates before
  matching by name and before the "only GitHub source" fallback (`apps/server/src/routes/integrations.ts:278-281`). An event can never
  reach an installation source through that route. Installation source cards do not show the old webhook URL.

## R7. Permissions the app asks for
Metadata: read. Contents: read and write. Pull requests: read and write. Issues: read and write. Actions: read and write
(workflow dispatch). No Workflows and no Administration permission: Helion's sync PRs don't write `.github/workflows`
(`apps/server/src/export.ts:30-39`), and builders must not (E5.1).
GitHub always sends `installation` and `installation_repositories` events to an app, and only `pull_request` is subscribed.

## UX states
| Screen | State | What the person sees |
|---|---|---|
| Admin › GitHub App (instance admins only; new page, linked from Profile) | none | *Organization (optional)*, *Create GitHub App*, one line saying GitHub must reach `PUBLIC_API_URL` for webhooks |
| | ready | App slug, owner, link to the app on GitHub, *Delete app settings* (confirm, E1.8) |
| | error | The conversion error, or E1.7, and *Try again* |
| Sources (project admin) | no app | Token form as today, and the E2.8 line |
| | app ready | *Connect GitHub* (primary), *Use a token instead* (secondary, opens today's form) |
| Connect (after GitHub) | loading | "Checking what you can see on GitHub…" |
| | empty | E2.6 |
| | request or no state | E2.7 messages |
| | error | E1.3 message, *Back to Sources* |
| | success | Repositories grouped by account. Each checked repository gets a name and purposes; *work* and *tracker* are disabled without `push` (E2.4); reattaching shows "Reconnects `<name>`". Buttons: *Add N sources*, *Install on GitHub* to share more |
| Source card | connected | "GitHub `acme/api` · via app `<slug>`". No webhook URL. The edit form shows only name, purposes, notes and base branch |
| | disconnected | Red *Disconnected* badge with the reason, *Reconnect* (starts E2.1) |
| | either | *Reconnect* in the card menu (starts E2.1), used to change access, for example to add *work* (E6.5) |
