-- Hierarchy: horizon > arc > day > slice > spark.
-- Horizons and arcs roll up from their children; sparks are checkboxes; days and slices run flows.
alter table work_items add column level text not null default 'day'
  check (level in ('horizon', 'arc', 'day', 'slice', 'spark'));
update work_items set level = 'slice' where parent_id is not null;
create index if not exists work_items_parent on work_items (parent_id);
