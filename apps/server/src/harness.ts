// What a coding harness (Claude Code, Copilot, Codex, Cursor, a script, CI) can do with Helion, in one place.
// Two transports serve it with the same rules and the same token (Profile > API tokens):
//   - MCP at /mcp (src/mcp.ts), for harnesses that speak MCP,
//   - REST at /api/v1 (src/routes/harness.ts) and the `helion` CLI on top of it, for teams where MCP is not allowed.
// Every call acts as the token's user, with their project permissions. Gates and reviews stay with humans.
import { openFeedback, formatFeedback, FEEDBACK_RULES } from './feedback.ts';
import { sql } from './db.ts';
import { httpError, membership, type User } from './auth.ts';
import { getOrCreateArtifact, resolvePath, writeVersion } from './artifacts.ts';
import { getFlow, getLibraryItem, skillBody } from './library.ts';
import { logActivity } from './activity.ts';
import { publish } from './hub.ts';
import { ancestors, stepStatuses, type WorkItem } from './workitems.ts';
import { referencesFor, sourcesBrief } from './sources.ts';
import { describeSource, fetchReference, getSource, listSources, searchSource } from './integrations/index.ts';
import { parseReleaseRef, releaseDetail } from './releases.ts';
import { assertCanWriteDoc, contextDocs, docAtFullPath, extractLinks, followLinks, resolveLink, roleNames } from './context.ts';

export async function itemByRef(user: User, ref: string) {
  const m = ref.trim().match(/^([A-Za-z][A-Za-z0-9]*)-(\d+)$/);
  if (!m) throw httpError(400, 'Use a work item key like HEL-12');
  const [w] = await sql<(WorkItem & { project_key: string })[]>`
    select w.*, p.key as project_key from work_items w join projects p on p.id = w.project_id where p.key = ${m[1].toUpperCase()} and w.number = ${Number(m[2])}`;
  if (!w) throw httpError(404, `${ref} not found`);
  const mem = await membership(w.project_id, user.id);
  if (!mem && !user.is_admin) throw httpError(404, `${ref} not found`);
  return { w, key: `${w.project_key}-${w.number}`, canEdit: user.is_admin || mem?.access !== 'viewer' };
}

export async function projectFor(user: User, key: string) {
  const [p] = await sql`select p.id from projects p join project_members m on m.project_id = p.id and m.user_id = ${user.id} where p.key = ${key.toUpperCase()}`;
  if (p) return p.id as string;
  if (user.is_admin) {
    const [a] = await sql`select id from projects where key = ${key.toUpperCase()}`;
    if (a) return a.id as string;
  }
  throw httpError(404, `Project ${key} not found`);
}

export async function listProjects(user: User) {
  return sql`select p.key, p.name, m.access, m.roles from projects p join project_members m on m.project_id = p.id and m.user_id = ${user.id} order by p.key`;
}

export async function listWorkItems(user: User, project: string, f: { stage?: string; level?: string } = {}) {
  const pid = await projectFor(user, project);
  return sql`
    select p.key || '-' || w.number as key, w.level, w.maturity, w.title, w.flow_key, w.tier, w.stage,
      (select p.key || '-' || pa.number from work_items pa where pa.id = w.parent_id) as parent,
      (select s.step_id from work_item_steps s where s.work_item_id = w.id and s.status = 'active' limit 1) as active_step,
      (select version from releases r where r.id = w.fixed_in) as fixed_in
    from work_items w join projects p on p.id = w.project_id
    where p.id = ${pid} and w.status = 'active' ${f.stage ? sql`and w.stage = ${f.stage}` : sql``} ${f.level ? sql`and w.level = ${f.level}` : sql``} order by w.number`;
}

/** The project's context docs: an index, and the full text of the ones every agent reads. */
async function contextSection(projectId: string, pkey: string) {
  const docs = await contextDocs(projectId);
  if (!docs.length) return '';
  const always = docs.filter((d) => d.include === 'always' && d.artifact?.size);
  const bodies = always.length ? await sql`select path, version, content from artifacts where project_id = ${projectId} and work_item_id is null and path = any(${always.map((d) => d.path)})` : [];
  return [
    `\n## Project context (read these; only the roles named change them)`,
    ...await Promise.all(docs.map(async (d) => `- ${d.path}: ${d.title}${d.purpose ? `, ${d.purpose}` : ''} · kept by ${(await roleNames(projectId, d.editors)).join(', ') || 'the team'}${d.include === 'always' ? '' : ` · on demand: helion doc ${pkey} ${d.path}`}`)),
    'Docs link to each other with relative .md links; read one with its links: helion doc ' + pkey + ' <path> --follow 2 (GET /api/v1/projects/' + pkey + '/docs/<path>?follow=2).',
    ...bodies.map((b) => `\n<document path="${b.path}" version="${b.version}">\n${b.content}\n</document>`),
  ].join('\n');
}

/** The context docs of a project, with who keeps each and whether you may change it. */
export async function contextList(user: User, project: string) {
  const pid = await projectFor(user, project);
  const m = await membership(pid, user.id);
  return (await contextDocs(pid)).map((d) => ({
    path: d.path, title: d.title, purpose: d.purpose, include: d.include, editors: d.editors, version: d.artifact?.version ?? 0,
    you_can_edit: !!m && m.access !== 'viewer' && (!d.editors.length || m.roles.some((r) => d.editors.includes(r))),
  }));
}

/**
 * One project doc by its path in the export layout (context/architecture.md, GLOSSARY.md, work/12-slug/spec.md),
 * with its links resolved, and with follow > 0 the docs it links to, up to that many hops.
 */
export async function docText(user: User, project: string, full: string, follow = 0) {
  const pid = await projectFor(user, project);
  const clean = full.replace(/^\/+/, '');
  const d = await docAtFullPath(pid, clean);
  if (!d) throw httpError(404, `No doc at ${clean}`);
  const links = extractLinks(d.content).map((href) => resolveLink(clean, href)).filter((x): x is string => !!x);
  const out = [`<document path="${clean}" version="${d.version}">\n${d.content}\n</document>`];
  if (links.length) out.push(`\nLinks: ${links.join(', ')}`);
  if (follow > 0) {
    const r = await followLinks(pid, [{ path: clean, content: d.content }], { depth: Math.min(follow, 3), budget: 200_000 });
    for (const l of r.docs) out.push(`\n<document path="${l.path}" version="${l.version}" linked-from="${l.via}">\n${l.content}\n</document>`);
    if (r.missing.length) out.push(`\nBroken links: ${r.missing.join('; ')}`);
    if (r.skipped.length) out.push(`\nNot included: ${r.skipped.join('; ')}`);
  }
  return out.join('\n');
}

/** The work item as one markdown document: why, children, steps, artifacts, glossary, open feedback, sources, references. */
export async function workItemText(user: User, ref: string) {
  const { w, key } = await itemByRef(user, ref);
  const flow = await getFlow(w.project_id, w.flow_key);
  const st = await stepStatuses(w.id);
  const docs = await sql`select path, version, content from artifacts where work_item_id = ${w.id} order by path`;
  const parentDocs = w.parent_id ? await sql`select 'parent/' || path as path, version, content from artifacts where work_item_id = ${w.parent_id} and path in ('spec.md','examples.md','ux.md')` : [];
  const glossary = await sql`select content from artifacts where project_id = ${w.project_id} and work_item_id is null and path = 'GLOSSARY.md'`;
  const feedback = await openFeedback(w.id);
  const why = await ancestors(w);
  const refs = await referencesFor(w, { content: false, onlyInContext: false });
  const kids = await sql`select number, level, title, stage, status from work_items where parent_id = ${w.id} and status <> 'dropped' order by number`;
  const rel = await sql`select 'found in ' || version as v from releases where id = ${w.found_in} union all select 'fixed in ' || version from releases where id = ${w.fixed_in} union all select 'shipped in ' || version from releases where id = ${w.shipped_in}`;
  const pkey = key.split('-')[0];
  return [
    `# ${key} (${w.level}${w.maturity !== 'committed' ? `, ${w.maturity}` : ''}): ${w.title}`,
    why.length ? `Why: ${why.map((a) => `${a.level} ${pkey}-${a.number} "${a.title}"`).join(' > ')}` : '',
    kids.length ? `Children: ${kids.map((c) => `${pkey}-${c.number} ${c.level} "${c.title}" (${c.status === 'done' ? 'done' : c.stage})`).join('; ')}` : '',
    `Flow ${w.flow_key} · tier ${w.tier} · stage ${w.stage}${w.iteration > 1 ? ` · iteration ${w.iteration} (read iterations.md)` : ''}${rel.length ? ` · ${rel.map((r) => r.v).join(', ')}` : ''}`, w.summary,
    w.status === 'dropped' ? `\nCut${w.cut_reason ? `: ${w.cut_reason}` : ''}` : '',
    '\n## Steps', ...flow.steps.map((s) => `- [${st.get(s.id) ?? 'todo'}] ${s.id}: ${s.title}${s.skill ? ` (skill ${s.skill}, agent ${s.agent})` : ''}${s.artifact ? ` -> ${s.artifact}` : ''}`),
    ...[...docs, ...parentDocs].map((d) => `\n<document path="${d.path}" version="${d.version}">\n${d.content}\n</document>`),
    glossary[0] ? `\n<document path="GLOSSARY.md">\n${glossary[0].content}\n</document>` : '',
    await contextSection(w.project_id, pkey),
    feedback.length ? `\n## Open human feedback\n${FEEDBACK_RULES}\n${formatFeedback(feedback)}` : '',
    `\n${await sourcesBrief(w)}`,
    refs.length ? `\n## References (read with read_source / helion read when you need one)\n${refs.map((r) => `- [${r.origin}] ${r.title}: ${r.source ? `read_source(source="${r.source}", ref="${r.external_id}")` : r.url}${r.artifact_path ? ` · imported as ${r.artifact_path}` : ''}`).join('\n')}` : '',
  ].filter((x) => x !== '').join('\n');
}

export async function getSkill(user: User, project: string, name: string) {
  const pid = await projectFor(user, project);
  const s = (await getLibraryItem(pid, 'skill', name)) ?? (await getLibraryItem(pid, 'agent', name));
  if (!s) throw httpError(404, `No skill or agent named ${name}`);
  return s.content;
}

export type Via = 'MCP' | 'API';

export async function writeArtifact(user: User, ref: string, path: string, content: string, via: Via, note?: string) {
  const { w, key, canEdit } = await itemByRef(user, ref);
  if (!canEdit) throw httpError(403, 'You have view access only');
  const r = await resolvePath(w.project_id, w, path);
  await assertCanWriteDoc(w.project_id, r.workItemId, r.path, user.id);
  const a = await getOrCreateArtifact(w.project_id, r.workItemId, r.path, user.id);
  const out = await writeVersion(a.id, content, { userId: user.id, source: 'agent', note: note ?? `via ${via}` });
  await logActivity({ projectId: w.project_id, workItemId: w.id, userId: user.id, agent: 'harness', action: 'artifact.version', summary: `harness wrote ${r.path} v${out.version} on ${key}` });
  return { path: r.path, version: out.version };
}

export async function postMessage(user: User, ref: string, body: string) {
  const { w, canEdit } = await itemByRef(user, ref);
  if (!canEdit) throw httpError(403, 'You have view access only');
  const [m] = await sql`insert into messages (work_item_id, user_id, agent, body) values (${w.id}, ${user.id}, 'harness', ${body}) returning id`;
  publish({ projectId: w.project_id, type: 'message.created', id: m.id, workItemId: w.id });
  return { id: m.id as string };
}

/** A harness works only on steps whose earlier required gates are approved: it never jumps a gate. */
async function assertGatesBefore(w: { id: string }, flow: { steps: { id: string; kind: string; title: string; optional?: boolean }[] }, stepId: string) {
  const idx = flow.steps.findIndex((s) => s.id === stepId);
  const gates = await sql<{ step_id: string; status: string }[]>`select step_id, status from gates where work_item_id = ${w.id}`;
  const approved = new Set(gates.filter((g) => g.status === 'approved').map((g) => g.step_id));
  const open = flow.steps.slice(0, idx).filter((s) => s.kind === 'gate' && !s.optional && !approved.has(s.id));
  if (open.length) throw httpError(409, `Waiting on ${open.map((s) => s.title).join(', ')}: a person approves it in Helion before this step`);
}

export async function completeStep(user: User, ref: string, step: string, via: Via, note?: string) {
  const { w, canEdit } = await itemByRef(user, ref);
  if (!canEdit) throw httpError(403, 'You have view access only');
  const flow = await getFlow(w.project_id, w.flow_key);
  const s = flow.steps.find((x) => x.id === step);
  if (!s) throw httpError(404, `Unknown step ${step}`);
  if (s.kind === 'gate') throw httpError(403, `${s.title} is a human gate. Agents cannot decide it.`);
  if (s.kind === 'review') throw httpError(403, 'Reviews must come from a fresh goldfish run in Helion, not from the author.');
  await assertGatesBefore(w, flow, s.id);
  const { setStepStatus } = await import('./workitems.ts');
  await setStepStatus(w, s, 'done', user.id, note ?? `via ${via}`);
  return { step: s.id, title: s.title };
}

export async function releaseText(user: User, ref: string) {
  const { project, version } = parseReleaseRef(ref);
  const pid = await projectFor(user, project);
  return releaseDetail(pid, version);
}

export async function sourcesList(user: User, project: string) {
  return (await listSources(await projectFor(user, project))).map((s) => describeSource(s as never));
}
export async function readSource(user: User, project: string, source: string, ref: string) {
  const r = (await fetchReference(await getSource(await projectFor(user, project), source), ref)).remote;
  return `Source: ${r.url}${r.state ? ` (${r.state})` : ''}\n\n${r.content ?? ''}`;
}
export async function searchSourceFor(user: User, project: string, source: string, query: string) {
  return searchSource(await getSource(await projectFor(user, project), source), query);
}

/**
 * A self-contained task for a fresh harness session, so no MCP is needed: the skill, the house rules that matter,
 * the work item as markdown, and how to report back, with CLI commands (or the REST calls they make).
 */
export async function taskText(user: User, ref: string, stepId?: string) {
  const { w, key } = await itemByRef(user, ref);
  const flow = await getFlow(w.project_id, w.flow_key);
  const statuses = await stepStatuses(w.id);
  // No step named: the open build step once its gates are approved, else whatever is active now.
  const build = flow.steps.find((s) => s.kind === 'build' && !['done', 'skipped'].includes(statuses.get(s.id) ?? 'todo'));
  const buildReady = build ? await assertGatesBefore(w, flow, build.id).then(() => true, () => false) : false;
  const step = stepId ? flow.steps.find((s) => s.id === stepId) : (buildReady ? build : undefined) ?? flow.steps.find((s) => statuses.get(s.id) === 'active');
  if (stepId && !step) throw httpError(404, `Unknown step ${stepId}`);
  if (step && (step.kind === 'gate' || step.kind === 'review')) throw httpError(400, `${step.title} is for humans and the goldfish, not a harness session`);
  if (step) await assertGatesBefore(w, flow, step.id);
  const skill = step?.skill ?? 'tdd-cycle';
  const s = await getLibraryItem(w.project_id, 'skill', skill);
  const artifact = step?.artifact && !step.artifact.startsWith('/') ? step.artifact : 'build.md';
  return [
    `# Task: ${key} ${w.title}${step ? ` — step "${step.title}"` : ''}`,
    '',
    'You are a fresh builder session for one slice. Work only from this task. Rules: smallest change that fully solves it (do-less), say what you skipped;',
    'one failing test at a time; never delete, skip or weaken a test to make it pass; do not review your own work (the goldfish and a human do that in Helion).',
    'Follow the project context below (house rules, guidelines). Change a context doc only if your role keeps it: Helion refuses the write otherwise.',
    w.iteration > 1 ? `This is iteration ${w.iteration}: read iterations.md below and fix what it says first.` : '',
    '',
    '## When you are done, report back',
    `1. Open a pull request whose title starts with "${key}:" (or push a branch named helion/${key.toLowerCase()}-…).`,
    `2. Write ${artifact}: what changed, which examples are covered, what you skipped, open risks:  helion write ${key} ${artifact} <file>`,
    `3. Post a short note to the thread:  helion post ${key} "…"`,
    step ? `4. Mark the step done:  helion done ${key} ${step.id}` : '',
    'No helion CLI? The same calls over HTTP, with Authorization: Bearer <your hln_ token>: PUT /api/v1/items/<KEY-n>/artifacts/<path>, POST /api/v1/items/<KEY-n>/messages, POST /api/v1/items/<KEY-n>/steps/<step>/complete.',
    '',
    s ? `## Skill: ${skill}\n${skillBody(s.content)}` : '',
    '',
    '## The work item',
    await workItemText(user, ref),
  ].filter((x, i, a) => x !== '' || a[i - 1] !== '').join('\n');
}
