// What a work item can reach outside Behave: the project's sources, where its work happens
// (areas), and the references attached to it, its ancestors or the whole project.
import { httpError } from './auth.ts';
import { sql } from './db.ts';
import { describeSource, listSources } from './integrations/index.ts';
import { ancestors, type WorkItem } from './workitems.ts';

export type Reference = { id: string; external_id: string; kind: string; title: string; url: string; state: string; source: string | null; origin: string; content: string | null; in_context: boolean; artifact_path: string | null };

/** Areas must name work sources (repositories, or trackers where the work is the ticket). */
export async function assertAreas(projectId: string, areas: string[]) {
  if (!areas.length) return;
  const work = new Set((await listSources(projectId)).filter((s) => s.purposes.includes('work')).map((s) => s.name));
  const bad = areas.filter((a) => !work.has(a));
  if (bad.length) throw httpError(400, `Not a work source: ${bad.join(', ')}. Mark the source as "work" under Sources.`);
}

/** Own areas, else the nearest ancestor's, else every work source of the project. */
export async function effectiveAreas(w: WorkItem) {
  if (w.areas?.length) return { areas: w.areas, from: 'this item' };
  for (const a of [...(await ancestors(w))].reverse()) {
    const [row] = await sql<{ areas: string[] }[]>`select areas from work_items where id = ${a.id}`;
    if (row.areas.length) return { areas: row.areas, from: `${a.level} #${a.number}` };
  }
  const all = (await listSources(w.project_id)).filter((s) => s.purposes.includes('work')).map((s) => s.name);
  return { areas: all, from: 'every work source' };
}

/** References agents may read for this item: the project's, each ancestor's (top first) and its own. */
export async function referencesFor(w: WorkItem, opts: { content: boolean; onlyInContext: boolean }) {
  const chain = await ancestors(w);
  const origins = new Map<string | null, string>([[null, 'project'], ...chain.map((a) => [a.id, `${a.level} #${a.number}`] as [string, string]), [w.id, 'this item']]);
  const rows = await sql<(Reference & { work_item_id: string | null })[]>`
    select l.id, l.external_id, l.kind, l.title, l.url, l.state, l.work_item_id, l.in_context, l.artifact_path, s.name as source,
      ${opts.content ? sql`l.content` : sql`null`} as content
    from external_links l left join integrations s on s.id = l.source_id
    where l.project_id = ${w.project_id}
      and (l.work_item_id is null or l.work_item_id = any(${[...origins.keys()].filter(Boolean) as string[]}))
      and l.kind not in ('github_pr', 'github_issue', 'bitbucket_pr', 'bitbucket_issue')
      ${opts.onlyInContext ? sql`and l.in_context and l.content is not null` : sql``}`;
  const order = [...origins.keys()];
  return rows
    .map((r) => ({ ...r, origin: origins.get(r.work_item_id) ?? 'project' }))
    .sort((a, b) => order.indexOf(a.work_item_id) - order.indexOf(b.work_item_id) || a.title.localeCompare(b.title));
}

/** A short block for prompts and harness handoffs. */
export async function sourcesBrief(w: WorkItem) {
  const sources = await listSources(w.project_id);
  if (!sources.length) return '';
  const { areas, from } = await effectiveAreas(w);
  return [
    '# Connected sources',
    ...sources.map((s) => `- ${describeSource(s as never)}`),
    areas.length ? `\nThis work happens in: ${areas.join(', ')} (from ${from}). Change code or tickets only there.` : '',
  ].join('\n');
}
