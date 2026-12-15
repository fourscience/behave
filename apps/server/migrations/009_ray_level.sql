-- Rename the hierarchy level "day" to "ray": horizon > arc > ray > slice > spark.
-- "Day" clashed with the sunrise-to-midnight lifecycle that every level lives.
alter table work_items drop constraint if exists work_items_level_check;
update work_items set level = 'ray' where level = 'day';
alter table work_items alter column level set default 'ray';
alter table work_items add constraint work_items_level_check
  check (level in ('horizon', 'arc', 'ray', 'slice', 'spark'));

-- The built-in arc flow now plans rays: its plan doc is rays.md and its step is "rays".
-- Follow it on arcs that run the built-in flow; a project that overrides flow-arc keeps its own names.
update artifacts a set path = 'rays.md', title = 'Rays'
  from work_items w where a.work_item_id = w.id and a.path = 'days.md'
    and w.level = 'arc' and w.flow_key = 'flow-arc'
    and not exists (select 1 from library_items l where l.project_id = w.project_id and l.type = 'flow' and l.name = 'flow-arc');
update work_item_steps st set step_id = 'rays'
  from work_items w where st.work_item_id = w.id and st.step_id = 'days'
    and w.level = 'arc' and w.flow_key = 'flow-arc'
    and not exists (select 1 from library_items l where l.project_id = w.project_id and l.type = 'flow' and l.name = 'flow-arc');
update agent_runs r set step_id = 'rays'
  from work_items w where r.work_item_id = w.id and r.step_id = 'days'
    and w.level = 'arc' and w.flow_key = 'flow-arc'
    and not exists (select 1 from library_items l where l.project_id = w.project_id and l.type = 'flow' and l.name = 'flow-arc');
