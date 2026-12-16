// Human gates. The rules come straight from the toolkit:
// - a gate is a decision by someone who holds the owning role,
// - "nobody signs what they did not read" (evidence must be opened at its latest version),
// - "no artifact passes a human gate without a goldfish review",
// - G4-style gates need a peer: not the author of the plan.
// Each rule can be overridden only with a written reason, which is logged.
import { mergeOnApproval } from './runners/jobs.ts';
import { getFlow } from './library.ts';
import { sql } from './db.ts';
import type { FlowStep, Role } from './domain.ts';
import { httpError } from './auth.ts';
import { logActivity } from './activity.ts';
import { resolvePath } from './artifacts.ts';
import { iterate, recompute, type WorkItem } from './workitems.ts';
import { commitOnBet } from './growth.ts';

export type GateCheck = { rule: 'read' | 'review' | 'peer'; ok: boolean; message: string };

export async function gateChecks(w: WorkItem, step: FlowStep, userId: string): Promise<GateCheck[]> {
  const g = step.gate!;
  const checks: GateCheck[] = [];
  for (const raw of g.evidence) {
    const { workItemId, path } = await resolvePath(w.project_id, w, raw);
    const [a] = await sql`select id, version from artifacts where project_id = ${w.project_id} and path = ${path} and work_item_id is not distinct from ${workItemId}`;
    if (!a || a.version === 0) {
      checks.push({ rule: 'read', ok: false, message: `${path} does not exist yet` });
      continue;
    }
    const [r] = await sql`select version from artifact_reads where artifact_id = ${a.id} and user_id = ${userId}`;
    checks.push({ rule: 'read', ok: !!r && r.version >= a.version, message: r && r.version >= a.version ? `read ${path} v${a.version}` : `open and read ${path} (v${a.version}) first` });
  }
  if (g.review) {
    const [run] = await sql`select verdict from agent_runs where work_item_id = ${w.id} and step_id = ${g.review} and status = 'succeeded' order by created_at desc limit 1`;
    checks.push({ rule: 'review', ok: !!run, message: run ? `goldfish review ran (${run.verdict ?? 'no verdict'})` : 'no goldfish review has run for this gate' });
  }
  if (g.peer) {
    const { workItemId, path } = await resolvePath(w.project_id, w, g.evidence[0]);
    const [v] = await sql`
      select av.created_by, av.source from artifact_versions av join artifacts a on a.id = av.artifact_id
      where a.project_id = ${w.project_id} and a.path = ${path} and a.work_item_id is not distinct from ${workItemId}
      order by av.version desc limit 1`;
    const author = v && v.source !== 'agent' ? v.created_by : null;
    const runAuthor = v && v.source === 'agent'
      ? (await sql`select created_by from agent_runs where artifact_id = (select id from artifacts where project_id = ${w.project_id} and path = ${path} and work_item_id is not distinct from ${workItemId}) order by created_at desc limit 1`)[0]?.created_by
      : null;
    const isAuthor = author === userId || runAuthor === userId;
    checks.push({ rule: 'peer', ok: !isAuthor, message: isAuthor ? `you wrote ${path}; a peer must approve` : 'approver is a peer of the author' });
  }
  return checks;
}

export async function signGate(input: {
  w: WorkItem;
  step: FlowStep;
  userId: string;
  userName: string;
  userRoles: Role[];
  role: Role;
  decision: 'approve' | 'reject';
  comment?: string;
  overrideReason?: string;
}) {
  const { w, step } = input;
  const g = step.gate;
  if (!g) throw httpError(400, 'Not a gate');
  const allowed = [...g.signers, ...(g.optionalSigners ?? [])];
  if (!allowed.includes(input.role)) throw httpError(400, `${input.role.toUpperCase()} does not sign ${step.title}`);
  if (!input.userRoles.includes(input.role)) throw httpError(403, `You do not hold the ${input.role.toUpperCase()} role in this project`);
  const [gate] = await sql`select * from gates where work_item_id = ${w.id} and step_id = ${step.id}`;
  if (!gate) throw httpError(404, 'Gate not found');

  const checks = await gateChecks(w, step, input.userId);
  const failing = checks.filter((c) => !c.ok);
  if (input.decision === 'approve' && failing.length && !input.overrideReason?.trim())
    throw Object.assign(httpError(412, failing.map((c) => c.message).join('; ')), { checks });

  await sql`
    insert into gate_signoffs (gate_id, user_id, role, decision, comment, evidence, override_reason)
    values (${gate.id}, ${input.userId}, ${input.role}, ${input.decision}, ${input.comment ?? null}, ${sql.json(checks as never)},
            ${failing.length ? input.overrideReason ?? null : null})
    on conflict (gate_id, user_id, role) do update set decision = excluded.decision, comment = excluded.comment,
      evidence = excluded.evidence, override_reason = excluded.override_reason, created_at = now()`;

  const signoffs = await sql`select role, decision from gate_signoffs where gate_id = ${gate.id}`;
  let status: 'pending' | 'approved' | 'rejected' = 'pending';
  if (signoffs.some((s) => s.decision === 'reject')) status = 'rejected';
  else if (g.signers.every((r) => signoffs.some((s) => s.role === r && s.decision === 'approve'))) status = 'approved';

  await sql`update gates set status = ${status}, decided_at = ${status === 'pending' ? null : sql`now()`}, decided_by = ${status === 'pending' ? null : input.userId} where id = ${gate.id}`;
  await sql`update work_item_steps set status = ${status === 'approved' ? 'done' : 'active'}, updated_at = now() where work_item_id = ${w.id} and step_id = ${step.id}`;
  await logActivity({
    projectId: w.project_id, workItemId: w.id, userId: input.userId, action: `gate.${input.decision}`,
    summary: `${input.decision === 'approve' ? 'approved' : 'rejected'} ${step.title} on #${w.number} as ${input.role.toUpperCase()}${failing.length && input.overrideReason ? ' (override: ' + input.overrideReason + ')' : ''}`,
    detail: { checks, comment: input.comment, status },
  });
  if (status === 'approved') await commitOnBet(w, g.key, input.userId);
  await recompute(w.id);
  // A rejection while verifying sends the work back to build: noon is a loop.
  if (status === 'rejected' && step.stage === 'verify') {
    const reason = input.comment?.trim() || `${step.title} rejected.`;
    await iterate(w, await getFlow(w.project_id, w.flow_key), reason, input.userId, `${input.userName} (${input.role.toUpperCase()}) at ${step.title}`);
    return { status: 'iterated' as const, checks };
  }
  // The human gate is the only way code reaches main: G3 approved merges the linked pull request.
  if (status === 'approved' && g.key === 'G3') return { status, checks, merge: await mergeOnApproval(w, input.userName) };
  return { status, checks };
}

export async function gatesForItem(workItemId: string) {
  const gates = await sql`select * from gates where work_item_id = ${workItemId}`;
  const signoffs = await sql`
    select s.*, u.name as user_name from gate_signoffs s join users u on u.id = s.user_id
    where s.gate_id in (select id from gates where work_item_id = ${workItemId}) order by s.created_at`;
  return gates.map((g) => ({ ...g, signoffs: signoffs.filter((s) => s.gate_id === g.id) }));
}
