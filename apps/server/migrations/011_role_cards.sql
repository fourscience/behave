-- Roles get one definition per project: the project_roles row now carries the role card (markdown) and
-- the role's flow rules. Cards used to be library items of type "role"; fold them in and drop those items.
alter table project_roles add column card text not null default '';
alter table project_roles add column rules jsonb not null default '{}';

update project_roles r set card = coalesce(
  (select l.content from library_items l where l.project_id = r.project_id and l.type = 'role' and l.name = r.key),
  (select l.content from library_items l where l.project_id is null and l.type = 'role' and l.name = r.key),
  '');
-- Drop the built-in role items and the project ones that were folded into a role. A project's own role item
-- with no matching role is kept, so nothing written by hand is lost. Built-in rules are filled in at startup
-- (backfillBuiltinRoles), since they live in the toolkit's card files.
delete from library_items l where l.type = 'role' and (l.project_id is null or exists (
  select 1 from project_roles r where r.project_id = l.project_id and r.key = l.name));
