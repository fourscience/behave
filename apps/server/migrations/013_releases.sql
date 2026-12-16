-- Releases: a version of the product, its notes, and the work that went into it.
-- A work item can be found in a release (a bug seen there), fixed in one (the release it is planned to go out in)
-- and shipped in one (set when that release ships with the work done). Notes are the project doc releases/<version>.md.
create table releases (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  version text not null,
  name text not null default '',
  status text not null default 'planned' check (status in ('planned', 'released')),
  target_date date,
  released_at timestamptz,
  released_by uuid references users(id),
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (project_id, version)
);
alter table work_items add column found_in uuid references releases(id) on delete set null;
alter table work_items add column fixed_in uuid references releases(id) on delete set null;
alter table work_items add column shipped_in uuid references releases(id) on delete set null;
