-- Roles get one definition per project: the project_roles row now carries the role card (markdown) and
-- the role's flow rules. Cards used to be library items of type "role"; fold them in and drop those items.
alter table project_roles add column card text not null default '';
alter table project_roles add column rules jsonb not null default '{}';

update project_roles r set card = coalesce(
  (select l.content from library_items l where l.project_id = r.project_id and l.type = 'role' and l.name = r.key),
  (select l.content from library_items l where l.project_id is null and l.type = 'role' and l.name = r.key),
  '');
delete from library_items where type = 'role';
