# 0002. Builders run in harnesses on runners, through one job queue

- Status: accepted
- Date: 2026-12-14

## Context
Until now agents only wrote markdown. Code was written by a person who pasted a prompt into Claude Code
or Copilot. For a demo, and for real teams, Helion should start the builder itself: check out the repository,
let a coding agent change it, push a branch and open the pull request that the goldfish reviews and G3 merges.

People already pay for coding agents (a Claude Code, Codex or Copilot subscription), and others want any model
through one key (OpenRouter). Some want the work on their own machines, some on managed CI, and a demo wants
it on the Helion server itself.

## Options
1. **Call each vendor's SDK from the server.** Fast to start, but every runner location needs its own code,
   and subscriptions (Claude Code, Codex, Copilot) are tied to their CLIs, not to an API key.
2. **One job queue in Postgres and one small runner program.** A build becomes a queued agent run. A runner
   claims it over HTTP, clones the repository, runs a *harness* (the CLI of a coding agent, or Helion's own
   tool loop on any OpenAI-compatible API), commits, pushes and reports back. The server opens the PR.
   The same runner file runs inside the server (local), on any machine (self-hosted), in GitHub Actions, or
   behind a webhook (any managed runner).
3. Use GitHub Actions only. Managed and simple, but no local demo, GitHub only, and slow feedback.

## Decision
Option 2. Harness = *what* writes the code (claude-code, codex, copilot, builtin, command).
Runner = *where* it runs (local, self-hosted, github-actions, webhook). They are independent choices.
The runner is one dependency-free Node file (`apps/server/runner/helion-runner.mjs`) served at `/runner.mjs`,
so there is exactly one code path for every location. The builder's context policy is unchanged: the harness
gets the same prompt the builder would, and nothing more.

The server keeps every GitHub call (open PR, comment the goldfish review, merge on G3). Runners only need git.

## Consequences
- A runner receives a push token for the repository and, for the builtin harness, the provider key. Only
  authenticated runners of the same project get jobs; tokens are redacted from logs. Self-hosted runners
  are trusted like a CI machine.
- The local runner executes agent code on the Helion server. It is meant for demos and single-team installs,
  so it is off unless `LOCAL_RUNNER=true`. Harnesses never see Helion's own secrets (APP_SECRET, DATABASE_URL,
  runner tokens), only their own logins. Custom clone URLs must be https/ssh remotes (local paths only with
  `ALLOW_LOCAL_REPOS=true`).
- Only pull requests a Helion builder opened are commented on and merged, and the merge pins the built commit.
- GitHub merge happens when G3 is approved, so the human gate stays the only way code reaches main.
- Harness CLIs and their logins live on the runner machine (e.g. `CLAUDE_CODE_OAUTH_TOKEN` from
  `claude setup-token`), never in Helion.

## Revisit when
We need sandboxing beyond a temp directory (containers per job), Bitbucket write support, or parallel jobs on one runner.
