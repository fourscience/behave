-- Helion core schema. Plain SQL, applied in order by src/db.ts.

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  password_hash text not null,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table sessions (
  id text primary key,               -- sha256 of the cookie token
  user_id uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table api_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create table projects (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  name text not null,
  description text not null default '',
  settings jsonb not null default '{}',
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

-- access: what you may do (admin / editor / viewer).
-- roles:  which hats you wear (po, pm, ba, ux, qa, dev) - decides gate ownership.
create table project_members (
  project_id uuid not null references projects(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  access text not null check (access in ('admin','editor','viewer')),
  roles text[] not null default '{}',
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create table invites (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  email text,
  access text not null,
  roles text[] not null default '{}',
  token text not null unique,
  created_by uuid references users(id),
  accepted_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table work_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  number int not null,
  slug text not null,
  title text not null,
  summary text not null default '',
  flow_key text not null,
  tier text not null default 'standard' check (tier in ('lite','standard','risky')),
  stage text not null default 'discover',
  status text not null default 'active' check (status in ('active','done','dropped')),
  parent_id uuid references work_items(id) on delete cascade,
  assignee_id uuid references users(id),
  position double precision not null default 0,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, number)
);

create table work_item_steps (
  work_item_id uuid not null references work_items(id) on delete cascade,
  step_id text not null,
  status text not null default 'todo' check (status in ('todo','active','done','skipped')),
  note text,
  updated_by uuid references users(id),
  updated_at timestamptz not null default now(),
  primary key (work_item_id, step_id)
);

create table artifacts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  work_item_id uuid references work_items(id) on delete cascade,
  kind text not null,
  path text not null,
  title text not null,
  content text not null default '',
  ydoc bytea,
  version int not null default 0,
  meta jsonb not null default '{}',
  updated_by uuid references users(id),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index artifacts_path_uq on artifacts (project_id, coalesce(work_item_id, '00000000-0000-0000-0000-000000000000'::uuid), path);

create table artifact_versions (
  id uuid primary key default gen_random_uuid(),
  artifact_id uuid not null references artifacts(id) on delete cascade,
  version int not null,
  content text not null,
  source text not null default 'human',
  run_id uuid,
  note text,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (artifact_id, version)
);

-- "Nobody signs what they did not read": we record who opened which version.
create table artifact_reads (
  artifact_id uuid not null references artifacts(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  version int not null,
  read_at timestamptz not null default now(),
  primary key (artifact_id, user_id)
);

create table comments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  work_item_id uuid references work_items(id) on delete cascade,
  artifact_id uuid references artifacts(id) on delete cascade,
  user_id uuid references users(id),
  quote text,
  body text not null,
  resolved boolean not null default false,
  created_at timestamptz not null default now()
);

-- The work item thread: humans and the elephant talk here.
create table messages (
  id uuid primary key default gen_random_uuid(),
  work_item_id uuid not null references work_items(id) on delete cascade,
  user_id uuid references users(id),
  agent text,
  run_id uuid,
  body text not null,
  created_at timestamptz not null default now()
);

create table gates (
  id uuid primary key default gen_random_uuid(),
  work_item_id uuid not null references work_items(id) on delete cascade,
  step_id text not null,
  gate_key text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by uuid references users(id),
  decided_at timestamptz,
  note text,
  unique (work_item_id, step_id)
);

create table gate_signoffs (
  id uuid primary key default gen_random_uuid(),
  gate_id uuid not null references gates(id) on delete cascade,
  user_id uuid not null references users(id),
  role text not null,
  decision text not null check (decision in ('approve','reject')),
  comment text,
  evidence jsonb not null default '{}',
  override_reason text,
  created_at timestamptz not null default now(),
  unique (gate_id, user_id, role)
);

-- Skills, agents, flows and prompts. project_id null = built-in (seeded from toolkit/).
create table library_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects(id) on delete cascade,
  type text not null check (type in ('skill','agent','flow','prompt','role')),
  name text not null,
  description text not null default '',
  content text not null,
  meta jsonb not null default '{}',
  updated_by uuid references users(id),
  updated_at timestamptz not null default now()
);
create unique index library_items_uq on library_items (coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid), type, name);

create table ai_providers (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('anthropic','openai','openai_compatible','mock')),
  base_url text,
  models jsonb not null default '{}',   -- { strong, mid, fast }
  api_key_enc text,
  created_at timestamptz not null default now()
);

create table agent_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  work_item_id uuid references work_items(id) on delete cascade,
  step_id text,
  agent text not null,
  skill text,
  mode text,
  provider_id uuid references ai_providers(id) on delete set null,
  provider_label text,
  model text,
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed')),
  context jsonb not null default '{}',    -- manifest of what the agent was allowed to see
  instructions text,
  output text not null default '',
  verdict text,
  artifact_id uuid references artifacts(id) on delete set null,
  error text,
  tokens_in int,
  tokens_out int,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create table integrations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  kind text not null check (kind in ('github','jira','bitbucket')),
  config jsonb not null default '{}',
  secret_enc text,
  created_at timestamptz not null default now(),
  unique (project_id, kind)
);

create table external_links (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  work_item_id uuid references work_items(id) on delete cascade,
  kind text not null,          -- github_issue, github_pr, jira_issue, bitbucket_issue, bitbucket_pr
  external_id text not null,
  url text not null,
  title text,
  state text,
  meta jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  unique (project_id, kind, external_id)
);

create table activity (
  id bigserial primary key,
  project_id uuid references projects(id) on delete cascade,
  work_item_id uuid references work_items(id) on delete cascade,
  actor_user_id uuid references users(id),
  actor_agent text,
  action text not null,
  summary text not null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index activity_project_idx on activity (project_id, id desc);
