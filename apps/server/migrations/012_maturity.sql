-- Ideas grow: a piece of work starts as an idea, may be proven with proofs of concept, and is committed
-- when its bet (G1) is approved. It can be cut at any point; the reason stays on record.
alter table work_items add column maturity text not null default 'committed'
  check (maturity in ('idea', 'proof', 'committed'));
alter table work_items add column cut_reason text;
alter table work_items add column cut_at timestamptz;
alter table work_items add column cut_by uuid references users(id);
