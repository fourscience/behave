import { sql } from './db.ts';
import { stageOfSteps, type FlowDef, type FlowStep } from './domain.ts';
import { publish } from './hub.ts';
import { getFlow } from './library.ts';
import { getOrCreateArtifact, resolvePath, slugify, writeVersion } from './artifacts.ts';
import { logActivity } from './activity.ts';
import { httpError } from './auth.ts';

export type WorkItem = {
  id: string;
  project_id: string;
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
};

export async function getWorkItem(id: string) {
  const [w] = await sql<WorkItem[]>`select * from work_items where id = ${id}`;
  if (!w) throw httpError(404, 'Work item not found');
  return w;
}

const TEMPLATES: Record<string, (w: { title: string; summary: string }) => string> = {
  'brief.md': (w) => `# ${w.title}\n\n## Idea\n${w.summary || '_What problem, for whom?_'}\n\n## Job\n\n## Success measure\n\n## Appetite\n\n## Decisions\n\n## Open questions\n`,
  'ticket.md': (w) => `# ${w.title}\n\n${w.summary}\n\n## Acceptance examples\n- Given … When … Then …\n\n## Tier\nlite\n`,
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
  initialDocs?: Record<string, string>;
}) {
  const flow = await getFlow(input.projectId, input.flowKey);
  const w = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${input.projectId}))`;
    const [{ n }] = await tx`select coalesce(max(number), 0)::int + 1 as n from work_items where project_id = ${input.projectId}`;
    const [{ pos }] = await tx`select coalesce(max(position), 0) + 1 as pos from work_items where project_id = ${input.projectId}`;
    const [row] = await tx<WorkItem[]>`
      insert into work_items (project_id, number, slug, title, summary, flow_key, tier, stage, parent_id, created_by, position)
      values (${input.projectId}, ${n}, ${slugify(input.title)}, ${input.title}, ${input.summary ?? ''}, ${flow.key},
              ${input.tier ?? flow.tier}, ${flow.steps[0]?.stage ?? 'discover'}, ${input.parentId ?? null}, ${input.userId}, ${pos})
      returning *`;
    for (const [i, step] of flow.steps.entries()) {
      await tx`insert into work_item_steps (work_item_id, step_id, status) values (${row.id}, ${step.id}, ${i === 0 ? 'active' : 'todo'})`;
      if (step.kind === 'gate' && step.gate) await tx`insert into gates (work_item_id, step_id, gate_key) values (${row.id}, ${step.id}, ${step.gate.key})`;
    }
    return row;
  });
  const first = flow.steps[0];
  const docs: Record<string, string> = { ...(input.initialDocs ?? {}) };
  if (first?.artifact && !first.artifact.startsWith('/') && TEMPLATES[first.artifact] && !docs[first.artifact]) docs[first.artifact] = TEMPLATES[first.artifact](w);
  for (const step of flow.steps) if (step.kind === 'doc' && step.artifact && TEMPLATES[step.artifact] && !docs[step.artifact]) docs[step.artifact] = TEMPLATES[step.artifact](w);
  for (const [p, content] of Object.entries(docs)) {
    const a = await getOrCreateArtifact(input.projectId, w.id, p, input.userId);
    await writeVersion(a.id, content, { userId: input.userId, source: 'human', note: 'created' });
  }
  await logActivity({ projectId: input.projectId, workItemId: w.id, userId: input.userId, action: 'work_item.created', summary: `created #${w.number} ${w.title} (${flow.name})` });
  publish({ projectId: input.projectId, type: 'work_item.created', id: w.id });
  return w;
}

export async function stepStatuses(workItemId: string) {
  const rows = await sql<{ step_id: string; status: string }[]>`select step_id, status from work_item_steps where work_item_id = ${workItemId}`;
  return new Map(rows.map((r) => [r.step_id, r.status]));
}

/** Derive the stage from step progress; finish parents when all slices are done. */
export async function recompute(workItemId: string) {
  const w = await getWorkItem(workItemId);
  const flow = await getFlow(w.project_id, w.flow_key);
  const statuses = await stepStatuses(w.id);
  for (const step of flow.steps) {
    if (step.kind !== 'build' || statuses.get(step.id) === 'done') continue;
    const kids = await sql`select status from work_items where parent_id = ${w.id} and status <> 'dropped'`;
    if (kids.length && kids.every((k) => k.status === 'done')) {
      await sql`update work_item_steps set status = 'done', note = 'all slices done', updated_at = now() where work_item_id = ${w.id} and step_id = ${step.id}`;
      statuses.set(step.id, 'done');
    }
  }
  const stage = stageOfSteps(flow, statuses);
  const allDone = flow.steps.every((s) => s.optional || ['done', 'skipped'].includes(statuses.get(s.id) ?? 'todo'));
  const status = w.status === 'dropped' ? 'dropped' : allDone ? 'done' : 'active';
  // Mark the first open required step as active so everyone sees "what's next".
  const next = flow.steps.find((s) => !s.optional && !['done', 'skipped'].includes(statuses.get(s.id) ?? 'todo'));
  if (next && statuses.get(next.id) === 'todo') await sql`update work_item_steps set status = 'active' where work_item_id = ${w.id} and step_id = ${next.id}`;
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
  await sql`
    update work_item_steps set status = ${status}, note = ${note ?? null}, updated_by = ${userId}, updated_at = now()
    where work_item_id = ${w.id} and step_id = ${step.id}`;
  await logActivity({ projectId: w.project_id, workItemId: w.id, userId, action: `step.${status}`, summary: `${status === 'done' ? 'completed' : status} "${step.title}" on #${w.number}` });
  return recompute(w.id);
}

/** Board drag. Moving forward requires every gate on the way to be approved; non-gate steps are skipped or completed. */
export async function moveToStage(w: WorkItem, flow: FlowDef, target: string, userId: string) {
  const order = ['discover', 'shape', 'specify', 'plan', 'build', 'release', 'learn', 'done'];
  const ti = order.indexOf(target);
  if (ti < 0) throw httpError(400, 'Unknown stage');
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

export async function createSlices(w: WorkItem, userId: string) {
  const { workItemId, path } = await resolvePath(w.project_id, w, 'slices.md');
  const [a] = await sql`select content from artifacts where project_id = ${w.project_id} and path = ${path} and work_item_id is not distinct from ${workItemId}`;
  if (!a?.content.trim()) throw httpError(400, 'Write slices.md first (run slice-work)');
  const slices = parseSlices(a.content);
  if (!slices.length) throw httpError(400, 'No slices found: use "## Slice title" headings or a numbered list');
  const existing = new Set((await sql`select title from work_items where parent_id = ${w.id}`).map((r) => r.title));
  const created = [];
  for (const s of slices) {
    if (existing.has(s.title)) continue;
    const ticket = `# ${s.title}\n\nSlice of #${w.number} ${w.title}. Spec: work/${w.number}-${w.slug}/spec.md\n\n${s.body || '## Acceptance examples\n- Given … When … Then …'}\n`;
    created.push(await createWorkItem({ projectId: w.project_id, userId, title: s.title, flowKey: 'flow-lite', parentId: w.id, initialDocs: { 'ticket.md': ticket } }));
  }
  return created;
}
