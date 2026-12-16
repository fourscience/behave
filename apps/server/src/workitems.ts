import { sql } from './db.ts';
import { STAGES, childLevel, hasFlow, levelDef, levelIndex, stageOfSteps, type FlowDef, type FlowStep, type Level } from './domain.ts';
import { publish } from './hub.ts';
import { getFlow } from './library.ts';
import { getOrCreateArtifact, resolvePath, slugify, writeVersion } from './artifacts.ts';
import { logActivity } from './activity.ts';
import { httpError } from './auth.ts';
import { assertCommitted } from './growth.ts';

export type WorkItem = {
  id: string;
  project_id: string;
  areas: string[];
  number: number;
  slug: string;
  title: string;
  summary: string;
  flow_key: string;
  tier: 'lite' | 'standard' | 'risky';
  stage: string;
  status: 'active' | 'done' | 'dropped';
  parent_id: string | null;
  assignee_id: string | null;
  level: Level;
  iteration: number;
  maturity: 'idea' | 'proof' | 'committed';
  cut_reason: string | null;
  found_in: string | null;
  fixed_in: string | null;
  shipped_in: string | null;
};

export async function getWorkItem(id: string) {
  const [w] = await sql<WorkItem[]>`select * from work_items where id = ${id}`;
  if (!w) throw httpError(404, 'Work item not found');
  return w;
}

const LEVEL_TEMPLATES: Partial<Record<Level, (w: { title: string; summary: string }) => string>> = {
  horizon: (w) => `# Horizon: ${w.title}\n\n${w.summary}\n\n## The demand\n_Who is asking, and what hurts today?_\n\n## Outcome we want\n_A change in the world we can observe._\n\n## Signals\n_How we will know (leading and lagging)._\n\n## Not now\n`,
  arc: (w) => `# Arc: ${w.title}\n\n${w.summary}\n\n## Goal\n_What this arc moves toward its horizon._\n\n## Rays\n_The shippable changes, roughly in order._\n\n## Done when\n\n## Risks\n`,
};

const TEMPLATES: Record<string, (w: { title: string; summary: string }) => string> = {
  'brief.md': (w) => `# ${w.title}\n\n## Idea\n${w.summary || '_What problem, for whom?_'}\n\n## Job\n\n## Success measure\n\n## Appetite\n\n## Decisions\n\n## Open questions\n`,
  'ticket.md': (w) => `# ${w.title}\n\n${w.summary}\n\n## Why\n_One line: what this is for, and for whom._\n\n## Acceptance examples\n- Given … When … Then …\n\n## Tier\nlite\n\n## Checked in use\n_After merge: one line on what you saw it do._\n`,
  'report.md': (w) => `# Bug: ${w.title}\n\n${w.summary}\n\n## What happened\n\n## What was expected\n\n## Where (version, environment, link)\n\n## How often\n\n## Severity\nlow / medium / high (users hurt, data wrong, money or security)\n`,
  'release-log.md': () => `# Release log\n\n| Stage | Started | Signals | Abort threshold | Result | QA session |\n|---|---|---|---|---|---|\n| Dark launch | | | | | |\n| 1% | | | | | |\n| 10% | | | | | |\n| 50% | | | | | |\n| 100% | | | | | |\n`,
};

export async function createWorkItem(input: {
  projectId: string;
  userId: string;
  title: string;
  summary?: string;
  flowKey: string;
  tier?: 'lite' | 'standard' | 'risky';
  parentId?: string | null;
  level?: Level;
  initialDocs?: Record<string, string>;
  maturity?: 'idea' | 'proof' | 'committed';
}) {
  const parent = input.parentId ? await getWorkItem(input.parentId) : null;
  if (parent && parent.project_id !== input.projectId) throw httpError(400, 'The parent belongs to another project');
  const level: Level = input.level ?? (parent ? childLevel(parent.level) : 'ray');
  if (parent && levelIndex(level) <= levelIndex(parent.level)) throw httpError(400, `A ${level} cannot sit under a ${parent.level}`);
  if (parent?.level === 'spark') throw httpError(400, 'Sparks have no children');
  // Sparks never run a flow; horizons and arcs may roll up instead; rays and slices always run one.
  const flowKey = !hasFlow(level) ? 'none' : input.flowKey === 'none' && (level === 'ray' || level === 'slice') ? 'flow-lite' : input.flowKey || levelDef(level).defaultFlow;
  const flow = await getFlow(input.projectId, flowKey);
  if (level !== 'spark' && (input.maturity ?? 'committed') !== 'committed' && STAGES.indexOf(flow.steps[0]?.stage ?? 'discover') > STAGES.indexOf('shape'))
    throw httpError(400, `The ${flow.name} flow starts past shape, so it can't hold an idea: start it as committed, or use a flow that starts in sunrise`);
  const w = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${input.projectId}))`;
    const [{ n }] = await tx`select coalesce(max(number), 0)::int + 1 as n from work_items where project_id = ${input.projectId}`;
    const [{ pos }] = await tx`select coalesce(max(position), 0) + 1 as pos from work_items where project_id = ${input.projectId}`;
    const [row] = await tx<WorkItem[]>`
      insert into work_items (project_id, number, slug, title, summary, flow_key, tier, stage, parent_id, created_by, position, level, maturity)
      values (${input.projectId}, ${n}, ${slugify(input.title)}, ${input.title}, ${input.summary ?? ''}, ${flow.key},
              ${input.tier ?? flow.tier}, ${level === 'spark' ? 'build' : flow.steps[0]?.stage ?? 'discover'}, ${input.parentId ?? null}, ${input.userId}, ${pos}, ${level},
              ${level === 'spark' ? 'committed' : input.maturity ?? 'committed'})
      returning *`;
    for (const [i, step] of flow.steps.entries()) {
      await tx`insert into work_item_steps (work_item_id, step_id, status) values (${row.id}, ${step.id}, ${i === 0 ? 'active' : 'todo'})`;
      if (step.kind === 'gate' && step.gate) await tx`insert into gates (work_item_id, step_id, gate_key) values (${row.id}, ${step.id}, ${step.gate.key})`;
    }
    return row;
  });
  const first = flow.steps[0];
  const docs: Record<string, string> = { ...(input.initialDocs ?? {}) };
  if (LEVEL_TEMPLATES[level] && !Object.keys(docs).length) docs[`${level}.md`] = LEVEL_TEMPLATES[level]!(w);
  if (first?.artifact && !first.artifact.startsWith('/') && TEMPLATES[first.artifact] && !docs[first.artifact]) docs[first.artifact] = TEMPLATES[first.artifact](w);
  for (const step of flow.steps) if (step.kind === 'doc' && step.artifact && TEMPLATES[step.artifact] && !docs[step.artifact]) docs[step.artifact] = TEMPLATES[step.artifact](w);
  for (const [p, content] of Object.entries(docs)) {
    const a = await getOrCreateArtifact(input.projectId, w.id, p, input.userId);
    await writeVersion(a.id, content, { userId: input.userId, source: 'human', note: 'created' });
  }
  await logActivity({ projectId: input.projectId, workItemId: w.id, userId: input.userId, action: 'work_item.created', summary: `created #${w.number} ${w.title} (${flow.name})` });
  publish({ projectId: input.projectId, type: 'work_item.created', id: w.id });
  if (parent) await recompute(parent.id);
  return w;
}

export async function stepStatuses(workItemId: string) {
  const rows = await sql<{ step_id: string; status: string }[]>`select step_id, status from work_item_steps where work_item_id = ${workItemId}`;
  return new Map(rows.map((r) => [r.step_id, r.status]));
}

/**
 * Flows can gain steps after an item was created (a new built-in, a project customization, a role's rules): add their rows.
 * A step in a stage the item has already left is skipped, so new rules never pull work backwards.
 */
async function ensureSteps(w: WorkItem, flow: FlowDef) {
  const here = STAGES.indexOf(w.stage as never);
  for (const step of flow.steps) {
    const passed = w.status !== 'active' || STAGES.indexOf(step.stage) < here;
    const status = passed && step.kind !== 'gate' ? 'skipped' : 'todo';
    await sql`insert into work_item_steps (work_item_id, step_id, status, note)
      values (${w.id}, ${step.id}, ${status}, ${status === 'skipped' ? 'added to the flow after this item passed its stage' : null}) on conflict do nothing`;
    if (step.kind === 'gate' && step.gate) {
      const [g] = await sql`select 1 from gates where work_item_id = ${w.id} and step_id = ${step.id}`;
      if (!g) await sql`insert into gates (work_item_id, step_id, gate_key) values (${w.id}, ${step.id}, ${step.gate.key})`;
    }
  }
}

/**
 * Bottom-up rollup for items without a flow. Horizons and arcs are as far along as their least
 * advanced open child, and done when every child is. A spark is a checkbox: build until ticked.
 */
const SHAPE_INDEX = STAGES.indexOf('shape');

async function rollup(w: WorkItem) {
  let stage = w.stage;
  let status = w.status;
  if (w.level === 'spark') {
    stage = w.status === 'done' ? 'done' : 'build';
  } else {
    const kids = await sql<{ stage: string; status: string }[]>`select stage, status from work_items where parent_id = ${w.id} and status <> 'dropped'`;
    const open = kids.filter((k) => k.status !== 'done');
    if (w.status !== 'dropped') status = kids.length && !open.length ? 'done' : 'active';
    stage = !kids.length ? 'discover' : open.length ? STAGES[Math.min(...open.map((k) => STAGES.indexOf(k.stage as never)))] : 'done';
    // An idea that rolls up waits at shape however far its proofs got, and isn't done until it's committed.
    if (w.maturity !== 'committed' && STAGES.indexOf(stage as never) > SHAPE_INDEX) {
      stage = 'shape';
      if (w.status !== 'dropped') status = 'active';
    }
  }
  if (stage !== w.stage || status !== w.status) {
    await sql`update work_items set stage = ${stage}, status = ${status}, updated_at = now() where id = ${w.id}`;
    if (status === 'done' && w.status !== 'done') await logActivity({ projectId: w.project_id, workItemId: w.id, action: 'work_item.done', summary: `${w.level} #${w.number} ${w.title} is done` });
  }
  publish({ projectId: w.project_id, type: 'work_item.updated', id: w.id });
  if (w.parent_id) await recompute(w.parent_id);
  return { stage, status };
}

/** The chain of parents, top first: the "why" of a piece of work. */
export async function ancestors(w: { parent_id: string | null }) {
  return sql<{ id: string; number: number; title: string; summary: string; level: Level; stage: string; status: string }[]>`
    with recursive up as (
      select id, number, title, summary, level, stage, status, parent_id, 1 as depth from work_items where id = ${w.parent_id}
      union all
      select p.id, p.number, p.title, p.summary, p.level, p.stage, p.status, p.parent_id, up.depth + 1 from work_items p join up on p.id = up.parent_id
    ) select id, number, title, summary, level, stage, status from up order by depth desc`;
}

/** Move an item under another parent (or to the top). Levels must go down, and no cycles. */
export async function reparent(w: WorkItem, parentId: string | null, userId: string) {
  if (parentId === w.parent_id) return;
  if (parentId) {
    const p = await getWorkItem(parentId);
    if (p.project_id !== w.project_id) throw httpError(400, 'The parent belongs to another project');
    if (levelIndex(p.level) >= levelIndex(w.level)) throw httpError(400, `A ${w.level} cannot sit under a ${p.level}`);
    if ((await ancestors(p)).some((a) => a.id === w.id) || p.id === w.id) throw httpError(400, 'That would put the item inside itself');
  }
  const old = w.parent_id;
  await sql`update work_items set parent_id = ${parentId}, updated_at = now() where id = ${w.id}`;
  await logActivity({ projectId: w.project_id, workItemId: w.id, userId, action: 'work_item.moved', summary: `moved ${w.level} #${w.number} ${parentId ? 'under a new parent' : 'to the top level'}` });
  if (old) await recompute(old);
  if (parentId) await recompute(parentId);
}

/** Where an uncommitted item waits: the last sunrise stage its flow has (its current stage if the flow has none). */
function heldStage(flow: FlowDef, current: string) {
  const early = flow.steps.map((s) => s.stage).filter((st) => STAGES.indexOf(st) <= SHAPE_INDEX);
  return early.length ? early.reduce((a, b) => (STAGES.indexOf(b) > STAGES.indexOf(a) ? b : a)) : current;
}

/** Derive the stage from step progress; finish parents when all slices are done. */
export async function recompute(workItemId: string) {
  const w = await getWorkItem(workItemId);
  if (w.flow_key === 'none') return rollup(w);
  const flow = await getFlow(w.project_id, w.flow_key);
  await ensureSteps(w, flow);
  const statuses = await stepStatuses(w.id);
  const held = w.maturity !== 'committed';
  for (const step of flow.steps) {
    if (held || step.kind !== 'build' || statuses.get(step.id) === 'done') continue;
    const kids = await sql`select status from work_items where parent_id = ${w.id} and status <> 'dropped' and level <> 'spark'`;
    if (kids.length && kids.every((k) => k.status === 'done')) {
      await sql`update work_item_steps set status = 'done', note = 'everything under it is done', updated_at = now() where work_item_id = ${w.id} and step_id = ${step.id}`;
      statuses.set(step.id, 'done');
    }
  }
  // An idea or proof waits in sunrise: its stage stops at shape and nothing past it becomes active.
  const derived = stageOfSteps(flow, statuses);
  const stage = held && STAGES.indexOf(derived as never) > SHAPE_INDEX ? heldStage(flow, w.stage) : derived;
  const allDone = flow.steps.every((s) => s.optional || ['done', 'skipped'].includes(statuses.get(s.id) ?? 'todo'));
  const status = w.status === 'dropped' ? 'dropped' : allDone ? 'done' : 'active';
  // Mark the first open required step as active so everyone sees "what's next".
  const next = flow.steps.find((s) => !s.optional && !['done', 'skipped'].includes(statuses.get(s.id) ?? 'todo'));
  if (next && statuses.get(next.id) === 'todo' && !(held && STAGES.indexOf(next.stage) > SHAPE_INDEX)) await sql`update work_item_steps set status = 'active' where work_item_id = ${w.id} and step_id = ${next.id}`;
  if (stage !== w.stage || status !== w.status) {
    await sql`update work_items set stage = ${stage}, status = ${status}, updated_at = now() where id = ${w.id}`;
    if (status === 'done' && w.status !== 'done') await logActivity({ projectId: w.project_id, workItemId: w.id, action: 'work_item.done', summary: `#${w.number} ${w.title} is done` });
  }
  publish({ projectId: w.project_id, type: 'work_item.updated', id: w.id });
  if (w.parent_id) await recompute(w.parent_id);
  return { stage, status };
}

export async function setStepStatus(w: WorkItem, step: FlowStep, status: 'todo' | 'active' | 'done' | 'skipped', userId: string, note?: string) {
  if (step.kind === 'gate' && (status === 'done' || status === 'skipped') && !(status === 'skipped' && step.optional))
    throw httpError(400, `${step.title} is a human gate: decide it with sign-offs, not by marking it done`);
  if (status === 'skipped' && !step.optional) throw httpError(400, `${step.title} is required in this flow and cannot be skipped`);
  if (status === 'done' || status === 'active') assertCommitted(w, step.stage);
  await sql`
    update work_item_steps set status = ${status}, note = ${note ?? null}, updated_by = ${userId}, updated_at = now()
    where work_item_id = ${w.id} and step_id = ${step.id}`;
  await logActivity({ projectId: w.project_id, workItemId: w.id, userId, action: `step.${status}`, summary: `${status === 'done' ? 'completed' : status} "${step.title}" on #${w.number}` });
  return recompute(w.id);
}

/** Board drag. Moving forward requires every gate on the way to be approved; non-gate steps are skipped or completed. */
export async function moveToStage(w: WorkItem, flow: FlowDef, target: string, userId: string) {
  if (w.flow_key === 'none') throw httpError(400, `This ${w.level} has no flow: it moves with its children`);
  const order: readonly string[] = STAGES;
  const ti = order.indexOf(target);
  // Dragging back from verify into build is an iteration: reopen the noon loop with a reason.
  if (target === 'build' && w.stage === 'verify') return iterate(w, flow, 'Moved back to build on the board.', userId);
  if (ti < 0) throw httpError(400, 'Unknown stage');
  assertCommitted(w, target);
  if (!flow.steps.some((s) => order.indexOf(s.stage) >= ti) && target !== 'done') throw httpError(400, `The ${flow.name} flow has no ${target} stage`);
  const statuses = await stepStatuses(w.id);
  const gates = await sql`select step_id, status from gates where work_item_id = ${w.id}`;
  const gateStatus = new Map(gates.map((g) => [g.step_id, g.status]));
  const before = flow.steps.filter((s) => order.indexOf(s.stage) < ti);
  const blocking = before.filter((s) => s.kind === 'gate' && !s.optional && gateStatus.get(s.id) !== 'approved');
  if (blocking.length) throw httpError(409, `Blocked by ${blocking.map((s) => s.title).join(', ')}: a human gate must be approved first`);
  for (const s of before) {
    const st = statuses.get(s.id) ?? 'todo';
    if (st === 'done' || st === 'skipped' || s.kind === 'gate') continue;
    const next = s.optional ? 'skipped' : 'done';
    await sql`update work_item_steps set status = ${next}, note = 'moved on the board', updated_by = ${userId}, updated_at = now() where work_item_id = ${w.id} and step_id = ${s.id}`;
  }
  // Moving back reopens the steps from the target stage on (gate decisions stay recorded).
  for (const s of flow.steps.filter((s) => order.indexOf(s.stage) >= ti && s.kind !== 'gate')) {
    if (order.indexOf(w.stage) > ti && ['done', 'skipped'].includes(statuses.get(s.id) ?? '')) {
      await sql`update work_item_steps set status = 'todo', updated_at = now() where work_item_id = ${w.id} and step_id = ${s.id}`;
    }
  }
  await logActivity({ projectId: w.project_id, workItemId: w.id, userId, action: 'work_item.moved', summary: `moved #${w.number} to ${target}` });
  return recompute(w.id);
}

/** Parse slices.md into child lite work items. Slices are "## " or "### " headings, or numbered list items. */
export function parseSlices(md: string) {
  const out: { title: string; body: string }[] = [];
  const lines = md.split('\n');
  let cur: { title: string; body: string[] } | null = null;
  const flush = () => cur && out.push({ title: cur.title, body: cur.body.join('\n').trim() });
  for (const line of lines) {
    const h = line.match(/^#{2,3}\s+(?:Slice\s*\d+[:.)-]?\s*)?(.+)$/i);
    if (h && !/^(slices?|summary|notes?|dependencies|order|open questions)$/i.test(h[1].trim())) {
      flush();
      cur = { title: h[1].trim(), body: [] };
    } else if (cur) cur.body.push(line);
  }
  flush();
  if (out.length) return out;
  for (const line of lines) {
    const m = line.match(/^\s*\d+[.)]\s+(?:\*\*)?(.+?)(?:\*\*)?\s*(?:[-:—]\s*(.*))?$/);
    if (m) out.push({ title: m[1].trim(), body: m[2] ?? '' });
  }
  return out;
}

/** Turn the plan doc (arcs.md, rays.md or slices.md) into child items one level down. */
export async function createSlices(w: WorkItem, userId: string) {
  const doc = levelDef(w.level).plan;
  if (!doc) throw httpError(400, `A ${w.level} has no plan doc to create children from`);
  const level = childLevel(w.level);
  const { workItemId, path } = await resolvePath(w.project_id, w, doc);
  const [a] = await sql`select content from artifacts where project_id = ${w.project_id} and path = ${path} and work_item_id is not distinct from ${workItemId}`;
  if (!a?.content.trim()) throw httpError(400, `Write ${doc} first (run slice-work)`);
  const slices = parseSlices(a.content);
  if (!slices.length) throw httpError(400, `No ${level}s found in ${doc}: use "## Title" headings or a numbered list`);
  const existing = new Set((await sql`select title from work_items where parent_id = ${w.id}`).map((r) => r.title));
  const from = `${w.level[0].toUpperCase()}${w.level.slice(1)} #${w.number} ${w.title} (work/${w.number}-${w.slug}/)`;
  const created = [];
  for (const s of slices) {
    if (existing.has(s.title)) continue;
    const initialDocs: Record<string, string> =
      level === 'slice' ? { 'ticket.md': `# ${s.title}\n\nSlice of #${w.number} ${w.title}. Spec: work/${w.number}-${w.slug}/spec.md\n\n## Why\nPart of #${w.number} ${w.title}${w.summary ? `: ${w.summary}` : ''}\n\n${s.body || '## Acceptance examples\n- Given … When … Then …'}\n\n## Checked in use\n_After merge: one line on what you saw it do._\n` }
      : level === 'ray' ? { 'brief.md': `# ${s.title}\n\nPart of ${from}.\n\n## Idea\n${s.body || '_What problem, for whom?_'}\n\n## Job\n\n## Success measure\n\n## Appetite\n\n## Decisions\n\n## Open questions\n` }
      : { [`${level}.md`]: `# ${level === 'arc' ? 'Arc' : 'Horizon'}: ${s.title}\n\nPart of ${from}.\n\n${s.body}\n\n## Goal\n\n## Rays\n\n## Done when\n\n## Risks\n` };
    created.push(await createWorkItem({ projectId: w.project_id, userId, title: s.title, flowKey: levelDef(level).defaultFlow, level, parentId: w.id, initialDocs }));
  }
  return created;
}

/**
 * Iterate: verification found a problem, so noon starts again. Build and verify steps reopen,
 * verify-stage gates go back to pending, the iteration count goes up, and the reason is appended
 * to iterations.md, which the builder reads. When the build step is fed by slices, a fix slice is added.
 */
export async function iterate(w: WorkItem, flow: FlowDef, reason: string, userId: string, by?: string) {
  if (w.flow_key === 'none') throw httpError(400, `This ${w.level} has no flow to iterate`);
  const noon = flow.steps.filter((s) => s.stage === 'build' || s.stage === 'verify');
  if (!noon.some((s) => s.stage === 'build')) throw httpError(400, `The ${flow.name} flow has no build stage to iterate on`);
  if (w.status === 'done' || w.status === 'dropped') throw httpError(409, 'This work item is closed');
  if (STAGES.indexOf(w.stage as never) < STAGES.indexOf('build')) throw httpError(409, 'Nothing has been built yet: iterate once the work reaches build or verify');
  const [{ iteration }] = await sql<{ iteration: number }[]>`update work_items set iteration = iteration + 1, updated_at = now() where id = ${w.id} returning iteration`;
  for (const s of noon) {
    if (s.kind === 'gate') {
      await sql`delete from gate_signoffs where gate_id in (select id from gates where work_item_id = ${w.id} and step_id = ${s.id})`;
      await sql`update gates set status = 'pending', decided_at = null, decided_by = null where work_item_id = ${w.id} and step_id = ${s.id}`;
    }
    await sql`update work_item_steps set status = 'todo', note = ${`iteration ${iteration}`}, updated_by = ${userId}, updated_at = now() where work_item_id = ${w.id} and step_id = ${s.id}`;
  }
  const [review] = await sql`select path, version from artifacts where work_item_id = ${w.id} and path = 'review/verify.md'`;
  const log = await getOrCreateArtifact(w.project_id, w.id, 'iterations.md', userId, '# Iterations\n\nWhy noon went around again. The builder reads this file.\n');
  const [cur] = await sql`select content from artifacts where id = ${log.id}`;
  const entry = [
    `## Iteration ${iteration} (${new Date().toISOString().slice(0, 10)})${by ? ` — sent back by ${by}` : ''}`,
    reason.trim(),
    review ? `\nEvidence: \`review/verify.md\` v${review.version}` : '',
  ].join('\n');
  await writeVersion(log.id, `${cur.content.trimEnd()}\n\n${entry}\n`, { userId, source: 'human', note: `iteration ${iteration}` });

  const kids = await sql`select 1 from work_items where parent_id = ${w.id} and status <> 'dropped' and level = 'slice' limit 1`;
  if (kids.length) {
    const title = `Iteration ${iteration}: ${reason.trim().split('\n')[0].slice(0, 80)}`;
    await createWorkItem({
      projectId: w.project_id, userId, title, flowKey: 'flow-lite', tier: 'lite', level: 'slice', parentId: w.id,
      initialDocs: { 'ticket.md': `# Ticket: ${title}\n\nParent: #${w.number} ${w.title}\n\n## Why\n${reason.trim()}\n\n## Acceptance\n- Given ...\n- When ...\n- Then ...\n` },
    });
  }
  await logActivity({ projectId: w.project_id, workItemId: w.id, userId, action: 'work_item.iterated', summary: `sent #${w.number} back to build (iteration ${iteration}): ${reason.trim().slice(0, 120)}` });
  return recompute(w.id);
}
