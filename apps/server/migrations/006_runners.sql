-- Harnesses and runners (ADR 0002). A builder run can be executed by a harness (claude-code, codex,
-- copilot, builtin, command) on a runner (local, self-hosted, GitHub Actions, webhook). The run is the job:
-- queued until a runner claims it, then running, then succeeded or failed.

create table runners (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects(id) on delete cascade,   -- null: the server's own local runner, usable by every project
  name text not null,
  kind text not null check (kind in ('local', 'self_hosted', 'github_actions', 'webhook')),
  token_hash text unique,                                       -- runners authenticate with "hlr_…"; only the hash is stored
  config jsonb not null default '{}',                           -- github_actions: { source, workflow, ref }; webhook: { url }
  harnesses text[] not null default '{}',                       -- what the runner reported it can run
  info jsonb not null default '{}',                             -- host, version, as reported
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index runners_local_uq on runners (kind) where kind = 'local';

alter table agent_runs drop constraint agent_runs_status_check;
alter table agent_runs add constraint agent_runs_status_check check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled'));
alter table agent_runs add column harness text;
alter table agent_runs add column runner_id uuid references runners(id) on delete set null;
alter table agent_runs add column job jsonb;                 -- what the runner is told: repo, branch, prompt (never secrets)
alter table agent_runs add column result jsonb;              -- what it reported: branch, commit, files, pr
alter table agent_runs add column claimed_at timestamptz;
create index agent_runs_queue_idx on agent_runs (runner_id, created_at) where status = 'queued';

-- Credentials that belong to the project rather than to one source, e.g. the GitHub account that creates repositories.
create table project_secrets (
  project_id uuid not null references projects(id) on delete cascade,
  key text not null,
  value_enc text not null,
  meta jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (project_id, key)
);
