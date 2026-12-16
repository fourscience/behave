import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '../db.ts';
import { httpError, projectIdFromKey, requireProject } from '../auth.ts';
import { logActivity } from '../activity.ts';
import { publish } from '../hub.ts';
import { getRelease, listReleases, releaseDetail, shipRelease, VERSION, writeDraftNotes, notesPath } from '../releases.ts';

export function releaseRoutes(app: FastifyInstance) {
  const pid = async (key: string) => projectIdFromKey(key);

  app.get('/api/projects/:key/releases', async (req) => {
    const id = await pid((req.params as { key: string }).key);
    await requireProject(req, id);
    return listReleases(id);
  });

  app.post('/api/projects/:key/releases', async (req) => {
    const id = await pid((req.params as { key: string }).key);
    const { user } = await requireProject(req, id, 'editor');
    const body = z.object({
      version: z.string().trim().regex(VERSION, 'A version: letters, digits, dots, dashes, + or _ (e.g. 1.4.0 or 2026.12)'),
      name: z.string().trim().max(120).default(''),
      target_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
    }).parse(req.body);
    const [dupe] = await sql`select 1 from releases where project_id = ${id} and version = ${body.version}`;
    if (dupe) throw httpError(409, `Release ${body.version} already exists`);
    const [r] = await sql`insert into releases (project_id, version, name, target_date, created_by) values (${id}, ${body.version}, ${body.name}, ${body.target_date ?? null}, ${user.id}) returning *`;
    await logActivity({ projectId: id, userId: user.id, action: 'release.created', summary: `planned release ${body.version}${body.name ? ` (${body.name})` : ''}` });
    publish({ projectId: id, type: 'project.updated' });
    return r;
  });

  app.get('/api/projects/:key/releases/:version', async (req) => {
    const { key, version } = req.params as { key: string; version: string };
    const id = await pid(key);
    await requireProject(req, id);
    return releaseDetail(id, version);
  });

  app.patch('/api/projects/:key/releases/:version', async (req) => {
    const { key, version } = req.params as { key: string; version: string };
    const id = await pid(key);
    const { user } = await requireProject(req, id, 'editor');
    const r = await getRelease(id, version);
    const body = z.object({ name: z.string().trim().max(120).optional(), target_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }).parse(req.body);
    const [out] = await sql`update releases set name = coalesce(${body.name ?? null}, name),
      target_date = ${body.target_date === undefined ? sql`target_date` : body.target_date} where id = ${r.id} returning *`;
    await logActivity({ projectId: id, userId: user.id, action: 'release.updated', summary: `updated release ${version}` });
    publish({ projectId: id, type: 'project.updated' });
    return out;
  });

  app.delete('/api/projects/:key/releases/:version', async (req) => {
    const { key, version } = req.params as { key: string; version: string };
    const id = await pid(key);
    const { user } = await requireProject(req, id, 'admin');
    const r = await getRelease(id, version);
    if (r.status === 'released') throw httpError(409, 'A shipped release is history: it cannot be deleted');
    await sql`delete from releases where id = ${r.id}`;
    // Its draft notes go with it, so planning the same version again starts clean.
    await sql`delete from artifacts where project_id = ${id} and work_item_id is null and path = ${notesPath(version)}`;
    await logActivity({ projectId: id, userId: user.id, action: 'release.deleted', summary: `deleted planned release ${version}` });
    publish({ projectId: id, type: 'project.updated' });
    return { ok: true };
  });

  app.post('/api/projects/:key/releases/:version/notes', async (req) => {
    const { key, version } = req.params as { key: string; version: string };
    const id = await pid(key);
    const { user } = await requireProject(req, id, 'editor');
    const { replace } = z.object({ replace: z.boolean().default(false) }).parse(req.body ?? {});
    await getRelease(id, version);
    return writeDraftNotes(id, version, user.id, replace);
  });

  app.post('/api/projects/:key/releases/:version/ship', async (req) => {
    const { key, version } = req.params as { key: string; version: string };
    const id = await pid(key);
    const { user } = await requireProject(req, id, 'editor');
    return shipRelease(id, version, user.id);
  });
}
