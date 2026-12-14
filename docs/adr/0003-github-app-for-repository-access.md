# 0003. Reach GitHub through a GitHub App installation, keep tokens as a fallback

- Status: proposed
- Date: 2026-12-14

## Context
Every GitHub call (sources, PRs, merges, workflow dispatch, runner pushes) uses a personal access token that an admin
pastes into Helion. Tokens tend to be over-scoped (classic `repo`), long-lived, and copied once per source.
Runners receive the same token on every claim (ADR 0002). We want a connect flow where the person picks
repositories on GitHub and approves the permissions they see.

## Options
1. **OAuth App** (sign in with GitHub, `repo` scope). Simple redirect flow, but `repo` reaches every repository
   the user can see, tokens act as the user, and webhooks still need manual setup.
2. **GitHub App, one per Helion instance.** People install it on a user or org and choose the repositories. Helion signs a
   JWT with the app's private key and exchanges it for installation tokens that last one hour. It can narrow those tokens
   to one repository and to fewer permissions. Webhooks come with the app. Costs: a private key to keep, a public callback
   and webhook URL, and each self-hosted instance creates its own app (made easy by GitHub's manifest flow).
3. **A single GitHub App hosted by us for every Helion instance.** Easiest for users, but it needs a central service
   that holds every customer's installation key. That contradicts self-hosting.
4. **Keep tokens and improve the form** (links to pre-filled fine-grained token pages). Cheap, but long-lived secrets stay.

## Decision
Option 2. The instance admin creates the app once through the manifest flow, and Helion stores its id, slug, client id,
client secret, webhook secret and private key encrypted at instance level. A GitHub source may refer to an
installation (`config.installation_id`) instead of holding a token. One resolver, `tokenFor(source)`, returns a token
for any GitHub call. For an installation it creates one for exactly that repository, caches it until 5 minutes before
it expires, and holds it in memory only. Otherwise it returns the stored token.
Personal tokens stay supported (GitHub Enterprise, instances GitHub cannot reach, people who prefer them).

Linking always starts with OAuth as the person (`/login/oauth/authorize`), never with the code that may arrive on install.
With that user token Helion lists the person's installations of this app and, per installation, the repositories *the person*
can see (`GET /user/installations/{id}/repositories`), stores them as a short-lived server-side connect offer and discards
the token. Only repositories in the offer can become installation sources, and the plain source API cannot set or change
`installation_id`, `repository_id`, owner, repo, `api_url` or `clone_url` on them. States are random, single use, 10 minutes,
and bound to the Helion user and project. Sources point at GitHub's numeric repository id, so renames don't break them.

The app is public by default, so it can be installed on any account; that is safe because installing links nothing in Helion
without an offer. An instance admin can instead create it under one organization as a private app.

## Consequences
- Good: tokens are short-lived, scoped to one repository, and never stored. People see on GitHub what they grant. PRs come from the
  `[bot]` identity. Webhooks are always signed.
- Good: runner push tokens become per-job (contents and workflows only), so a leaked one is worth an hour at most.
- Bad: the app's private key becomes Helion's most sensitive secret. It is protected by `APP_SECRET`, which has no rotation
  and an insecure default. In production Helion refuses to create the app, or to mint tokens, with the default `APP_SECRET`.
  Changing `APP_SECRET` makes the app settings unreadable; the admin must delete and re-create the app.
- Bad: two code paths for GitHub auth, so every GitHub call has to go through `tokenFor`.
- Bad: branch protection rules that name people do not cover the bot. Teams may have to allow the app to merge.
- Not covered: creating repositories through the app (orgs need Administration permission; personal accounts need a
  user-to-server token). RepoSetup keeps the token path for now.

## Revisit when
Helion is offered as a hosted service (then option 3), GitHub Enterprise Server users ask for app installs, or
we need a user's own identity on GitHub (user-to-server tokens).
