# 0003. One harness API, offered as MCP, REST and a CLI

- Status: accepted
- Date: 2026-12-16

## Context
A developer who runs a step in their own harness (Claude Code, Codex, Copilot, aider…) pulls the task from Helion
and reports back. Until now the only way in was the MCP server, and the UI sent everyone there. Many companies
deny MCP in their coding agents, and a CI job or a sandbox container has no MCP client at all. Sessions should run
wherever the code is: the Helion host, a sandbox, a cloud or self-hosted runner, or a developer's own machine.

## Options
1. **Keep MCP only.** Nothing to build, but it locks out teams that deny MCP and every headless setup.
2. **A REST API next to MCP, plus a small CLI on top of it, over one shared module.** Both surfaces call the same
   functions (`src/harness.ts`), so they can't drift. The CLI is one dependency-free Node file served by the
   server (`/cli.mjs`), like the runner, so there is nothing to publish or install from a registry.
3. **A published SDK / npm package.** Nicer to import, but a release process and versioning for a POC, and it
   still needs the REST API underneath.

## Decision
Option 2. `src/harness.ts` holds the functions (list items, read an item, get a self-contained task for a step,
write an artifact, post a message, complete a step, read a release, read skills and sources). `src/mcp.ts` and
`/api/v1/*` are thin wrappers over it, with the same personal token (`hln_…`). `helion session` fetches the
task, runs the chosen harness in the current checkout and reports back; the step is completed only with
`--yes` or a confirmation, and only when the harness exits cleanly.

Gates and review steps stay out of reach on every surface: people sign gates in Helion, the goldfish reviews.

## Consequences
- One more public surface (`/api/v1`) to keep stable; the MCP tools and REST routes must change together, which
  the shared module makes the default.
- Work done outside a Helion runner is reported by the person's own token, so it is attributed to them, not to an
  agent. Helion can't see the harness's log, only what the CLI writes back (`build.md`, a message).
- The CLI writes the token to `~/.config/helion/config.json` (mode 600) or reads `HELION_URL` / `HELION_TOKEN`.

## Revisit when
- Teams want typed clients in other languages (then generate them from the REST routes), or
- the API needs scoped tokens (read-only, one project) for CI.
