<img src="assets/brand/helion-logo-light.svg" alt="Helion" height="48">

A collaborative workspace where **humans orchestrate, agents work, and humans review**. It turns the
evidence-based method in [`docs/METHOD.md`](docs/METHOD.md) into a realtime web app: projects, work items that
follow flows, artifacts everyone edits together, agents with enforced context rules, and gates that
only the right role can sign, and only after reading the evidence.

Every output is an artifact (a versioned markdown file) that can be exported straight into a repo
for Claude Code, GitHub Copilot or any harness that reads Agent Skills.

## Quick start

**Docker** (app and Postgres):

```bash
docker compose up --build        # http://localhost:8787
```

**Local development** (Node 22, pnpm, and either Docker or a local Postgres install):

```bash
pnpm install
pnpm db:up                       # Postgres on :5433 (docker compose, or a local cluster in .data/pg)
cp .env.example .env
pnpm seed:demo                   # optional: the "Helion" project with 4 people and 5 work items
pnpm dev                         # web on http://localhost:5173, API on :8787
```

The first account to sign up becomes the instance admin. The demo seed creates
`po@`, `ba@`, `dev@` and `qa@helion.local` with the password `helion-demo`.
No AI key is needed: every project starts with an **offline mock** provider, so you can walk the whole
lifecycle first and add Anthropic, OpenAI or an OpenAI-compatible endpoint (Azure, Ollama, OpenRouter)
in **Settings** later.

## How it works

### Lifecycle: sunrise → morning → noon → sunset → midnight
| Phase | Stages | Question |
|---|---|---|
| Sunrise | discover, shape | Is it worth doing? |
| Morning | specify, plan | What exactly, and in which slices? |
| Noon | build, verify | Does it hold? If not, iterate. |
| Sunset | release, learn | Did it ship safely, and did it work? |
| Midnight | done | What did we learn about the system? (retro, drift) |

The **board** shows the stages as columns. A card can't be dragged past a gate that isn't approved.

**Noon is a loop.** Work goes from build to verify, and back to build whenever it doesn't hold.
These send it back:
- a rejection at the merge gate (G3),
- **Send back to build** on the item, or on a failed goldfish verification,
- dragging the card from verify back to build.

Each of these asks for a reason, except a G3 rejection, which uses the rejection comment.
Each time, build and verify reopen, the merge gate goes back to pending, the iteration count goes up,
and the reason is appended to `iterations.md`. The builder reads that file on its next run; MCP shows the iteration
to coding tools. For a feature that was split into slices, the finished slices stay done and a new
"Iteration N" fix slice is added instead.

### Hierarchy: horizon › arc › ray › slice › spark
| Level | What it is | Its sunrise to midnight spans | Moves by |
|---|---|---|---|
| Horizon | Why: a demand or outcome worth pursuing | quarters | its own flow (`flow-horizon`), or rolling up its children |
| Arc | A body of work toward a horizon | weeks | its own flow (`flow-arc`), or rolling up its children |
| Ray | One shippable change toward an arc or horizon | days | its flow (feature, bug, …) |
| Slice | A thin end-to-end piece of a ray, one fresh builder session | hours | its flow (usually lite) |
| Spark | A small to-do inside a slice or ray | (none: a checkbox) | a checkbox |

Levels only go down, and any level can be skipped: a ray can sit directly under a horizon.
Every level but a spark lives the same sunrise-to-midnight; only the scope and grain change. A horizon
bets on a demand (G1), maps it and splits it into arcs (`arcs.md`, G2), delivers the arcs (noon: done when
they all are, then a goldfish verify and an "Accepted" gate), and measures the outcome (G5). An arc does the
same with rays (`rays.md`), a ray with slices (`slices.md`): "Create arcs/rays/slices" turns the plan doc
into child items one level down. A horizon or arc created with "No flow" just rolls up instead: as far along
as its least advanced open child, and done when all of them are.
The lite flow a slice runs is the same day in miniature, over hours: sunrise is one line on why
(a slice starts with its parent filled in), morning the ticket with an example, noon build, verify and G3,
sunset one line on how it behaves in use after merge, midnight an optional 3-line retro.
Sparks are a checklist inside their ray or slice: they don't hold the ray back, because the ray's flow decides when it's done.
- **Map** shows the project top-down (the tree, with progress per phase) or bottom-up (each open ray or slice with its chain of reasons).
  Work that no horizon explains is flagged.
- The **board** filters by level and by horizon or arc.
- Each item shows its ancestry and can be moved under another parent.
- Agents get the chain as context ("why this exists"), and MCP's `get_work_item` shows ancestors and children.

### Workspace: one chat for all your work
**Workspace** (top bar, or `/workspace`) is the shortcut for working with the AI, laid out like a chat app:
- **Sidebar:** every open work item you are involved in, across projects: ones you created, are assigned to,
  wrote in, or where a gate waits for one of your roles ("Needs you" first). Search, or switch to "All" to include finished work.
- **Chats:** **New chat** starts a conversation with the elephant in a project, about no work item in particular.
  Ask it to frame a horizon, split one into arcs, add rays, or fix a doc. It sees the project's open work items as a tree,
  the glossary and ADRs, and the docs of any work item you mention by key (`HEL-12`). A chat is private to you.
- **Thread:** the item's thread with the elephant (pick a skill such as `grill`), live, with "Save to artifact".
- **Proposals:** in a chat or a thread, the elephant can propose changes: create horizons, arcs, rays, slices or sparks
  (nested in one go), update a work item's title, summary or parent, and write or append to docs (a work item's, or
  project docs such as `/GLOSSARY.md`). They show as a card under its message, and nothing changes until someone with
  edit access presses **Apply**. It runs with your rights, every doc write is a new version, and each change succeeds or fails
  on its own. Gates and steps are never proposals: humans own the gates. It works with every AI provider, the offline
  mock included: there, write one change per line, like `create horizon: …`, `create arc: …` (it goes under the horizon above),
  `create ray: … under HEL-4` or `write brief.md on HEL-4: …`.
- **Details:** the active step, all steps by phase, docs (open one in place of the chat), references, pull requests,
  parent and child items (each with its own thread) and recent agent runs.

It works on a phone: the list is the first screen, the chat opens full-screen, and details slide in from the side.
The rest of the app adapts too: project navigation and a work item's lifecycle open as drawers on small screens.

**Dark mode:** the sun/moon button in the top bar cycles between following the system, light and dark; the
choice is remembered per browser. It works by swapping Tailwind's color palettes under a `.dark` class
(`apps/web/src/index.css`), so components keep using plain classes like `bg-white` and `text-stone-900`.

### Flows
Built-in flows come from the toolkit: `flow-lite`, `flow-feature`, `flow-bug`, `flow-migrate`,
`flow-risky-release` and `flow-spike`. A flow is a list of steps. Each step is a skill run by an agent,
a review, or a gate. New work picks its flow from a few risk questions, so process cost follows risk.
A feature can be split into **slices**, and each slice becomes its own `flow-lite` child item.

### Roles and gates
Members have an access level (admin, editor, viewer) and roles. Each project defines its own roles
under **People & roles**. A role has one definition: its **role card**. Built-in cards live in
`toolkit/roles/<key>.md` (frontmatter: key, label, name, color, description and flow rules; body: the card
agents and the Overview show). A project copies a card when it adds the role and can edit it there; the
export writes it back as `roles/<key>.md`. The Library no longer has a separate Roles tab.

A new project starts from the preset (PO, PM, BA, UX, QA, Dev, the roles the built-in flows sign with).
Admins can then:
- rename a role (label, name, description, color) and edit its card,
- add a built-in role (Tech lead, Architect, Security, Ops, Data, Compliance, Stakeholder), which brings its
  card and rules, or make their own,
- remove a role. A role that still signs a gate in one of the project's flows can't be removed until
  that flow is changed in the Library. Removing a role takes it away from members and open invites.

**Role rules** put a role into the flows without editing them (**Card & flow rules** on the role):

| Rule | Effect on every flow (or only the flows ticked) |
|---|---|
| Must sign `G2` | the role becomes a required signer and owner of every gate with that key |
| May co-sign `G2` | the role becomes an optional signer |
| Owns stages `specify, plan` | the role is an owner of the agent and doc steps in those stages |
| Produces `architecture.md` in `specify` | a required (or optional) doc step, owned by the role, before that stage's first gate; flows without the stage are left alone |

The flow a work item runs is the library flow plus these rules (the *effective flow*; the Library preview
shows it). Changing a rule updates open work items: a new step in a stage the item has already passed is
added as skipped, never as a blocker. Example: add the Tech lead and tick *Must sign G3*, and every merge gate
waits for a tech lead; add the Architect and it co-signs G2 and writes `architecture.md` while specifying.

Flows refer to roles by key, so a custom flow can have a gate signed by, say, `sec`. Saving a flow that
names a role the project doesn't have is refused.
The **Overview** shows a per-role lens: the steps waiting on you, and your role card.
Gates G1–G5 are signed by the roles the flow names. The server refuses a signature when:
- the signer doesn't hold the role,
- the signer hasn't opened the evidence at its latest version,
- the goldfish review hasn't run, or
- (on peer gates) the signer is the author.

An admin can override any of these, but must give a reason, and the reason is logged.

### Context docs: what defines the project, and who keeps it
**Context docs** are project docs under `context/` that define and shape the project: `context/project.md`
(grows with the project), `context/house-rules.md`, and the docs each role keeps: the architect's
`context/architecture.md`, the developers' `context/coding-guidelines.md` (shared with a tech lead), QA's
`context/test-strategy.md`, UX's `context/design-principles.md`, security, operations, data…

- **Everyone reads them; only their keepers change them.** A context doc is changed only by a member holding one of
  its editor roles: saving, live editing, deleting, an agent run, an elephant proposal, an import or a harness write
  through the CLI, REST or MCP are all refused otherwise. No access level overrides it, admin included: admins pick
  the keepers instead (**Settings → Context docs**, logged). So QA reads `context/project.md` but can't change it.
- **Where they come from.** The project's own list (Settings; a new project starts with project.md and house rules,
  kept by PO + PM and PO + Dev) and the `context:` rule on role cards (**People & roles → Card & flow rules →
  Keeps these context docs**). Adding a role starts its docs from a template.
- **Agents and harnesses read them.** Every agent run gets an index of the context docs (who keeps each) and the full
  text of those marked *every agent reads it*; the others are read on demand. The harness task (`helion task`,
  `get_task`) carries the same. `helion context HEL` lists them.

**Links between docs.** Docs link to each other with plain relative markdown links, resolved in the repo layout
(project docs at the root, a work item's under `work/<n>-<slug>/`), so they work in Helion, for agents and in the
exported repo: `[house rules](house-rules.md)`, `[glossary](../GLOSSARY.md)`, from a spec
`[architecture](../../context/architecture.md)`; a leading `/` is the project root. In Helion a link opens the doc,
and **Links** shows where a doc points (missing targets in red) and what links to it. Agents follow links two hops
from what they see; a builder only into project docs and its own or parent's spec, examples, UX and ticket, a goldfish
only into context docs, the glossary and ADRs; broken links come back as warnings. Doc paths have one spelling: no
`./`, `..` or double slashes, and `context/` holds only the project's context docs. Harnesses traverse them with `helion doc HEL context/project.md --follow 2`, the MCP tool `read_doc`, or
`GET /api/v1/projects/HEL/docs/<path>?follow=2`.

### Growing ideas: idea → proof → committed, or cut
A work item has a **maturity**. Horizons and arcs usually start as an **idea**: they can be framed and
shaped (sunrise), but nothing past `shape` runs until the item is **committed**. **Proof of concept**
adds a child running `flow-spike` (a timeboxed experiment) and marks the idea as a **proof**. Approving the
bet gate (G1, or `decide` in a spike) commits the item; an item whose flow has no bet gate can be committed
by hand. Finishing sunrise steps doesn't carry an idea further: it waits at its last sunrise stage until it is
committed. A flow that starts past shape (`flow-risky-release`) can't hold an idea. **Cut** drops an item and its open children with a reason that stays visible (Map → *Show cut*);
**Revive** brings the item itself back. Maturity only grows: a committed item is cut, not demoted.

### Releases: versions, notes, found in / fixed in / shipped in
**Releases** lists the product's versions (`1.4.0`, `2026.12`, …). Refer to one as `KEY@version`
(`HEL@1.4.0`) in the board filter, the CLI and MCP. On a work item:
- **Fixed in** / **Ships in**: the planned release the change goes out in,
- **Found in** (bugs): the release the bug was seen in,
- **Shipped in**: stamped when the release ships, on every item planned for it that reached `release`.
  Items that didn't are listed as left behind and stay planned.

**Draft notes** writes `releases/<version>.md` (new and changed, fixed with where it was found, known issues)
as a project doc you edit like any other. Shipped releases can't be deleted.

### Agents and context policy
| Agent | Sees | Never sees |
|---|---|---|
| elephant | everything on the work item, and the thread | n/a |
| scout | glossary, ADRs, artifacts (research) | the thread |
| builder | its ticket, the parent spec and examples | the thread, other slices, reviews |
| goldfish | only the artifacts under review, glossary, ADRs, the PR diff | the author's thread, plans, handoffs, earlier reviews |
| scribe | artifacts and the activity log | the thread |

The server enforces this policy, and each run records what the agent actually saw.
Runs stream live to everyone viewing the item.
The goldfish warns when it would review on the same model that wrote the artifact.
The Anthropic provider uses strong/mid/fast model tiers and has server-side refusal fallbacks enabled.

### Feedback loop: comment, revise, resolve
Anyone on the project, viewers included, can comment on any draft (brief, spec, plan, ticket) and quote the
text the comment is about. Open comments go to the working agents (elephant, scout, builder, scribe) as
feedback they must address, and to harnesses through MCP `get_work_item`. **Revise with open comments**
runs the agent on that document. Its new version shows up live, marked as written by an agent.
People resolve comments; agents never do. The goldfish never sees comments, so its review stays independent.
Each run lists which comments it was given.

### Collaboration
Docs are co-edited live (Yjs over WebSocket, with remote cursors). Saving a version snapshots
the doc, and the gate checks then look at that version. Boards, threads, presence and run output
update through Postgres `LISTEN/NOTIFY`.

## Sources: repositories, Jira and Confluence

A project connects any number of **sources** under **Sources**, each by name: say `backend`, `frontend` and
`mobile` (GitHub or Bitbucket), `jira` and `specs` (Confluence). Each source has purposes:
- **context**: agents may read it,
- **work**: code or tickets change there,
- **tracker**: work items get pushed there as issues.

**References** are what agents read. Attach a Confluence page, a repo file, a Jira issue or a URL to a work
item (Links tab), or to the whole project (Sources page). Helion keeps a snapshot of its content. References
marked "for agents" reach every agent working on that item **and everything under it**, so a spec page
attached to a horizon is read by the builder of a slice three levels down. The goldfish never gets them
(it reviews cold); to put a page in front of gates and reviews, **import** it as a document (for example a
BA's Confluence spec becomes the ray's `spec.md`, re-importable when the page changes).

**Work areas** say which work sources an item changes (backend, mobile). Children inherit them, and agents
and harnesses are told to change code or tickets only there.

## Connecting tools

- **Claude Code / Copilot / Codex / Cursor**: under **Sources → Download repo files** (or
  **Open a sync PR on GitHub**) you get `AGENTS.md`, `CLAUDE.md`, skills in `.claude/skills` and
  `.github/skills`, agents in `.claude/agents` and `.github/agents`, the glossary, ADRs and the work item
  artifacts. Project customizations are included.
- **MCP**: create a token on your profile, then:
  ```bash
  claude mcp add --transport http helion http://localhost:8787/mcp --header "Authorization: Bearer hln_…"
  ```
  Tools: `list_projects`, `list_work_items`, `get_work_item`, `get_skill`, `write_artifact`,
  `post_message`, `complete_step`, and for sources `list_sources`, `read_source` (a Confluence page,
  repo file or Jira issue as markdown) and `search_source`. `get_work_item` lists the item's work areas and
  references. `complete_step` refuses gates and reviews, which stay with humans.
- **GitHub**: create issues from items and their children, link PRs (the goldfish verifies the diff),
  read files, search code, one webhook URL per project that links PRs mentioning `KEY-n` in any of its
  repositories, and the sync PR.
- **Jira (Cloud, or self-hosted Data Center / Server)**: push items and children, link issues, read and
  search issues.
- **Bitbucket (Cloud, or self-hosted Data Center / Server)**: link PRs (the goldfish verifies the diff),
  read files. Cloud can also take pushed items as issues. Self-hosted Bitbucket has no issue tracker,
  so push to Jira.
- **Confluence (Cloud, or self-hosted Data Center / Server)**: search pages, attach them as
  references, import them as markdown (code blocks, tables, task lists and panels are converted).
- **Self-hosted Atlassian**: on a Jira, Confluence or Bitbucket source, set **Hosting** to *Self-hosted*, give
  the base URL (with any context path, such as `https://wiki.example.com/confluence`) and a personal or HTTP
  access token. No account email is needed. Bitbucket also takes the project key and repository slug. The Helion server must be able to reach that URL. Self-hosted Jira shows
  issue descriptions as wiki markup, so markdown from work items appears as plain text there, and long
  descriptions are cut at 32,000 characters. A Confluence source saved before this option, with no email,
  still works as before (`<base>/wiki`). If you switch it to Self-hosted, include `/wiki` in the base URL
  when your server lives there.

## Agents that write code: harnesses and runners

The builder can do the build step itself ([ADR 0002](docs/adr/0002-harnesses-and-runners.md)). On a build step,
**Run the builder in a harness** picks two independent things:

| Harness: what writes the code | Needs, on the runner |
|---|---|
| Claude Code | the `claude` CLI, signed in: `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token` (uses your subscription) or `ANTHROPIC_API_KEY` |
| Codex | the `codex` CLI: `codex login` (ChatGPT plan) or `OPENAI_API_KEY` |
| GitHub Copilot CLI | the `copilot` CLI and a Copilot-enabled `COPILOT_GITHUB_TOKEN` |
| Helion builtin | nothing installed: a small tool loop (list, read, write, run) on any project AI provider. Use OpenRouter (`https://openrouter.ai/api/v1`, OpenAI-compatible) for any model. With the offline mock it makes a placeholder change, so the loop works with no keys at all |
| Custom command | `HELION_HARNESS_CMD`, e.g. `aider --yes --message-file {task_file}` |

| Runner: where it runs | How |
|---|---|
| This server | `LOCAL_RUNNER=true` (on in `docker-compose.yml` and `.env.example`, off otherwise). It finds the CLIs on its `PATH`. For demos and one trusted team: every project on the server can use it, and a harness can run any command as the server's user (Helion's own secrets are hidden from it, the harness logins are not). |
| Self-hosted | **Settings → Runners → Add runner** gives a token and one command: `curl …/runner.mjs -o helion-runner.mjs && node helion-runner.mjs --url … --token hlr_…`. Any machine with Node 20+ and git that can reach Helion: your laptop (with your subscriptions), a VM, a cloud box. |
| GitHub Actions | Helion dispatches `.github/workflows/helion.yml` per job (repositories Helion creates already have it). Add `HELION_URL`, `HELION_RUNNER_TOKEN` and your harness logins as repository secrets. Needs a public Helion URL. |
| Webhook | Helion POSTs `{job_id, helion_url}` to your managed runner service, which runs the same `helion-runner.mjs --job <id>`. |

Every runner runs the same file (`apps/server/runner/helion-runner.mjs`, no dependencies). It claims the job,
clones the repository, checks out `helion/<key>-<n>-<title>` (the same branch on every iteration), lets the harness
work from `.helion-task.md` (the builder's prompt: ticket, parent spec, examples, iterations; nothing else), commits,
pushes and streams its log into the run card. Helion then:
1. opens the pull request (or reuses it on the next iteration) and links it to the item,
2. appends the iteration to `build.md` and completes the build step,
3. posts the goldfish's verify report on the pull request,
4. merges the pull request when **G3 is approved**, only at the commit that was built and reviewed (GitHub refuses if the branch moved since), and only pull requests Helion opened; PRs linked by hand are never commented on or merged (**Settings → When G3 is approved** turns this off). A G3 rejection sends it back to build; the next build pushes to the same PR.

### Run the session anywhere: CLI, REST or MCP
A person can also run a step themselves in their own harness, wherever the code is
([ADR 0003](docs/adr/0003-harness-api-and-cli.md)). The step panel's **Run the session where you want** has a
tab per place: your machine, a sandbox or container, a CI or cloud job, an MCP client, or a Helion runner.
MCP is one way in; companies that deny MCP use the same functions over plain HTTPS:

- **REST** under `/api/v1` with `Authorization: Bearer hln_…` (a token from your profile): `projects`,
  `projects/HEL/items`, `items/HEL-12` (markdown), `items/HEL-12/task?step=build`,
  `PUT items/HEL-12/artifacts/build.md`, `POST items/HEL-12/messages`, `POST items/HEL-12/steps/build/complete`,
  `releases/HEL@1.4.0`, `projects/HEL/context`, `projects/HEL/docs/<path>?follow=2`, `projects/HEL/skills/<name>`, `projects/HEL/sources` (plus `sources/<name>?ref=` and
  `sources/<name>/search?q=`).
- **CLI**: `curl $HELION/cli.mjs -o ~/.local/bin/helion.mjs` (Node 20+, no dependencies), then
  `helion login --url … --token hln_…`, or set `HELION_URL` and `HELION_TOKEN` in CI.
  `helion session HEL-12 --harness claude` writes the task to a file, runs Claude Code (or `codex`,
  `copilot`, or any command with `{task_file}`) in the current checkout, writes `build.md` from the git
  changes if the harness didn't, posts a note and, with `--yes`, completes the step. Other commands:
  `projects`, `items`, `show`, `task`, `skill`, `release`, `context`, `doc`, `sources`, `read`, `search`, `write`, `post`, `done`.
- **Sandbox**: the same command inside `docker run … node:22` with the repository mounted.
  **Settings → Runners** also gives a sandboxed self-hosted runner command.

Gates and reviews are never completed this way: people sign gates in Helion and the goldfish reviews. A session also
never jumps a gate: a step after a gate that isn't approved yet (G1 or G2 before a build, say) is refused.

**Repositories created by Helion.** Under **Sources**, connect a GitHub account (a token with repo and workflow scope; it also becomes each new repository's push token, so runners see it: for anything beyond a demo, edit the source afterwards to a fine-grained token for that one repository),
**Propose repositories** (the elephant reads the project description; the mock proposes one), edit the list and
**Create**. Each one is created on GitHub, connected as a work source, and gets the way of working
(AGENTS.md, CLAUDE.md, skills, agents, the builder workflow) in its first commit.

### Demo: from an empty project to a merged pull request
1. `docker compose up --build` (add `HARNESSES="@anthropic-ai/claude-code"` and `CLAUDE_CODE_OAUTH_TOKEN` to build with Claude Code), or `pnpm dev` with `claude` on your PATH and `LOCAL_RUNNER=true` in `.env`.
2. Sign up, **New project** with a one-line description.
3. **Sources → Repositories created by Helion**: connect GitHub, Propose, Create.
4. **Settings → AI providers**: add OpenRouter or Anthropic for real drafts and reviews (a different model for the goldfish). Optional: **Runners → Default harness** Claude Code.
5. New **ray** (lite flow): run the elephant on the ticket, edit, **Mark done**.
6. **Build**: watch the log, then open the pull request on GitHub.
7. **Goldfish verify**: its report appears in Helion and on the PR. Reject G3 with a reason to see a second iteration on the same PR; approve it to merge.

## Customizing
Under **Library** you can edit any skill, agent, flow (JSON with a visual preview), role card or house
rule for a project. Saving creates a project version on top of the built-in; **Reset** goes back to
the built-in. The server validates edits: skill and agent frontmatter must be valid, and in flows,
step ids must be unique and every role a flow names must be one of the project's roles. The built-ins are read from `toolkit/`
when the server starts.

## Layout
```
apps/server   Fastify API, WebSocket realtime, Yjs rooms, agent runner, job queue, MCP, integrations, migrations
apps/server/runner/helion-runner.mjs   The runner every location uses (local, self-hosted, GitHub Actions, webhook)
apps/web      React 19 + Vite + Tailwind SPA (board, docs, item lifecycle, reviews, library, settings)
toolkit/      Source of built-in skills, agents, flows and roles
docs/adr/     Decisions (start with 0001-stack.md)
AGENTS.md, CLAUDE.md, .claude/, .github/, skills/, roles/   This repo's own way of working (exported by Helion)
```

```bash
pnpm typecheck
pnpm test        # API tests against TEST_DATABASE_URL (default: postgres://helion@localhost:5433/helion_test)
pnpm build       # builds the SPA into apps/server/public; `pnpm start` serves both on :8787
```

## Known limits (POC)
- Yjs docs live in the memory of a single instance. Run one instance for now; see HEL-1 in the demo and ADR 0001.
- Jira, Bitbucket and Confluence clients follow the public APIs but haven't been tested against live sites yet (HEL-3).
- References are snapshots: refresh or re-import them when the page changes (no Confluence webhooks yet).
- Email/password auth only: no SSO, and no email delivery (invites are links you copy).
- The web bundle is a single 1.3 MB chunk (HEL-2).
- Runners work in a temporary checkout, not a container: a harness can run any command the runner's user can. Use the sandbox command (**Settings → Runners**), a dedicated machine or user for self-hosted runners, and `LOCAL_RUNNER=false` where the server must stay clean.
- Release notes are drafted from the work items by the server, not written by an agent; edit them as a doc.
- Builds go to GitHub repositories only; Bitbucket sources can still be read and reviewed, not built in.
- A runner runs one job at a time; start more runners for parallel slices. Jobs nobody picks up in 30 minutes, or that run over 2 hours, are marked failed.
- A self-hosted, Actions or webhook runner receives the repository's push token and, for the builtin harness, the provider key. Treat it like a CI machine.

## Continuing this project in Helion
Run `pnpm seed:demo`, sign in as `po@helion.local`, and pick up the work items in the **Helion**
project. They are this repo's own backlog. For each item, use **Download repo files** or the MCP
server to hand slices to a coding agent in this repository.
