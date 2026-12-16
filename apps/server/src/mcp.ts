// MCP endpoint (Streamable HTTP, stateless) so harnesses - Claude Code, GitHub
// Copilot, Codex, Cursor - can pull tickets and push artifacts and reviews back.
// Auth: a personal API token (Profile > API tokens) as a Bearer header.
//   claude mcp add --transport http helion http://localhost:8787/mcp --header "Authorization: Bearer hln_..."
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import type { User } from './auth.ts';
import * as h from './harness.ts';

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const json = (v: unknown) => text(JSON.stringify(v, null, 2));

// The tools are thin: src/harness.ts does the work, and the REST API (/api/v1) and the helion CLI call the same functions.
function buildServer(user: User) {
  const server = new McpServer({ name: 'helion', version: '0.3.0' });

  server.registerTool('list_projects', { description: 'List the Helion projects you belong to.', inputSchema: {} }, async () => json(await h.listProjects(user)));

  server.registerTool('list_work_items', {
    description: 'List active work items of a project with their level (horizon > arc > ray > slice > spark), maturity, parent, flow, stage, current step and planned release. Use to find a ticket to build or review.',
    inputSchema: { project: z.string().describe('Project key, e.g. HEL'), stage: z.string().optional(), level: z.enum(['horizon', 'arc', 'ray', 'slice', 'spark']).optional() },
  }, async ({ project, stage, level }) => json(await h.listWorkItems(user, project, { stage, level })));

  server.registerTool('get_work_item', {
    description: 'Get a work item: its flow steps with status, and the full text of its artifacts (ticket, spec, examples, reviews...). Start here before building a slice.',
    inputSchema: { key: z.string().describe('e.g. HEL-12') },
  }, async ({ key }) => text(await h.workItemText(user, key)));

  server.registerTool('get_task', {
    description: 'Get a self-contained task for a fresh builder session on a work item: the skill, the rules, the work item and how to report back. Optional step (defaults to the open build step).',
    inputSchema: { key: z.string().describe('e.g. HEL-12'), step: z.string().optional() },
  }, async ({ key, step }) => text(await h.taskText(user, key, step)));

  server.registerTool('list_context_docs', {
    description: 'List the context docs of a project (project.md, house rules, architecture, coding guidelines…): who keeps each and whether you may change it. Read them before you work.',
    inputSchema: { project: z.string().describe('Project key, e.g. HEL') },
  }, async ({ project }) => json(await h.contextList(user, project)));

  server.registerTool('read_doc', {
    description: 'Read a project doc by its path (context/architecture.md, GLOSSARY.md, docs/adr/0001-x.md, work/12-slug/spec.md). Docs link to each other with relative .md links; follow (1-3) also returns the docs it links to, that many hops deep.',
    inputSchema: { project: z.string().describe('Project key, e.g. HEL'), path: z.string(), follow: z.number().int().min(0).max(3).optional() },
  }, async ({ project, path, follow }) => text(await h.docText(user, project, path, follow ?? 0)));

  server.registerTool('get_release', {
    description: 'Get a release by KEY@version (e.g. HEL@1.4.0): status, the work fixed in, shipped in and found in it, and its notes.',
    inputSchema: { ref: z.string().describe('e.g. HEL@1.4.0') },
  }, async ({ ref }) => json(await h.releaseText(user, ref)));

  server.registerTool('list_sources', {
    description: 'List the repositories, Jira projects and Confluence spaces connected to a project, with their names and purposes (context = read it, work = code or tickets change there, tracker = work items are pushed there).',
    inputSchema: { project: z.string().describe('Project key, e.g. HEL') },
  }, async ({ project }) => text((await h.sourcesList(user, project)).map((s) => `- ${s}`).join('\n') || 'No sources connected.'));

  server.registerTool('read_source', {
    description: 'Read one thing from a connected source as markdown: a Confluence page (id or URL), a repository file (path), or a Jira issue (key).',
    inputSchema: { project: z.string(), source: z.string().describe('Source name from list_sources, e.g. backend or specs'), ref: z.string().describe('Page id/URL, file path or issue key') },
  }, async ({ project, source, ref }) => text(await h.readSource(user, project, source, ref)));

  server.registerTool('search_source', {
    description: 'Search a connected source: Confluence pages, Jira issues or GitHub code. Returns titles and refs to pass to read_source.',
    inputSchema: { project: z.string(), source: z.string(), query: z.string() },
  }, async ({ project, source, query }) => json(await h.searchSourceFor(user, project, source, query)));

  server.registerTool('get_skill', {
    description: 'Get the full SKILL.md of a Helion skill (project customizations included), e.g. tdd-cycle, goldfish-review, debug-systematically.',
    inputSchema: { project: z.string(), name: z.string() },
  }, async ({ project, name }) => text(await h.getSkill(user, project, name)));

  server.registerTool('write_artifact', {
    description: 'Write a markdown artifact of a work item as a new version, e.g. build.md (what changed, examples covered, skipped, risks), debug-log.md or handoff.md. Paths starting with "/" are project level (e.g. /GLOSSARY.md); a context doc (/context/…) only if your role keeps it.',
    inputSchema: { key: z.string(), path: z.string(), content: z.string(), note: z.string().optional() },
  }, async ({ key, path, content, note }) => {
    const r = await h.writeArtifact(user, key, path, content, 'MCP', note);
    return text(`Saved ${r.path} v${r.version}`);
  });

  server.registerTool('post_message', {
    description: 'Post a note to the work item thread so humans see progress, questions or a finished summary.',
    inputSchema: { key: z.string(), body: z.string() },
  }, async ({ key, body }) => { await h.postMessage(user, key, body); return text('Posted'); });

  server.registerTool('complete_step', {
    description: 'Mark a non-gate flow step done (e.g. "build" after the PR is open). Human gates cannot be completed by agents.',
    inputSchema: { key: z.string(), step: z.string(), note: z.string().optional() },
  }, async ({ key, step, note }) => text(`${(await h.completeStep(user, key, step, 'MCP', note)).title} marked done`));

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
