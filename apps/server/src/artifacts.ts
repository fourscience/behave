import fs from 'node:fs';
import path from 'node:path';
import * as Y from 'yjs';
import { config } from './config.ts';
import { sql } from './db.ts';
import { publish } from './hub.ts';
import { openDocText, replaceOpenDoc } from './collab.ts';
import { httpError } from './auth.ts';

export type Artifact = {
  id: string;
  project_id: string;
  work_item_id: string | null;
  kind: string;
  path: string;
  title: string;
  content: string;
  version: number;
  meta: Record<string, unknown>;
  updated_at: string;
  updated_by: string | null;
};

export function kindFromPath(p: string) {
  if (p.startsWith('review/')) return 'review';
  if (p.startsWith('docs/adr/')) return 'adr';
  if (p === 'GLOSSARY.md') return 'glossary';
  return p.replace(/\.md$/, '').replace(/[^a-z0-9-]/gi, '-');
}

export function titleFromPath(p: string) {
  const base = p.split('/').pop()!.replace(/\.md$/, '');
  return base.replace(/^\d{4}-/, '').replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

export const slugify = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'item';

/**
 * Resolve a flow/skill output path to where it is stored.
 * "brief.md" lives in the work item folder; "/GLOSSARY.md" is project level;
 * "{adr}" becomes the next ADR number plus the work item slug.
 */
export async function resolvePath(projectId: string, workItem: { id: string; slug: string } | null, raw: string) {
  let p = raw;
  if (p.includes('{adr}')) {
    const [{ n }] = await sql`select count(*)::int as n from artifacts where project_id = ${projectId} and path like 'docs/adr/%' and path not like 'docs/adr/0000-%'`;
    p = p.replace('{adr}', `${String(n + 1).padStart(4, '0')}-${workItem?.slug ?? 'decision'}`);
  }
  if (p.startsWith('/')) return { workItemId: null as string | null, path: p.slice(1) };
  return { workItemId: workItem?.id ?? null, path: p };
}

export async function findArtifact(projectId: string, workItemId: string | null, p: string) {
  const [a] = await sql<Artifact[]>`
    select * from artifacts where project_id = ${projectId} and path = ${p}
      and work_item_id is not distinct from ${workItemId}`;
  return a;
}

/**
 * A doc path must be one name for one file: no "." or ".." or empty segments, no leading slash or surrounding spaces,
 * so "./context/project.md" can't sit beside "context/project.md" (in Helion or in the exported repo).
 * context/ is for the project's context docs only, never a work item's docs.
 */
export function assertDocPath(workItemId: string | null, p: string) {
  const bad = p !== p.trim() || p.startsWith('/') || p.split('/').some((s) => !s || s === '.' || s === '..' || s !== s.trim());
  if (bad) throw httpError(400, `"${p}" is not a clean doc path: no "." or ".." segments, double or leading slashes, or spaces around names`);
  if (workItemId && /^context\//i.test(p)) throw httpError(400, `context/ holds the project's context docs: write "/${p.replace(/^context/i, 'context')}" for the project doc, or pick another name for this work item's doc`);
}

export async function getOrCreateArtifact(projectId: string, workItemId: string | null, p: string, userId: string | null, initial = '') {
  const found = await findArtifact(projectId, workItemId, p);
  if (!found) assertDocPath(workItemId, p);
  if (found) return found;
  const [a] = await sql<Artifact[]>`
    insert into artifacts (project_id, work_item_id, kind, path, title, content, updated_by)
    values (${projectId}, ${workItemId}, ${kindFromPath(p)}, ${p}, ${titleFromPath(p)}, ${initial}, ${userId})
    on conflict do nothing returning *`;
  const created = a ?? (await findArtifact(projectId, workItemId, p));
  publish({ projectId, type: 'artifact.created', id: created.id, workItemId: workItemId ?? undefined });
  return created;
}

/** Write content as a new numbered version (agent output, API write, or an explicit snapshot). */
export async function writeVersion(
  artifactId: string,
  content: string,
  opts: { userId: string | null; source: 'human' | 'agent' | 'import'; runId?: string; note?: string },
) {
  const doc = new Y.Doc();
  doc.getText('content').insert(0, content);
  const ystate = Buffer.from(Y.encodeStateAsUpdate(doc));
  const live = replaceOpenDoc(artifactId, content);
  const [a] = await sql<Artifact[]>`
    update artifacts set content = ${content}, version = version + 1, updated_at = now(), updated_by = ${opts.userId},
      ydoc = ${live ? sql`ydoc` : ystate}
    where id = ${artifactId} returning *`;
  await sql`
    insert into artifact_versions (artifact_id, version, content, source, run_id, note, created_by)
    values (${artifactId}, ${a.version}, ${content}, ${opts.source}, ${opts.runId ?? null}, ${opts.note ?? null}, ${opts.userId})`;
  publish({ projectId: a.project_id, type: 'artifact.updated', id: a.id, workItemId: a.work_item_id ?? undefined });
  return a;
}

/** Snapshot whatever is in the (possibly live) document as the next version. */
export async function snapshot(artifactId: string, userId: string, note?: string) {
  const [a] = await sql<Artifact[]>`select * from artifacts where id = ${artifactId}`;
  const content = openDocText(artifactId) ?? a.content;
  const [last] = await sql`select content from artifact_versions where artifact_id = ${artifactId} order by version desc limit 1`;
  if (last && last.content === content) return a;
  return writeVersion(artifactId, content, { userId, source: 'human', note });
}

export async function ensureProjectDocs(projectId: string, userId: string | null) {
  const glossary = fs.readFileSync(path.join(config.toolkitDir, 'GLOSSARY.md'), 'utf8');
  const adrTemplate = fs.readFileSync(path.join(config.toolkitDir, 'docs/adr/0000-template.md'), 'utf8');
  for (const [p, content] of [['GLOSSARY.md', glossary], ['docs/adr/0000-template.md', adrTemplate]] as const) {
    const a = await getOrCreateArtifact(projectId, null, p, userId);
    if (a.version === 0 && !a.content) await writeVersion(a.id, content, { userId, source: 'import', note: 'from toolkit' });
  }
}
