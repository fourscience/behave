// MCP endpoint (Streamable HTTP, stateless) so harnesses - Claude Code, GitHub
// Copilot, Codex, Cursor - can pull tickets and push artifacts and reviews back.
// Auth: a personal API token (Profile > API tokens) as a Bearer header.
//   claude mcp add --transport http helion http://localhost:8787/mcp --header "Authorization: Bearer hln_..."
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { openFeedback, formatFeedback, FEEDBACK_RULES } from './feedback.ts';
import { sql } from './db.ts';
import { membership, type User } from './auth.ts';
import { getOrCreateArtifact, resolvePath, writeVersion } from './artifacts.ts';
import { getFlow, getLibraryItem } from './library.ts';
import { logActivity } from './activity.ts';
import { publish } from './hub.ts';
import { ancestors, stepStatuses } from './workitems.ts';
import { referencesFor, sourcesBrief } from './sources.ts';
import { describeSource, fetchReference, getSource, listSources, searchSource } from './integrations/index.ts';

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const json = (v: unknown) => text(JSON.stringify(v, null, 2));

async function itemByRef(user: User, ref: string) {
  const m = ref.match(/^([A-Za-z][A-Za-z0-9]*)-(\d+)$/);
  if (!m) throw new Error('Use a work item key like HEL-12');
  const [w] = await sql`select w.* from work_items w join projects p on p.id = w.project_id where p.key = ${m[1].toUpperCase()} and w.number = ${Number(m[2])}`;
  if (!w) throw new Error(`${ref} not found`);
  const mem = await membership(w.project_id, user.id);
  if (!mem && !user.is_admin) throw new Error(`${ref} not found`);
  return { w, canEdit: user.is_admin || mem?.access !== 'viewer' };
}

function buildServer(user: User) {
  const server = new McpServer({ name: 'helion', version: '0.1.0' });

  server.registerTool('list_projects', { description: 'List the Helion projects you belong to.', inputSchema: {} }, async () =>
    json(await sql`select p.key, p.name, m.access, m.roles from projects p join project_members m on m.project_id = p.id and m.user_id = ${user.id} order by p.key`));

  server.registerTool('list_work_items', {
    description: 'List active work items of a project with their level (horizon > arc > day > slice > spark), parent, flow, stage and current step. Use to find a ticket to build or review.',
    inputSchema: { project: z.string().describe('Project key, e.g. HEL'), stage: z.string().optional(), level: z.enum(['horizon', 'arc', 'day', 'slice', 'spark']).optional() },
  }, async ({ project, stage, level }) => {
    const rows = await sql`
      select p.key || '-' || w.number as key, w.level, w.title, w.flow_key, w.tier, w.stage,
        (select p.key || '-' || pa.number from work_items pa where pa.id = w.parent_id) as parent,
        (select s.step_id from work_item_steps s where s.work_item_id = w.id and s.status = 'active' limit 1) as active_step
      from work_items w join projects p on p.id = w.project_id join project_members m on m.project_id = p.id and m.user_id = ${user.id}
      where p.key = ${project.toUpperCase()} and w.status = 'active' ${stage ? sql`and w.stage = ${stage}` : sql``} ${level ? sql`and w.level = ${level}` : sql``} order by w.number`;
    return json(rows);
  });

  server.registerTool('get_work_item', {
    description: 'Get a work item: its flow steps with status, and the full text of its artifacts (ticket, spec, examples, reviews...). Start here before building a slice.',
    inputSchema: { key: z.string().describe('e.g. HEL-12') },
  }, async ({ key }) => {
    const { w } = await itemByRef(user, key);
    const flow = await getFlow(w.project_id, w.flow_key);
    const st = await stepStatuses(w.id);
    const docs = await sql`select path, version, content from artifacts where work_item_id = ${w.id} order by path`;
    const parentDocs = w.parent_id ? await sql`select 'parent/' || path as path, version, content from artifacts where work_item_id = ${w.parent_id} and path in ('spec.md','examples.md','ux.md')` : [];
    const glossary = await sql`select content from artifacts where project_id = ${w.project_id} and work_item_id is null and path = 'GLOSSARY.md'`;
    const feedback = await openFeedback(w.id);
    const why = await ancestors(w as never);
    const refs = await referencesFor(w as never, { content: false, onlyInContext: false });
    const kids = await sql`select number, level, title, stage, status from work_items where parent_id = ${w.id} and status <> 'dropped' order by number`;
    const pkey = key.split('-')[0].toUpperCase();
    return text([
      `# ${key} (${w.level}): ${w.title}`,
      why.length ? `Why: ${why.map((a) => `${a.level} ${pkey}-${a.number} "${a.title}"`).join(' > ')}` : '',
      kids.length ? `Children: ${kids.map((c) => `${pkey}-${c.number} ${c.level} "${c.title}" (${c.status === 'done' ? 'done' : c.stage})`).join('; ')}` : '',
      `Flow ${w.flow_key} · tier ${w.tier} · stage ${w.stage}${w.iteration > 1 ? ` · iteration ${w.iteration} (read iterations.md)` : ""}`, w.summary,
      '\n## Steps', ...flow.steps.map((s) => `- [${st.get(s.id) ?? 'todo'}] ${s.id}: ${s.title}${s.skill ? ` (skill ${s.skill}, agent ${s.agent})` : ''}${s.artifact ? ` -> ${s.artifact}` : ''}`),
      ...[...docs, ...parentDocs].map((d) => `\n<document path="${d.path}" version="${d.version}">\n${d.content}\n</document>`),
      glossary[0] ? `\n<document path="GLOSSARY.md">\n${glossary[0].content}\n</document>` : '',
      feedback.length ? `\n## Open human feedback\n${FEEDBACK_RULES}\n${formatFeedback(feedback)}` : '',
      `\n${await sourcesBrief(w as never)}`,
      refs.length ? `\n## References (read with read_source when you need one)\n${refs.map((r) => `- [${r.origin}] ${r.title}: ${r.source ? `read_source(source="${r.source}", ref="${r.external_id}")` : r.url}${r.artifact_path ? ` · imported as ${r.artifact_path}` : ''}`).join('\n')}` : '',
    ].join('\n'));
  });

  async function projectFor(key: string) {
    const [p] = await sql`select p.id from projects p join project_members m on m.project_id = p.id and m.user_id = ${user.id} where p.key = ${key.toUpperCase()}`;
    if (!p && !user.is_admin) throw new Error(`Project ${key} not found`);
    return p?.id ?? (await sql`select id from projects where key = ${key.toUpperCase()}`)[0]?.id;
  }

  server.registerTool('list_sources', {
    description: 'List the repositories, Jira projects and Confluence spaces connected to a project, with their names and purposes (context = read it, work = code or tickets change there, tracker = work items are pushed there).',
    inputSchema: { project: z.string().describe('Project key, e.g. HEL') },
  }, async ({ project }) => text((await listSources(await projectFor(project))).map((s) => `- ${describeSource(s as never)}`).join('\n') || 'No sources connected.'));

  server.registerTool('read_source', {
    description: 'Read one thing from a connected source as markdown: a Confluence page (id or URL), a repository file (path), or a Jira issue (key).',
    inputSchema: { project: z.string(), source: z.string().describe('Source name from list_sources, e.g. backend or specs'), ref: z.string().describe('Page id/URL, file path or issue key') },
  }, async ({ project, source, ref }) => {
    const r = (await fetchReference(await getSource(await projectFor(project), source), ref)).remote;
    return text(`Source: ${r.url}${r.state ? ` (${r.state})` : ''}\n\n${r.content ?? ''}`);
  });

  server.registerTool('search_source', {
    description: 'Search a connected source: Confluence pages, Jira issues or GitHub code. Returns titles and refs to pass to read_source.',
    inputSchema: { project: z.string(), source: z.string(), query: z.string() },
  }, async ({ project, source, query }) => json(await searchSource(await getSource(await projectFor(project), source), query)));

  server.registerTool('get_skill', {
    description: 'Get the full SKILL.md of a Helion skill (project customizations included), e.g. tdd-cycle, goldfish-review, debug-systematically.',
    inputSchema: { project: z.string(), name: z.string() },
  }, async ({ project, name }) => {
    const [p] = await sql`select p.id from projects p join project_members m on m.project_id = p.id and m.user_id = ${user.id} where p.key = ${project.toUpperCase()}`;
    if (!p) throw new Error('Project not found');
    const s = (await getLibraryItem(p.id, 'skill', name)) ?? (await getLibraryItem(p.id, 'agent', name));
    if (!s) throw new Error(`No skill or agent named ${name}`);
    return text(s.content);
  });

  server.registerTool('write_artifact', {
    description: 'Write a markdown artifact of a work item as a new version, e.g. build.md (what changed, examples covered, skipped, risks), debug-log.md or handoff.md. Paths starting with "/" are project level (e.g. /GLOSSARY.md).',
    inputSchema: { key: z.string(), path: z.string(), content: z.string(), note: z.string().optional() },
  }, async ({ key, path, content, note }) => {
    const { w, canEdit } = await itemByRef(user, key);
    if (!canEdit) throw new Error('You have view access only');
    const r = await resolvePath(w.project_id, w as never, path);
    const a = await getOrCreateArtifact(w.project_id, r.workItemId, r.path, user.id);
    const out = await writeVersion(a.id, content, { userId: user.id, source: 'agent', note: note ?? 'via MCP' });
    await logActivity({ projectId: w.project_id, workItemId: w.id, userId: user.id, agent: 'harness', action: 'artifact.version', summary: `harness wrote ${r.path} v${out.version} on ${key}` });
    return text(`Saved ${r.path} v${out.version}`);
  });

  server.registerTool('post_message', {
    description: 'Post a note to the work item thread so humans see progress, questions or a finished summary.',
    inputSchema: { key: z.string(), body: z.string() },
  }, async ({ key, body }) => {
    const { w, canEdit } = await itemByRef(user, key);
    if (!canEdit) throw new Error('You have view access only');
    const [m] = await sql`insert into messages (work_item_id, user_id, agent, body) values (${w.id}, ${user.id}, 'harness', ${body}) returning id`;
    publish({ projectId: w.project_id, type: 'message.created', id: m.id, workItemId: w.id });
    return text('Posted');
  });

  server.registerTool('complete_step', {
    description: 'Mark a non-gate flow step done (e.g. "build" after the PR is open). Human gates cannot be completed by agents.',
    inputSchema: { key: z.string(), step: z.string(), note: z.string().optional() },
  }, async ({ key, step, note }) => {
    const { w, canEdit } = await itemByRef(user, key);
    if (!canEdit) throw new Error('You have view access only');
    const flow = await getFlow(w.project_id, w.flow_key);
    const s = flow.steps.find((x) => x.id === step);
    if (!s) throw new Error(`Unknown step ${step}`);
    if (s.kind === 'gate') throw new Error(`${s.title} is a human gate. Agents cannot decide it.`);
    if (s.kind === 'review') throw new Error('Reviews must come from a fresh goldfish run in Helion, not from the author.');
    const { setStepStatus } = await import('./workitems.ts');
    await setStepStatus(w as never, s, 'done', user.id, note ?? 'via MCP');
    return text(`${s.title} marked done`);
  });

  return server;
}

export function mcpRoutes(app: FastifyInstance) {
  const handler = async (req: FastifyRequest, reply: import('fastify').FastifyReply) => {
    if (!req.user || !req.headers.authorization) return reply.code(401).send({ error: 'Use a Helion API token: Authorization: Bearer hln_...' });
    const server = buildServer(req.user);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.hijack();
    reply.raw.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  };
  app.post('/mcp', handler);
  app.get('/mcp', async (_req, reply) => reply.code(405).send({ error: 'Stateless MCP: use POST' }));
}
