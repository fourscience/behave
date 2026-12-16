import fs from 'node:fs';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import { config } from './config.ts';
import { authenticate, authRoutes } from './auth.ts';
import { projectRoutes } from './routes/projects.ts';
import { workRoutes } from './routes/work.ts';
import { chatRoutes } from './routes/chats.ts';
import { docRoutes } from './routes/docs.ts';
import { integrationRoutes } from './routes/integrations.ts';
import { realtime } from './realtime.ts';
import { mcpRoutes } from './mcp.ts';
import { runnerRoutes } from './routes/runners.ts';
import { releaseRoutes } from './routes/releases.ts';
import { harnessRoutes } from './routes/harness.ts';

export async function buildApp(opts: { logger?: boolean } = {}) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 10 * 1024 * 1024 });
  await app.register(cookie);
  await app.register(websocket);

  // Keep the raw body for webhook signature checks.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as unknown as { rawBody: string }).rawBody = body as string;
    try {
      done(null, body ? JSON.parse(body as string) : {});
    } catch {
      done(Object.assign(new Error('Invalid JSON'), { statusCode: 400 }), undefined);
    }
  });

  app.addHook('onRequest', async (req) => {
    if (req.url.startsWith('/api') || req.url.startsWith('/mcp') || req.url.startsWith('/ws')) await authenticate(req);
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ') });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    return reply.code(status).send({ error: status >= 500 && process.env.NODE_ENV === 'production' ? 'Server error' : (err as Error).message });
  });

  app.get('/api/health', async () => ({ ok: true }));
  authRoutes(app);
  projectRoutes(app);
  workRoutes(app);
  chatRoutes(app);
  docRoutes(app);
  integrationRoutes(app);
  mcpRoutes(app);
  runnerRoutes(app);
  releaseRoutes(app);
  harnessRoutes(app);
  realtime(app);

  if (fs.existsSync(config.publicDir)) {
    await app.register(fastifyStatic, { root: config.publicDir });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api') || req.url.startsWith('/mcp')) return reply.code(404).send({ error: 'Not found' });
      return reply.sendFile('index.html');
    });
  }
  return app;
}
