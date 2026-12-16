// Context docs and doc links.
//
// A context doc is a project-level doc under context/ that defines and shapes the project: context/project.md
// (grows with the project), context/house-rules.md, context/architecture.md (the architect's), coding guidelines
// (the developers')… Everyone and every agent reads them; only their editor roles change them. They come from two
// places: the project's own list (the context_docs table, admins edit it) and the `context` rule on role cards.
//
// Docs link to each other with plain relative markdown links, resolved in the export layout (project docs at the
// root, a work item's docs under work/<n>-<slug>/), so the same links work in Helion, for agents and in the repo.
// Agents and harnesses follow them to get the full context when they need it.
import path from 'node:path';
import { sql } from './db.ts';
import { httpError, membership } from './auth.ts';
import { assertDocPath, getOrCreateArtifact, writeVersion } from './artifacts.ts';
import { EMPTY_RULES, type ContextInclude } from './domain.ts';
import { listRoles } from './roles.ts';

export type ContextDoc = {
  path: string; title: string; purpose: string; include: ContextInclude;
  editors: string[];            // role keys that may change it; empty = anyone with edit access
  keepers: string[];            // 'project' and/or the role keys whose card owns it
  list_editors: string[];       // the editors set in the project's own list (Settings edits these)
  artifact: { id: string; version: number; size: number } | null;
};

export const DEFAULT_CONTEXT = [
  { path: 'context/project.md', title: 'Project', purpose: 'What we build, for whom, and where it stands. Grows with the project.', editors: ['po', 'pm'], include: 'always' as const },
  { path: 'context/house-rules.md', title: 'House rules', purpose: 'Rules every person, agent and harness follows here.', editors: ['po', 'dev'], include: 'always' as const },
];

const TEMPLATES: Record<string, (by: string) => string> = {
  'context/project.md': (by) => `# Project

> Grows with the project. Kept by ${by}; every person, agent and harness reads it.

## What we build, and for whom

## Where it stands

## Read next
- [House rules](house-rules.md)
- [Glossary](../GLOSSARY.md)
`,
  'context/house-rules.md': (by) => `# House rules

> Kept by ${by}. Every agent and harness follows these.

- Use the glossary terms ([GLOSSARY.md](../GLOSSARY.md)); new terms go there.
- Smallest change that fully solves the task, and say what was skipped.
- Never delete, skip or weaken a test to make it pass.
- Humans own the gates.
`,
};

const titleOf = (p: string) => p.split('/').pop()!.replace(/\.md$/, '').replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export function contextTemplate(doc: Pick<ContextDoc, 'path' | 'title' | 'purpose'>, keptBy: string) {
  return TEMPLATES[doc.path]?.(keptBy) ?? `# ${doc.title}

> Kept by ${keptBy}; every person, agent and harness reads it, only ${keptBy} change it.${doc.purpose ? `\n> ${doc.purpose}` : ''}
> Link other docs with relative links, e.g. [project](project.md) or [glossary](../GLOSSARY.md).
`;
}

/** Every context doc of the project: its own list plus the ones role cards bring. Same path: editors are merged. */
export async function contextDocs(projectId: string): Promise<ContextDoc[]> {
  const own = await sql<{ path: string; title: string; purpose: string; editors: string[]; include: ContextInclude }[]>`
    select path, title, purpose, editors, include from context_docs where project_id = ${projectId} order by position, path`;
  const roles = await listRoles(projectId);
  const out = new Map<string, ContextDoc>();
  for (const d of own) out.set(d.path, { ...d, editors: [...d.editors], title: d.title || titleOf(d.path), keepers: ['project'], list_editors: d.editors, artifact: null });
  for (const r of roles) {
    for (const c of { ...EMPTY_RULES, ...r.rules }.context) {
      const cur = out.get(c.path);
      if (cur) {
        // A role that keeps a doc is one of its editors, also when the project list said "anyone".
        if (!cur.editors.includes(r.key)) cur.editors.push(r.key);
        cur.keepers.push(r.key);
      } else out.set(c.path, { path: c.path, title: c.title || titleOf(c.path), purpose: '', include: c.include ?? 'always', editors: [r.key], keepers: [r.key], list_editors: [], artifact: null });
    }
  }
  const docs = [...out.values()];
  const arts = await sql<{ id: string; path: string; version: number; size: number }[]>`
    select id, path, version, length(content)::int as size from artifacts
    where project_id = ${projectId} and work_item_id is null and path = any(${docs.map((d) => d.path)})`;
  for (const d of docs) {
    const a = arts.find((x) => x.path === d.path);
    d.artifact = a ? { id: a.id, version: a.version, size: a.size } : null;
  }
  return docs;
}

/** The context doc at this location, if it is one (matched without case). Work item docs never are. */
export async function contextDocAt(projectId: string, workItemId: string | null, p: string) {
  if (workItemId || !/^context\//i.test(p)) return undefined;
  return (await contextDocs(projectId)).find((d) => d.path.toLowerCase() === p.toLowerCase());
}

export async function roleNames(projectId: string, keys: string[]) {
  const roles = await listRoles(projectId);
  return keys.map((k) => roles.find((r) => r.key === k)?.name ?? k);
}

/**
 * May this user change this doc? Anything but a context doc: yes (access is checked by the caller).
 * A context doc: only a member holding one of its editor roles. No access level overrides it, an admin
 * included: admins change who edits it instead (and that is logged).
 */
export async function docWriteRefusal(projectId: string, workItemId: string | null, p: string, userId: string | null, opts: { deleting?: boolean } = {}): Promise<string | null> {
  const doc = await contextDocAt(projectId, workItemId, p);
  // Under context/ but not a context doc (any spelling): nobody writes there until an admin adds it in Settings.
  // Deleting such a leftover (say, after a doc was renamed in Settings) is fine.
  if (!doc && !workItemId && /^context\//i.test(p)) return opts.deleting ? null : `${p} is not one of the project's context docs: an admin adds it under Settings → Context docs first`;
  // One spelling per doc: "Context/Project.md" would be a second file beside context/project.md.
  if (doc && doc.path !== p) return opts.deleting ? null : `Write it as ${doc.path}: that is the context doc`;
  if (!doc || !doc.editors.length) return null;
  const roles = userId ? (await membership(projectId, userId))?.roles ?? [] : [];
  if (roles.some((r) => doc.editors.includes(r))) return null;
  const names = (await roleNames(projectId, doc.editors)).join(' or ');
  return `${p} is a context doc kept by ${names}: everyone reads it, only ${names} change it`;
}

export async function assertCanWriteDoc(projectId: string, workItemId: string | null, p: string, userId: string | null, opts: { deleting?: boolean } = {}) {
  if (!opts.deleting) assertDocPath(workItemId, p); // a bad path is a 400 before any keeper question
  const refusal = await docWriteRefusal(projectId, workItemId, p, userId, opts);
  if (refusal) throw httpError(403, refusal);
}

/** Start every context doc that has no document yet from its template (system write, not a person's edit). */
export async function ensureContextArtifacts(projectId: string) {
  for (const d of await contextDocs(projectId)) {
    if (d.artifact) continue;
    const by = (await roleNames(projectId, d.editors)).join(', ') || 'the team';
    const a = await getOrCreateArtifact(projectId, null, d.path, null);
    if (a.version === 0 && !a.content) await writeVersion(a.id, contextTemplate(d, by), { userId: null, source: 'import', note: 'context doc started from its template' });
  }
}

export async function seedContextDocs(projectId: string) {
  const have = (await listRoles(projectId)).map((r) => r.key);
  for (const [i, d] of DEFAULT_CONTEXT.entries())
    await sql`insert into context_docs (project_id, path, title, purpose, editors, include, position)
      values (${projectId}, ${d.path}, ${d.title}, ${d.purpose}, ${d.editors.filter((e) => have.includes(e))}, ${d.include}, ${i}) on conflict do nothing`;
  await ensureContextArtifacts(projectId);
  await sql`update projects set settings = settings || '{"context_started": true}'::jsonb where id = ${projectId}`;
}

// ---- links ----

/** Where a doc sits in the export layout: project docs at the root, item docs under work/<n>-<slug>/. */
export const fullPath = (w: { number: number; slug: string } | null | undefined, p: string) => (w ? `work/${w.number}-${w.slug}/${p}` : p);

const LINK = /(!?)\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;

/** The .md links in a markdown text (not images, not web links), without #anchors. */
export function extractLinks(md: string): string[] {
  const out = new Set<string>();
  const text = md.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  for (const m of text.matchAll(LINK)) {
    if (m[1]) continue;
    const href = m[2].split('#')[0];
    if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || !/\.md$/i.test(href)) continue;
    try { out.add(decodeURI(href)); } catch { out.add(href); }
  }
  return [...out];
}

/** A link's target as a full path, from the full path of the doc it is in. "/x.md" is the project root. Null if it leaves the project. */
export function resolveLink(fromFull: string, href: string): string | null {
  const joined = href.startsWith('/') ? href.slice(1) : path.posix.join(path.posix.dirname(fromFull), href);
  const n = path.posix.normalize(joined).replace(/^\.\//, '');
  if (n.startsWith('..') || n.startsWith('/') || n === '.') return null;
  return n;
}

type DocRow = { id: string; path: string; work_item_id: string | null; content: string; version: number; number: number | null; slug: string | null };

/** The doc at a full path (work/<n>-<slug>/x.md finds item n whatever its slug is now). */
export async function docAtFullPath(projectId: string, full: string): Promise<DocRow | undefined> {
  const m = full.match(/^work\/(\d+)-[^/]*\/(.+)$/);
  const [row] = m
    ? await sql<DocRow[]>`select a.id, a.path, a.work_item_id, a.content, a.version, w.number, w.slug from artifacts a join work_items w on w.id = a.work_item_id
        where a.project_id = ${projectId} and w.number = ${Number(m[1])} and a.path = ${m[2]}`
    : await sql<DocRow[]>`select id, path, work_item_id, content, version, null::int as number, null as slug from artifacts
        where project_id = ${projectId} and work_item_id is null and path = ${full}`;
  return row;
}

export type LinkedDoc = { path: string; content: string; version: number; via: string; workItem: boolean };

/**
 * Follow links out of some docs, breadth first, up to `depth` hops and a character budget. `allow` decides which
 * targets an agent may see (a builder never reads other slices, for instance); the rest are reported, not hidden.
 */
export async function followLinks(projectId: string, start: { path: string; content: string }[], opts: { depth?: number; budget?: number; allow?: (full: string, workItem: boolean) => boolean } = {}) {
  const depth = opts.depth ?? 2;
  let budget = opts.budget ?? 60_000;
  const seen = new Set(start.map((d) => d.path));
  const docs: LinkedDoc[] = [];
  const missing: string[] = [];
  const skipped: string[] = [];
  let frontier = start;
  for (let hop = 0; hop < depth && frontier.length; hop++) {
    const next: { path: string; content: string }[] = [];
    for (const from of frontier) {
      for (const href of extractLinks(from.content)) {
        const target = resolveLink(from.path, href);
        if (!target || seen.has(target)) continue;
        seen.add(target);
        const row = await docAtFullPath(projectId, target);
        if (!row) { missing.push(`${target} (linked from ${from.path})`); continue; }
        const isItem = !!row.work_item_id;
        if (opts.allow && !opts.allow(target, isItem)) { skipped.push(target); continue; }
        if (row.content.length > budget) { skipped.push(`${target} (over the context budget)`); continue; }
        budget -= row.content.length;
        docs.push({ path: target, content: row.content, version: row.version, via: from.path, workItem: isItem });
        next.push({ path: target, content: row.content });
      }
    }
    frontier = next;
  }
  return { docs, missing, skipped };
}

/** Links out of one doc (resolved, or not found) and the docs that link to it. */
export async function linksOf(projectId: string, a: { id: string; path: string; work_item_id: string | null; content: string }) {
  const [w] = a.work_item_id ? await sql<{ number: number; slug: string }[]>`select number, slug from work_items where id = ${a.work_item_id}` : [];
  const self = fullPath(w, a.path);
  const all = await sql<{ id: string; path: string; content: string; number: number | null; slug: string | null }[]>`
    select a.id, a.path, a.content, w.number, w.slug from artifacts a left join work_items w on w.id = a.work_item_id
    where a.project_id = ${projectId} and a.content like '%.md%'`;
  const byFull = new Map<string, string>();
  for (const d of await sql<{ id: string; path: string; number: number | null; slug: string | null }[]>`
    select a.id, a.path, w.number, w.slug from artifacts a left join work_items w on w.id = a.work_item_id where a.project_id = ${projectId}`)
    byFull.set(fullPath(d.number ? { number: d.number, slug: d.slug! } : null, d.path), d.id);
  const links = extractLinks(a.content).map((href) => {
    const target = resolveLink(self, href);
    let id = target ? byFull.get(target) ?? null : null;
    if (!id && target) { const m = target.match(/^work\/(\d+)-[^/]*\/(.+)$/); if (m) id = [...byFull.entries()].find(([k]) => k.startsWith(`work/${m[1]}-`) && k.endsWith(`/${m[2]}`))?.[1] ?? null; }
    return { href, path: target, id };
  });
  const backlinks = all
    .filter((d) => d.id !== a.id)
    .map((d) => ({ id: d.id, path: fullPath(d.number ? { number: d.number, slug: d.slug! } : null, d.path), content: d.content }))
    .filter((d) => extractLinks(d.content).some((href) => resolveLink(d.path, href) === self))
    .map(({ id, path: p }) => ({ id, path: p }));
  return { path: self, links, backlinks };
}
