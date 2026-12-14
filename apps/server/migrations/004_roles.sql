-- Roles become project data: each project has its own set, seeded from the preset.
-- Members and invites keep holding role keys (text[]); flows refer to the same keys.
create table project_roles (
  project_id uuid not null references projects(id) on delete cascade,
  key text not null check (key ~ '^[a-z][a-z0-9-]{0,23}$'),
  label text not null,
  name text not null,
  description text not null default '',
  color text not null default 'stone',
  position int not null default 0,
  created_at timestamptz not null default now(),
  primary key (project_id, key)
);

insert into project_roles (project_id, key, label, name, description, color, position)
select p.id, r.key, r.label, r.name, r.description, r.color, r.position
from projects p cross join (values
  ('po', 'PO', 'Product Owner', 'Owns the why and the bet. Signs G1 Bet, G2 Ready and G5 Outcome.', 'amber', 0),
  ('pm', 'PM', 'Project / delivery manager', 'Keeps the flow moving: forecasts, status, risks and dependencies.', 'lime', 1),
  ('ba', 'BA', 'Business Analyst', 'Turns the problem into rules, examples and a spec.', 'teal', 2),
  ('ux', 'UX', 'UX designer', 'Owns the flows and every state a user can see.', 'fuchsia', 3),
  ('qa', 'QA', 'QA', 'Plans risk-based testing and co-signs G2 Ready.', 'violet', 4),
  ('dev', 'Dev', 'Developer', 'Builds and reviews; signs G3 Merge and G4 Release as a peer.', 'sky', 5)
) as r(key, label, name, description, color, position);
