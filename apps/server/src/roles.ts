// Project roles: the hats people wear. Each project owns its set (seeded from
// ROLE_PRESET); flows refer to roles by key, members hold a list of keys.
import { httpError } from './auth.ts';
import { sql } from './db.ts';
import { ROLE_PRESET, ROLE_SUGGESTIONS, type FlowDef, type RoleDef } from './domain.ts';
import { listLibrary } from './library.ts';

export type ProjectRole = RoleDef & { position: number };
export type RoleUse = { flow: string; step: string; title: string; as: 'signer' | 'optional signer' | 'owner' };

export async function listRoles(projectId: string): Promise<ProjectRole[]> {
  return sql<ProjectRole[]>`
    select key, label, name, description, color, position from project_roles
    where project_id = ${projectId} order by position, created_at`;
}

export async function seedRoles(projectId: string, roles: RoleDef[] = ROLE_PRESET) {
  for (const [i, r] of roles.entries())
    await sql`
      insert into project_roles (project_id, key, label, name, description, color, position)
      values (${projectId}, ${r.key}, ${r.label}, ${r.name}, ${r.description}, ${r.color}, ${i})
      on conflict do nothing`;
}

/** Throws 400 if any key is not a role of this project. */
export async function assertRoles(projectId: string, keys: string[]) {
  if (!keys.length) return;
  const known = new Set((await listRoles(projectId)).map((r) => r.key));
  const unknown = [...new Set(keys)].filter((k) => !known.has(k));
  if (unknown.length) throw httpError(400, `Unknown role${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}. Add ${unknown.length > 1 ? 'them' : 'it'} under People & roles first.`);
}

/** Every role key a flow refers to, with where. */
export function flowRoleUses(flow: FlowDef): Map<string, RoleUse[]> {
  const uses = new Map<string, RoleUse[]>();
  const add = (key: string, u: RoleUse) => uses.set(key, [...(uses.get(key) ?? []), u]);
  for (const s of flow.steps) {
    const at = { flow: flow.key, step: s.id, title: s.title };
    for (const r of s.gate?.signers ?? []) add(r, { ...at, as: 'signer' });
    for (const r of s.gate?.optionalSigners ?? []) add(r, { ...at, as: 'optional signer' });
    for (const r of s.owners ?? []) if (!s.gate?.signers?.includes(r) && !s.gate?.optionalSigners?.includes(r)) add(r, { ...at, as: 'owner' });
  }
  return uses;
}

/** Where each role is used: in this project's flows, by members and by open invites. */
export async function roleUsage(projectId: string) {
  const usage: Record<string, { flows: RoleUse[]; members: number; invites: number }> = {};
  const at = (k: string) => (usage[k] ??= { flows: [], members: 0, invites: 0 });
  for (const item of await listLibrary(projectId, 'flow')) {
    let flow: FlowDef;
    try { flow = JSON.parse(item.content); } catch { continue; }
    for (const [k, uses] of flowRoleUses(flow)) at(k).flows.push(...uses);
  }
  for (const r of await sql`select unnest(roles) as key, count(*)::int as n from project_members where project_id = ${projectId} group by 1`) at(r.key).members = r.n;
  for (const r of await sql`select unnest(roles) as key, count(*)::int as n from invites where project_id = ${projectId} and accepted_by is null group by 1`) at(r.key).invites = r.n;
  return usage;
}

/** Preset and suggested roles this project does not have yet. */
export function roleSuggestions(current: { key: string }[]) {
  const have = new Set(current.map((r) => r.key));
  return [...ROLE_PRESET.map((r) => ({ ...r, preset: true })), ...ROLE_SUGGESTIONS.map((r) => ({ ...r, preset: false }))].filter((r) => !have.has(r.key));
}
