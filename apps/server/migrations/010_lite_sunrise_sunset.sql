-- The built-in lite flow gained a small sunrise ("why", one line) and sunset ("check", after merge).
-- Work already under way skips the why; finished work skips both, so nothing reopens.
-- Projects that override flow-lite keep their own steps.
insert into work_item_steps (work_item_id, step_id, status, note)
select w.id, 'why', 'skipped', 'step added to the lite flow after this item started'
from work_items w
where w.flow_key = 'flow-lite'
  and not exists (select 1 from library_items l where l.project_id = w.project_id and l.type = 'flow' and l.name = 'flow-lite')
on conflict do nothing;
insert into work_item_steps (work_item_id, step_id, status, note)
select w.id, 'check', 'skipped', 'step added to the lite flow after this item was done'
from work_items w
where w.flow_key = 'flow-lite' and w.status <> 'active'
  and not exists (select 1 from library_items l where l.project_id = w.project_id and l.type = 'flow' and l.name = 'flow-lite')
on conflict do nothing;
