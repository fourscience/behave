// GitHub App setup for the whole instance (ADR 0003): an instance admin creates the app from a manifest,
// GitHub redirects back with a code, and Helion converts it and keeps the app's settings encrypted.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { assertAppSecretSet, config, githubApiUrl, githubUrl } from '../config.ts';
import { decrypt, encrypt, randomToken, sha256 } from '../crypto.ts';
import { httpError, requireUser } from '../auth.ts';
import { sql } from '../db.ts';
import { serverUrl } from './docs.ts';

const STATE_MINUTES = 10;
const KEY = 'github_app';
const UNREADABLE = "Helion can't read the GitHub App settings. Delete them and create the app again";

/** What the GitHub App needs from a repository (R7). No Workflows and no Administration permission. */
const PERMISSIONS = { metadata: 'read', contents: 'write', pull_requests: 'write', issues: 'write', actions: 'write' };

function requireInstanceAdmin(req: FastifyRequest) {
  const user = requireUser(req);
  if (!user.is_admin) throw httpError(403, 'Only instance admins can manage the GitHub App');
  return user;
}

/** The page the browser returns to after GitHub. */
type ErrorCode = 'expired' | 'exists' | 'secret' | 'forbidden' | 'conversion';
const adminPage = (result: 'ready' | ErrorCode, message?: string) => {
  const base = `${config.publicUrl.replace(/\/+$/, '')}/admin/github-app`;
  if (result === 'ready') return `${base}?github_app=ready`;
  return `${base}?github_app=error&code=${result}${message ? `&message=${encodeURIComponent(message.slice(0, 200))}` : ''}`;
};

type StoredApp = { id: number; slug: string; owner: string; client_id: string; client_secret: string; webhook_secret: string; pem: string };

export function githubAppRoutes(app: FastifyInstance) {
  app.post('/api/github-app/manifest', async (req) => {
    const user = requireInstanceAdmin(req);
    const { organization } = z.object({ organization: z.string().trim().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/, 'Not a GitHub organization name').max(39).optional() }).parse(req.body ?? {});
    assertAppSecretSet();
    const [existing] = await sql`select 1 from instance_secrets where key = ${KEY}`;
    if (existing) throw httpError(409, 'Delete the current GitHub App settings first');
    const state = randomToken();
    await sql`
      insert into oauth_states (hash, user_id, project_id, step, expires_at)
      values (${sha256(state)}, ${user.id}, null, 'manifest', now() + ${STATE_MINUTES + ' minutes'}::interval)`;
    const base = serverUrl(req);
    const target = organization ? `${githubUrl()}/organizations/${organization}/settings/apps/new` : `${githubUrl()}/settings/apps/new`;
    return {
      action: `${target}?state=${encodeURIComponent(state)}`,
      state,
      manifest: {
        name: `Helion ${randomToken(3)}`,
        url: base,
        redirect_url: `${base}/api/github-app/manifest/callback`,
        callback_urls: [`${base}/api/github-app/oauth/callback`],
        setup_url: `${base}/api/github-app/setup`,
        setup_on_update: true,
        request_oauth_on_install: false,
        hook_attributes: { url: `${base}/api/hooks/github-app` },
        default_events: ['pull_request'],
        default_permissions: PERMISSIONS,
        public: !organization,
      },
    };
  });

  app.get('/api/github-app/manifest/callback', async (req, reply) => {
    // Browser redirect: every failure goes back to the admin page with a code.
    const user = req.user;
    if (!user?.is_admin) return reply.redirect(adminPage('forbidden'));
    const q = z.object({ code: z.string().min(1).max(200), state: z.string().min(1).max(200) }).safeParse(req.query);
    try {
      assertAppSecretSet();
    } catch {
      return reply.redirect(adminPage('secret'));
    }
    // One atomic step: unknown, used, expired, someone else's and other-step states all match nothing.
    const [ok] = q.success
      ? await sql`
          update oauth_states set used_at = now()
          where hash = ${sha256(q.data.state)} and user_id = ${user.id} and step = 'manifest' and used_at is null and expires_at > now()
          returning id`
      : [];
    if (!q.success || !ok) return reply.redirect(adminPage('expired'));
    try {
      const res = await fetch(`${githubApiUrl()}/app-manifests/${encodeURIComponent(q.data.code)}/conversions`, {
        method: 'POST',
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'helion' },
        signal: AbortSignal.timeout(15000),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, any>;
      if (!res.ok) return reply.redirect(adminPage('conversion', typeof data.message === 'string' ? data.message : `GitHub answered ${res.status}`));
      const stored: StoredApp = { id: data.id, slug: data.slug, owner: data.owner?.login, client_id: data.client_id, client_secret: data.client_secret, webhook_secret: data.webhook_secret, pem: data.pem };
      if (Object.values(stored).some((v) => v === undefined || v === null || v === '')) return reply.redirect(adminPage('conversion', 'GitHub sent an incomplete answer.'));
      const inserted = await sql`
        insert into instance_secrets (key, value_enc, meta) values (${KEY}, ${encrypt(JSON.stringify(stored))}, ${sql.json({ slug: stored.slug, owner: stored.owner })})
        on conflict (key) do nothing returning key`;
      if (!inserted.length) return reply.redirect(adminPage('exists'));
      return reply.redirect(adminPage('ready'));
    } catch (err) {
      req.log.error(err);
      return reply.redirect(adminPage('conversion', 'Helion could not reach GitHub.'));
    }
  });

  app.get('/api/github-app', async (req) => {
    requireInstanceAdmin(req);
    const [row] = await sql<{ value_enc: string }[]>`select value_enc from instance_secrets where key = ${KEY}`;
    if (!row) return { status: 'none' };
    try {
      const a = JSON.parse(decrypt(row.value_enc)!) as StoredApp;
      if (!a.slug) throw new Error('no slug');
      return { status: 'ready', slug: a.slug, owner: a.owner, html_url: `${githubUrl()}/apps/${a.slug}` };
    } catch {
      return { status: 'unreadable', error: UNREADABLE };
    }
  });

  // Removes the settings. Sources, the token cache and the disconnected state come with the slices that add them.
  app.delete('/api/github-app', async (req) => {
    requireInstanceAdmin(req);
    await sql`delete from instance_secrets where key = ${KEY}`;
    return { ok: true };
  });
}
