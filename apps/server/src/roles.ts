// Project roles: the hats people wear. One definition per role:
// - built in: the role card toolkit/roles/<key>.md (frontmatter = key, label, name, color, description, rules; body = card),
// - in a project: its project_roles row, copied from the card and then edited under People & roles.
// Flows refer to roles by key; a role's rules add it to every flow of the project (applyRoleRules).
import fs from 'node:fs';
import path from 'node:path';
import { httpError } from './auth.ts';
import { config } from './config.ts';
import { sql } from './db.ts';
import { EMPTY_RULES, ROLE_COLORS, STAGES, type FlowDef, type FlowStep, type RoleColor, type RoleDef, type RoleRules } from './domain.ts';
import { listLibrary, parseFrontmatter } from './library.ts';

export type ProjectRole = RoleDef & { position: number };
export type BuiltinRole = RoleDef & { preset: boolean; order: number };
export type RoleUse = { flow: string; step: string; title: string; as: 'signer' | 'optional signer' | 'owner' };

const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : []);

/** Rules from card frontmatter: signs, may-sign, owns-stages, produces (path@stage), flows. */
export function rulesFromMeta(meta: Record<string, unknown>): RoleRules {
  return {
    signs: list(meta.signs),
    maySign: list(meta['may-sign']),
    ownsStages: list(meta['owns-stages']),
    produces: list(meta.produces).map((p) => {
      const [file, stage = 'specify'] = p.split('@');
      return { path: file.trim(), stage: stage.trim() };
    }),
    flows: list(meta.flows),
    // context: [architecture.md] or [architecture.md@index]; stored under context/
    context: list(meta.context).map((c) => {
      const [file, include = 'always'] = c.split('@');
      return { path: contextPath(file.trim()), include: include.trim() === 'index' ? 'index' as const : 'always' as const };
    }),
  };
}

/** Context docs live under context/: "architecture.md" becomes "context/architecture.md". */
export function contextPath(p: string) {
  const clean = p.trim().replace(/^\/+/, '').replace(/^context\//i, 'context/');
  return clean.startsWith('context/') ? clean : `context/${clean}`;
}

export function parseRoleCard(text: string, fallbackKey: string): BuiltinRole {
  const { meta, body } = parseFrontmatter(text);
  const key = String(meta.key ?? fallbackKey);
  const color = (ROLE_COLORS as readonly string[]).includes(String(meta.color)) ? (meta.color as RoleColor) : 'stone';
  return {
    key, label: String(meta.label ?? key.toUpperCase()), name: String(meta.name ?? body.match(/^#\s+(.+)$/m)?.[1] ?? key),
    description: String(meta.description ?? ''), color, card: body, rules: rulesFromMeta(meta),
    preset: meta.preset === 'true', order: Number(meta.order ?? 99),
  };
}

/** A role as a card file: the frontmatter carries everything but the card text. Export and the toolkit use the same format. */
export function roleCardFile(r: RoleDef & { preset?: boolean }) {
  const rules = { ...EMPTY_RULES, ...r.rules };
  const arr = (a: string[]) => `[${a.join(', ')}]`;
  return [
    '---', `key: ${r.key}`, `label: ${r.label}`, `name: ${r.name}`, `color: ${r.color}`,
    `description: ${r.description.replace(/\n/g, ' ')}`,
    `signs: ${arr(rules.signs)}`, `may-sign: ${arr(rules.maySign)}`, `owns-stages: ${arr(rules.ownsStages)}`,
    `produces: ${arr(rules.produces.map((p) => `${p.path}@${p.stage}`))}`,
    ...(rules.flows.length ? [`flows: ${arr(rules.flows)}`] : []),
    ...(rules.context.length ? [`context: ${arr(rules.context.map((c) => `${c.path.replace(/^context\//, '')}${c.include === 'index' ? '@index' : ''}`))}`] : []),
    '---', r.card.trim() || `# ${r.name}\n\n${r.description}`, '',
  ].join('\n');
}

let cache: BuiltinRole[] | undefined;
/** The built-in roles, read from the role cards. Preset ones seed every new project; the rest are suggestions. */
export function builtinRoles(): BuiltinRole[] {
  if (cache) return cache;
  const dir = path.join(config.toolkitDir, 'roles');
  cache = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md')
    .map((f) => parseRoleCard(fs.readFileSync(path.join(dir, f), 'utf8'), f.replace(/\.md$/, '')))
    .sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
  return cache;
}
export const presetRoles = () => builtinRoles().filter((r) => r.preset);

export async function listRoles(projectId: string): Promise<ProjectRole[]> {
  const rows = await sql<ProjectRole[]>`
    select key, label, name, description, color, card, rules, position from project_roles
    where project_id = ${projectId} order by position, created_at`;
  return rows.map((r) => ({ ...r, rules: { ...EMPTY_RULES, ...r.rules } }));
}

/**
 * Roles a project added before role cards carried rules (rules still '{}', the column default) get the rules,
 * and if empty the card, of the built-in with the same key. Saved rules are a full object, so they are never touched.
 */
export async function backfillBuiltinRoles() {
  for (const b of builtinRoles()) {
    await sql`
      update project_roles set rules = ${sql.json({ ...EMPTY_RULES, ...b.rules } as never)},
        card = case when card = '' then ${b.card} else card end
      where key = ${b.key} and rules = '{}'::jsonb`;
    // Roles saved before roles owned context docs: give them the card's context docs once (the key marks it done).
    await sql`
      update project_roles set rules = rules || ${sql.json({ context: b.rules.context } as never)}
      where key = ${b.key} and rules <> '{}'::jsonb and not (rules ? 'context')`;
  }
}

export async function seedRoles(projectId: string, roles: RoleDef[] = presetRoles()) {
  for (const [i, r] of roles.entries())
    await sql`
      insert into project_roles (project_id, key, label, name, description, color, card, rules, position)
      values (${projectId}, ${r.key}, ${r.label}, ${r.name}, ${r.description}, ${r.color}, ${r.card}, ${sql.json(r.rules as never)}, ${i})
      on conflict do nothing`;
}

/** Throws 400 if any key is not a role of this project. */
export async function assertRoles(projectId: string, keys: string[]) {
  if (!keys.length) return;
  const known = new Set((await listRoles(projectId)).map((r) => r.key));
  const unknown = [...new Set(keys)].filter((k) => !known.has(k));
  if (unknown.length) throw httpError(400, `Unknown role${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}. Add ${unknown.length > 1 ? 'them' : 'it'} under People & roles first.`);
}

/** Throws 400 on rules that could never apply. */
export function assertRules(rules: RoleRules) {
  for (const s of rules.ownsStages) if (!(STAGES as readonly string[]).includes(s)) throw httpError(400, `Unknown stage ${s}`);
  for (const p of rules.produces) {
    if (!/^\/?[a-z0-9][a-z0-9/_.-]*\.md$/i.test(p.path)) throw httpError(400, `Artifact "${p.path}": a markdown path like architecture.md`);
    if (!(STAGES as readonly string[]).includes(p.stage)) throw httpError(400, `Unknown stage ${p.stage} for ${p.path}`);
  }
  for (const c of rules.context ?? []) {
    if (!CONTEXT_DOC_PATH.test(c.path)) throw httpError(400, `Context doc "${c.path}": a markdown path under context/, like context/architecture.md`);
  }
}

export const CONTEXT_DOC_PATH = /^context\/[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)*\.md$/;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * The flow as this project runs it: each role's rules added on top. A role that signs a gate key becomes a
 * required signer of every gate with that key; one that owns a stage becomes an owner of its steps; each
 * artifact it produces becomes a doc step it owns, placed before that stage's gates. Artifacts are only added
 * to flows that have the stage (a bug fix has no specify stage, so no architecture note).
 */
export function applyRoleRules(flow: FlowDef, roles: Pick<RoleDef, 'key' | 'label' | 'rules'>[]): FlowDef {
  if (!flow.steps.length) return flow;
  const steps: FlowStep[] = flow.steps.map((s) => ({ ...s, owners: [...s.owners], gate: s.gate ? { ...s.gate, signers: [...s.gate.signers], optionalSigners: [...(s.gate.optionalSigners ?? [])] } : undefined }));
  const addTo = (a: string[], k: string) => { if (!a.includes(k)) a.push(k); };
  for (const r of roles) {
    const rules = { ...EMPTY_RULES, ...r.rules };
    if (rules.flows.length && !rules.flows.includes(flow.key)) continue;
    for (const s of steps) {
      if (s.gate && rules.signs.includes(s.gate.key)) {
        addTo(s.gate.signers, r.key);
        s.gate.optionalSigners = s.gate.optionalSigners!.filter((x) => x !== r.key);
        addTo(s.owners, r.key);
      } else if (s.gate && rules.maySign.includes(s.gate.key) && !s.gate.signers.includes(r.key)) addTo(s.gate.optionalSigners!, r.key);
      if (s.kind !== 'gate' && rules.ownsStages.includes(s.stage)) addTo(s.owners, r.key);
    }
    for (const p of rules.produces) {
      const order = STAGES.indexOf(p.stage as never);
      if (!steps.some((s) => s.stage === p.stage)) continue;
      if (steps.some((s) => s.artifact === p.path)) {
        for (const s of steps) if (s.artifact === p.path) addTo(s.owners, r.key);
        continue;
      }
      const step: FlowStep = {
        id: `${r.key}-${slug(p.path.replace(/\.md$/, ''))}`, stage: p.stage as FlowStep['stage'], kind: 'doc', owners: [r.key],
        title: p.title || `${p.path} (${r.label})`, artifact: p.path, optional: !!p.optional,
        hint: `Added by the ${r.label} role's flow rules (People & roles).`,
      };
      if (steps.some((s) => s.id === step.id)) continue;
      // Before the first gate of that stage, else after the last step at or before it.
      let at = steps.findIndex((s) => s.stage === p.stage && s.kind === 'gate');
      if (at < 0) at = steps.reduce((last, s, i) => (STAGES.indexOf(s.stage) <= order ? i : last), -1) + 1;
      steps.splice(at, 0, step);
    }
  }
  return { ...flow, steps };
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

/**
 * Where each role is used: in this project's flows (as written, so a role is never blocked from removal by its own
 * rules), where its rules put it (ruled), by members and by open invites.
 */
export async function roleUsage(projectId: string) {
  const usage: Record<string, { flows: RoleUse[]; ruled: RoleUse[]; members: number; invites: number }> = {};
  const at = (k: string) => (usage[k] ??= { flows: [], ruled: [], members: 0, invites: 0 });
  const roles = await listRoles(projectId);
  for (const item of await listLibrary(projectId, 'flow')) {
    let flow: FlowDef;
    try { flow = JSON.parse(item.content); } catch { continue; }
    const written = flowRoleUses(flow);
    for (const [k, uses] of written) at(k).flows.push(...uses);
    for (const [k, uses] of flowRoleUses(applyRoleRules(flow, roles))) {
      const plain = written.get(k) ?? [];
      at(k).ruled.push(...uses.filter((u) => !plain.some((p) => p.step === u.step && p.as === u.as)));
    }
  }
  for (const r of await sql`select unnest(roles) as key, count(*)::int as n from project_members where project_id = ${projectId} group by 1`) at(r.key).members = r.n;
  for (const r of await sql`select unnest(roles) as key, count(*)::int as n from invites where project_id = ${projectId} and accepted_by is null group by 1`) at(r.key).invites = r.n;
  return usage;
}

/** Built-in roles this project does not have yet. */
export function roleSuggestions(current: { key: string }[]) {
  const have = new Set(current.map((r) => r.key));
  return builtinRoles().filter((r) => !have.has(r.key));
}
