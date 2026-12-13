-- Noon is a loop: build -> verify -> (iterate back to build) until a human accepts it.
alter table work_items add column iteration int not null default 1;
-- Items already in the old 'build' stage keep working: their verify/G3 steps now report the 'verify' stage.
