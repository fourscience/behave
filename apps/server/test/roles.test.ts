// Roles have one definition (the role card) and can take part in every flow through their rules.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql, migrate } from '../src/db.ts';
import { seedBuiltins } from '../src/library.ts';
import { buildApp } from '../src/app.ts';
import { applyRoleRules, builtinRoles, parseRoleCard, roleCardFile } from '../src/roles.ts';
import { BUILTIN_FLOWS, EMPTY_RULES } from '../src/domain.ts';

let app: FastifyInstance;
const jar: Record<string, string> = {};
async function call(who: string, method: string, url: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: jar[who] ? { cookie: jar[who] } : {} });
  const set = res.headers['set-cookie'];
  if (set) jar[who] = (Array.isArray(set) ? set[0] : set).split(';')[0];
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

beforeAll(async () => {
  await sql`drop schema public cascade`;
  await sql`create schema public`;
  await migrate();
  await seedBuiltins();
  app = await buildApp();
  await call('a', 'POST', '/api/auth/signup', { email: 'a@example.com', name: 'Ada', password: 'password1' });
  await call('a', 'POST', '/api/projects', { key: 'ROL', name: 'Roles', roles: ['po', 'dev', 'qa'] });
});
afterAll(async () => {
  await app?.close();
  await sql.end();
});

const feature = BUILTIN_FLOWS.find((f) => f.key === 'flow-feature')!;
const bug = BUILTIN_FLOWS.find((f) => f.key === 'flow-bug')!;

describe('role cards are the single definition', () => {
  it('the preset comes from the cards, each with its card text', () => {
    const preset = builtinRoles().filter((r) => r.preset).map((r) => r.key);
    expect(preset).toEqual(['po', 'pm', 'ba', 'ux', 'qa', 'dev']);
    const po = builtinRoles().find((r) => r.key === 'po')!;
    expect(po.name).toBe('Product Owner');
    expect(po.card).toMatch(/^# Product Owner/);
    expect(po.card).not.toMatch(/^---/);
  });

  it('a card file round-trips: export writes what the toolkit reads', () => {
    const arch = builtinRoles().find((r) => r.key === 'architect')!;
    const again = parseRoleCard(roleCardFile(arch), 'x');
    expect(again).toMatchObject({ key: 'architect', label: arch.label, name: arch.name, color: arch.color, description: arch.description, rules: arch.rules });
    expect(again.card.trim()).toBe(arch.card.trim());
  });

  it('a new project gets the preset with cards; no role library items exist', async () => {
    const r = await call('a', 'GET', '/api/projects/ROL/roles');
    expect(r.body.roles.map((x: { key: string }) => x.key)).toEqual(['po', 'pm', 'ba', 'ux', 'qa', 'dev']);
    expect(r.body.roles[0].card).toMatch(/Product Owner/);
    expect(r.body.suggestions.map((x: { key: string }) => x.key)).toContain('architect');
    expect((await call('a', 'GET', '/api/projects/ROL/library?type=role')).body).toEqual([]);
    expect((await call('a', 'PUT', '/api/projects/ROL/library/role/po', { content: '# PO' })).status).toBe(400);
  });

  it('the exported role file is the card with its frontmatter', async () => {
    const { exportFiles } = await import('../src/export.ts');
    const [p] = await sql`select id from projects where key = 'ROL'`;
    const files = await exportFiles(p.id);
    expect(files['roles/po.md']).toMatch(/^---\nkey: po\nlabel: PO\n/);
    expect(files['roles/po.md']).toMatch(/# Product Owner/);
  });
});

describe('role rules shape the flows', () => {
  const rules = (r: Partial<typeof EMPTY_RULES>) => ({ ...EMPTY_RULES, ...r });

  it('a required signer joins every gate with that key, an optional one only co-signs', () => {
    const f = applyRoleRules(feature, [{ key: 'lead', label: 'Lead', rules: rules({ signs: ['G2'], maySign: ['G4'] }) }]);
    const g2 = f.steps.find((s) => s.id === 'g2')!;
    expect(g2.gate!.signers).toContain('lead');
    expect(g2.owners).toContain('lead');
    expect(f.steps.find((s) => s.id === 'g4')!.gate!.optionalSigners).toContain('lead');
    expect(f.steps.find((s) => s.id === 'g4')!.gate!.signers).not.toContain('lead');
    // The written flow is left alone.
    expect(feature.steps.find((s) => s.id === 'g2')!.gate!.signers).not.toContain('lead');
  });

  it('an owned stage adds the role to its steps; a produced artifact becomes a doc step before that stage\'s gate', () => {
    const arch = builtinRoles().find((r) => r.key === 'architect')!;
    const f = applyRoleRules(feature, [arch]);
    const ids = f.steps.map((s) => s.id);
    const step = f.steps.find((s) => s.id === 'architect-architecture')!;
    expect(step).toMatchObject({ kind: 'doc', stage: 'specify', artifact: 'architecture.md', owners: ['architect'] });
    expect(ids.indexOf('architect-architecture')).toBeLessThan(ids.indexOf('g2'));
    expect(ids.indexOf('architect-architecture')).toBeGreaterThan(ids.indexOf('review-brief'));
    expect(f.steps.find((s) => s.id === 'slices')!.owners).toContain('architect');
    expect(f.steps.find((s) => s.id === 'g2')!.gate!.optionalSigners).toContain('architect');
    // A bug fix has no specify stage: no architecture note there.
    expect(applyRoleRules(bug, [arch]).steps.some((s) => s.artifact === 'architecture.md')).toBe(false);
  });

  it('rules can be limited to some flows', () => {
    const r = [{ key: 'lead', label: 'Lead', rules: rules({ signs: ['G3'], flows: ['flow-bug'] }) }];
    expect(applyRoleRules(bug, r).steps.find((s) => s.id === 'g3')!.gate!.signers).toContain('lead');
    expect(applyRoleRules(BUILTIN_FLOWS.find((f) => f.key === 'flow-lite')!, r).steps.find((s) => s.id === 'g3')!.gate!.signers).not.toContain('lead');
  });

  it('adding a lead that must sign G2 changes how open work runs, without pulling finished stages back', async () => {
    const early = await call('a', 'POST', '/api/projects/ROL/work-items', { title: 'Early feature', flow_key: 'flow-feature' });
    const late = await call('a', 'POST', '/api/projects/ROL/work-items', { title: 'Late feature', flow_key: 'flow-feature' });
    expect((await call('a', 'POST', `/api/work-items/${late.body.id}/move`, { stage: 'specify' })).status).toBe(409); // G1 blocks
    // Everything before build is finished on the late one.
    const before = feature.steps.filter((s) => ['discover', 'shape', 'specify', 'plan'].includes(s.stage)).map((s) => s.id);
    await sql`update work_item_steps set status = 'done' where work_item_id = ${late.body.id} and step_id = any(${before})`;
    await sql`update gates set status = 'approved' where work_item_id = ${late.body.id}`;
    const { recompute } = await import('../src/workitems.ts');
    expect((await recompute(late.body.id)).stage).toBe('build');

    const add = await call('a', 'POST', '/api/projects/ROL/roles', { key: 'architect', label: 'Arch', name: 'Architect' });
    expect(add.status).toBe(200);
    expect(add.body.rules.produces).toEqual([{ path: 'architecture.md', stage: 'specify' }]);
    expect(add.body.card).toMatch(/# Architect/);
    expect(add.body.description).not.toBe('');
    expect(add.body.color).not.toBe('stone');
    // Adding it is enough: open work gets its step right away, before any rule is edited.
    const now = await call('a', 'GET', `/api/work-items/${early.body.id}`);
    expect(now.body.steps.find((s: { step_id: string }) => s.step_id === 'architect-architecture').status).toBe('todo');
    const lead = await call('a', 'POST', '/api/projects/ROL/roles', { key: 'lead', label: 'Lead', name: 'Lead dev' });
    expect((await call('a', 'PATCH', '/api/projects/ROL/roles/lead', { rules: { signs: ['G2'] } })).status).toBe(200);
    expect(lead.status).toBe(200);

    const e = await call('a', 'GET', `/api/work-items/${early.body.id}`);
    expect(e.body.flow.steps.find((s: { id: string }) => s.id === 'g2').gate.signers).toContain('lead');
    expect(e.body.steps.find((s: { step_id: string }) => s.step_id === 'architect-architecture').status).toBe('todo');
    const l = await call('a', 'GET', `/api/work-items/${late.body.id}`);
    expect(l.body.steps.find((s: { step_id: string }) => s.step_id === 'architect-architecture').status).toBe('skipped');
    expect(l.body.stage).toBe('build');

    const flows = (await call('a', 'GET', '/api/projects/ROL/library?type=flow')).body;
    const f = flows.find((x: { name: string }) => x.name === 'flow-feature');
    expect(JSON.parse(f.effective).steps.some((s: { id: string }) => s.id === 'architect-architecture')).toBe(true);
    expect(JSON.parse(f.content).steps.some((s: { id: string }) => s.id === 'architect-architecture')).toBe(false);

    const usage = (await call('a', 'GET', '/api/projects/ROL/roles')).body.usage;
    expect(usage.lead.ruled.some((u: { step: string; as: string }) => u.step === 'g2' && u.as === 'signer')).toBe(true);
    // Its own rules never block removing it.
    expect((await call('a', 'DELETE', '/api/projects/ROL/roles/lead')).status).toBe(200);
  });

  it('a built-in role added before cards had rules gets them at startup; saved rules are left alone', async () => {
    const [{ id }] = await sql`select id from projects where key = 'ROL'`;
    await sql`insert into project_roles (project_id, key, label, name, position) values (${id}, 'sec', 'Sec', 'Security', 99)`;
    await sql`update project_roles set rules = ${sql.json({ ...EMPTY_RULES } as never)} where project_id = ${id} and key = 'architect'`;
    const { backfillBuiltinRoles } = await import('../src/roles.ts');
    await backfillBuiltinRoles();
    const [sec] = await sql`select rules, card from project_roles where project_id = ${id} and key = 'sec'`;
    expect(sec.rules).toEqual({ ...EMPTY_RULES, ...builtinRoles().find((b) => b.key === 'sec')!.rules });
    expect(sec.card).toMatch(/Security/);
    const [arch] = await sql`select rules from project_roles where project_id = ${id} and key = 'architect'`;
    expect(arch.rules.produces).toEqual([]);
  });

  it('refuses rules that could never apply', async () => {
    expect((await call('a', 'PATCH', '/api/projects/ROL/roles/architect', { rules: { produces: [{ path: '../etc', stage: 'plan' }] } })).status).toBe(400);
    expect((await call('a', 'PATCH', '/api/projects/ROL/roles/architect', { rules: { ownsStages: ['someday'] } })).status).toBe(400);
  });
});
