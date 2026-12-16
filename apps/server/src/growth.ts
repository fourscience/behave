// Ideas grow: idea -> proof -> committed, or cut. A horizon (or any item) can start as an ambitious idea,
// gather proofs of concept (spike children), and is committed when its bet is approved. Until then it
// stays in sunrise: nothing past shape. Cutting drops it and everything open under it, and keeps the reason.
import { sql } from './db.ts';
import { STAGES, childLevel, levelIndex, type Level } from './domain.ts';
import { httpError } from './auth.ts';
import { logActivity } from './activity.ts';
import { publish } from './hub.ts';
import { getFlow } from './library.ts';
import { createWorkItem, recompute, type WorkItem } from './workitems.ts';

export const MATURITY = ['idea', 'proof', 'committed'] as const;
export type Maturity = (typeof MATURITY)[number];
/** Gates whose approval is the bet: approving one commits the item. */
export const BET_GATES = ['G1', 'decide'];
const SHAPE = STAGES.indexOf('shape');

/** Throws when an uncommitted item would move past shape. */
export function assertCommitted(w: Pick<WorkItem, 'maturity' | 'level' | 'number'>, stage: string) {
  if (w.maturity !== 'committed' && STAGES.indexOf(stage as never) > SHAPE)
    throw httpError(409, `#${w.number} is still ${w.maturity === 'idea' ? 'an idea' : 'a proof'}: commit it (approve its bet, or grow it to committed) before it goes past shape`);
}

async function betGate(w: WorkItem) {
  const flow = await getFlow(w.project_id, w.flow_key);
  const step = flow.steps.find((s) => s.kind === 'gate' && BET_GATES.includes(s.gate?.key ?? '') && !s.optional);
  if (!step) return null;
  const [g] = await sql`select status from gates where work_item_id = ${w.id} and step_id = ${step.id}`;
  return { step, approved: g?.status === 'approved' };
}

/** Move an item along idea -> proof -> committed. Committing needs the bet gate approved when the flow has one. */
export async function grow(w: WorkItem, to: Maturity, userId: string) {
  if (w.status !== 'active') throw httpError(409, 'Only open work grows');
  if (MATURITY.indexOf(to) < MATURITY.indexOf(w.maturity)) throw httpError(400, `#${w.number} is already ${w.maturity}; ideas grow, they don't shrink. Cut it instead.`);
  if (to === w.maturity) return { maturity: to };
  if (to === 'committed') {
    const bet = await betGate(w);
    if (bet && !bet.approved) throw httpError(409, `Commit by approving ${bet.step.title}: the bet is a human gate`);
  }
  await sql`update work_items set maturity = ${to}, updated_at = now() where id = ${w.id}`;
  await logActivity({ projectId: w.project_id, workItemId: w.id, userId, action: 'work_item.grown', summary: `${w.level} #${w.number} ${w.title} grew from ${w.maturity} to ${to}` });
  if (to === 'committed') await recompute(w.id); // the held steps past shape can start now
  publish({ projectId: w.project_id, type: 'work_item.updated', id: w.id });
  return { maturity: to };
}

/** The bet was approved: the item is committed. */
export async function commitOnBet(w: WorkItem, gateKey: string, userId: string) {
  if (!BET_GATES.includes(gateKey) || w.maturity === 'committed') return;
  await sql`update work_items set maturity = 'committed', updated_at = now() where id = ${w.id}`;
  await logActivity({ projectId: w.project_id, workItemId: w.id, userId, action: 'work_item.grown', summary: `${w.level} #${w.number} ${w.title} is committed: its bet was approved` });
}

/** Start a proof of concept under an idea: a spike one level down (a ray under a horizon or arc). */
export async function startProof(w: WorkItem, input: { title: string; summary?: string }, userId: string) {
  if (w.status !== 'active') throw httpError(409, 'This item is closed');
  if (w.level === 'slice' || w.level === 'spark') throw httpError(400, `A ${w.level} is too small to hold a proof of concept: spike it directly`);
  const level: Level = levelIndex(w.level) < levelIndex('ray') ? 'ray' : childLevel(w.level);
  const child = await createWorkItem({
    projectId: w.project_id, userId, parentId: w.id, level, flowKey: 'flow-spike', tier: 'lite',
    title: input.title.startsWith('Proof:') ? input.title : `Proof: ${input.title}`,
    summary: input.summary ?? `Proof of concept for #${w.number} ${w.title}. Timeboxed; answers one question, then build, drop or reshape.`,
  });
  if (w.maturity === 'idea') await grow(w, 'proof', userId);
  return child;
}

/** Cut: drop the item and everything still open under it, with a reason that stays on the record. */
export async function cut(w: WorkItem, reason: string, userId: string) {
  if (w.status === 'dropped') throw httpError(409, 'Already cut');
  if (w.status === 'done') throw httpError(409, 'It is done: nothing to cut');
  const ids = await sql<{ id: string }[]>`
    with recursive down as (select id from work_items where id = ${w.id}
      union all select c.id from work_items c join down on c.parent_id = down.id)
    update work_items set status = 'dropped', cut_at = now(), cut_by = ${userId},
      cut_reason = case when id = ${w.id} then ${reason} else ${`cut with #${w.number}: ${reason}`} end, updated_at = now()
    where id in (select id from down) and status = 'active' returning id`;
  await logActivity({ projectId: w.project_id, workItemId: w.id, userId, action: 'work_item.cut', summary: `cut ${w.level} #${w.number} ${w.title}${ids.length > 1 ? ` and ${ids.length - 1} open item(s) under it` : ''}: ${reason}` });
  for (const { id } of ids) publish({ projectId: w.project_id, type: 'work_item.updated', id });
  if (w.parent_id) await recompute(w.parent_id);
  return { cut: ids.length };
}

/** Bring a cut item back (only itself; what was cut with it stays cut). */
export async function revive(w: WorkItem, userId: string) {
  if (w.status !== 'dropped') throw httpError(409, 'Only cut work can be revived');
  await sql`update work_items set status = 'active', cut_reason = null, cut_at = null, cut_by = null, updated_at = now() where id = ${w.id}`;
  await logActivity({ projectId: w.project_id, workItemId: w.id, userId, action: 'work_item.revived', summary: `revived ${w.level} #${w.number} ${w.title}` });
  return recompute(w.id);
}
