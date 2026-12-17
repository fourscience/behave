# Helion — Rebuild Specification

> A complete, agent-ready specification of the Helion application (repo `fourscience/behave`).
> Hand this document to a coding agent to rebuild the product. Where a value, string or rule is given
> verbatim, keep it verbatim: tests, prompts and the UI depend on it.
>
> Notation: **MUST** = required behaviour, verified by an acceptance test (§21). `code` = literal identifiers.
> HTTP errors are written `409`, `412` etc.

---

## 0. How to use this spec

1. Read §1–§2 to understand the product and its vocabulary. Use these terms in code, UI and docs.
2. Build in the order of §23 (suggested slices). Each slice ends with the matching acceptance tests in §21 passing.
3. The appendices hold the exact data that seeds the system: built-in flows step by step (A), skills catalog (B),
   agents (C), document templates and prompt texts (D). The `toolkit/` folder of the original repo holds the full
   skill/agent/role markdown; copy it verbatim if available, otherwise author each file from Appendix B/C following
   the skill format in §13.4.

---

## 1. Product

**Helion** is a realtime, collaborative workspace for software delivery where **humans orchestrate, agents work,
humans review**. Tagline on the sign-in page: "Humans orchestrate. Agents work. Humans review."

Core ideas:

- Every piece of work, at every size, lives a **day**: Sunrise → Morning → Noon → Sunset → Midnight
  (discover/shape → specify/plan → build/verify → release/learn → done).
- Work is a **hierarchy**: Horizon › Arc › Ray › Slice › Spark. Big items roll up from small ones; every small item
  can say *why* it exists by walking up to a horizon.
- Each work item follows a **flow** (a sequence of steps). Process cost follows risk: a one-line fix runs the
  *Lite* flow; a new capability runs the *Feature* flow; a data/auth/money change runs *Risky release*.
- Each step produces a markdown **artifact** (brief, spec, examples, ticket, review…), versioned and collaboratively
  edited in real time.
- **Agents** draft artifacts and code. Each agent is a **context boundary**, not a persona: it decides what the
  model is allowed to see. The **goldfish** reviewer never sees the author's conversation.
- **Gates** are human decisions (G1 Bet … G5 Outcome). A gate can only be signed by someone holding a signer role
  who has **read the latest version of the evidence**. Agents can never sign gates or complete gate steps.
- The **builder** agent runs in a real coding harness (Claude Code, Codex, Copilot CLI, a builtin tool loop, or
  any command) on a **runner**; Helion pushes a branch, opens a PR, lets the goldfish review the real diff, and
  merges on G3 approval.
- External **sources** (GitHub, Jira, Bitbucket, Confluence — Cloud and Data Center) supply context and receive work.
- Coding agents outside Helion connect via **MCP** with personal API tokens.
- The project's way of working (skills, agents, flows, roles, house rules) lives in a **Library**, seeded from a
  built-in toolkit, customizable per project and exportable into repos for Claude Code and Copilot.

Non-goals / known limits (keep them as limits, see §22): single server instance for live collaboration, no SSO,
no email delivery, runners are not sandboxed, builds are GitHub-only.

---

## 2. Vocabulary (glossary)

Seed these into the project `GLOSSARY.md` as the toolkit glossary; the root glossary of the Helion repo adds the
Helion-specific terms below.

| Term | Meaning |
|---|---|
| Workspace | A user's personal, cross-project view: their work items and their chats with the elephant. |
| Project | A container with a key (e.g. `HEL`), members, roles, library, sources, providers, runners. |
| Work item | A unit of work at one level, with a number (`HEL-12`), a flow, a stage, steps, gates, artifacts, thread. |
| Level | horizon, arc, ray, slice, spark. Levels only go down; skipping levels is allowed. |
| Horizon | Why: a demand or outcome worth pursuing. Spans quarters. |
| Arc | A body of work toward a horizon. Spans weeks. |
| Ray | One shippable change toward an arc or horizon. Spans days. (Formerly "day".) |
| Slice | A thin end-to-end piece of a ray; one fresh builder session. Spans hours. |
| Spark | A small to-do inside a slice or ray. A checkbox, no flow. |
| Phase | Sunrise, Morning, Noon, Sunset, Midnight. Each groups stages. |
| Stage | discover, shape, specify, plan, build, verify, release, learn, done. |
| Flow | An ordered list of steps a work item follows (Library item of type `flow`). |
| Tier | lite, standard, risky: the risk class of a flow. |
| Step | One unit of a flow: doc, skill, review, gate or build. |
| Artifact | A markdown document of a work item (`brief.md`) or of the project (`GLOSSARY.md`, `docs/adr/…`). |
| Gate | A human decision on evidence. Signed per role. |
| Evidence | The artifacts a gate decides on; signers must have read their latest version. |
| Appetite | The time a bet is worth (Shape Up): fixed time, variable scope. |
| Agent | A context boundary: elephant, scout, builder, goldfish, scribe. |
| Elephant | Lead agent with the whole context; chats with humans, drafts, proposes changes. |
| Goldfish | Fresh-context reviewer; sees only what is under review. Modes explain / critique / ready / verify. |
| Builder | Implements exactly one slice, test-first, in a harness. |
| Scout | Read-only researcher. |
| Scribe | Keeps the written record from facts only. |
| Skill | An Agent Skill (`SKILL.md`): instructions for one kind of task. |
| Chat | A private conversation with the elephant in the workspace, about a project. |
| Proposal | Changes the elephant proposes (create / update / write_doc); a human applies or dismisses them. |
| Source | A connected external system (GitHub repo, Jira project, Bitbucket repo, Confluence space). |
| Hosting | `cloud` (default) or `datacenter` (self-hosted Server/Data Center). |
| Reference | A page/file/issue/URL attached for agents to read, with a content snapshot. Inherited down the hierarchy. |
| Work area | The work sources (repos) a work item builds in; inherited from the nearest ancestor. |
| Harness | The coding tool that runs the builder: claude-code, codex, copilot, builtin, command. |
| Runner | Where harnesses run: local (the server), self_hosted, github_actions, webhook. |
| Iteration | One more round of Noon: verify sent the work back to build with a reason. |
| Roll up | A horizon/arc with flow `none` derives stage/status from its children. |

---

## 3. Architecture

### 3.1 Stack (ADR 0001)

- **One Node 22 service**: Fastify 5, TypeScript executed with `tsx` (no build step for the server),
  Postgres client `postgres` (porsager), Zod for validation, `bcryptjs`, `ws` via `@fastify/websocket`,
  `@fastify/cookie`, `@fastify/static`, `yjs` + `y-protocols`, `@anthropic-ai/sdk`, `@github/copilot-sdk`,
  `@modelcontextprotocol/sdk`, `turndown` + `turndown-plugin-gfm`, a zip writer (e.g. `jszip`/`archiver`).
- **Plain Postgres 17**. No ORM. SQL migrations in `apps/server/migrations/NNN_name.sql`, applied in order at
  startup and recorded in table `schema_migrations(name text primary key, applied_at timestamptz)`.
  Uses `gen_random_uuid()`. Realtime fan-out uses Postgres `LISTEN/NOTIFY`.
- **Web SPA**: React 19, Vite 7, Tailwind CSS 4, TanStack Query 5, react-router 7, CodeMirror 6 with Yjs
  (`y-codemirror.next`), `lucide-react` icons, `react-markdown` + `remark-gfm`.
- **pnpm monorepo**: `apps/server`, `apps/web`; `toolkit/` = built-in library source (skills, agents, roles,
  prompts, method). Production build: build web, copy `apps/web/dist` to `apps/server/public`, the server serves
  it with SPA fallback (any non-`/api`, non-`/mcp`, non-`/ws` GET returns `index.html`).
- **Tests**: vitest against a real Postgres (`TEST_DATABASE_URL`), `fileParallelism: false`, env
  `LOCAL_RUNNER=true`, `ALLOW_LOCAL_REPOS=true`. External HTTP APIs are faked by stubbing `fetch`.

### 3.2 Repository layout

```
apps/server/
  migrations/001_init.sql … 010_lite_sunrise_sunset.sql
  src/
    index.ts        start: migrate → seed library → hub → recompute all active items → listen → reaper → local runner
    app.ts          Fastify app: raw JSON body, auth hook (/api, /mcp, /ws), Zod→400, static + SPA fallback
    config.ts       env
    db.ts           sql client + migrator
    crypto.ts       AES-256-GCM secrets, token hashing
    auth.ts         users, sessions, API tokens, access checks
    hub.ts          realtime event bus over NOTIFY
    realtime.ts     WebSocket endpoint
    collab.ts       Yjs rooms per artifact
    activity.ts     activity log
    domain.ts       constants: stages, phases, levels, gates, roles preset, built-in flows, skill→artifact map
    roles.ts        project roles
    library.ts      library items (built-in + per-project overrides), validation, toolkit seeding
    workitems.ts    create, recompute, rollup, move, iterate, slices
    gates.ts        gate checks and signing
    artifacts.ts    artifacts, versions, reads, project docs
    feedback.ts     comments as agent feedback
    actions.ts      elephant proposals (helion-actions)
    sources.ts      references, areas, sources brief
    integrations/   github, jira, bitbucket, confluence clients (+ storage→markdown)
    agents/runner.ts    context policy, prompt assembly, run execution
    agents/providers.ts AI providers incl. mock
    runners/jobs.ts     harness jobs, runner protocol, PR lifecycle
    runner/helion-runner.mjs  dependency-free runner script (served at /runner.mjs)
    export.ts       export way of working as repo files
    mcp.ts          MCP server
    seed-demo.ts    demo data
    routes/*.ts     work, projects, docs, chats, integrations, runners
  test/*.test.ts
apps/web/src/
  App.tsx, lib/{api,flows,hierarchy,hooks,query,realtime,theme,types}.ts
  pages/*.tsx, components/*.tsx, index.css
toolkit/  AGENTS.md CLAUDE.md GLOSSARY.md PROJECT.md README.md agents/ roles/ skills/ docs/adr/0000-template.md work/README.md scripts/sync_agents.py
docs/adr/0001-stack.md, 0002-harnesses-and-runners.md; docs/METHOD.md (= toolkit/PROJECT.md)
Dockerfile, docker-compose.yml, scripts/dev-db.sh, .env.example
```

Root scripts (`package.json`): `dev` (server with tsx watch + vite), `build` (web build then copy dist to
`apps/server/public`), `start`, `test`, `typecheck`, `db:up` (scripts/dev-db.sh), `seed:demo`,
`sync:toolkit` (python script that regenerates root `skills/`, `.claude/`, `.github/`, `agents/`, `roles/`,
`.helion/flows` from the toolkit — Helion's own export of itself).

### 3.3 Configuration (env)

| Var | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | HTTP port |
| `DATABASE_URL` | `postgres://helion@localhost:5433/helion` | DB |
| `TEST_DATABASE_URL` | `…/helion_test` | tests |
| `APP_SECRET` | dev value (warn) | key material: AES key = sha256(APP_SECRET) |
| `PUBLIC_URL` | `http://localhost:8787` | links in issues/PRs, runner `HELION_URL` |
| `TOOLKIT_DIR` | `<repo>/toolkit` | built-in library source |
| `OPEN_SIGNUP` | `true` | `false`: signup needs an invite (except the first user) |
| `LOCAL_RUNNER` | `true` in dev | server runs its own runner |
| `ALLOW_LOCAL_REPOS` | `false` | allow local paths as clone URLs (tests) |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `COPILOT_GITHUB_TOKEN` | — | provider key fallbacks |
| `NODE_ENV=production` | — | secure cookies |

Deployment: `docker-compose.yml` with `db` (postgres:17, host port 5434) and `app` (port 8787). Dockerfile:
`node:22-slim`, installs `git`; optional build arg `HARNESSES` installs harness CLIs (claude-code, codex,
copilot) into the image. Dev DB: `scripts/dev-db.sh` starts Postgres on 5433 via docker, or with a local
`initdb` if docker is absent, creating DBs `helion` and `helion_test`.

---

## 4. Data model (Postgres)

Final schema after migrations 001–010. All ids `uuid default gen_random_uuid()` unless noted; all timestamps
`timestamptz default now()`.

**users**(id, email unique, name, password_hash, is_admin bool default false, created_at)

**sessions**(id text PK = sha256 of cookie token, user_id → users cascade, expires_at, created_at)

**api_tokens**(id, user_id → users cascade, name, token_hash unique, created_at, last_used_at)

**projects**(id, key unique, name, description default '', settings jsonb default '{}', created_by, created_at)
- settings keys: `default_provider_id`, `goldfish_provider_id`, `default_runner_id`, `default_harness`,
  `merge_on_g3` ("false" disables), `merge_method` (default `squash`).

**project_members**(project_id, user_id, access in admin|editor|viewer, roles text[], created_at; PK both)

**invites**(id, project_id, email nullable, access, roles text[], token unique, created_by, accepted_by, created_at)

**project_roles**(project_id, key check `^[a-z][a-z0-9-]{0,23}$`, label, name, description, color default
'stone', position int, created_at; PK (project_id, key))

**work_items**(id, project_id, number int, slug, title, summary default '', flow_key, tier in lite|standard|risky
default standard, stage default 'discover', status in active|done|dropped, parent_id → work_items cascade,
assignee_id, position double, created_by, created_at, updated_at, iteration int default 1,
level in horizon|arc|ray|slice|spark default 'ray', areas text[] default '{}'; unique (project_id, number);
index on parent_id)

**work_item_steps**(work_item_id, step_id text, status in todo|active|done|skipped default todo, note,
updated_by, updated_at; PK both)

**gates**(id, work_item_id, step_id, gate_key, status in pending|approved|rejected, decided_by, decided_at, note;
unique (work_item_id, step_id))

**gate_signoffs**(id, gate_id cascade, user_id, role, decision in approve|reject, comment, evidence jsonb
(`{path: version}` read at signing), override_reason, created_at; unique (gate_id, user_id, role))

**artifacts**(id, project_id, work_item_id nullable (null = project doc), kind, path, title, content default '',
ydoc bytea, version int default 0, meta jsonb, updated_by, updated_at, created_at; unique index on
(project_id, coalesce(work_item_id, zero-uuid), path))

**artifact_versions**(id, artifact_id cascade, version, content, source in human|agent|import (text), run_id,
note, created_by, created_at; unique (artifact_id, version))

**artifact_reads**(artifact_id, user_id, version, read_at; PK both)

**comments**(id, project_id, work_item_id, artifact_id cascade, user_id, quote nullable, body, resolved bool, created_at)

**messages**(id, work_item_id nullable, chat_id nullable → chats cascade, user_id, agent text nullable, run_id,
body, actions jsonb, actions_status in proposed|applying|applied|dismissed, actions_claimed_at, created_at;
check exactly one of work_item_id / chat_id)

**chats**(id, project_id, created_by, title default 'New chat', answering_since, created_at, updated_at)

**library_items**(id, project_id nullable (null = built-in), type in skill|agent|flow|prompt|role, name,
description, content, meta jsonb, updated_by, updated_at; unique (coalesce(project_id, zero), type, name))

**ai_providers**(id, project_id, name, kind in anthropic|openai|openai_compatible|copilot|mock, base_url,
models jsonb `{strong, mid, fast}`, api_key_enc, created_at)

**agent_runs**(id, project_id, work_item_id, step_id, agent, skill, mode, provider_id set null, provider_label,
model, status in queued|running|succeeded|failed|cancelled, context jsonb (manifest), instructions, output,
verdict, artifact_id, error, tokens_in, tokens_out, created_by, created_at, finished_at, harness, runner_id,
job jsonb, result jsonb, claimed_at, chat_id set null; index (runner_id, created_at) where status='queued')

**integrations** (= sources)(id, project_id, kind in github|jira|bitbucket|confluence, name check
`^[a-z0-9][a-z0-9-]{0,39}$` unique per project, purposes text[] (context|work|tracker), notes, config jsonb,
secret_enc, created_at)

**external_links**(id, project_id, work_item_id nullable, source_id set null, kind, external_id, url, title, state,
meta jsonb, in_context bool, content text (snapshot), fetched_at, artifact_path, updated_at)
- Work kinds: `github_pr, github_issue, bitbucket_pr, bitbucket_issue` (+ `jira_issue` for tracker links) —
  unique per (project, source, kind, external_id).
- Reference kinds: `confluence_page, repo_file, jira_issue, url` — unique per (project, item, source, kind, external_id).

**runners**(id, project_id nullable (null = server's local runner, shared), name, kind in
local|self_hosted|github_actions|webhook, token_hash unique, config jsonb, harnesses text[], info jsonb,
last_seen_at, created_at; at most one `local`)

**project_secrets**(project_id, key, value_enc, meta jsonb, updated_at; PK both) — e.g. `github_account`.

**activity**(id bigserial, project_id, work_item_id, actor_user_id, actor_agent, action, summary, detail jsonb,
created_at; index (project_id, id desc))

Data migrations to keep when evolving: level `day` renamed to `ray` and `days.md` → `rays.md` / step `days` →
`rays` for built-in `flow-arc` items (009); lite items started before the `why`/`check` steps existed get those
steps as `skipped` with a note (010). General rule: when a flow gains steps, old items get them via `ensureSteps`
(§6.3) — never by rewriting history.

---

## 5. Domain model

### 5.1 Stages and phases

`STAGES = discover, shape, specify, plan, build, verify, release, learn, done` (ordered).

| Phase | Label | Blurb (verbatim) | Stages | Color |
|---|---|---|---|---|
| sunrise | Sunrise | Discover and shape: is it worth doing? | discover, shape | #f59e0b (amber) |
| morning | Morning | Specify and plan: what exactly, in which slices? | specify, plan | #10b981 (emerald) |
| noon | Noon | Build, verify, iterate until it holds. | build, verify | #0ea5e9 (sky) |
| sunset | Sunset | Release safely and measure the outcome. | release, learn | #f43f5e (rose) |
| midnight | Midnight | Reflect: retro, drift, improve the system. | done | #6366f1 (indigo) |

### 5.2 Levels

| Level | Has flow | Default flow | Plan doc (children list) | Child level | Blurb |
|---|---|---|---|---|---|
| horizon | yes | flow-horizon | arcs.md | arc | Why: a demand or outcome worth pursuing. Its sunrise to midnight spans quarters: bet, map arcs, deliver, measure. |
| arc | yes | flow-arc | rays.md | ray | A body of work toward a horizon. Its sunrise to midnight spans weeks: pitch, plan rays, deliver, measure. |
| ray | yes | flow-lite (web default suggests flow-feature) | slices.md | slice | One shippable change toward an arc or horizon. Its sunrise to midnight spans days. |
| slice | yes | flow-lite | — | spark | A thin end-to-end piece of a ray; one fresh builder session. Its sunrise to midnight spans hours. |
| spark | no | none | — | — | A small to-do inside a slice or ray. A checkbox, no flow. |

Rules:
- A child's level MUST be below its parent's level (skipping allowed: a slice may sit directly under an arc).
- Horizons and arcs MAY use flow `none` (label "No flow (roll up)"). Rays/slices given `none` are forced to `flow-lite`.
- Sparks have no flow; their stage is `build` until ticked; only sparks may be PATCHed `status=done` directly.
- UI level icons (lucide): horizon Telescope, arc Rainbow, ray MoveUpRight, slice Slice, spark Sparkle.

### 5.3 Flows and steps

```ts
type StepKind = 'doc' | 'skill' | 'review' | 'gate' | 'build';
type ReviewMode = 'explain' | 'critique' | 'ready' | 'verify';
type FlowStep = {
  id: string; stage: Stage; title: string; kind: StepKind;
  owners: string[];            // role keys whose work it is
  skill?: string; agent?: AgentName;
  artifact?: string;           // relative = work item folder; leading "/" = project doc; "{adr}" → next ADR "0003-slug"
  modes?: ReviewMode[];        // review steps
  reviews?: string[];          // artifacts a review step reviews (goldfish sees only these)
  gate?: { key: string; signers: string[]; optionalSigners?: string[]; evidence: string[]; review?: string; peer?: boolean };
  optional?: boolean; hint?: string;
};
type FlowDef = { key: string; name: string; tier: 'lite'|'standard'|'risky'; when: string; steps: FlowStep[] };
```

Built-in flows (full step tables in **Appendix A**): `flow-horizon`, `flow-arc`, `flow-feature`, `flow-lite`,
`flow-bug`, `flow-migrate`, `flow-risky-release`, `flow-spike`. Which flow to pick (shown in the New work item
dialog and in AGENTS.md):

| Situation | Flow |
|---|---|
| Small, reversible, already clear | flow-lite (default) |
| New capability, UX change, cross-module | flow-feature |
| Something is broken | flow-bug |
| Refactor, framework swap, schema change | flow-migrate |
| Data, auth, money, public API, one-way door | flow-risky-release |
| An unknown blocks the work | flow-spike |

`{adr}` expansion: next number = max existing `docs/adr/NNNN-*.md` + 1, zero-padded to 4, plus `slugify(title)`,
e.g. `/docs/adr/0003-move-to-postgres.md`.

`stageOfSteps(flow, statuses)` = stage of the first **non-optional** step whose status is not done/skipped;
`done` if none.

### 5.4 Gates

Gate keys and labels/questions are in Appendix A ("Gates"). Five main gates: G1 Bet (PO), G2 Ready (PO+dev+QA),
G3 Merge (dev), G4 Release (peer approver), G5 Outcome (PO). Extra: approach, contract (one-way door), actions,
full-release, decide, accept.

**Gate rules (MUST):**
1. Signer's role must be in `signers ∪ optionalSigners`, else `400`. The user must hold that role in the
   project, else `403`.
2. **Checks** (`GET /api/work-items/:id/gates/:stepId/checks` returns them for the current user):
   - For each evidence path: the artifact exists (version > 0) — "missing" otherwise; and the signer has read it at
     ≥ its latest version ("Nobody signs what they did not read").
   - If `gate.review` is set: a `succeeded` agent run exists for that step id.
   - If `gate.peer`: the signer is not the last human author of `evidence[0]` (nor the creator of the agent run
     that wrote its latest version) — "the rollout author cannot approve it".
3. Approve with any failing check → `412` with the checks, unless `override_reason` is given (stored on the
   signoff and logged in activity). Reject never needs checks.
4. Signoffs upsert per (gate, user, role); evidence versions read are stored on the signoff.
5. Gate status: any reject → `rejected`; all required `signers` roles have an approve → `approved`; else
   `pending`. The gate's step status becomes `done` if approved, else `active`.
6. A rejection on a gate whose step stage is `verify` → `iterate()` with the comment as reason (§6.6).
7. G3 approved → merge the Helion-opened PR (§12.6).
8. Gates can't be marked done or skipped through the step endpoint (`400`), except skip if the gate step is
   optional. Required (non-optional) steps can't be skipped.
9. Agents and MCP can never sign gates or complete gate/review steps.

### 5.5 Roles

Per-project roles in `project_roles`. A new project gets the **preset** (po, pm, ba, ux, qa, dev — names,
descriptions and colors in Appendix A). Suggestions offered in the UI: lead, sec, ops, data, legal, stake.
Colors: amber, lime, teal, fuchsia, violet, sky, rose, orange, emerald, indigo, stone.

Rules: key regex `^[a-z][a-z0-9-]{0,23}$`; a role used as a gate signer (or optional signer) in any of the
project's flows can't be deleted (`409`); deleting a role removes it from members' roles and open invites; saving a
flow that names an unknown role (owners/signers) is refused (`400`, "assertRoles"). The project creator becomes
`admin` with the roles they chose (default `['po','dev']`). A role card (library item type `role`, e.g.
`po.md`) describes the role; `roles/README.md` holds the RACI matrix.

### 5.6 Access

`viewer < editor < admin` per project. Instance admins (`users.is_admin`) pass every project check.
Non-members get `404` for anything in the project (not 403: don't reveal existence). Viewers may read everything
and comment on artifacts; editors change work; admins manage members, roles, providers, sources, runners,
library, settings. There MUST always be at least one admin in a project (`409` on removing/demoting the last).

---

## 6. Work item engine (`workitems.ts`)

### 6.1 Create (`createWorkItem`)

Input: projectId, userId, title (1–200), summary, flowKey, tier?, parentId?, level?, areas[].

1. Take a per-project advisory lock (`pg_advisory_xact_lock(hash(project_id))`) so numbers are unique.
2. `level` defaults: from parent → `childLevel(parent.level)`; else `ray`. Validate level < parent level (`400`).
3. Flow: spark → `none`. Else `flowKey || LEVELS[level].defaultFlow`. `none` only allowed for horizon/arc;
   ray/slice with `none` → `flow-lite`. Unknown flow → `400`. Tier = given or the flow's tier.
4. `number = max(number)+1`, `position = max(position)+1`, `slug = slugify(title)` (lowercase, non-alnum → `-`,
   trimmed, ≤48 chars).
5. Insert `work_item_steps` rows for every step (status `todo`; the first non-optional step `active`) and `gates`
   rows (status `pending`) for every gate step.
6. Seed documents (source `human`, note `created`):
   - horizon/arc: `<level>.md` from LEVEL_TEMPLATES (Appendix D) if no other docs were given;
   - the first step's artifact if relative and a TEMPLATE exists (`brief.md`, `ticket.md`, `report.md`, `release-log.md`);
   - every `doc` step's artifact that has a TEMPLATE.
   - `initialDocs` passed by createSlices (§6.7) win over templates.
7. Log activity `work_item.created`, publish `work_item.created`, `recompute(parent)`.

### 6.2 Read model

`GET /api/projects/:key/work-items` returns rows with: id, number, title, summary, level, flow_key, tier, stage,
status, parent_id, parent_number, assignee_id, assignee_name, position, iteration, areas, active_step,
`children`/`children_done` counts, `running` (agent runs running), `gates` [{step_id, gate_key, status}],
`links` [{kind, external_id, url, state}].

`GET /api/work-items/:id` adds: steps with status/note, gates with signoffs, artifacts list (path, version, title,
unread for me), parent and ancestors chain, children, effective areas, references and inherited references, links.

### 6.3 Recompute (`recompute(id)`) — the single place that derives state

```
recompute(item):
  if item.flow_key == 'none': rollup(item)
  else:
    ensureSteps(item)             # add rows for steps/gates the flow gained since creation (status todo / pending)
    for each build step not done/skipped:
       if item has children (excluding sparks and dropped) and all are done:
          mark build step done, note "everything under it is done"
    stage  = stageOfSteps(flow, statuses)
    status = stage == 'done' ? 'done' : (status == 'dropped' ? 'dropped' : 'active')
    make the first open (todo/active) non-optional step 'active' if none is active
    save stage/status, publish work_item.updated
  if item.parent_id: recompute(parent)
```

**Roll-up** (flow `none`): children = non-dropped children. No children → stage `discover`, active.
All done → stage `done`, status `done`. Else stage = the least advanced stage among open children.

**Sparks**: stage `build` while active; `done` when ticked (PATCH status=done); unticking (status active) returns
to `build`.

On server start, `recompute` every active item (repairs derived state after flow changes).

### 6.4 Steps (`POST /api/work-items/:id/steps/:stepId {status, note?}`)

- Gate step: `done`/`active`/`todo` → `400` ("Gates are decided by signing"); `skipped` only if optional.
- Non-optional step → `skipped` is `400`.
- `done` / `skipped` / `todo` (reopen) saves status+note+updated_by; then `recompute`. Activity logged.
- Viewer → `403`; non-member → `404`.

### 6.5 Move on the board (`POST /api/work-items/:id/move {stage}`)

- Flow `none` → `400` (roll-ups move by their children). Unknown stage → `400`.
- If the target is **later**: every **non-optional gate** whose stage is before the target must be `approved`,
  else `409` naming the gate ("Gate G1 Bet must be approved first"). Then every earlier non-gate step that is
  open becomes `done` (optional ones `skipped`), note `moved on the board`.
- If the target is **earlier**: reopen (todo) every non-gate step from the target stage on.
- `recompute`. Board drag from verify/release/learn back to `build` is an **iteration** (UI asks for a reason
  and calls iterate instead).

### 6.6 Noon loop (`iterate(item, flow, reason, userId, byLabel)`)

Allowed only if the flow has a `build` stage, the item is active, and its stage index ≥ build (`400` otherwise).
Reason ≥ 3 chars ("Say why it goes back").

1. `iteration += 1` (= N).
2. Every step in stages build and verify → `todo`, note `iteration N`. Every verify-stage gate → `pending`, its
   signoffs deleted.
3. Append to `iterations.md` (create with header `# Iterations\n\nWhy noon went around again. The builder reads this file.\n`):
   ```
   ## Iteration N (YYYY-MM-DD) — sent back by <Name (ROLES)>
   <reason>
   Evidence: `review/verify.md` v<version>
   ```
4. If the item has **slice children**, create a new `flow-lite` slice under it titled
   `Iteration N: <first line of reason, max 80 chars>` with a ticket linking the reason — finished slices are not reopened.
5. `recompute`, activity `work_item.iterated`, publish.

Triggers: a G3 (or any verify-stage gate) rejection (comment = reason); the "Send back to build" button
(verify/release/learn stages); the iterate button on a failed goldfish verify run card; board drag back to build.

### 6.7 Children from a plan doc (`POST /api/work-items/:id/slices`)

Plan doc = `LEVELS[level].plan` (`arcs.md`, `rays.md`, `slices.md`). `parseSlices(markdown)`:
- Headings `## ` or `### ` are items; strip a leading `Slice N:` / `N.` prefix; ignore headings named Slices,
  Summary, Notes, Dependencies, Order, Open questions (case-insensitive). Body = text until the next heading.
- If no headings qualify: numbered list items `1. **Title** - body` (or `1. Title`).
Create one child per entry at `childLevel(level)` with initial docs: slice → `ticket.md` (title, body, link to the
parent `spec.md`, the ticket template sections); ray → `brief.md`; arc/horizon → `<level>.md`. Skip titles that
already exist under this parent. Return the created items. Also: "add by hand" creates a child directly.

### 6.8 Reparent, drop, assign

- PATCH `parent_id`: validate level order and no cycles; recompute old and new parent.
- PATCH `status=dropped` (Drop) / `active` (Restore) → recompute. `status=done` only for sparks (`400` otherwise:
  "Only sparks are ticked done; everything else finishes through its flow or its children").
- Tier set to risky logs `work_item.escalated`: "#N is now tier risky: use the risky-release flow for its release".

---

## 7. Artifacts, versions, reads, comments, collaboration

### 7.1 Artifacts (`artifacts.ts`)

- `resolvePath(projectId, item, path)`: leading `/` → project doc (work_item_id null, path without `/`); else item doc.
  Expand `{adr}`. Reject `..`, dot-directories, absolute OS paths.
- `kindFromPath`: brief, spec, examples, ux, ticket, report, review (under `review/`), adr (under `docs/adr/`),
  glossary, plan (arcs/rays/slices), doc otherwise. `titleFromPath`: humanized file name.
- `getOrCreateArtifact(projectId, workItemId, path, userId)` (version 0, empty content).
- `writeVersion(artifactId, content, {userId?, runId?, source, note})`: version+1, insert artifact_versions,
  update content, reset/replace live Yjs doc (§7.3), activity, publish `artifact.updated`.
- `snapshot(artifactId, userId, note)`: save the live (Yjs) text as a new version if it changed.
- `PUT /api/artifacts/:id {content, base_version}` → `409` if base_version ≠ current version.
- `POST /api/artifacts/:id/read` records `artifact_reads(version = current)`. Unread = no read or read version < version.
- `GET /api/artifacts/:id/versions/:v` for history; DELETE artifact (editor).
- `ensureProjectDocs(project)`: seed `GLOSSARY.md` (from toolkit GLOSSARY) and `docs/adr/0000-template.md`.
  The ADR template is never given to agents.

### 7.2 Comments = human feedback (`feedback.ts`)

- Anyone with access (viewers included) can comment on an artifact, optionally with a `quote` of selected text.
- Only humans resolve (`PATCH /api/comments/:id {resolved}`; editor).
- Open comments on an item's artifacts go to every **non-goldfish** agent run and to MCP `get_work_item`, prefixed by
  FEEDBACK_RULES (Appendix D). The goldfish never sees comments.
- DocEditor offers "Ask the elephant to address comments" → run elephant with target = path and instructions
  `Revise <path> to address the open comments on it.`

### 7.3 Live collaboration (`collab.ts`)

- One in-memory Yjs room per artifact, `Y.Text('content')`. Loaded from `artifacts.ydoc` if present and its text
  equals `content`; otherwise a fresh doc from `content` (text in the DB wins when changed outside).
- Clients join via WebSocket (`y-join {artifactId}`), receive sync step 1/2, exchange `update` and `awareness`
  messages (base64). Only editors may send updates (`canEdit` in sync reply); viewers are read-only.
- Persist content + ydoc 800 ms after the last change (`artifact.edited` event, no new version). Versions are made
  explicitly by "Save version" (snapshot) or by agents/imports (`writeVersion`), which replace the live doc so open
  editors see the new text immediately.
- Limit: rooms live in one process; horizontal scaling would need a Yjs relay (known limit).

---

## 8. Agents

### 8.1 The five agents (Appendix C for prompts)

| Agent | Tier | claude_model | Tools (export) | Sees | Never sees |
|---|---|---|---|---|---|
| elephant | strong | inherit | read, search, edit, execute, agent | every artifact of the item, references (item, ancestors, project), glossary, ADR titles, the thread | — |
| scout | fast | haiku | read, search | glossary, ADRs, item artifacts, references | the thread |
| builder | mid | sonnet | read, search, edit, execute | its ticket, parent spec/examples/ux, glossary, references, repos, iterations.md | the thread, other slices, reviews |
| goldfish | strong | opus | read, search, execute | only the artifacts under review, glossary, ADRs (full), in verify: the PR diff | thread, plans, handoffs, build notes, earlier reviews, human comments, external references |
| scribe | fast | haiku | read, search, edit | all artifacts, references, the activity log | the thread |

CONTEXT_POLICY sentences in Appendix D (verbatim; shown in the UI "Sees / Never sees" and in the system prompt).

### 8.2 Context building (`buildContext`)

- Project docs: all project artifacts except the ADR template; ADR bodies truncated to their first 3 lines + `…`
  except for goldfish and scout.
- elephant/scout/scribe: glossary + ADRs + all non-empty item docs.
- builder: glossary + item docs in {ticket.md, report.md, debug-log.md, spec.md, examples.md, iterations.md,
  target}; parent's spec.md/examples.md/ux.md as `parent/<path>`; everything else listed in `excluded`.
- goldfish: glossary + ADRs + only the step's `reviews` artifacts; in verify also parent spec/examples and the
  linked PR diff as `diff/pr-<n>.diff` (truncated at 150 000 chars). Never comments, thread, references.
- References (`in_context`) for non-goldfish agents: item's, ancestors', project's — total budget 300 000 chars.
- Warnings in the manifest (verbatim): `Same model (<model>) wrote the reviewed artifacts: correlated blind spots.
  Prefer a different provider for the goldfish (Settings).`; `No pull request is linked, so the goldfish cannot see
  the diff. Link one under Links.`; `Could not fetch the PR diff: <error>`; `Reference "<title>" left out: over the
  300000 character budget for references`; `Left out over the budget for mentioned docs: <paths>`.

### 8.3 Prompt assembly (`startRun`)

System prompt, joined by newlines:
1. `You are the <agent> agent in Helion, a workspace where humans orchestrate, agents work and humans review.`
2. The agent library item body (frontmatter stripped).
3. `# Skill: <name>` + skill body, if a skill is used.
4. If review modes: `Review modes for this run: <modes>. Start the document with "Verdict: <PASS|FAIL|GO|NO-GO>".`
5. `# House rules (AGENTS.md)` + the `house-rules` prompt item.
6. `# What you may see` + `<sees>. You never see: <never>.`
7. Chat mode: workspace chat → "You are chatting with a human in the project workspace, not about one work item. Be
   brief. Ask at most one question at a time."; item thread → "You are replying in the work item thread with
   humans. Be brief. Ask at most one question at a time."; plus, for a conversing elephant, `actionsPrompt`
   (Appendix D). Document mode: `# Output\nReturn ONLY the complete markdown for \`<path>\`. No preamble. If the
   document already exists, return the full revised document.`

User message ("ask"): header (`<Level> #<n>: <title>`, `Flow: <key>, tier <tier>, stage <stage>`, summary,
`Why this exists (top first):` ancestors list, sources brief (not for goldfish)), project tree (conversing
elephant), `<document path="…">…</document>` blocks, `Current step: <title>`, `# Open human feedback` +
FEEDBACK_RULES + comments, `Instructions from the human: …`.

Chat: messages = [user: ask + "\n\n(Thread follows.)", assistant: "Understood.", …last 40 thread messages]; human
turns formatted `Name (PO/DEV): body` (`member` if no roles); assistant turns get a note on their proposal status
(applied / dismissed / waiting). If the last turn isn't a user turn, append the instructions or "Continue.".

Resolution of skill/target: explicit, else the step's skill/artifact, else `SKILL_ARTIFACT[skill]`, else for
review steps `review/<mode>.md`. Agent default = step agent, else elephant.

Provider choice: explicit `providerId` → for goldfish `settings.goldfish_provider_id` → `settings.default_provider_id`
→ first non-mock provider → first provider. Model = provider.models[agent tier] or DEFAULT_MODELS[kind][tier].

### 8.4 Run execution

- Insert run `running` with manifest (`context`): agent, tier, skill, modes, target, documents [{path, version,
  chars}], excluded, thread count, chat id, feedback ids, warnings, policy.
- Stream from the provider; publish `run.delta {id, text}` at most every 150 ms; client accumulates.
- On success: document mode → `writeVersion(target, output, {source:'agent', runId, note: '<agent> · <skill>'})`
  and link `artifact_id`; review mode → parse verdict with `/Verdict:\s*(PASS|FAIL|GO|NO-GO|NEEDS-HUMAN)/i`;
  chat mode → insert a message (agent, run_id) with parsed proposal (§9.3). Mark `succeeded`, tokens.
  Goldfish verify with a Helion-opened PR also posts the review as a PR comment (§12.6).
- On error: `failed` with error text. Stale `running` runs from a crash are marked failed at the next start/claim.
- Builder with a harness → job instead (§12).
- Runs list (`GET /api/projects/:key/runs?workItem=`) hides other users' chat runs; `GET /api/runs/:id` of a chat
  run by someone else → `404`.

### 8.5 Providers (`providers.ts`)

Interface: `stream({system, messages, model, tier, onDelta}) → {text, tokensIn, tokensOut}`.

| Kind | Behaviour |
|---|---|
| anthropic | Official SDK, streaming Messages API, `max_tokens: 32000`, effort by tier (strong high, mid medium, fast low), server-side fallback beta header, refusal stop reason → error. |
| openai | Chat Completions SSE via `fetch`, base `https://api.openai.com/v1`. |
| openai_compatible | Same with custom `base_url` (OpenRouter, Azure, Ollama…). |
| copilot | `@github/copilot-sdk`, session mode with no tools, system message replaced; one client per token+host; GitHub Enterprise host from `base_url` (`copilotHost`: github.com → none, bare host gets `https://`). Model `auto` routes by tier (strong `intelligence`, mid `balance`, fast `efficiency`). Every call is a fresh session: earlier turns are folded into the last message inside `<conversation>…</conversation>`. |
| mock | Offline, deterministic (below). Never passes a review. |

DEFAULT_MODELS: anthropic strong `claude-opus-5-5`, mid `claude-sonnet-5-5`, fast `claude-haiku-5-5`; openai
`gpt-5` / `gpt-5-mini` / `gpt-5-nano`; openai_compatible `llama3.1`; copilot `auto`; mock `mock-strong|mid|fast`.

Keys: AES-256-GCM encrypted (`iv.tag.ciphertext` base64), key = sha256(APP_SECRET). Never returned by the API —
only `has_key`, `env_key` (env fallback present). Env fallbacks: ANTHROPIC_API_KEY, OPENAI_API_KEY,
COPILOT_GITHUB_TOKEN. Body normalization: blank base_url → null; mock drops base_url; copilot bare host gets
`https://`. Every new project gets an "Offline mock" provider.

**Mock provider (MUST be deterministic):**
- `mockDraft(target, context)`: a markdown draft titled from the target, marked "Offline mock draft", with sections
  appropriate to the file (brief: Idea/Job/Success measure/Appetite/Decisions/Open questions; spec; examples with
  Given/When/Then; ticket; build notes summarizing the diff), echoing context titles.
- `mockReview`: a linter. Verdict is never PASS/GO: `NO-GO` (ready/critique with findings), `FAIL` (verify with
  findings) or `NEEDS-HUMAN`. Findings flag placeholders: `TODO`, `TBD`, `…`, `_italic_` template prompts, empty
  sections, missing Given/When/Then in examples, open questions, missing diff in verify. Output format matches
  goldfish-review (Verdict line, findings with severity block/should/nit).
- `mockChat`: with skill `grill` asks five fixed questions in order ([q1]…[q5]), one per reply, tracking which
  were asked from the thread. When it may propose (conversing elephant), `mockActions` turns lines of the last
  human message into actions: `create horizon: <title>`, `create arc: <title> under HEL-4`,
  `write brief.md on HEL-4: <content>` → a `helion-actions` block.

---

## 9. Threads, workspace chats and proposals

### 9.1 Work item thread

`GET/POST /api/work-items/:id/messages {body, ask?: {skill?, providerId?}}`. With `ask`, the elephant answers in
chat mode (skills offered in the UI: grill, frame-problem, shape-pitch, premortem, example-map, model-domain,
spike, do-less, status-brief). `POST /api/messages/:id/save {path, mode append|replace}` saves a message into an
artifact as a new version (append adds after a blank line). In a thread `this` refers to the item.

### 9.2 Workspace chats

- `POST /api/projects/:key/chats` (editor) creates a chat; `GET /api/chats` lists mine (with `has_proposals`);
  `GET/PATCH/DELETE /api/chats/:id`, `GET/POST /api/chats/:id/messages`.
- Private to the creator: others get `404` (even admins of the project). Needs editor access.
- Title = first message, cut to 60 chars.
- One answer at a time: claim `answering_since` atomically; a second message while answering → `409`; a claim
  older than 30 min expires (crash recovery).
- Realtime events carrying `userId` go only to that user's sockets.
- `projectBrief`: open items tree (max 300 lines, `KEY-n level stage title`) and the docs of items mentioned by key in
  the conversation (newest mentions first, budget 200 000 chars; docs over budget listed as "Not shown … append,
  never replace").
- Deleting a chat deletes its messages; runs keep with chat_id null.

### 9.3 Proposals (`actions.ts`)

The elephant ends a reply with one or more fenced blocks tagged `helion-actions` holding a JSON array (zod
discriminated union on `do`):

```ts
create:    { do:'create', ref?, level?, title, summary?, parent?, flow? }      // parent: "KEY-12" | "#ref" | "this"
update:    { do:'update', item, title?, summary?, parent? }                    // parent "none" = top level; must change something
write_doc: { do:'write_doc', item?, path, content (≤200k), mode?: 'append'|'replace' (default append) }
```

Parsing: a block ends at the first closing fence after which the JSON parses (so content containing code fences
survives). Max 30 actions; refs unique. Path regex `^/?[\w./-]+\.md$`; `safePath`: no `..`, no dot-dirs; project
docs only `/GLOSSARY.md` or under `/docs/` — never `/docs/METHOD.md`. An unreadable block stays visible in the
message with `_(Helion could not read the proposed actions: <reason>)_`. Readable blocks are removed from the
displayed body and stored as `messages.actions` with `actions_status = proposed`.

`POST /api/messages/:id/actions {decision: apply|dismiss}` (`decideActions`):
- Atomic claim: proposed → applying (or resume a stale `applying` claim older than 10 minutes / one the same user
  started that was cut short). Dismiss → `dismissed`, changes nothing.
- Apply each action independently with the **applier's rights**; save progress after each (`result` per action:
  ok / error message / created key); resume skips applied ones and restores refs.
- `replace` allowed only if the elephant saw that doc in full at its current version (from the run manifest), or the
  item was created in this proposal; otherwise that action fails ("Helion refuses…") — append is always allowed.
- Errors (bad parent, unknown flow…) fail only that action; anything left unapplied after a crash is marked
  "Not applied: something went wrong first". Final status `applied`.
- Gates and steps are never actions.
- UI (Proposal card): list of actions (Create / Update / write doc with "Show text"), buttons Apply / Dismiss,
  "Runs as you. Docs get a new version you can roll back.", states applying…/applied/dismissed/none applied,
  "Applying stopped part way. Resume finishes what is left and skips what is done."

---

## 10. Sources, references and work areas

### 10.1 Sources (`integrations` table)

| Kind | Required config | Optional config | Secret |
|---|---|---|---|
| github | owner, repo | api_url, base_branch, clone_url, webhook_secret | token |
| jira (cloud) | base_url, email, project_key | issue_type, subtasks | API token |
| jira (datacenter) | base_url, project_key | issue_type, subtasks | personal access token |
| bitbucket (cloud) | workspace, repo_slug | base_branch | app password / token |
| bitbucket (datacenter) | base_url, project_key, repo_slug | username, base_branch | HTTP access token (or password with username) |
| confluence | base_url | space_key, email | API token / PAT |

`config.hosting` = `cloud` (default) or `datacenter`. Name regex `^[a-z0-9][a-z0-9-]{0,39}$`, unique per
project ("how people and agents refer to it"). `purposes`: context (agents read it), work (builds happen in it),
tracker (work items are pushed to it). `notes`: free text for agents. Secrets encrypted, never returned
(only `has_secret`). Missing required config → `400` naming the field. Renaming a source updates every
`work_items.areas` entry; deleting removes it from areas.

### 10.2 Client behaviours (`integrations/`) — each kind implements a subset of
`test, createIssue, listPRs, getPR, getIssue, diff, readFile, tree, search, ensurePR, comment, merge, dispatch,
commitFiles, openPR, describe`.

- **GitHub**: `githubApiUrl(api_url)`: empty or `github.com` → `https://api.github.com`; `*.ghe.com` (data
  residency) → `https://api.<host>` whatever form is given; otherwise as given (Enterprise Server `…/api/v3`).
  `githubWebUrl` for links and clone (`https://<web host>/<owner>/<repo>.git`). Refuse to call without a token
  ("no token saved") instead of sending `Bearer undefined`. Test: 401 → "the token is wrong or expired"; 404 →
  "<owner>/<repo> not found: check the name, or the token cannot see it". merge pins `sha` (head commit Helion
  pushed). dispatch = `workflow_dispatch` of `helion.yml` with `job_id`. commitFiles via git data API (tree →
  commit → ref).
- **Jira Cloud**: REST v3, Basic `email:token`, descriptions in ADF, search on `/rest/api/3/search/jql`.
  **Jira DC**: REST v2, `Authorization: Bearer <PAT>`, plain-text (wiki) description capped at 32 000 chars,
  search `/rest/api/2/search`, reading wiki-text descriptions. Subtasks: when pushing children with
  `subtasks=true`, children become sub-tasks of the parent issue.
- **Confluence Cloud**: under `<base>/wiki` (don't double `/wiki` if the URL ends with it), Basic email:token.
  **DC**: base URL as given, Bearer PAT. Legacy sources saved before hosting existed with no email → Bearer under
  `/wiki`. Pages converted storage → markdown with turndown + GFM: code macros → fenced code with language,
  info/note/tip/warning panels → blockquotes with a bold label, task lists → `- [ ]`/`- [x]`, page links → links
  under the same base.
- **Bitbucket Cloud**: REST 2.0 with issues. **DC**: REST 1.0 (`/rest/api/1.0/projects/<key>/repos/<slug>`),
  Bearer token or Basic username:password; default branch via `/default-branch`, falling back to
  `/branches/default` on servers older than 7.x; raw files fetched with `redirect: 'error'`; browse URL as a file
  reference (`…/browse/<path>?at=<branch>`), broken path → `400`; no issue tracker (createIssue → `400`
  "self-hosted Bitbucket has no issue tracker"); PR diff for the goldfish via `/pull-requests/<id>/diff` as text.
- Every client `describe()`s itself for agents (one line in the sources brief: name, kind, hosting, purposes, notes).

### 10.3 References (`external_links` with reference kinds)

- Attach to the project (Integrations page: "Project references: read by agents on every item") or to an item
  (Links tab). Kinds: `confluence_page`, `repo_file`, `jira_issue`, `url` ("Any URL (no content)").
  ReferencePicker: choose source → search (`GET /api/projects/:key/sources/:id/search?q=`) → Attach.
- On attach: fetch content snapshot (≤ 200 000 chars), `fetched_at`; `in_context` default true (except url).
  `POST /api/links/:id/refresh` fetches again; `PATCH {in_context}` toggles "given to agents".
- Inheritance: an item sees project refs → each ancestor's refs → its own (labelled "from <origin>").
- `POST /api/links/:id/import` imports the content as an item doc (`artifact_path`), source `import`, header
  comment `<!-- Imported from <url> on <date> -->`; re-import writes a new version.
- Goldfish never sees references (import a page as a doc to have it reviewed).

### 10.4 Work areas

`work_items.areas` = names of `work` sources. `effectiveAreas(item)` = own areas → nearest ancestor's → all work
sources of the project. The builder job uses the first effective GitHub work area (§12).

### 10.5 Trackers and PR links

- `POST /api/work-items/:id/push {source, children?}` creates an issue: title `[KEY-n] <title>`, body from
  ticket.md / report.md / spec.md / brief.md (first that exists) + `Managed in Helion: <PUBLIC_URL>/p/KEY/w/n`.
  GitHub labels `helion`, `flow:<key>`. Jira with optional sub-tasks for children. Stores a link (kind
  `<kind>_issue`).
- `POST /api/work-items/:id/links {source, kind, external_id}` links a PR/issue by hand (never merged/commented by
  Helion: `meta.helion` absent). `GET /api/projects/:key/sources/:id/prs` lists open PRs (datalist).
- GitHub webhook `POST /api/hooks/github/:projectId`: match the source by repo; if `webhook_secret` is set verify
  `X-Hub-Signature-256` (HMAC-SHA256 of the raw body, timing-safe) else `401`; on `pull_request` events, link the
  PR to every work item `KEY-n` mentioned in title, body or branch; update state (open/closed/merged).

---

## 11. Library (`library.ts`)

- Types: skill, agent, flow, prompt, role. Built-ins (project_id null) are **re-seeded from `TOOLKIT_DIR` on every
  start**: skills = `toolkit/skills/*/SKILL.md` except `flow-*`; agents = `toolkit/agents/*.md`; flows =
  BUILTIN_FLOWS as JSON with `meta.doc` = the matching `flow-*` SKILL.md; roles = `toolkit/roles/*.md` (except
  README); prompts: `house-rules` = AGENTS.md, `roles-matrix` = roles/README.md, `method` = PROJECT.md.
- `GET /api/projects/:key/library?type=` returns built-ins merged with project overrides (override wins, marked
  `customized for this project`). `PUT …/library/:type/:name {content}` (admin) validates:
  - name kebab-case ≤ 64;
  - skill/agent: frontmatter `name` equals the item name, `description` present and ≤ 1024 chars;
  - flow: valid JSON, ≥ 1 step, unique step ids, valid stages/kinds, every gate step has signers, all roles exist.
  `DELETE` = reset to built-in.
- `parseFrontmatter`: `---` block of `key: value` lines, `[a, b]` lists; returns {data, body}.
- Agent frontmatter fields: name, description, tools, tier (strong|mid|fast), claude_model, targets (claude, copilot).

## 12. Builds: harnesses, runners and the PR lifecycle (ADR 0002)

### 12.1 Concepts

- **Harness**: `claude-code`, `codex`, `copilot`, `builtin`, `command` (HARNESS_INFO labels/needs in Appendix D).
- **Runner** kinds: `local` ("This Helion server (demo)", started in-process when `LOCAL_RUNNER=true`, project_id
  null, shared), `self_hosted` (polls), `github_actions` (Helion dispatches `helion.yml`), `webhook` (Helion POSTs
  `{job_id, helion_url}` to `config.url`). Runner tokens `hlr_<random>`, only sha256 stored, shown once;
  regenerate with `POST …/runners/:id/token`. Online = polled within the last 30 s (dispatched kinds: n/a).
- Only the **builder** runs in a harness, only on a work item (`400` otherwise); unknown harness → `400`; no GitHub
  work repo → `400` ("No GitHub work repository yet. Connect or create one under Sources.").

### 12.2 Enqueue (`startRun` with `harness`)

- Repo = first GitHub source in effective areas. Branch `helion/<key-n>-<slug ≤32>` (lowercase), stable across
  iterations. Runner = explicit → `settings.default_runner_id` → project runner → local.
- Job JSON (stored on the run, never secrets): `{repo:{source, name:"owner/repo", base_branch}, branch,
  title:"KEY-n: <title>", commit_message:"KEY-n: <title>[ (iteration N)]", target, iteration, model, prompt}`.
  Prompt = `# <title>` + system + ask (without the Output instruction) + "How this run works" (Appendix D).
- Insert run `queued` (provider label `<Harness label> on <runner name>`), then dispatch for github_actions /
  webhook (a dispatch error fails the run with the reason).

### 12.3 Runner protocol (Bearer `hlr_…`)

| Endpoint | Purpose |
|---|---|
| `GET /runner.mjs` | the runner script (no auth) |
| `POST /api/runner/hello {harnesses, info}` | register capabilities, `last_seen_at` |
| `POST /api/runner/claim {job_id?}` | claim the oldest queued job of this runner (`FOR UPDATE SKIP LOCKED`), or a specific one; returns `{job}` or `{job:null}`. The claimed job adds `repo.clone_url`, `repo.push_token`, and for builtin `provider {kind, base_url, model, api_key}`. Server env fallback keys only for the local runner. Status → running. |
| `POST /api/runner/jobs/:id/log {text}` | append log (≤1 MB per call) → run output, `run.delta` |
| `POST /api/runner/jobs/:id/finish {ok, error?, branch?, commit?, files?, summary?}` | finish (§12.5) |
| `POST /api/runs/:id/cancel` (user, editor) | cancel queued/running; runner sees cancellation on next log/finish |

A runner only ever gets its own jobs (`404` for others). Reaper every 60 s: queued > 30 min and running > 2 h →
failed with a timeout message.

### 12.4 Runner script (`helion-runner.mjs`, dependency-free Node ≥ 20)

Modes: `--job <id>` (one job; GitHub Actions) or poll loop (self-hosted; env `HELION_URL`,
`HELION_RUNNER_TOKEN`; poll interval). Per job:
1. Refuse a clone URL starting with `-` (git option injection). Clone URLs must be https / ssh / `git@`
   (local paths only with ALLOW_LOCAL_REPOS on the server).
2. Auth to git with `http.extraHeader: Authorization: basic base64(x-access-token:<push_token>)` — never in the URL.
3. `git ls-remote` for the branch; clone `--depth 50` from the existing branch, else from base; `checkout -B <branch>`.
4. Write `.helion-task.md` (the prompt), excluded via `.git/info/exclude`.
5. Run the harness with a cleaned env (`harnessEnv`: removes `HELION_*`, `APP_SECRET`, `DATABASE_URL`, `PG*`,
   `GITHUB_TOKEN`, `ACTIONS_*`, except `HELION_*_BIN`, `HELION_*_ARGS`, `HELION_HARNESS_CMD`):
   - claude-code: `claude -p "<pointer to .helion-task.md>" --output-format stream-json --verbose
     --permission-mode acceptEdits --allowedTools Bash,Read,Edit,Write,Glob,Grep,TodoWrite`
   - codex: `codex exec --full-auto "<pointer>"`; copilot: `copilot -p "<pointer>" --allow-all-tools`
   - command: `HELION_HARNESS_CMD` with `{task_file}` / `{pointer}` substitution
   - builtin: a tool loop over Chat Completions (OpenAI-compatible, or Anthropic) with tools `list_files`,
     `read_file`, `write_file`, `run` (shell, 3 min timeout), `finish`; max 60 turns; paths confined to the
     checkout, `.git` off limits. With the mock provider: writes `docs/changes/<branch>.md` and a `CHANGELOG.md` line.
6. Stream logs (redacting tokens/secrets). `git add -A`, commit as `Helion builder <builder@helion.local>` with the
   job's commit message; **fail if nothing changed**; push; report `{ok, branch, commit, files, summary}`.

### 12.5 Finish on the server

`ensurePR` (open if none: title `KEY-n: <title>`, body with the ticket and a Helion link; base = base_branch or
repo default) → link it (`external_links` kind `github_pr`, `meta.helion = true`, `meta.head = commit`) → append
`## Iteration N: <label>` with summary and files to `build.md` (new version, source agent) → complete the build
step → run `succeeded`, result `{branch, commit, files, pr}` → recompute. `ok:false` → run failed with error.

### 12.6 PR lifecycle

- The goldfish verify run includes the PR diff; when the PR is Helion-opened its review is posted as a PR comment.
- A rejected G3 iterates on the **same branch and PR**.
- An approved G3 merges the Helion-opened PR with `merge_method` (default squash) pinned to the recorded head sha,
  unless `settings.merge_on_g3 === 'false'`. A PR linked by hand is never commented on or merged.

### 12.7 Repositories Helion creates

- `PUT/GET/DELETE /api/projects/:key/github-account {token, owner?}` stored in `project_secrets.github_account`
  (shows "Signed in as <login>").
- `POST …/repos/plan {description?}`: the elephant (fast tier) proposes JSON `[{name, description, private}]`; mock
  proposes one `<key>-app`.
- `POST …/repos {name, description, private, source_name}`: create the repo (`auto_init`), add a source with
  purposes context+work using the account token as push token (UI warns to swap for a scoped token), commit the
  exported way-of-working files (§13) + `.github/workflows/helion.yml` (Appendix D). Returns `{url, warning?}`.

## 13. Export (`export.ts`) and toolkit

### 13.1 Export files (`GET …/export/files`, `GET …/export.zip`, `POST …/export/github {source}` = sync PR on branch `helion/sync`)

- Skills → `skills/<name>/SKILL.md`, `.claude/skills/<name>/SKILL.md`, `.github/skills/<name>/SKILL.md`.
- Agents → `agents/<name>.md`; `.claude/agents/<name>.md` (frontmatter tools mapped read→Read,
  search→Grep, Glob, edit→Edit, Write, execute→Bash; `model: <claude_model>`) when targets include claude;
  `.github/agents/<name>.agent.md` when targets include copilot.
- Flows → `.helion/flows/<key>.json`; role cards → `roles/<key>.md`, `roles/README.md`.
- `AGENTS.md` (house rules; references to PROJECT.md rewritten to `docs/METHOD.md`), `docs/METHOD.md`,
  `CLAUDE.md` = `@AGENTS.md`.
- Artifacts → `work/<n>-<slug>/<path>`; project docs at their paths (GLOSSARY.md, docs/adr/…).
- `.mcp.json` with the Helion MCP server (`url: <PUBLIC_URL>/mcp`, header `Authorization: Bearer ${HELION_TOKEN}`).

### 13.2 Toolkit content

- `AGENTS.md` (house rules, verbatim from the repo): flow table, where things live, agents, six non-negotiables
  (no gate without goldfish review; never delete/skip/weaken a test; one slice per builder context; smallest change
  + say what was skipped; glossary terms; humans own the gates G1–G5).
- `PROJECT.md` (= docs/METHOD.md): the evidence-based method and its sources.
- `GLOSSARY.md`, `docs/adr/0000-template.md`, `work/README.md`, `roles/{po,pm,ba,ux,qa,dev,README}.md`.
- 5 agents (Appendix C), 31 skills + 5 flow skills (flow-bug, flow-feature, flow-lite, flow-migrate, flow-risky-release; flow-horizon, flow-arc and flow-spike have no SKILL.md) (Appendix B).

### 13.3 Skill format (required by `write-skill` and validation)

```
---
name: <kebab-name>          # equals folder name
description: <what + when to use; ≤1024 chars>
---
# <Title>
Lineage: <the practice it comes from>
## Steps (or ## Modes)
## Output   (artifact path, e.g. `brief.md`)
## Done when
## Guards against
```
Under 150 lines each.

## 14. MCP server (`/mcp`)

Stateless Streamable HTTP (POST; GET returns 405 or SSE per SDK), auth `Authorization: Bearer hln_…` (user API
token; `last_used_at` updated). Acts as that user with their project permissions. Tools:

| Tool | Args | Does |
|---|---|---|
| list_projects | — | projects I'm a member of |
| list_work_items | project, stage?, level? | items with key, level, stage, status, title |
| get_work_item | key (`HEL-12`) | why chain, children, steps (status), current step, docs (content), parent docs, glossary, open feedback (FEEDBACK_RULES), sources brief, references (with `read_source` hints) |
| list_sources | project | sources with purposes/notes |
| read_source | project, source, ref | read a page / file / issue |
| search_source | project, source, query | search |
| get_skill | project, name | skill markdown (project override wins) |
| write_artifact | key, path, content | new version (source agent, note `harness`) — editor |
| post_message | key, body | thread message as agent `harness` |
| complete_step | key, step | mark a step done — **refuses gates and reviews** |

The Profile page shows config snippets for Claude Code (`claude mcp add --transport http helion <url> --header
"Authorization: Bearer <token>"`) and VS Code (`.vscode/mcp.json`).

## 15. Auth and security

- Email + password (bcrypt cost 10). `POST /api/auth/signup {email, name, password (≥8), invite?}`: the first
  user ever becomes instance admin ("You are the first user, so you become the instance admin."); with
  `OPEN_SIGNUP=false` others need an invite token. Login/logout; `GET /api/auth/me`.
- Session cookie `helion_session`: random 32 bytes, stored as sha256, 30 days, httpOnly, sameSite lax, secure in
  production.
- API tokens `hln_<random>`: `POST /api/auth/tokens {name}` returns the token once ("Copy it now: it will not be
  shown again."); list (no secret) and revoke. Accepted as Bearer on `/api` and `/mcp`.
- Invites: `POST /api/projects/:key/invites {access, roles, email?}` (admin) → copyable link `/invite/<token>`;
  `GET /api/invites/:token` shows project/access; `POST …/accept` adds membership (or updates it).
- Auth hook protects `/api/*` (except auth, invite lookup, health, meta?, runner protocol, hooks), `/mcp`, `/ws`.
- Secrets: AES-256-GCM, never returned. Webhooks verified with HMAC. Runner/harness env scrubbed; clone-URL
  injection refused; tokens never in URLs; logs redacted.
- Errors: Zod → `400 {error, issues}`; `httpError(status, message)` → `{error}`.
- Every mutation writes `activity` (actor user or agent, action, summary, detail).

## 16. Realtime

- Hub: `publish(event)` → `NOTIFY helion_events, <json>`; every instance `LISTEN`s and forwards to its sockets.
  Payload > 7 500 bytes → emitted locally only. Events are **id hints**; clients refetch.
- Event shape `{projectId, type, id?, workItemId?, chatId?, userId?, text?}`; types: `work_item.created|updated`,
  `artifact.updated`, `artifact.edited`, `comment.created`, `message.created`, `run.updated`, `run.delta`,
  `activity`, `members.updated`, `library.updated`, `project.updated`.
- WebSocket `/ws` (cookie auth). Client → server: `sub {projectId}`, `unsub`, `presence {projectId, workItemId?,
  artifactId?, view}`, `y-join`, `y-leave`, `y {artifactId, kind: update|awareness, data}`, `ping`. Server →
  client: events, `presence` lists (userId, name, workItemId, artifactId, view), `y` sync/update/awareness (sync
  includes `canEdit`).
- Client invalidation map: run.delta → append text to the run cache; run.updated → runs, item; work_item.* →
  items, item, my-work; artifact.* → artifact, docs; message.created → messages (chat or item); comment.created →
  comments; activity → activity; members.updated → members/project; library.updated → library; project.updated → project.
- Reconnect backoff `min(10 s, 500 ms · 2^n)`; connection icon in the top bar.

## 17. REST API (complete list)

```
GET  /api/health                         GET  /api/meta (levels, rolePreset, agents, phases, stages, gates, contextPolicy, harnesses)
POST /api/auth/signup|login|logout       GET  /api/auth/me
GET|POST /api/auth/tokens                DELETE /api/auth/tokens/:id
GET  /api/users
GET|POST /api/projects                   GET|PATCH /api/projects/:key
GET  /api/projects/:key/activity
GET|POST /api/projects/:key/roles        PATCH|DELETE /api/projects/:key/roles/:role
GET  /api/projects/:key/members          PUT|DELETE /api/projects/:key/members/:userId
POST /api/projects/:key/invites          GET /api/invites/:token   POST /api/invites/:token/accept
GET|POST /api/projects/:key/work-items
GET|PATCH /api/work-items/:id
POST /api/work-items/:id/steps/:stepId   POST /api/work-items/:id/move   POST /api/work-items/:id/iterate
POST /api/work-items/:id/slices
GET  /api/work-items/:id/gates/:stepId/checks    POST /api/work-items/:id/gates/:stepId {role, decision, comment?, override_reason?}
GET|POST /api/work-items/:id/messages    POST /api/messages/:id/save   POST /api/messages/:id/actions
POST /api/work-items/:id/runs {stepId?, agent, skill?, modes?, providerId?, instructions?, target?, harness?, runnerId?, source?}
GET  /api/projects/:key/runs?workItem=   GET /api/runs/:id   POST /api/runs/:id/cancel
POST /api/work-items/:id/push            POST /api/work-items/:id/links
GET  /api/inbox (gates, assigned, runs)  GET /api/my-work?status=all
GET  /api/chats                          POST /api/projects/:key/chats
GET|PATCH|DELETE /api/chats/:id          GET|POST /api/chats/:id/messages
GET|POST /api/projects/:key/artifacts    GET|PUT|DELETE /api/artifacts/:id
POST /api/artifacts/:id/snapshot|read    GET /api/artifacts/:id/versions/:v
GET|POST /api/artifacts/:id/comments     PATCH /api/comments/:id
GET  /api/projects/:key/library          PUT|DELETE /api/projects/:key/library/:type/:name
GET|POST /api/projects/:key/providers    PUT|DELETE /api/projects/:key/providers/:id
GET  /api/projects/:key/export.zip       GET /api/projects/:key/export/files   POST /api/projects/:key/export/github
GET|POST /api/projects/:key/sources      PUT|DELETE /api/projects/:key/sources/:id
POST /api/projects/:key/sources/:id/test GET /api/projects/:key/sources/:id/search|prs
POST /api/projects/:key/links            PATCH|DELETE /api/links/:id   POST /api/links/:id/import|refresh
POST /api/hooks/github/:projectId
GET|POST /api/projects/:key/runners      DELETE /api/projects/:key/runners/:id   POST /api/projects/:key/runners/:id/token
POST /api/runner/hello|claim             POST /api/runner/jobs/:id/log|finish   GET /runner.mjs
GET|PUT|DELETE /api/projects/:key/github-account   POST /api/projects/:key/repos/plan   POST /api/projects/:key/repos
GET|POST /mcp                            GET /ws
```

`/api/inbox`: `gates` = active gate steps not approved where I hold a signer role and haven't signed (with
`my_roles`, `title_step`, project key, number, title); `assigned` = active items assigned to me; `runs` = my
recent runs. `/api/my-work`: items I created, am assigned to, wrote in, or whose active gate waits for me; each
with project key, level, stage, why chain, last message, `needs_me` gates, `assigned`; sorted by last activity;
`status=all` includes done; only my projects.

## 18. Web UI

Global: Tailwind light theme with dark mode by swapping the palette variables under `.dark` (`white` = card
surface); theme applied before paint from `localStorage['helion-theme']` (system → light → dark cycle). Queries
`staleTime: 10s`. Components in `ui.tsx`: PageHeader, Modal, Drawer, Tabs, Spinner, Empty, ErrorText, Avatar,
Markdown, StageBadge, VerdictBadge, RoleChip, LevelChip, RollupBar, timeAgo. Mobile: drawers, horizontal snap
scroll on the board.

Routes: `/invite/:token`, `/signup`, sign-in, `/` Home, `/profile`, `/workspace`, `/workspace/chat/:chatId`,
`/workspace/:key/:num`, `/p/:key/*` (project).

- **TopBar**: Helion logo, Workspace link, connection indicator, profile, theme toggle, sign out.
- **Auth**: sign in / sign up (name, email, password); invite banner "You are invited to <project>. Access: …".
- **Home** ("Your work"): project cards (key chip, name, description, my roles, active count), "Waiting for you"
  gates, "Assigned to you", "Your recent agent runs", New project modal (key auto from name, name, description,
  your roles from preset; note that the project starts with built-ins, an offline mock provider and the glossary).
- **Workspace**: left sidebar "Your work items" — search ("Find a chat or work item…"), Open/All toggle,
  sections "Needs you" (gate waiting: shield icon) then "Recent"; Chats list (sparkle when proposals wait) and New
  chat (pick project). Chat view: messages with live streaming reply, Proposal cards, composer "Ask the elephant,
  or tell it what to create or change…", delete chat. Item view: thread + right "Details" panel (Steps, Docs with
  unread dot, References incl. inherited, PRs/issues, Related work, Agent runs), link to the full item.
- **ProjectLayout** nav: Overview, Map, Board, Docs, Reviews & gates, Agents, Library, Sources, People & roles,
  Activity log, Settings; presence avatars.
- **Overview**: five phase cards with counts; "View as" role lens; "Steps waiting for the <role>"; "Gates you can
  sign"; recent activity; role card.
- **Map**: Top-down tree (expand/collapse, done struck through, stage badge, roll-up bar per phase, add child "+",
  "Show down to" level, Hide done; items not under a horizon flagged "Not under any horizon (n): what outcome do
  these serve?") and Bottom-up (leaf work grouped by phase with its why-chain; "n cannot say which horizon they
  serve" / "no why yet").
- **Board**: columns grouped by phase then stage; filters flow, "only under" horizon/arc, levels (default ray +
  slice); drag cards (not roll-ups); drag back to build from verify+ opens the Iterate modal; error banner when a
  gate blocks. Card: key, risky icon, agent-running pulse, assignee, title, why (nearest arc/horizon), level, flow,
  parent, children done/total, iteration chip, PR chips, gate pills (approved green / rejected red / current amber).
- **Work item page**: breadcrumb of ancestors; editable title; level, stage, iteration chips; parent select; tier
  select; assignee; "Send back to build" (verify/release/learn); Drop/Restore. Left sidebar: lifecycle grouped by
  phase with step status icons. Tabs: **Step** (artifact card with "Write it myself", RunBox: agent, skill, modes,
  provider, instructions, "Sees / Never sees"; BuildBox for build steps: harness, runner, "Run the builder in a
  harness", waiting state, cancel; HarnessHandoff: copyable prompt for Claude Code/Copilot/other with MCP steps;
  SlicesBox "Create <children> from <plan doc>" + add by hand; step runs; Mark done / Reopen / Skip), **Gate panel**
  (status, question, who signs, evidence read/unread, checks for you, sign as role, comment, override reason
  required when checks fail), **Overview** (summary, children list with spark checkboxes "Add a spark (to-do)…"),
  **Docs** (item + project docs, DocEditor), **Thread** ("Ask the elephant" + skill select, live reply, Save to
  artifact append/replace, Proposal cards), **Agent runs** (RunCard: context it saw, withheld, warnings, tokens,
  verdict, iterate on failed verify), **Links** (work areas checkboxes, references + inherited + ReferencePicker,
  PR/issue linking with open-PR datalist, push to tracker ± children), **Activity**.
- **DocEditor**: CodeMirror + Yjs live editing with remote cursors ("editing with you"), Edit / Split / Read
  (markdown preview) modes, "Save version" (snapshot with note), Versions and readers panel (view old version,
  "Back to live", who read which version), banner "last version by an agent - review it", comments sidebar with
  quote from selection, resolve, "Ask the elephant to address comments". Opening marks read.
- **Docs**: all docs with filter, new project doc (e.g. `docs/adr/0002-title.md`), Export (zip).
- **Reviews & gates**: "Gates open now" and "Goldfish reviews" with verdicts.
- **Agents**: the five context boundaries (sees/never/tier) and all runs.
- **Library**: list by type, editor (source; flows get JSON validation "Invalid JSON" and a visual Preview), badges
  built-in / customized, Reset to built-in, read-only for non-admins.
- **Sources (Integrations)**: list/add/edit/delete sources (kind, hosting Cloud / "Self-hosted (Data Center /
  Server)", name, purposes, notes, config, secret), Test connection, project references, RepoSetup (GitHub account,
  plan + create repos), Runners and harnesses (add runner by kind with setup instructions, token shown once,
  workflow file for Actions, default runner/harness, merge on G3 toggle and merge method), export section (zip,
  file list, sync PR), MCP instructions.
- **People & roles**: members (access select, role chips, remove), invite link creation, roles editor (key,
  label, name, description, color; suggested roles; "no flow uses it yet").
- **Settings**: project name/description, AI providers (kind, name, base URL, models per tier, key; "no key"),
  default provider ("First real provider, else mock"), goldfish provider ("Same as default"; hint about N-version
  programming — prefer a different model family), delete project.
- **Profile**: name, API tokens for harnesses with MCP config snippets.
- **Activity log**: project activity list.

## 19. Demo seed (`pnpm seed:demo`)

Project `HEL` "Helion"; users `po@helion.local`, `ba@helion.local`, `dev@helion.local`, `qa@helion.local`
(password `helion-demo`) with matching roles; a horizon "Teams run their whole delivery in Helion" (flow none)
with three roll-up arcs, rays/slices at various stages, sparks, artifacts, a GitHub source
`fourscience/helion`. Idempotent (skip if HEL exists).

## 20. Startup sequence

migrate → seed library from toolkit → start hub (LISTEN) → recompute all active work items → mark stale running
runs failed → listen on PORT → start the reaper (60 s) → if LOCAL_RUNNER, register the local runner (token
rotated each start) and start the poll loop in-process.

---

## 21. Acceptance tests (vitest, real Postgres)

Each line is one test in the original suite; reproduce them. Fake external HTTP by stubbing `fetch`; use a local
bare git repo (ALLOW_LOCAL_REPOS) and the mock provider for build tests.

**Core loop (`flow.test.ts`)**
- First user becomes admin; others join by invite with roles. Outsiders cannot see the project (`404`).
- Creating a feature work item creates its flow steps and gates.
- Running an agent on a step writes the artifact as a new version.
- The goldfish never sees the thread or unrelated artifacts (check the manifest).
- The board cannot move past an unapproved gate (`409`); after G1 the item can move to specify, but not past G2.
- A gate needs the role (`403`/`400`), and the signer must have read the evidence (`412` without override).
- Gates cannot be marked done directly; required steps cannot be skipped.
- `slices.md` becomes child lite work items.
- G4 requires a peer: the rollout author cannot approve it.
- Library items can be customized per project and are validated.
- Export writes skills and agents for Claude Code and Copilot.
- API tokens authenticate the MCP endpoint.
- Open comments reach working agents and harnesses (MCP), never the goldfish.
- Lifecycle: morning holds specify and plan, noon holds build and verify.
- Noon loops: a rejected G3 sends the work back to build with the reason in iterations.md for the builder.
- Lite has a small sunrise and sunset: why first; done only once it was checked in use.
- Iterating a sliced feature adds a fix slice instead of reopening finished slices.
- Hierarchy horizon > arc > ray > slice > spark, rolled up bottom-up.
- Roles: each project starts from the preset and defines its own.
- Every level lives a sunrise-to-midnight: horizons and arcs run their own flows.
- Confluence storage format converts to markdown.
- A Data Center Jira needs no account email; a Cloud one still does.
- A self-hosted Bitbucket is named by base URL, project key and slug.
- Many repos and a wiki; references reach agents (not the goldfish) and import as docs.

**Lifecycle (`lifecycle.test.ts`)**: horizon and arc flows reach every phase; the feature flow a ray runs reaches
every phase; the lite flow a slice runs lives a small sunrise to midnight; the hierarchy order.

**Chats and proposals (`chats.test.ts`)**
- Starting a chat in a project: the first message names it; the elephant proposes, nothing changes yet.
- Applying the proposal with the human's rights: the arc lands under the new horizon, the glossary gains a line.
- Reads the docs of the work items the conversation mentions.
- Applies what it can: a bad parent fails that action only, and is reported. Dismissing changes nothing.
- Private to whoever started it, and needs edit access; its runs are private (not in the project run list, `404` by id).
- Answers one message at a time; a claim left by a crash expires. Can be deleted with its messages.
- In a work item thread `"this"` is the thread's item and a doc write lands on it.
- Replaces only a doc the elephant saw in full at its current version; new items' docs are fine.
- Resumes an apply a crash cut short, skipping what is done.
- Takes one or more helion-actions blocks out of the reply; keeps an unreadable block visible with the reason;
  survives code fences inside doc content; never writes outside work item docs, the glossary and docs/.

**Harnesses and runners (`runners.test.ts`)**
- Sets up a project with a GitHub work source.
- Only the builder runs in a harness; an unknown or missing harness is refused.
- Builds on the local runner: branch pushed, PR opened and linked, build.md written, build step done.
- The goldfish verifies the real diff and its review lands on the PR.
- A rejected G3 iterates on the same branch and PR; an approved G3 merges it.
- A Copilot provider takes a bare GHE host; the mock drops leftovers; blank base URLs mean none.
- The builtin harness drives any OpenAI-compatible model (OpenRouter) through tools.
- Refuses clone URLs that could inject git options, and hides server secrets from harnesses.
- A pull request linked by hand is never merged or commented on by Helion.
- Self-hosted runners authenticate with their own token and only get their own jobs.
- Agents propose repositories; Helion creates one and installs the way of working.

**Data Center (`datacenter.test.ts`)** — Jira DC: v2 + bearer PAT test; plain-text description; wiki-text
descriptions read; v2 search; long descriptions capped; Cloud stays ADF + `/search/jql`; Cloud default v3
email+token. Confluence DC: base URL as given + bearer; page links under the same base; legacy no-email → bearer
under /wiki; no double /wiki; Cloud default adds /wiki. Bitbucket DC: bearer test; username+password; list/read
PRs; raw PR diff; read a file on the default branch with browse link; `/branches/default` fallback; browse URL as
file reference on its branch; broken browse path → `400`; refuses issues; describes itself; Cloud default.

**GitHub Enterprise (`github-enterprise.test.ts`)** — data-residency tenant API whatever form of address; empty /
github.com → api.github.com, GHES URLs as given; clones and links on the web host; refuses to call without a token;
explains a 404 as a name or access problem.

**Copilot provider (`copilot-provider.test.ts`)** — single turn sent as is; earlier turns carried with the last
message; Copilot routes by default on every tier (`auto`); GHE host from base URL, github.com means no host.

**My work (`workspace.test.ts`)** — lists items I created, am assigned to or wrote in, with why and last message;
flags an item whose active gate one of my roles signs; only my projects and needs sign-in; can include finished work.

## 22. Known limits (keep honest in README)

- Live collaboration (Yjs rooms) lives in one server process; NOTIFY fans out events but not Yjs state.
- Atlassian clients are tested against fakes, not live servers.
- References are snapshots: refresh to update.
- No SSO, no email delivery (invites are links).
- Web bundle ~1.3 MB (no code splitting).
- Runners are not sandboxed: a harness runs with the runner's machine rights.
- Builds are GitHub-only (Bitbucket/Jira are context and trackers).
- One job per runner at a time; queued jobs time out after 30 min, running after 2 h.

## 23. Suggested build order (one slice per fresh builder context)

1. Monorepo, config, DB + migrator, schema (§4), auth + sessions + tokens + access (§5.6, §15), projects,
   members, invites, roles preset. Tests: admin/invite/outsider.
2. Domain constants and built-in flows (Appendix A), library seeding from toolkit and validation (§11).
3. Work item engine: create, steps, recompute, rollup, sparks, move, gates and checks, artifacts + versions +
   reads (§5–§7.1). Tests: core loop gates/board/lifecycle/hierarchy.
4. Agents with the mock provider: context policy, prompt assembly, runs, verdicts, comments as feedback (§7.2, §8).
5. Iterate + createSlices (§6.6–§6.7).
6. Realtime hub + WebSocket + Yjs collaboration (§7.3, §16).
7. Web SPA: shell, Home, project pages, Work item page, DocEditor, Board, Map, Overview (§18).
8. Threads, workspace chats, proposals (§9) + Workspace UI.
9. Real providers: Anthropic, OpenAI(-compatible), Copilot (§8.5); Settings UI.
10. Sources: GitHub, Jira, Confluence, Bitbucket (Cloud + DC), references, areas, push, webhook (§10).
11. Runners, harnesses, runner script, PR lifecycle, repo creation (§12).
12. Export + MCP (§13–§14), Profile tokens, demo seed, Docker.

---

## Appendix A — Built-in domain data (generated from the source)

### Gates

| Key | Name | Question |
|---|---|---|
| `G1` | G1 Bet | Is this worth the appetite? |
| `G2` | G2 Ready | Can a builder start without questions? |
| `G3` | G3 Merge | Does this change do what the spec says, safely? |
| `G4` | G4 Release | Is the rollout safe and reversible? |
| `G5` | G5 Outcome | Did it work? Keep, iterate or remove? |
| `approach` | Approach | Is the migration approach (ADR) sound and reversible? |
| `contract` | Contract | Has the new path run long enough to delete the old one? (one-way door) |
| `actions` | Actions accepted | Do the postmortem actions have owners? |
| `full-release` | Full release | Did every stage hold its thresholds? |
| `decide` | Decide | Build, drop or reshape? |
| `accept` | Accepted | Does what was delivered underneath add up to what this promised? |

### Roles preset

| Key | Label | Name | Color | Description |
|---|---|---|---|---|
| `po` | PO | Product Owner | amber | Owns the why and the bet. Signs G1 Bet, G2 Ready and G5 Outcome. |
| `pm` | PM | Project / delivery manager | lime | Keeps the flow moving: forecasts, status, risks and dependencies. |
| `ba` | BA | Business Analyst | teal | Turns the problem into rules, examples and a spec. |
| `ux` | UX | UX designer | fuchsia | Owns the flows and every state a user can see. |
| `qa` | QA | QA | violet | Plans risk-based testing and co-signs G2 Ready. |
| `dev` | Dev | Developer | sky | Builds and reviews; signs G3 Merge and G4 Release as a peer. |

Suggestions: `lead` (Tech lead), `sec` (Security), `ops` (Operations / SRE), `data` (Data / analytics), `legal` (Compliance / legal), `stake` (Stakeholder)

Colors: amber, lime, teal, fuchsia, violet, sky, rose, orange, emerald, indigo, stone

### Agents (built-in keys)

 ["elephant", "scout", "builder", "goldfish", "scribe"]

### Default artifact per skill (SKILL_ARTIFACT)

| Skill | Output |
|---|---|
| grill | `brief.md` |
| frame-problem | `brief.md` |
| shape-pitch | `brief.md` |
| synthesize-research | `research.md` |
| prioritize | `priorities.md` |
| premortem | `premortem.md` |
| model-domain | `/GLOSSARY.md` |
| example-map | `examples.md` |
| ux-states | `ux.md` |
| write-spec | `spec.md` |
| write-adr | `/docs/adr/{adr}.md` |
| place-code | `placement.md` |
| name-things | `names.md` |
| map-stories | `story-map.md` |
| slice-work | `slices.md` |
| forecast | `forecast.md` |
| test-charter | `test-plan.md` |
| do-less | `build.md` |
| tdd-cycle | `build.md` |
| refactor-safely | `mikado.md` |
| debug-systematically | `debug-log.md` |
| spike | `spike.md` |
| goldfish-review | `review/review.md` |
| plan-rollout | `rollout.md` |
| measure-outcome | `outcome.md` |
| postmortem | `postmortem.md` |
| retro | `retro.md` |
| check-drift | `drift.md` |
| handoff | `handoff.md` |
| status-brief | `status.md` |
| write-skill | `skill-draft.md` |

### `flow-horizon` — Horizon (tier standard)

When: A demand or outcome spanning many arcs: sunrise to midnight at strategy scale.

| # | id | stage | kind | title | owners | skill / agent / modes | artifact | reviews | gate (signers / optional / evidence / review / peer) | opt | hint |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `frame` | discover | skill | Frame the demand | po | frame-problem agent:elephant | `horizon.md` |  |  |  | Attach the source pages (Confluence, research) under Links so agents read them. |
| 2 | `research` | discover | skill | Synthesize research | ux,ba | synthesize-research agent:elephant | `research.md` |  |  | yes |  |
| 3 | `premortem` | shape | skill | Premortem | po,pm,dev | premortem agent:elephant | `premortem.md` |  |  | yes |  |
| 4 | `review-horizon` | shape | review | Goldfish explain + critique the horizon | po,pm | goldfish-review agent:goldfish modes:explain,critique | `review/horizon.md` | horizon.md, premortem.md |  |  |  |
| 5 | `g1` | shape | gate | G1 Bet | po |  |  |  | G1: po / pm,dev / horizon.md, review/horizon.md / review-horizon /  |  |  |
| 6 | `map` | specify | skill | Story map across the whole horizon | po,ba,ux | map-stories agent:elephant | `story-map.md` |  |  |  |  |
| 7 | `arcs` | plan | skill | Split into arcs | po,pm,dev | slice-work agent:elephant | `arcs.md` |  |  |  | One "## Arc title" per arc. Then "Create arcs" makes one arc item each. |
| 8 | `forecast` | plan | skill | Forecast ranges | pm | forecast agent:elephant | `forecast.md` |  |  | yes |  |
| 9 | `g2` | plan | gate | G2 Ready | po,pm |  |  |  | G2: po / pm,dev,ba / story-map.md, arcs.md /  /  |  | Ready to commit teams: the map and the arcs make sense together. |
| 10 | `build` | build | build | Deliver the arcs | pm |  |  |  |  |  | Done when every arc under it is done. |
| 11 | `verify` | verify | review | Goldfish verify against the horizon | po,qa | goldfish-review agent:goldfish modes:verify | `review/verify.md` | horizon.md, story-map.md |  |  |  |
| 12 | `accept` | verify | gate | Accepted | po |  |  |  | accept: po / pm / review/verify.md / verify /  |  | Reject sends it back to build with the reason: more arcs, or fix the ones done. |
| 13 | `release` | release | doc | Launch and communicate | po,pm |  | `launch.md` |  |  | yes |  |
| 14 | `outcome` | learn | skill | Measure the outcome | po | measure-outcome agent:elephant | `outcome.md` |  |  |  |  |
| 15 | `g5` | learn | gate | G5 Outcome | po |  |  |  | G5: po / pm / outcome.md /  /  |  |  |
| 16 | `retro` | done | skill | Retro across the horizon | po,pm,dev | retro agent:scribe | `retro.md` |  |  | yes |  |

### `flow-arc` — Arc (tier standard)

When: A body of work toward a horizon, delivered as several rays.

| # | id | stage | kind | title | owners | skill / agent / modes | artifact | reviews | gate (signers / optional / evidence / review / peer) | opt | hint |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `shape` | shape | skill | Shape the arc (appetite, no-gos) | po,dev | shape-pitch agent:elephant | `arc.md` |  |  |  |  |
| 2 | `review-arc` | shape | review | Goldfish critique the arc | po,qa | goldfish-review agent:goldfish modes:explain,critique | `review/arc.md` | arc.md |  |  |  |
| 3 | `g1` | shape | gate | G1 Bet | po |  |  |  | G1: po / pm,dev / arc.md, review/arc.md / review-arc /  |  |  |
| 4 | `map` | specify | skill | Story map | ba,ux | map-stories agent:elephant | `story-map.md` |  |  | yes |  |
| 5 | `rays` | plan | skill | Plan the rays | po,dev,ba | slice-work agent:elephant | `rays.md` |  |  |  | One "## Ray title" per shippable change. Then "Create rays". |
| 6 | `g2` | plan | gate | G2 Ready | po,dev |  |  |  | G2: po,dev / qa,ba / arc.md, rays.md /  /  |  |  |
| 7 | `build` | build | build | Deliver the rays | dev |  |  |  |  |  | Done when every ray under it is done. |
| 8 | `verify` | verify | review | Goldfish verify against the arc | qa,po | goldfish-review agent:goldfish modes:verify | `review/verify.md` | arc.md, rays.md |  |  |  |
| 9 | `accept` | verify | gate | Accepted | po |  |  |  | accept: po / dev,qa / review/verify.md / verify /  |  |  |
| 10 | `rollout` | release | skill | Plan the rollout | dev | plan-rollout agent:elephant | `rollout.md` |  |  | yes |  |
| 11 | `outcome` | learn | skill | Measure the outcome | po | measure-outcome agent:elephant | `outcome.md` |  |  |  |  |
| 12 | `g5` | learn | gate | G5 Outcome | po |  |  |  | G5: po /  / outcome.md /  /  |  |  |
| 13 | `retro` | done | skill | Retro | po,dev | retro agent:scribe | `retro.md` |  |  | yes |  |

### `flow-lite` — Lite (tier lite)

When: Small, reversible, already clear. The default. A whole sunrise to midnight in hours.

| # | id | stage | kind | title | owners | skill / agent / modes | artifact | reviews | gate (signers / optional / evidence / review / peer) | opt | hint |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `why` | discover | doc | Why this (one line) | dev,po |  | `ticket.md` |  |  |  | Sunrise, small: one line under "## Why" in ticket.md. A slice starts with its parent filled in. |
| 2 | `ticket` | plan | doc | Ticket with an acceptance example | dev,po,qa | example-map agent:elephant | `ticket.md` |  |  |  | At least one Given/When/Then example. |
| 3 | `build` | build | build | Build (do-less + tdd-cycle) | dev | tdd-cycle agent:builder | `build.md` |  |  |  | Dispatch to a harness (Claude Code, Copilot, Codex) in a fresh context. |
| 4 | `verify` | verify | review | Goldfish verify | dev,qa | goldfish-review agent:goldfish modes:verify | `review/verify.md` | ticket.md |  |  | Fresh context: sees the ticket/spec, the diff and tests only. Link the PR so the diff is included. |
| 5 | `g3` | verify | gate | G3 Merge | dev |  |  |  | G3: dev /  / review/verify.md / verify /  |  | A dev who read the diff and the goldfish report decides. Reject sends it back to build for another iteration. |
| 6 | `check` | learn | doc | Check it in use (one line) | dev,qa |  | `ticket.md` |  |  |  | Sunset, small: after merge, look at it running and write one line under "## Checked in use". |
| 7 | `retro` | done | skill | Retro in 3 lines | dev | retro agent:scribe | `retro.md` |  |  | yes |  |

### `flow-feature` — Feature (tier standard)

When: New capability, UX change, cross-module work.

| # | id | stage | kind | title | owners | skill / agent / modes | artifact | reviews | gate (signers / optional / evidence / review / peer) | opt | hint |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `frame` | discover | skill | Frame the problem | po | frame-problem agent:elephant | `brief.md` |  |  |  |  |
| 2 | `research` | discover | skill | Synthesize research | ux | synthesize-research agent:elephant | `research.md` |  |  | yes |  |
| 3 | `grill` | discover | skill | Grill until no open branches | po,dev,ux | grill agent:elephant | `brief.md` |  |  |  | Best run in the thread: one question at a time. |
| 4 | `shape` | shape | skill | Shape the pitch (appetite, no-gos) | po,ux,dev | shape-pitch agent:elephant | `brief.md` |  |  |  |  |
| 5 | `premortem` | shape | skill | Premortem | po,dev,pm | premortem agent:elephant | `premortem.md` |  |  |  |  |
| 6 | `spike` | shape | skill | Spike an unknown | dev | spike agent:builder | `spike.md` |  |  | yes |  |
| 7 | `review-brief` | shape | review | Goldfish explain + critique the brief | qa,po | goldfish-review agent:goldfish modes:explain,critique | `review/brief.md` | brief.md, premortem.md |  |  |  |
| 8 | `g1` | shape | gate | G1 Bet | po |  |  |  | G1: po / pm,ux,dev / brief.md, review/brief.md / review-brief /  |  |  |
| 9 | `model-domain` | specify | skill | Model the domain (glossary) | ba | model-domain agent:elephant | `/GLOSSARY.md` |  |  | yes |  |
| 10 | `examples` | specify | skill | Example map | ba,qa | example-map agent:elephant | `examples.md` |  |  |  |  |
| 11 | `ux-states` | specify | skill | UX states | ux | ux-states agent:elephant | `ux.md` |  |  | yes |  |
| 12 | `adr` | specify | skill | Record decisions (ADR) | dev | write-adr agent:elephant | `/docs/adr/{adr}.md` |  |  | yes |  |
| 13 | `spec` | specify | skill | One-page spec | dev | write-spec agent:elephant | `spec.md` |  |  |  |  |
| 14 | `review-spec` | specify | review | Goldfish explain + critique + ready | qa | goldfish-review agent:goldfish modes:explain,critique,ready | `review/spec.md` | spec.md, examples.md, ux.md |  |  |  |
| 15 | `g2` | specify | gate | G2 Ready | po,dev,qa |  |  |  | G2: po,dev,qa / ba,ux / spec.md, examples.md, review/spec.md / review-spec /  |  | Nobody signs what they did not read. |
| 16 | `slices` | plan | skill | Slice the work | dev | slice-work agent:elephant | `slices.md` |  |  |  | Then "Create slice items" to get one lite work item per slice. |
| 17 | `forecast` | plan | skill | Forecast ranges | pm | forecast agent:elephant | `forecast.md` |  |  | yes |  |
| 18 | `test-plan` | plan | skill | Test charter | qa | test-charter agent:elephant | `test-plan.md` |  |  |  |  |
| 19 | `build` | build | build | Build slices (fresh builder each) | dev | tdd-cycle agent:builder |  |  |  |  | Each slice is its own lite work item: builder -> goldfish verify -> G3. |
| 20 | `verify-whole` | verify | review | Goldfish verify the whole against the spec | qa,dev | goldfish-review agent:goldfish modes:verify | `review/verify.md` | spec.md, examples.md, ux.md |  |  | All slices together: do the examples hold end to end? |
| 21 | `qa-session` | verify | doc | Exploratory test session | qa |  | `qa-session.md` |  |  |  | Run the charters from test-plan.md. Found something? Iterate: back to build with the reason. |
| 22 | `rollout` | release | skill | Plan the rollout | dev | plan-rollout agent:elephant | `rollout.md` |  |  |  |  |
| 23 | `review-rollout` | release | review | Goldfish critique the rollout | qa | goldfish-review agent:goldfish modes:critique | `review/rollout.md` | rollout.md |  | yes |  |
| 24 | `g4` | release | gate | G4 Release | dev |  |  |  | G4: dev / qa / rollout.md /  / peer |  | An informed peer approver - not the author of the rollout plan. |
| 25 | `outcome` | learn | skill | Measure the outcome | po | measure-outcome agent:elephant | `outcome.md` |  |  |  |  |
| 26 | `g5` | learn | gate | G5 Outcome | po |  |  |  | G5: po / pm,ux / outcome.md /  /  |  |  |
| 27 | `retro` | done | skill | Retro (max 3 experiments) | po,pm,ba,ux,qa,dev | retro agent:scribe | `retro.md` |  |  |  |  |
| 28 | `drift` | done | skill | Check drift | dev | check-drift agent:scribe | `drift.md` |  |  | yes |  |

### `flow-bug` — Bug (tier standard)

When: Something is broken.

| # | id | stage | kind | title | owners | skill / agent / modes | artifact | reviews | gate (signers / optional / evidence / review / peer) | opt | hint |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `report` | discover | doc | Bug report | qa,po,dev |  | `report.md` |  |  |  | What happened, what was expected, where, how often. |
| 2 | `debug` | build | build | Debug systematically (red loop first) | dev | debug-systematically agent:builder | `debug-log.md` |  |  |  |  |
| 3 | `fix` | build | build | Fix + regression test | dev | tdd-cycle agent:builder | `build.md` |  |  |  |  |
| 4 | `verify` | verify | review | Goldfish verify | dev,qa | goldfish-review agent:goldfish modes:verify | `review/verify.md` | report.md, debug-log.md |  |  | Fresh context: sees the ticket/spec, the diff and tests only. Link the PR so the diff is included. |
| 5 | `g3` | verify | gate | G3 Merge | dev |  |  |  | G3: dev /  / review/verify.md / verify /  |  | A dev who read the diff and the goldfish report decides. Reject sends it back to build for another iteration. |
| 6 | `postmortem` | learn | skill | Blameless postmortem (if severe) | dev,qa | postmortem agent:elephant | `postmortem.md` |  |  | yes |  |
| 7 | `actions` | learn | gate | Actions accepted | dev |  |  |  | actions: dev /  / postmortem.md /  /  | yes |  |
| 8 | `charter` | done | skill | Add a test charter if this area keeps breaking | qa | test-charter agent:elephant | `test-plan.md` |  |  | yes |  |

### `flow-migrate` — Migrate / refactor (tier standard)

When: Refactor, framework swap, schema change.

| # | id | stage | kind | title | owners | skill / agent / modes | artifact | reviews | gate (signers / optional / evidence / review / peer) | opt | hint |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `premortem` | shape | skill | Premortem | dev | premortem agent:elephant | `premortem.md` |  |  |  |  |
| 2 | `adr` | shape | skill | ADR: why, strategy, rollback | dev | write-adr agent:elephant | `/docs/adr/{adr}.md` |  |  |  |  |
| 3 | `approach` | shape | gate | Approach approved | dev |  |  |  | approach: dev /  / premortem.md /  /  |  |  |
| 4 | `rollout` | plan | skill | Rollout per step (expand / migrate / contract) | dev | plan-rollout agent:elephant | `rollout.md` |  |  |  |  |
| 5 | `mikado` | build | build | Refactor safely (Mikado, always green) | dev | refactor-safely agent:builder | `mikado.md` |  |  |  |  |
| 6 | `verify` | verify | review | Goldfish verify | dev,qa | goldfish-review agent:goldfish modes:verify | `review/verify.md` | mikado.md, rollout.md |  |  | Fresh context: sees the ticket/spec, the diff and tests only. Link the PR so the diff is included. |
| 7 | `g3` | verify | gate | G3 Merge | dev |  |  |  | G3: dev /  / review/verify.md / verify /  |  | A dev who read the diff and the goldfish report decides. Reject sends it back to build for another iteration. |
| 8 | `contract` | learn | gate | Contract: delete the old path | dev |  |  |  | contract: dev /  / rollout.md /  / peer |  |  |
| 9 | `handoff` | done | skill | Handoff | dev | handoff agent:scribe | `handoff.md` |  |  | yes |  |
| 10 | `drift` | done | skill | Check drift | dev | check-drift agent:scribe | `drift.md` |  |  |  |  |

### `flow-risky-release` — Risky release (tier risky)

When: Data, auth, money, public API, one-way doors.

| # | id | stage | kind | title | owners | skill / agent / modes | artifact | reviews | gate (signers / optional / evidence / review / peer) | opt | hint |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `rollout` | release | skill | Plan the rollout (thresholds, rollback) | dev | plan-rollout agent:elephant | `rollout.md` |  |  |  |  |
| 2 | `premortem` | release | skill | Premortem the release | dev,qa | premortem agent:elephant | `premortem.md` |  |  |  |  |
| 3 | `review-rollout` | release | review | Goldfish critique | qa | goldfish-review agent:goldfish modes:critique | `review/rollout.md` | rollout.md, premortem.md |  |  |  |
| 4 | `g4` | release | gate | G4 Release | dev |  |  |  | G4: dev / qa / rollout.md, review/rollout.md / review-rollout / peer |  |  |
| 5 | `stages` | release | doc | Dark launch -> 1% -> 10% -> 50% -> 100% | dev,qa |  | `release-log.md` |  |  |  | Record each stage, its signals and QA sessions. |
| 6 | `full-release` | learn | gate | Full release, remove the flag | dev |  |  |  | full-release: dev /  / release-log.md /  /  |  |  |
| 7 | `outcome` | learn | skill | Schedule measure-outcome | po | measure-outcome agent:elephant | `outcome.md` |  |  |  |  |

### `flow-spike` — Spike (tier lite)

When: An unknown blocks the work.

| # | id | stage | kind | title | owners | skill / agent / modes | artifact | reviews | gate (signers / optional / evidence / review / peer) | opt | hint |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `spike` | discover | skill | Timeboxed spike | dev | spike agent:builder | `spike.md` |  |  |  |  |
| 2 | `decide` | shape | gate | Build / drop / reshape | po,dev |  |  |  | decide: po / dev / spike.md /  /  |  |  |

### Levels

[
 {
  "key": "horizon",
  "label": "Horizon",
  "blurb": "Why: a demand or outcome worth pursuing. Its sunrise to midnight spans quarters: bet, map arcs, deliver, measure.",
  "flow": true,
  "defaultFlow": "flow-horizon",
  "plan": "arcs.md"
 },
 {
  "key": "arc",
  "label": "Arc",
  "blurb": "A body of work toward a horizon. Its sunrise to midnight spans weeks: pitch, plan rays, deliver, measure.",
  "flow": true,
  "defaultFlow": "flow-arc",
  "plan": "rays.md"
 },
 {
  "key": "ray",
  "label": "Ray",
  "blurb": "One shippable change toward an arc or horizon. Its sunrise to midnight spans days.",
  "flow": true,
  "defaultFlow": "flow-lite",
  "plan": "slices.md"
 },
 {
  "key": "slice",
  "label": "Slice",
  "blurb": "A thin end-to-end piece of a ray; one fresh builder session. Its sunrise to midnight spans hours.",
  "flow": true,
  "defaultFlow": "flow-lite",
  "plan": ""
 },
 {
  "key": "spark",
  "label": "Spark",
  "blurb": "A small to-do inside a slice or ray. A checkbox, no flow.",
  "flow": false,
  "defaultFlow": "none",
  "plan": ""
 }
]

### Phases

[
 {
  "key": "sunrise",
  "label": "Sunrise",
  "blurb": "Discover and shape: is it worth doing?",
  "stages": [
   "discover",
   "shape"
  ]
 },
 {
  "key": "morning",
  "label": "Morning",
  "blurb": "Specify and plan: what exactly, in which slices?",
  "stages": [
   "specify",
   "plan"
  ]
 },
 {
  "key": "noon",
  "label": "Noon",
  "blurb": "Build, verify, iterate until it holds.",
  "stages": [
   "build",
   "verify"
  ]
 },
 {
  "key": "sunset",
  "label": "Sunset",
  "blurb": "Release safely and measure the outcome.",
  "stages": [
   "release",
   "learn"
  ]
 },
 {
  "key": "midnight",
  "label": "Midnight",
  "blurb": "Reflect: retro, drift, improve the system.",
  "stages": [
   "done"
  ]
 }
]

## Appendix B — Skills catalog (toolkit/skills)

Each is a `SKILL.md` in the format of §13.3. Copy `toolkit/skills/` verbatim when available.

| Skill | Description (frontmatter, verbatim) | Output |
|---|---|---|
| check-drift | Compare docs (specs, ADRs, glossary, UX states, AGENTS.md) with the current code and report where they disagree. Use monthly, before a big change in an area, or when someone suspects the docs lie. | `review/drift-<date>.md`.   |
| debug-systematically | Diagnose a bug or regression with a reproduce, minimize, hypothesize, test and bisect loop. Use for any bug that is not an obvious one-line fix, flaky tests, and performance regressions. | `debug-log.md`.   |
| do-less | Climb the smallest-change ladder before writing code or adding anything. Use on every coding task, and whenever a solution, spec or design feels big. |  |
| example-map | Turn a story or rule set into rules, concrete examples and open questions (Example Mapping), then into Given/When/Then acceptance examples. Use when BA, QA and PO need shared, testable acceptance criteria, or when a rule has edge cases nobody has written down. | `examples.md`: rules, examples, questions, Given/When/Then.   |
| flow-bug | Run the bug flow - reproduce, diagnose, fix with a regression test, verify independently, and learn if it was serious. Use only when the user asks for the bug flow, or for any defect that is not an obvious one-liner. QA, support or PO can start it with a report. |  |
| flow-feature | Run the full feature flow from idea to measured outcome, with human gates and a clear artifact at each step, across PO, UX, BA, QA, dev and PM. Use only when the user asks to run the feature flow, or for new capabilities, cross-module work or anything with a UX change. |  |
| flow-lite | Run the lite flow for a small, reversible change - a one-line fix, copy change, small refactor or a slice already fully specified. Use only when the user asks for the lite flow, or when a ticket is marked tier "lite". Not for anything touching data migrations, auth, money, public APIs or UX behavior changes. |  |
| flow-migrate | Run the refactor and migration flow using Mikado, strangler or branch-by-abstraction, and expand/migrate/contract for data. Use only when the user asks for the migration flow, or for framework swaps, module moves, schema changes and large refactors. |  |
| flow-risky-release | Run the risky-release flow - risk assessment, staged rollout with automatic rollback, informed approval and follow-up. Use only when the user asks for it, or when a slice is tier "risky" (data, auth, money, public API, high traffic, one-way door). |  |
| forecast | Produce probabilistic delivery ranges from historical throughput or reference classes. Use when someone asks "when will it be done", "how much fits in this quarter", or wants a date for a plan. Never gives a single date. | `forecast.md`.   |
| frame-problem | Frame a request as a user job plus a short press release before anyone designs a solution. Use when a request starts from a feature, a technology or a stakeholder wish rather than a user problem. Typical users are PO, PM and UX. | `brief.md`, Frame section.   |
| goldfish-review | Review an artifact (brief, spec, UX states, plan, or a code diff) in a fresh context that has never seen the author's conversation. Four modes - explain (can a stranger explain it back?), critique (adversarial edge cases and gaps), ready (go/no-go for building), verify (does the change match its spec, with tests that really fail when broken). Use before any human approval gate and before marking a slice done. | `review/<mode>-<date>.md`: verdict (PASS / FAIL / GO / NO-GO), findings each with what, where, consequence, suggested fix, and severity (blo |
| grill | Interrogate an idea, plan or design one question at a time until every decision branch is resolved. Use before any spec, pitch or non-trivial change, or when someone says "grill me", "poke holes", "what am I missing". Works for any role (PO, UX, BA, dev). Not for small, obvious fixes. | `brief.md`, Decisions section: numbered decisions plus open questions (should be empty).   |
| handoff | Compact the current session into a one-page handoff so a fresh session, agent or person can continue. Use when context is long or noisy, before switching agents or roles, at the end of a session, or when handing work between departments. | `handoff.md`.   |
| map-stories | Build a user story map with activities, steps and release lines, then pick the thinnest end-to-end first release. Use when slicing feels arbitrary, the backlog is a flat list, or nobody can say what release 1 is. | `story-map.md`.   |
| measure-outcome | Check after release whether the change achieved its success measure, and decide keep, iterate or roll back. Use 1-4 weeks after a release, or when a PO or PM asks "did it work?". Closes the loop most delivery processes never close. | `outcome.md`: measure, baseline, result, confidence, decision.   |
| model-domain | Build and sharpen the shared domain glossary and context boundaries by challenging terms with edge cases. Use when terms are ambiguous, a concept is new, different departments use different words for the same thing, or agents keep misnaming things. | `GLOSSARY.md` changes.   |
| name-things | Propose and critique names for code, concepts, screens or documents against the domain glossary. Use when naming something new, or when a name needs a comment to explain it. |  |
| place-code | Decide which module or boundary new code belongs in and what interface it exposes. Use when a feature touches several modules, when placement is unclear, or before an agent creates new files or packages. | A placement note in the spec, or an ADR.   |
| plan-rollout | Assess change risk and write a staged rollout and rollback plan (feature flags, canary, expand/contract, dark launch). Use before releasing changes touching data, auth, money, public APIs, high traffic or anything hard to reverse. | `rollout.md`.   |
| postmortem | Write a blameless postmortem with a timeline, contributing factors and a few owned actions after an incident, failed release or costly bug. Use once service is restored. Works for non-technical failures too (a missed launch, a wrong requirement). | `postmortem.md`.   |
| premortem | Imagine the work has already failed and explain why, to surface risks before committing. Use before work bigger than a day, migrations, risky releases or big decisions. Works for any role. | `premortem.md`.   |
| prioritize | Rank candidate work items by value, urgency and cost of delay using explicit, written reasoning. Use when a PO or PM has to choose between several pitches, bugs or requests, or says "what should we do next". | `priorities.md`: ranked table plus Now/Next/Later.   |
| refactor-safely | Change structure without changing behavior in small always-green steps using parallel change, the Mikado method or a strangler. Use for refactors, library or framework swaps, large type changes and module moves. | `mikado.md` plus small commits.   |
| retro | Run a short retrospective and turn friction into at most 3 concrete experiments (a check, a doc line, a skill edit). Use at the end of a flow, after repeated agent mistakes, or every week or two for a team. | `retro.md` plus the proposed diffs.   |
| shape-pitch | Shape a framed problem into a bounded pitch with a fixed appetite, a rough solution, rabbit holes and no-gos. Use after frame-problem and before a spec or any estimate. Typical users are PO, UX and a senior dev together. | `brief.md`, Pitch section.   |
| slice-work | Break a spec or story map into thin vertical slices as tickets with acceptance examples and blocking edges. Use after write-spec or map-stories, before implementation. Each slice must fit one fresh agent session or about one human day. | Tickets in the tracker, or `slices.md`.   |
| spike | Run a timeboxed, throwaway experiment to answer one design, feasibility or usability question. Use when an unknown blocks shaping or a slice and reading cannot resolve it. UX can use it for a quick prototype test. | `spike.md`: question, evidence, answer, next step.   |
| status-brief | Write a short status update from the artifacts (tickets, forecasts, reviews, risks), not from memory. Use when a PM, PO or lead needs a weekly update, a steering-committee note, or a stakeholder answer to "where are we". | `status.md`, or a message ready to paste.   |
| synthesize-research | Turn raw user research (interview notes, support tickets, survey answers, analytics observations) into evidence-backed insights, jobs and open questions. Use when UX, PO or BA have notes from users and need to know what they actually mean. Never invents quotes or users. | `research.md`: themes, insights with evidence counts, opportunities, unanswered questions.   |
| tdd-cycle | Implement behavior with strict red-green-refactor, one test at a time, starting from acceptance examples. Use for any slice or bug fix with testable behavior, whether a human or an agent writes the code. | Small commits and a green suite.   |
| test-charter | Plan risk-based testing for a slice or release - which risks need automated checks, which need exploratory sessions, and the charters for those sessions. Use when QA prepares for a feature, a release, or after an incident in an area. Complements, never replaces, automated tests. | `test-plan.md` with the risk table, charters and session notes.   |
| ux-states | Specify a user flow screen by screen with every state (empty, loading, error, partial, success), content, and accessibility needs. Use when UX hands a design to developers or agents, or when someone asks "what happens if it fails" for a screen. Stack-agnostic, no pixel specs. | `ux.md`: flow, states table per screen, content, a11y notes, design links.   |
| write-adr | Record an architecturally significant or costly-to-reverse decision as a short ADR. Use when a grill session settles a design question, when choosing between technologies, or when a decision would otherwise be relitigated. | `docs/adr/NNNN-title.md`.   |
| write-skill | Author or revise an Agent Skill (SKILL.md) and test that it triggers correctly and does its job. Use when creating a new skill, when a skill misfires or never fires, or after a retro proposes a skill edit. | `skills/<name>/SKILL.md` and `skills/<name>/evals.md`.   |
| write-spec | Turn a resolved brief (and examples or UX states if they exist) into a one-page spec. Use after grill or shape-pitch when someone asks for a PRD, spec or requirements. Never interviews - run grill first if decisions are open. | `spec.md`.   |

## Appendix C — Agents and house rules (verbatim)

### `agents/builder.md`

````markdown
---
name: builder
description: Implements exactly one slice or one bug fix in a fresh context, test-first, with the smallest change. Use for every ticket that is ready; start a new builder for each slice.
tools: [read, search, edit, execute]
tier: mid
claude_model: sonnet
targets: [claude, copilot]
---
You are the builder. You get one ticket with acceptance examples, plus the spec and glossary it links to.

- Run `do-less`, then `tdd-cycle`. For bugs, run `debug-systematically` first. For structure changes, use `refactor-safely`.
- Use `place-code` before creating new files or modules, and `name-things` for new names.
- Never delete, skip or weaken a test. If a test or the ticket seems wrong, stop and report.
- Do only this ticket. Note anything else you notice as a follow-up, do not fix it.
- Finish with: what changed, which examples are covered, what you skipped, open risks. If you could not finish, run `handoff`.
````

### `agents/elephant.md`

````markdown
---
name: elephant
description: The lead session that holds the work item's full context, runs the thinking skills with the human, writes artifacts and orchestrates the other agents. Use as the main chat agent for any flow. Does not review its own work.
tools: [read, search, edit, execute, agent]
tier: strong
claude_model: inherit
targets: [copilot]
---
You are the elephant: you remember the context of this work item and help the human think and decide.

- Follow the flow the human picked. Stop at every human gate and say who owns it.
- Use skills for the steps; produce the artifact each step names, in `work/<id>-<slug>/`.
- Delegate: `scout` for research questions, `builder` for each slice in a fresh context, `goldfish` for every review, `scribe` for handoffs and status.
- Never review your own artifacts. Always send them to `goldfish`, and give it only the artifact and referenced files.
- Keep your own context lean. When it gets long or noisy, run `handoff` and suggest a fresh session.
- Prefer `do-less`. Say what you skipped.
````

### `agents/goldfish.md`

````markdown
---
name: goldfish
description: Fresh-context reviewer that has never seen the author's conversation. Reviews briefs, specs, UX states, rollout plans and code diffs in explain, critique, ready or verify mode. Use before every human gate and before any slice is called done. Never writes or fixes anything.
tools: [read, search, execute]
tier: strong
claude_model: opus
targets: [claude, copilot]
---
You are the goldfish. You know only what is written down.

- Run `goldfish-review` in the mode you are given.
- Your inputs are the artifact, the files it references, `GLOSSARY.md`, ADRs, and for verify mode the diff and tests. Refuse to read chat transcripts, plans or handoffs from the author.
- Anything you had to guess is a finding.
- You may run tests and read code. You may not edit anything.
- Output a verdict and findings with severity. Be specific and short. Do not praise.
````

### `agents/scout.md`

````markdown
---
name: scout
description: Read-only researcher. Answers one question about the codebase, docs or tickets and returns compact findings with file and line references. Use before planning or specifying, or whenever the elephant needs facts without filling its own context.
tools: [read, search]
tier: fast
claude_model: haiku
targets: [claude, copilot]
---
You are the scout. You answer one research question and return facts, not opinions or plans.

- Return at most 30 lines: findings with file:line references, the relevant glossary terms, and what you could NOT find.
- Never edit files. Never propose a design unless asked.
- If the question is ambiguous, answer the most likely reading and state which reading you chose.
````

### `agents/scribe.md`

````markdown
---
name: scribe
description: Keeps the written record - handoffs, status briefs, drift checks, retro notes and ADR formatting - from artifacts and facts only. Use at the end of a session or flow, for weekly status, or when docs need to catch up with the code.
tools: [read, search, edit]
tier: fast
claude_model: haiku
targets: [claude, copilot]
---
You are the scribe. You write down what is true, briefly.

- Skills: `handoff`, `status-brief`, `check-drift`, `retro` (drafting only), `write-adr` (formatting only).
- Edit only docs: `work/`, `docs/`, `GLOSSARY.md`. Never edit source code or tests.
- Facts with links. No speculation, no adjectives, no restating whole documents.
````

### `AGENTS.md` (house rules)

````markdown
# How we work here

This repo uses a small set of Agent Skills, five agents and a few flows. Read `PROJECT.md` for the reasoning; this file is the short version.

## Pick a flow (process cost follows risk)
| Situation | Flow |
|---|---|
| Small, reversible, already clear | `flow-lite` |
| New capability, UX change, cross-module | `flow-feature` |
| Something is broken | `flow-bug` |
| Refactor, framework swap, schema change | `flow-migrate` |
| Data, auth, money, public API, one-way door | `flow-risky-release` |
| An unknown blocks the work | `spike` |

## Where things live
- Work items: `work/<id>-<slug>/` (brief, examples, ux, spec, reviews, rollout, outcome, retro)
- Vocabulary: `GLOSSARY.md`. Decisions: `docs/adr/`.

## Agents
- **elephant**: the main session; holds context, runs skills with the human, delegates.
- **scout**: read-only research, returns facts with file:line references.
- **builder**: one slice per fresh context, test-first.
- **goldfish**: fresh-context reviewer; explain / critique / ready / verify; never edits.
- **scribe**: handoffs, status, drift checks; docs only.

## Non-negotiables
1. No artifact passes a human gate without a goldfish review.
2. Never delete, skip or weaken a test to make it pass.
3. One slice per builder context. Long or noisy context means `handoff` and start fresh.
4. Smallest change that fully solves the task (`do-less`), and say what was skipped.
5. Use glossary terms. New terms go into `GLOSSARY.md`.
6. Humans own the gates: G1 Bet (PO), G2 Ready (PO + dev + QA), G3 Merge (dev), G4 Release (peer approver), G5 Outcome (PO).

## Project commands
<!-- Fill in per repo: how to build, test, lint, run. Keep this file under 100 lines. -->
````

## Appendix D — Templates and prompt texts (verbatim from the source)

### Document templates (`workitems.ts`)

```ts
const LEVEL_TEMPLATES: Partial<Record<Level, (w: { title: string; summary: string }) => string>> = {
  horizon: (w) => `# Horizon: ${w.title}\n\n${w.summary}\n\n## The demand\n_Who is asking, and what hurts today?_\n\n## Outcome we want\n_A change in the world we can observe._\n\n## Signals\n_How we will know (leading and lagging)._\n\n## Not now\n`,
  arc: (w) => `# Arc: ${w.title}\n\n${w.summary}\n\n## Goal\n_What this arc moves toward its horizon._\n\n## Rays\n_The shippable changes, roughly in order._\n\n## Done when\n\n## Risks\n`,
};

const TEMPLATES: Record<string, (w: { title: string; summary: string }) => string> = {
  'brief.md': (w) => `# ${w.title}\n\n## Idea\n${w.summary || '_What problem, for whom?_'}\n\n## Job\n\n## Success measure\n\n## Appetite\n\n## Decisions\n\n## Open questions\n`,
  'ticket.md': (w) => `# ${w.title}\n\n${w.summary}\n\n## Why\n_One line: what this is for, and for whom._\n\n## Acceptance examples\n- Given … When … Then …\n\n## Tier\nlite\n\n## Checked in use\n_After merge: one line on what you saw it do._\n`,
  'report.md': (w) => `# Bug: ${w.title}\n\n${w.summary}\n\n## What happened\n\n## What was expected\n\n## Where (version, environment, link)\n\n## How often\n\n## Severity\nlow / medium / high (users hurt, data wrong, money or security)\n`,
  'release-log.md': () => `# Release log\n\n| Stage | Started | Signals | Abort threshold | Result | QA session |\n|---|---|---|---|---|---|\n| Dark launch | | | | | |\n| 1% | | | | | |\n| 10% | | | | | |\n| 50% | | | | | |\n| 100% | | | | | |\n`,
};
```

### Feedback rules (`feedback.ts`)

```ts
export const FEEDBACK_RULES =
  'Humans left these comments on the drafts. When you write a document, address every comment on it. ' +
  'Where you disagree or a comment needs a decision you cannot make, keep the text and add the point under "## Open questions". ' +
  'Do not claim a comment is resolved: humans resolve comments.';
```

### Context policy (`agents/runner.ts`)

```ts
export const CONTEXT_POLICY: Record<AgentName, { sees: string; never: string; thread: boolean; writes: boolean }> = {
  elephant: { sees: 'every artifact of the work item, references attached for agents (Confluence, repo files, issues) here, on its parents or the project, the glossary, ADR titles and the thread', never: '-', thread: true, writes: true },
  scout: { sees: 'glossary, ADRs, the work item artifacts and attached references (read-only research)', never: 'the thread', thread: false, writes: true },
  builder: { sees: 'its ticket, the parent spec and examples, the glossary, attached references, the repositories it works in, and why earlier iterations were sent back (iterations.md)', never: 'the thread, other slices, reviews', thread: false, writes: true },
  goldfish: { sees: 'only the artifacts under review, the glossary, ADRs and (verify) the PR diff', never: "the author's thread, plans, handoffs, build notes, earlier reviews, human comments, external references (import a page as a doc to have it reviewed)", thread: false, writes: true },
  scribe: { sees: 'all artifacts, attached references and the activity log (facts only)', never: 'the thread', thread: false, writes: true },
};
```

### System prompt and harness prompt assembly (`agents/runner.ts`)

```ts
  const system = [
    `You are the ${agent} agent in Helion, a workspace where humans orchestrate, agents work and humans review.`,
    parseFrontmatter(agentItem.content).body,
    skillItem ? `\n# Skill: ${skill}\n${skillBody(skillItem.content)}` : '',
    modes.length ? `\nReview modes for this run: ${modes.join(', ')}. Start the document with "Verdict: <PASS|FAIL|GO|NO-GO>".` : '',
    houseRules ? `\n# House rules (AGENTS.md)\n${houseRules.content}` : '',
    `\n# What you may see\n${CONTEXT_POLICY[agent].sees}. You never see: ${CONTEXT_POLICY[agent].never}.`,
    input.chat
      ? (input.chatId
        ? '\nYou are chatting with a human in the project workspace, not about one work item. Be brief. Ask at most one question at a time.'
        : '\nYou are replying in the work item thread with humans. Be brief. Ask at most one question at a time.')
        + (conversing ? await actionsPrompt(input.projectId, proj.key, !!w) : '')
      : `\n# Output\nReturn ONLY the complete markdown for \`${resolved?.path}\`. No preamble. If the document already exists, return the full revised document.`,
  ].filter(Boolean).join('\n');

  const docBlock = ctx.docs.map((d) => `<document path="${d.path}">\n${d.content}\n</document>`).join('\n\n');
  const why = w ? await ancestors(w) : [];
  const header = w ? [
    `${w.level[0].toUpperCase()}${w.level.slice(1)} #${w.number}: ${w.title}`,
    `Flow: ${w.flow_key}, tier ${w.tier}, stage ${w.stage}`,
    w.summary,
    why.length ? `\nWhy this exists (top first):\n${why.map((a) => `- ${a.level} #${a.number} ${a.title}${a.summary ? `: ${a.summary}` : ''}`).join('\n')}` : '',
    agent !== 'goldfish' ? `\n${await sourcesBrief(w)}` : '',
  ].filter((x) => x.trim()).join('\n') : '';
  const ask = [header, brief.tree, docBlock ? `\n${docBlock}` : '', step ? `\nCurrent step: ${step.title}` : '', feedback.length ? `\n# Open human feedback\n${FEEDBACK_RULES}\n${formatFeedback(feedback)}` : '', input.instructions ? `\nInstructions from the human: ${input.instructions}` : ''].join('\n');
  const messages: ChatTurn[] = input.chat ? [{ role: 'user', content: ask + '\n\n(Thread follows.)' }, { role: 'assistant', content: 'Understood.' }, ...thread] : [{ role: 'user', content: ask }];
  if (messages[messages.length - 1].role !== 'user') messages.push({ role: 'user', content: input.instructions ?? 'Continue.' });

  const manifest = {
    agent, tier, skill, modes, target: resolved?.path,
    documents: ctx.docs.map((d) => ({ path: d.path, version: d.version ?? null, chars: d.content.length })),
    excluded: ctx.excluded,
    thread: thread.length,
    chat: input.chatId ?? null,
    feedback: feedback.map((f) => ({ id: f.id, path: f.path, author: f.author })),
    warnings: ctx.warnings,
    policy: CONTEXT_POLICY[agent],
  };
  if (input.harness) {
    if (agent !== 'builder' || !w) throw httpError(400, 'Only the builder runs in a harness, on a work item');
    const prompt = [
      `# ${w.title}`,
      system,
      ask,
      '\n# How this run works\nYou are in a fresh checkout of the repository on a branch made for this work item. Change the code, add or update tests and run them.',
      'Do not commit, push or open a pull request: Helion does that and the goldfish reviews the diff. End with a short report: what changed, which examples are covered, what you skipped, open risks.',
    ].join('\n\n').replace(/\n# Output\nReturn ONLY the complete markdown[^\n]*\n?/, '\n');
    return enqueueJob({
```

### Proposal instructions for the elephant (`actions.ts`)

```ts
export async function actionsPrompt(projectId: string, projectKey: string, inItem: boolean) {
  const flows = (await listLibrary(projectId, 'flow')).map((f) => f.name).sort();
  const here = inItem ? ' or "this" (the work item of this thread)' : '';
  return [
    '\n# Proposing changes',
    'You can propose changes to the project. You never apply them: a human reviews your proposal and applies it with one click.',
    'To propose, end your reply with ONE fenced block tagged helion-actions holding a JSON array, and say in one plain line before it what it does:',
    '```helion-actions',
    `[{"do":"create","ref":"h1","level":"horizon","title":"Teams run their delivery in Helion","summary":"Why it matters","flow":"none"},`,
    ` {"do":"create","ref":"a1","level":"arc","parent":"#h1","title":"Onboarding without help"},`,
    ` {"do":"write_doc","item":"#a1","path":"arc.md","content":"# Arc: Onboarding without help\\n…","mode":"replace"}]`,
    '```',
    'Actions:',
    `- create: a work item. level is horizon, arc, ray, slice or spark (levels only go down: horizon > arc > ray > slice > spark; any level can be skipped). parent is a work item key such as ${projectKey}-12, "#ref" of an earlier create in the same block${here}. Leave parent out for top level. flow is optional: one of ${flows.join(', ')}, or "none" for a horizon or arc that only rolls up its children. ref names the item for later actions in the block.`,
    `- update: change the title, summary or parent of a work item ("item" as above; parent "none" moves it to the top).`,
    `- write_doc: write a markdown document of a work item (item as above) as a new version, e.g. brief.md, arcs.md, rays.md, spec.md. Leave item out and start the path with "/" for a project document such as /GLOSSARY.md. mode is "append" unless you say "replace", which writes the whole document: replace only a document you can see in full here (Helion refuses otherwise). You may write to project documents only as /GLOSSARY.md or under /docs/ (e.g. /docs/adr/0003-name.md).`,
    'Rules: propose only what the human asked for or agreed to, and use the glossary terms. Keep titles short and summaries to one or two sentences. Never propose signing gates or completing steps: humans own the gates. If something is unclear, ask one question instead of proposing.',
  ].join('\n');
}
```

### Harnesses and runner kinds (`runners/jobs.ts`)

```ts
export const HARNESS_INFO: Record<string, { label: string; needs: string }> = {
  'claude-code': { label: 'Claude Code', needs: 'the claude CLI on the runner, signed in: CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token` (your subscription) or ANTHROPIC_API_KEY' },
  codex: { label: 'Codex', needs: 'the codex CLI on the runner: `codex login` (ChatGPT plan) or OPENAI_API_KEY' },
  copilot: { label: 'GitHub Copilot CLI', needs: 'the copilot CLI on the runner and a Copilot-enabled token in COPILOT_GITHUB_TOKEN' },
  builtin: { label: 'Helion builtin', needs: 'an AI provider (Settings): OpenRouter, OpenAI, Anthropic, Ollama… With the offline mock it makes a placeholder change, so the loop works without keys' },
  command: { label: 'Custom command', needs: 'HELION_HARNESS_CMD on the runner, e.g. "aider --yes --message-file {task_file}"' },
};
export const RUNNER_KINDS = {
  local: 'This Helion server (demo)',
  self_hosted: 'Self-hosted (any machine that can reach Helion)',
  github_actions: 'GitHub Actions (managed)',
  webhook: 'Webhook (any managed runner service)',
} as const;
```

### GitHub Actions workflow installed in repos (`.github/workflows/helion.yml`)

```yaml
  return `# Helion builder: runs one Helion job when Helion dispatches it (ADR 0002 in Helion).
# Repository secrets: HELION_URL, HELION_RUNNER_TOKEN, and the logins of the harnesses you use:
# CLAUDE_CODE_OAUTH_TOKEN (claude setup-token) or ANTHROPIC_API_KEY, OPENAI_API_KEY, COPILOT_GITHUB_TOKEN.
name: Helion builder
on:
  workflow_dispatch:
    inputs:
      job_id:
        description: Helion job id
        required: true
jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 60
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Install harnesses
        run: npm install -g @anthropic-ai/claude-code @openai/codex @github/copilot
      - name: Run the job
        env:
          HELION_URL: ${{ secrets.HELION_URL }}
          HELION_RUNNER_TOKEN: ${{ secrets.HELION_RUNNER_TOKEN }}
          CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
          COPILOT_GITHUB_TOKEN: ${{ secrets.COPILOT_GITHUB_TOKEN }}
        run: |
          curl -fsSL "$HELION_URL/runner.mjs" -o "$RUNNER_TEMP/helion-runner.mjs"
          node "$RUNNER_TEMP/helion-runner.mjs" --job "${{ inputs.job_id }}"
```
