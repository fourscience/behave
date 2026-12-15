# Brief: Connect GitHub by installing an app, not by pasting a token

- Flow: `flow-risky-release` for the auth and token slices (1 to 4), `flow-feature` for the rest
- Status: G1 (bet) approved by the PO on 2026-12-15
- Date: 2026-12-14

## Frame

**Job.** When I set up a project in Helion, I want to connect a repository by clicking through GitHub,
so I can start work without creating, scoping, pasting and later rotating a personal access token.

**Current workarounds and their cost.**
- An admin creates a token on GitHub by hand. The form hint lists the scopes to pick
  (`apps/web/src/pages/Integrations.tsx:16`, `apps/web/src/components/RepoSetup.tsx:40`). It is easy to get wrong,
  and the usual fix is a classic token with `repo`, which reaches every repository the person can see.
- The token never expires unless someone sets an expiry. One encrypted copy is stored per source
  (`apps/server/src/routes/integrations.ts:105`, and `routes/runners.ts:210` for RepoSetup), and runners receive it with every job claim
  (`apps/server/src/runners/jobs.ts:173`).
- PRs, comments and merges show up as the person who pasted the token.
- Webhooks need a second manual step (copy the URL, invent a secret, paste it on GitHub), and unsigned
  deliveries are accepted when no secret is set (`apps/server/src/routes/integrations.ts:283`).

**Press release.** Helion projects now connect to GitHub in three clicks. An admin presses
*Connect GitHub*, picks the account and the repositories on GitHub's own install screen, sees exactly
which permissions Helion asks for, and comes back to Helion with those repositories ready to add as sources.
Helion never stores a long-lived GitHub token for them: it gets a token that lasts one hour and covers
only the one repository, and only when it needs one. Builders' pull requests and review comments come from
`<app-name>[bot]`, and PR updates arrive by webhook with no setup.
Personal tokens keep working for GitHub Enterprise and for anyone who prefers them.

**FAQ.**
1. *Does every Helion install need its own GitHub App?* Yes. A GitHub App has one callback and webhook URL.
   An instance admin creates it with one click (GitHub's app manifest flow), and Helion stores the result.
2. *What happens to existing token sources?* Nothing. They keep working, and there is no forced migration.
3. *Can someone link repositories they cannot see on GitHub?* No. Helion offers only the repositories the
   signed-in GitHub user can see, checked with their own authorization each time.
4. *What if a builder run takes longer than the one-hour token?* When the token has 10 minutes or less left, the runner
   asks Helion for a fresh one before it pushes.
5. *Why should we NOT do this?* It is new auth surface: a private key Helion has to protect, an OAuth
   callback, and a webhook endpoint open to the internet. Self-hosted instances that GitHub cannot reach
   (no public URL) get no webhooks, and the setup is one more thing to explain. If most users are on
   GitHub Enterprise or only ever demo with one repository, the token form may be good enough.

**Success measure** (observable within 4 weeks of release). At least 70% of GitHub sources added from the Sources page
after release are installation sources (RepoSetup sources are excluded, because they stay token sources by design). Measured on the `activity` log
(`source.added` with `detail.via` = `app` or `token`; see the spec). Secondary: with a stopwatch, a new user goes from *Connect GitHub* to a working
source in under 2 minutes (in a hallway test with 3 people).

**Evidence.** So far the only evidence is a request from the product owner. No user research is attached.
The G1 decision should take that into account.

## Appetite
Two weeks for slices 1 to 5 (see the spec; raised from one week after the goldfish review). Creating repositories through the app is left for a later bet.
