// The library: skills, agents, flows, roles and prompts. Built-ins are seeded
// from toolkit/ on every start (project_id null); a project customizes by
// saving its own copy under the same type+name, which then wins.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.ts';
import { sql } from './db.ts';
import { BUILTIN_FLOWS, type FlowDef, NO_FLOW } from './domain.ts';
import { applyRoleRules, listRoles } from './roles.ts';

export type LibraryType = 'skill' | 'agent' | 'flow' | 'prompt' | 'role';
export type LibraryItem = {
  id: string;
  project_id: string | null;
  type: LibraryType;
  name: string;
  description: string;
  content: string;
  meta: Record<string, unknown>;
  updated_at: string;
};

export function parseFrontmatter(text: string): { meta: Record<string, unknown>; body: string } {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, unknown> = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    let value: unknown = line.slice(i + 1).trim();
    const v = value as string;
    if (v.startsWith('[') && v.endsWith(']')) value = v.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean);
    else if (v.startsWith('"') && v.endsWith('"')) value = v.slice(1, -1);
    meta[key] = value;
  }
  return { meta, body: m[2].replace(/^\n+/, '') };
}

const read = (...p: string[]) => fs.readFileSync(path.join(config.toolkitDir, ...p), 'utf8');

export async function seedBuiltins() {
  const items: Array<{ type: LibraryType; name: string; description: string; content: string; meta: Record<string, unknown> }> = [];
  const dir = config.toolkitDir;
  for (const name of fs.readdirSync(path.join(dir, 'skills')).sort()) {
    const file = path.join(dir, 'skills', name, 'SKILL.md');
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    const { meta } = parseFrontmatter(text);
    if (name.startsWith('flow-')) continue; // flows are stored as structured definitions below
    items.push({ type: 'skill', name, description: String(meta.description ?? ''), content: text, meta: {} });
  }
  for (const file of fs.readdirSync(path.join(dir, 'agents')).sort()) {
    const text = read('agents', file);
    const { meta } = parseFrontmatter(text);
    items.push({ type: 'agent', name: file.replace(/\.md$/, ''), description: String(meta.description ?? ''), content: text, meta });
  }
  for (const flow of BUILTIN_FLOWS) {
    const docFile = path.join(dir, 'skills', flow.key, 'SKILL.md');
    const doc = fs.existsSync(docFile) ? fs.readFileSync(docFile, 'utf8') : '';
    items.push({ type: 'flow', name: flow.key, description: flow.when, content: JSON.stringify(flow, null, 2), meta: { doc } });
  }
  // Roles are not library items: each project holds its roles (card and rules) in project_roles, seeded from toolkit/roles.
  items.push({ type: 'prompt', name: 'house-rules', description: 'AGENTS.md - rules every agent run receives', content: read('AGENTS.md'), meta: {} });
  items.push({ type: 'prompt', name: 'roles-matrix', description: 'Who does what across the artifact chain', content: read('roles', 'README.md'), meta: {} });
  items.push({ type: 'prompt', name: 'method', description: 'PROJECT.md - why the method looks like this', content: read('PROJECT.md'), meta: {} });

  await sql.begin(async (tx) => {
    for (const it of items) {
      await tx`
        insert into library_items (project_id, type, name, description, content, meta)
        values (null, ${it.type}, ${it.name}, ${it.description}, ${it.content}, ${tx.json(it.meta as never)})
        on conflict (coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid), type, name)
        do update set description = excluded.description, content = excluded.content, meta = excluded.meta, updated_at = now()`;
    }
  });
  const { backfillBuiltinRoles } = await import('./roles.ts');
  await backfillBuiltinRoles();
  // Projects from before context docs: start their context docs once (a project's setting marks it done).
  const { ensureContextArtifacts } = await import('./context.ts');
  for (const { id } of await sql`select id from projects where not (settings ? 'context_started')`) {
    await ensureContextArtifacts(id);
    await sql`update projects set settings = settings || '{"context_started": true}'::jsonb where id = ${id}`;
  }
  return items.length;
}

/** Built-ins merged with project overrides; overrides win. */
export async function listLibrary(projectId: string, type?: LibraryType) {
  const rows = await sql<LibraryItem[]>`
    select * from library_items
    where (project_id is null or project_id = ${projectId}) ${type ? sql`and type = ${type}` : sql``}
    order by type, name, project_id nulls first`;
  const byKey = new Map<string, LibraryItem & { overridden?: boolean; builtin: boolean }>();
  for (const r of rows) {
    const key = `${r.type}:${r.name}`;
    const prev = byKey.get(key);
    byKey.set(key, { ...r, builtin: r.project_id === null, overridden: !!prev || undefined });
  }
  return [...byKey.values()];
}

export async function getLibraryItem(projectId: string, type: LibraryType, name: string) {
  const [row] = await sql<LibraryItem[]>`
    select * from library_items where type = ${type} and name = ${name}
      and (project_id is null or project_id = ${projectId})
    order by project_id nulls last limit 1`;
  return row;
}

/** The flow as written in the library (built-in or the project's own copy). */
export async function getRawFlow(projectId: string, key: string): Promise<FlowDef> {
  if (key === 'none') return NO_FLOW;
  const item = await getLibraryItem(projectId, 'flow', key);
  if (!item) throw Object.assign(new Error(`Unknown flow ${key}`), { statusCode: 400 });
  return JSON.parse(item.content) as FlowDef;
}

/** The flow as the project runs it: the library flow plus its roles' rules (gates they sign, stages they own, artifacts they produce). */
export async function getFlow(projectId: string, key: string): Promise<FlowDef> {
  const flow = await getRawFlow(projectId, key);
  return flow.steps.length ? applyRoleRules(flow, await listRoles(projectId)) : flow;
}

export function skillBody(content: string) {
  return parseFrontmatter(content).body;
}
