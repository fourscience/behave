-- GitHub App (ADR 0003), slice 1: the instance's app settings and the single-use states for the redirects.

-- Instance-wide secrets. key = 'github_app' holds the app (value_enc is encrypted; meta holds only what is safe to show).
create table instance_secrets (
  key text primary key,
  value_enc text not null,
  meta jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

-- A state sent to GitHub and checked when it comes back. Only the hash is stored.
create table oauth_states (
  id uuid primary key default gen_random_uuid(),
  hash text not null unique,
  user_id uuid not null references users(id) on delete cascade,
  project_id uuid references projects(id) on delete cascade,
  step text not null check (step in ('manifest', 'oauth', 'install')),
  expires_at timestamptz not null,
  used_at timestamptz
);
