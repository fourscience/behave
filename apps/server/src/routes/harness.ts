// The harness API: the REST twin of the MCP tools (src/harness.ts does the work for both), for teams where MCP
// is not allowed and for the `helion` CLI. Auth: a personal API token, Authorization: Bearer hln_… (a browser session works too).
// Text endpoints answer markdown; the rest JSON.
//   GET  /api/v1/projects                                   GET  /api/v1/projects/:key/items?stage=&level=
//   GET  /api/v1/items/:ref              (markdown)          GET  /api/v1/items/:ref/task?step=   (markdown)
//   PUT  /api/v1/items/:ref/artifacts/*  {content, note}     POST /api/v1/items/:ref/messages {body}
//   POST /api/v1/items/:ref/steps/:step/complete {note}      GET  /api/v1/releases/:ref           (HEL@1.4.0)
//   GET  /api/v1/projects/:key/skills/:name (markdown)       GET  /api/v1/projects/:key/sources
//   GET  /api/v1/projects/:key/context                     GET  /api/v1/projects/:key/docs/*?follow=0..3 (markdown)
//   GET  /api/v1/projects/:key/sources/:source?ref=          GET  /api/v1/projects/:key/sources/:source/search?q=
//   GET  /cli.mjs  the CLI itself
import fs from 'node:fs';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { config } from '../config.ts';
import { requireUser } from '../auth.ts';
import * as h from '../harness.ts';

const md = (reply: FastifyReply, body: string) => reply.type('text/markdown; charset=utf-8').send(body);

export function harnessRoutes(app: FastifyInstance) {
  app.get('/cli.mjs', async (_req, reply) => reply.type('text/javascript').send(fs.readFileSync(config.cliScript, 'utf8')));

  app.get('/api/v1/projects', async (req) => h.listProjects(requireUser(req)));
  app.get('/api/v1/projects/:key/items', async (req) => {
    const q = z.object({ stage: z.string().optional(), level: z.string().optional() }).parse(req.query);
    return h.listWorkItems(requireUser(req), (req.params as { key: string }).key, q);
  });
  app.get('/api/v1/items/:ref', async (req, reply) => md(reply, await h.workItemText(requireUser(req), (req.params as { ref: string }).ref)));
  app.get('/api/v1/items/:ref/task', async (req, reply) =>
    md(reply, await h.taskText(requireUser(req), (req.params as { ref: string }).ref, (req.query as { step?: string }).step || undefined)));
  app.put('/api/v1/items/:ref/artifacts/*', async (req) => {
    const p = req.params as { ref: string; '*': string };
    const body = typeof req.body === 'string' ? { content: req.body } : z.object({ content: z.string(), note: z.string().optional() }).parse(req.body);
    return h.writeArtifact(requireUser(req), p.ref, p['*'], body.content, 'API', (body as { note?: string }).note);
  });
  app.post('/api/v1/items/:ref/messages', async (req) => {
    const { body } = z.object({ body: z.string().min(1) }).parse(req.body);
    return h.postMessage(requireUser(req), (req.params as { ref: string }).ref, body);
  });
  app.post('/api/v1/items/:ref/steps/:step/complete', async (req) => {
    const p = req.params as { ref: string; step: string };
    const { note } = z.object({ note: z.string().optional() }).parse(req.body ?? {});
    return h.completeStep(requireUser(req), p.ref, p.step, 'API', note);
  });
  app.get('/api/v1/projects/:key/context', async (req) => h.contextList(requireUser(req), (req.params as { key: string }).key));
  app.get('/api/v1/projects/:key/docs/*', async (req, reply) => {
    const p = req.params as { key: string; '*': string };
    const { follow } = z.object({ follow: z.coerce.number().int().min(0).max(3).default(0) }).parse(req.query);
    return md(reply, await h.docText(requireUser(req), p.key, p['*'], follow));
  });
  app.get('/api/v1/releases/:ref', async (req) => h.releaseText(requireUser(req), (req.params as { ref: string }).ref));
  app.get('/api/v1/projects/:key/skills/:name', async (req, reply) => {
    const p = req.params as { key: string; name: string };
    return md(reply, await h.getSkill(requireUser(req), p.key, p.name));
  });
  app.get('/api/v1/projects/:key/sources', async (req) => h.sourcesList(requireUser(req), (req.params as { key: string }).key));
  app.get('/api/v1/projects/:key/sources/:source', async (req, reply) => {
    const p = req.params as { key: string; source: string };
    const { ref } = z.object({ ref: z.string().min(1) }).parse(req.query);
    return md(reply, await h.readSource(requireUser(req), p.key, p.source, ref));
  });
  app.get('/api/v1/projects/:key/sources/:source/search', async (req) => {
    const p = req.params as { key: string; source: string };
    const { q } = z.object({ q: z.string().min(1) }).parse(req.query);
    return h.searchSourceFor(requireUser(req), p.key, p.source, q);
  });
}
