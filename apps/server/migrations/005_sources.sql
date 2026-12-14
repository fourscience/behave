-- Sources: a project connects any number of repositories, trackers and wikis
-- (three repos, two Jira projects, a Confluence space...). Each has a name and purposes:
--   context: agents read it;  work: code or tickets change there;  tracker: work items are pushed there.
alter table integrations drop constraint integrations_project_id_kind_key;
alter table integrations drop constraint integrations_kind_check;
alter table integrations add constraint integrations_kind_check check (kind in ('github', 'jira', 'bitbucket', 'confluence'));
alter table integrations add column name text;
update integrations set name = kind;
alter table integrations alter column name set not null;
alter table integrations add constraint integrations_name_check check (name ~ '^[a-z0-9][a-z0-9-]{0,39}$');
alter table integrations add constraint integrations_name_uq unique (project_id, name);
alter table integrations add column purposes text[] not null default '{context}';
alter table integrations add column notes text not null default '';
update integrations set purposes = case kind when 'jira' then '{context,tracker}'::text[] else '{context,work}'::text[] end;

-- Links know their source. References (a Confluence page, a repo file, a Jira issue) keep a
-- snapshot of their content so agents can read them; they may be attached to many items.
alter table external_links add column source_id uuid references integrations(id) on delete set null;
alter table external_links add column in_context boolean not null default false;
alter table external_links add column content text;
alter table external_links add column fetched_at timestamptz;
alter table external_links add column artifact_path text;
update external_links l set source_id = i.id from integrations i where i.project_id = l.project_id and i.kind = split_part(l.kind, '_', 1);
alter table external_links drop constraint external_links_project_id_kind_external_id_key;
create unique index external_links_work_uq on external_links (project_id, coalesce(source_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, external_id)
  where kind in ('github_pr', 'github_issue', 'bitbucket_pr', 'bitbucket_issue');
create unique index external_links_ref_uq on external_links (project_id, coalesce(work_item_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(source_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, external_id)
  where kind not in ('github_pr', 'github_issue', 'bitbucket_pr', 'bitbucket_issue');

-- Where the work of an item happens: names of work sources (backend, frontend, mobile).
-- Empty means "inherit from the parent" (and at the top: every work source).
alter table work_items add column areas text[] not null default '{}';
