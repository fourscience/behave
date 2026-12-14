# Examples: GitHub App connect

Rules, then concrete examples as Given/When/Then. Each example is meant to become a test. Unless an example says otherwise,
GitHub is played by the fake GitHub server in `apps/server/test/runners.test.ts:39`, extended with app, OAuth and installation
endpoints, and time comes from an injectable clock.
Terms (GLOSSARY): **GitHub App**, **installation**, **installation source**, **token source**, **disconnected**, **instance admin**.

## R1. An instance admin creates the GitHub App once
Manifest fields Helion sends: `name`, `url`, `redirect_url` = `/api/github-app/manifest/callback`,
`callback_urls` = [`/api/github-app/oauth/callback`], `setup_url` = `/api/github-app/setup`, `setup_on_update: true`,
`request_oauth_on_install: false`, `hook_attributes.url` = `/api/hooks/github-app`, `default_events` = [`pull_request`],
`default_permissions` from R6, and `public` from E1.6. All URLs start with `PUBLIC_API_URL` (or the request host, as today).
- **E1.1** Given no GitHub App is configured, when an instance admin opens Admin › GitHub App and presses *Create GitHub App*,
  then the browser posts a form to GitHub's new-app page whose `manifest` field holds exactly the fields above and a `state`.
- **E1.2** Given GitHub redirects to `redirect_url` with a manifest `code` and a valid `state`, when Helion exchanges the code,
  then it stores the app id, slug, client id, client secret, webhook secret and private key encrypted, and the page shows
  "GitHub App `<slug>` is ready". No API response ever contains the client secret, webhook secret or private key.
- **E1.3** Given a `state` that is unknown, used before, older than 10 minutes, or issued to another user, when any callback
  in R1 or R2 arrives, then nothing is stored and the page shows "This link expired. Start again."
- **E1.4** Given `NODE_ENV=production` and the default `APP_SECRET`, when an instance admin tries to create the app, or Helion
  needs an installation token, then it is refused with "Set APP_SECRET before using the GitHub App".
- **E1.5** Given a user who is not an instance admin, when they call any `/api/github-app/manifest*` or app settings endpoint,
  then they get 403.
- **E1.6** Given the instance admin leaves *Organization* empty, then the manifest is posted to `github.com/settings/apps/new`
  with `public: true`, so the app can be installed on any account. Given they enter `acme`, then it is posted to
  `github.com/organizations/acme/settings/apps/new` with `public: false`, so the app can be installed only on `acme`.
- **E1.7** Given the stored app settings can't be decrypted (for example, `APP_SECRET` changed), when the admin page loads,
  then it shows "Helion can't read the GitHub App settings. Delete them and create the app again", and every installation
  source fails with that message.
- **E1.8** Given a configured app, when the instance admin deletes the app settings (after confirming), then they are
  removed, every installation source becomes *disconnected* with reason "GitHub App removed", and the page reminds the
  admin to delete the app on GitHub too.

## R2. A project admin connects repositories they can see on GitHub
The person always authorizes as themselves on GitHub (`/login/oauth/authorize`), and Helion builds the picker with that
user token. Helion never relies on a code that arrives with an install.
- **E2.1** Given the app exists, when a project admin presses *Connect GitHub* on Sources, then Helion creates a `state`
  bound to that user and project (single use, 10 minutes) and redirects to `/login/oauth/authorize` with the app's client id.
- **E2.2** Given GitHub redirects to the OAuth callback with `code` and a valid `state`, and the user still is a project admin,
  then Helion exchanges the code for a user token. It lists `GET /user/installations`, and for each installation of this app
  it lists `GET /user/installations/{id}/repositories` with the user token. It stores those (installation id, repository id,
  full name) as a **connect offer** on the server, bound to the user and project for 10 minutes, then discards the user token.
  The picker shows the offer.
- **E2.3** Given the user can see `acme/api` but not `acme/secret` (both are in installation 42), when the picker loads,
  then it lists `acme/api` only, and adding `acme/secret` with that offer is refused with 403.
- **E2.4** Given an offer, when the admin picks `acme/api`, names it `backend` and sets the purposes to context and work,
  then an **installation source** is created with `config.installation_id = 42`, `config.repository_id`, owner `acme`,
  repo `api`, and no stored secret. The offer is single use.
- **E2.5** Given the offer has no repositories, when the picker loads, then it shows
  "No repositories are shared with Helion yet" and *Install on GitHub* (`github.com/apps/<slug>/installations/new`).
- **E2.6** Given the person installs or reconfigures the app from *Install on GitHub*, when GitHub redirects to `setup_url`
  with `setup_action=install` or `update`, then Helion starts at E2.1 again (it does not trust the `installation_id` query value).
  Given `setup_action=request` (an org member asked an owner), then the page shows
  "An owner of the organization has to approve the install. Try again once they have."
- **E2.7** Given no GitHub App is configured, when a project admin opens Sources, then *Connect GitHub* is not shown, the
  token form is shown as today, and a line says "Ask an instance admin to set up the GitHub App for one-click connect."
- **E2.8** Given `acme/api` is already an installation source in project A, when an admin of project B passes E2.2 for it,
  then B may add it too. Each project's link rests on its own admin's check.
- **E2.9** Given the test is done, then no table row, job log or server log contains the user token (searched for the fake's token value).

## R3. Installation sources can be changed only through the connect flow
- **E3.1** Given any request to `POST /api/projects/:key/sources` whose `config` contains `installation_id` or `repository_id`,
  then it is refused with 400 "Use Connect GitHub to add app sources".
- **E3.2** Given an installation source, when `PUT /sources/:id` sends `owner`, `repo`, `installation_id`, `repository_id`,
  `api_url` or `clone_url`, then it is refused with 400. Only `name`, `purposes`, `notes` and `base_branch` may change.
- **E3.3** Given an installation source, then every API call goes to `https://api.github.com`, and the clone URL is
  `https://github.com/<owner>/<repo>.git`, whatever is stored in `config`.

## R4. Every GitHub call gets its token from one resolver
`getSource` and `getIntegration` fill `Source.token` by calling `tokenFor(source)`, so their callers stay unchanged.
The call sites that must be covered are listed in the spec (Token use sites).
- **E4.1** Given an installation source, when any call site in the list runs, then the fake receives an installation token
  minted with `repository_ids: [<repository_id>]` and R6 permissions. The fake rejects anything else for that repository.
- **E4.2** Given a cached token (cached by installation, repository id and permission set) with more than 5 minutes left,
  when another call is made, then no new token is minted. With 5 minutes or less left, a new one is minted first.
- **E4.3** Given a token source, when any call is made, then the stored token is used, as today.
- **E4.4** Given minting answers 404 (uninstalled, or the repository is no longer shared) or 403 (suspended), then the call fails
  with "GitHub App can't reach acme/api (uninstalled, suspended or not shared). Reconnect in Sources." and the source becomes
  *disconnected* with that reason.
- **E4.5** Given the repository was renamed to `acme/api-v2` on GitHub, then minting still works (by `repository_id`), and the next
  webhook (E6.2) updates owner and repo.

## R5. Runners get short-lived push tokens
- **E5.1** Given a job on an installation source, when a runner claims it, then `push_token` is a new token for that repository
  with only `contents: write`, `workflows: write` and `metadata: read`, and the payload has `push_token_expires_at`.
- **E5.2** Given a claimed job whose `push_token_expires_at` is less than 10 minutes away (clock stub), when the runner is about
  to push, then it calls `POST /api/runner/jobs/:id/token`, pushes with the new token, and adds it to its redaction list.
- **E5.3** Given a runner asks for a token for a job it did not claim, or one that has finished, then it gets 404.
- **E5.4** Given a token source, when a runner claims a job, then the payload is the same as today, and the token endpoint
  returns the stored token.
- **E5.5** Given a runner from before this change (no refresh), when its push fails because the token expired, then the job
  fails with "Push token expired. Download the runner again from Runners." (the server sees the old runner from its missing
  `x-helion-runner-version` header).

## R6. App webhooks are always signed and routed by repository id
- **E6.1** Given a delivery to `/api/hooks/github-app` without a valid `x-hub-signature-256` from the app's webhook secret
  (or with no app configured), then it is rejected with 401 (404 with no app) and nothing changes.
- **E6.2** Given a signed `pull_request` event for repository id 7 and two projects with an installation source for id 7, then
  the PR link is updated in both projects with today's work item matching, and owner and repo are refreshed from the payload.
- **E6.3** Given a signed `installation` event with action `deleted` or `suspend`, then every source on that installation
  becomes *disconnected*. With `unsuspend`, they become connected again. Other actions change nothing.
- **E6.4** Given a signed `installation_repositories` event that removes repository id 8, then sources for id 8 on that
  installation become *disconnected*. Added repositories do not create sources.
- **E6.5** Given a *disconnected* source, when an admin passes E2.2 and picks the same repository id (even on a new
  installation or a re-created app), then the same source (name, links, purposes) is reattached and connected, not duplicated.
- **E6.6** Given an installation source, when a `pull_request` event for it arrives at the old per-project route
  `/api/hooks/github/:projectId`, then it is ignored there (`{ok: true}`, no change). Signed or unsigned, it can't affect app sources.

## R7. Permissions the app asks for
Metadata: read. Contents: read and write. Pull requests: read and write. Issues: read and write. Actions: read and write
(workflow dispatch). Workflows: write (starter files, sync PRs and builder pushes can touch `.github/workflows`).
No Administration permission. GitHub always sends `installation` and `installation_repositories` events to an app; only
`pull_request` is subscribed.

## UX states
| Screen | State | What the person sees |
|---|---|---|
| Admin › GitHub App (instance admin; new page, linked from Profile) | none | *Organization (optional)*, *Create GitHub App*, one line that GitHub must reach `PUBLIC_API_URL` for webhooks |
| | ready | App slug, owner, link to the app on GitHub, *Delete app settings* (confirm, E1.8) |
| | error | Manifest exchange error, or E1.7, plus *Try again* |
| Sources (project admin) | no app | Token form as today, plus the E2.7 line |
| | app ready | *Connect GitHub* (primary), *Use a token instead* (secondary, opens today's form) |
| Connect (after GitHub) | loading | "Checking what you can see on GitHub…" |
| | empty | E2.5 |
| | request | E2.6 request message |
| | error | E1.3 message, *Back to Sources* |
| | success | Repositories grouped by account; per checked repository: name and purposes; *Add N sources*; *Install on GitHub* to share more |
| Source card | connected | "GitHub `acme/api` · via app `<slug>`" |
| | disconnected | Red *Disconnected* badge with the reason, *Reconnect* (starts E2.1) |
