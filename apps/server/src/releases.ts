// Releases (versions). A release has a version, notes (the project doc releases/<version>.md) and the work in it:
// found in (bugs seen in that version), fixed in (planned to go out in it) and shipped in (went out with it).
// Shipping a release stamps "shipped in" on every item planned for it that is done or has reached the release stage; the rest stay behind, listed.
// A release is referred to as KEY@version, e.g. HEL@1.4.0.
import type postgres from 'postgres';
import { sql } from './db.ts';
import { httpError } from './auth.ts';
import { logActivity } from './activity.ts';
import { publish } from './hub.ts';
import { getOrCreateArtifact, writeVersion } from './artifacts.ts';
import { STAGES } from './domain.ts';

export const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/;
export type Release = { id: string; project_id: string; version: string; name: string; status: 'planned' | 'released'; target_date: string | null; released_at: string | null };
export const notesPath = (version: string) => `releases/${version}.md`;

/** "HEL@1.4.0" -> { project: 'HEL', version: '1.4.0' } */
export function parseReleaseRef(ref: string) {
  const m = ref.trim().match(/^([A-Za-z][A-Za-z0-9]*)@(.+)$/);
  if (!m || !VERSION.test(m[2])) throw httpError(400, 'Refer to a release as KEY@version, e.g. HEL@1.4.0');
  return { project: m[1].toUpperCase(), version: m[2] };
}

export async function getRelease(projectId: string, version: string) {
  const [r] = await sql<Release[]>`select * from releases where project_id = ${projectId} and version = ${version}`;
  if (!r) throw httpError(404, `No release ${version}`);
  return r;
}

/** A version string (or null) to a release id in this project. */
export async function releaseId(projectId: string, version: string | null | undefined) {
  if (version === undefined) return undefined;
  if (version === null || version === '') return null;
  return (await getRelease(projectId, version)).id;
}

export async function listReleases(projectId: string) {
  return sql`
    select r.*, u.name as released_by_name,
      (select count(*)::int from work_items w where w.fixed_in = r.id and w.status <> 'dropped') as planned,
      (select count(*)::int from work_items w where w.shipped_in = r.id) as shipped,
      (select count(*)::int from work_items w where w.found_in = r.id) as found,
      (select count(*)::int from work_items w where w.found_in = r.id and w.status = 'active') as open_bugs,
      (select a.id from artifacts a where a.project_id = r.project_id and a.work_item_id is null and a.path = 'releases/' || r.version || '.md') as notes_id
    from releases r left join users u on u.id = r.released_by
    where r.project_id = ${projectId}
    order by r.status = 'released', coalesce(r.released_at, r.created_at) desc`;
}

const ITEM_COLS = sql`w.id, w.number, w.title, w.level, w.flow_key, w.stage, w.status, w.summary,
  (select version from releases x where x.id = w.found_in) as found_in, (select version from releases x where x.id = w.fixed_in) as fixed_in,
  (select version from releases x where x.id = w.shipped_in) as shipped_in`;

/** Everything about one release: the work planned for it, shipped in it, and found in it. */
export async function releaseDetail(projectId: string, version: string) {
  const r = await getRelease(projectId, version);
  const items = await sql`
    select ${ITEM_COLS} from work_items w
    where w.project_id = ${projectId} and (w.fixed_in = ${r.id} or w.shipped_in = ${r.id} or w.found_in = ${r.id})
    order by w.number`;
  const [notes] = await sql`select id, content, version from artifacts where project_id = ${projectId} and work_item_id is null and path = ${notesPath(version)}`;
  return { ...r, items, notes: notes ?? null };
}

const isBug = (w: { flow_key: string }) => w.flow_key === 'flow-bug';
const shippable = (w: { status: string; stage: string }) => w.status === 'done' || STAGES.indexOf(w.stage as never) >= STAGES.indexOf('release');

/** Draft notes from the work: what's new, what's fixed (and where it was found), what's still known broken. */
export function draftNotes(key: string, r: Release, items: { number: number; title: string; summary: string; flow_key: string; status: string; stage: string; fixed_in: string | null; found_in: string | null; shipped_in: string | null }[]) {
  const ref = (w: { number: number }) => `${key}-${w.number}`;
  const inIt = items.filter((w) => w.shipped_in === r.version || (w.fixed_in === r.version && w.status !== 'dropped'));
  const line = (w: (typeof items)[number]) => `- ${w.title} (${ref(w)})${w.summary ? `: ${w.summary.split('\n')[0]}` : ''}`;
  const known = items.filter((w) => isBug(w) && w.found_in === r.version && w.status === 'active' && w.fixed_in !== r.version);
  return [
    `# ${key} ${r.version}${r.name ? `: ${r.name}` : ''}`,
    '',
    r.released_at ? `Released ${String(r.released_at).slice(0, 10)}.` : `Planned${r.target_date ? ` for ${String(r.target_date).slice(0, 10)}` : ''}.`,
    '',
    '## New and changed',
    ...(inIt.filter((w) => !isBug(w)).map(line).concat(inIt.some((w) => !isBug(w)) ? [] : ['_Nothing yet._'])),
    '',
    '## Fixed',
    ...(inIt.filter(isBug).map((w) => `${line(w)}${w.found_in ? ` · found in ${w.found_in}` : ''}`).concat(inIt.some(isBug) ? [] : ['_Nothing yet._'])),
    '',
    '## Known issues',
    ...(known.map((w) => `${line(w)}${w.fixed_in ? ` · fix planned in ${w.fixed_in}` : ''}`).concat(known.length ? [] : ['_None known._'])),
    '',
  ].join('\n');
}

export async function writeDraftNotes(projectId: string, version: string, userId: string, replace = false) {
  const d = await releaseDetail(projectId, version);
  const [p] = await sql`select key from projects where id = ${projectId}`;
  const a = await getOrCreateArtifact(projectId, null, notesPath(version), userId);
  const [cur] = await sql`select content from artifacts where id = ${a.id}`;
  if (cur.content.trim() && !replace) throw httpError(409, `${notesPath(version)} already has notes: edit them, or redraft to replace them`);
  const out = await writeVersion(a.id, draftNotes(p.key, d, d.items as never), { userId, source: 'human', note: 'drafted from the work items in this release' });
  publish({ projectId, type: 'artifact.updated', id: a.id });
  return { id: a.id, path: notesPath(version), version: out.version };
}

/** Ship: stamp "shipped in" on the work that made it, and say what was left behind. */
/** Marks a planned release released in one statement: whoever runs it second gets a 409, even mid-race. */
export async function claimShip(tx: postgres.TransactionSql | typeof sql, releaseId: string, version: string, userId: string) {
  const [claimed] = await tx`update releases set status = 'released', released_at = now(), released_by = ${userId} where id = ${releaseId} and status = 'planned' returning id`;
  if (!claimed) throw httpError(409, `${version} has already shipped`);
}

export async function shipRelease(projectId: string, version: string, userId: string) {
  const r = await getRelease(projectId, version);
  if (r.status === 'released') throw httpError(409, `${version} has already shipped`);
  const planned = await sql<{ id: string; number: number; title: string; status: string; stage: string }[]>`
    select id, number, title, status, stage from work_items where fixed_in = ${r.id} and status <> 'dropped'`;
  const made = planned.filter(shippable);
  const left = planned.filter((w) => !shippable(w));
  // One statement claims the ship, so two people pressing Ship at once can't both stamp it.
  await sql.begin(async (tx) => {
    await claimShip(tx, r.id, version, userId);
    if (made.length) await tx`update work_items set shipped_in = ${r.id}, updated_at = now() where id = any(${made.map((w) => w.id)})`;
  });
  await logActivity({ projectId, userId, action: 'release.shipped', summary: `shipped ${version} with ${made.length} item(s)${left.length ? `; ${left.length} planned item(s) not ready stay planned for ${version}` : ''}` });
  publish({ projectId, type: 'project.updated' });
  for (const w of made) publish({ projectId, type: 'work_item.updated', id: w.id });
  return { shipped: made.map((w) => w.number), left_behind: left.map((w) => ({ number: w.number, title: w.title, stage: w.stage })) };
}
