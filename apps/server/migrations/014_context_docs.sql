-- Context docs: project-level docs under context/ that define and shape the project (project.md, house rules,
-- architecture, coding guidelines…). Every agent and harness reads them; only their editor roles change them.
-- This table holds the project's own ones; roles add theirs through the `context` rule on their card.
create table context_docs (
  project_id uuid not null references projects(id) on delete cascade,
  path text not null check (path ~ '^context/[A-Za-z0-9][A-Za-z0-9_/-]*\.md$'),
  title text not null default '',
  purpose text not null default '',
  editors text[] not null default '{}',
  include text not null default 'always' check (include in ('always', 'index')),
  position int not null default 0,
  primary key (project_id, path)
);

insert into context_docs (project_id, path, title, purpose, editors, position)
select id, 'context/project.md', 'Project', 'What we build, for whom, and where it stands. Grows with the project.', '{po,pm}', 0 from projects;
insert into context_docs (project_id, path, title, purpose, editors, position)
select id, 'context/house-rules.md', 'House rules', 'Rules every person, agent and harness follows here.', '{po,dev}', 1 from projects;
