// Demo data: a "Helion" project that dogfoods this repo's own next work.
// Idempotent: does nothing if the project already exists. Uses the HTTP API in-process,
// so every rule (roles, gates, numbering) applies exactly as it does for real users.
//   DEMO_PASSWORD (default helion-demo) is used for all demo accounts.
import { sql, migrate } from './db.ts';
import { seedBuiltins } from './library.ts';
import { buildApp } from './app.ts';

const password = process.env.DEMO_PASSWORD ?? 'helion-demo';
const people = [
  { key: 'po', email: 'po@helion.local', name: 'Priya (PO)', access: 'admin', roles: ['po', 'pm'] },
  { key: 'ba', email: 'ba@helion.local', name: 'Ben (BA/UX)', access: 'editor', roles: ['ba', 'ux'] },
  { key: 'dev', email: 'dev@helion.local', name: 'Dana (Dev)', access: 'editor', roles: ['dev'] },
  { key: 'qa', email: 'qa@helion.local', name: 'Quinn (QA)', access: 'editor', roles: ['qa'] },
];

await migrate();
await seedBuiltins();
const app = await buildApp();
const jar: Record<string, string> = {};
async function call(who: string, method: string, url: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: jar[who] ? { cookie: jar[who] } : {} });
  const set = res.headers['set-cookie'];
  if (set) jar[who] = (Array.isArray(set) ? set[0] : set).split(';')[0];
  const body = res.body ? JSON.parse(res.body) : null;
  if (res.statusCode >= 400) throw new Error(`${method} ${url}: ${res.statusCode} ${body?.message ?? res.body}`);
  return body;
}

try {
  const [exists] = await sql`select 1 from projects where key = 'HEL'`;
  if (exists) {
    console.log('Project HEL already exists; nothing to do.');
  } else {
    const ids: Record<string, string> = {};
    for (const p of people) {
      try {
        ids[p.key] = (await call(p.key, 'POST', '/api/auth/signup', { email: p.email, name: p.name, password })).user.id;
      } catch {
        ids[p.key] = (await call(p.key, 'POST', '/api/auth/login', { email: p.email, password })).user.id;
      }
    }
    await call('po', 'POST', '/api/projects', {
      key: 'HEL', name: 'Helion',
      description: 'The workspace that builds itself: humans orchestrate, agents work, humans review.',
      roles: ['po', 'pm'],
    });
    for (const p of people.slice(1)) {
      const inv = await call('po', 'POST', '/api/projects/HEL/invites', { access: p.access, roles: p.roles });
      await call(p.key, 'POST', `/api/invites/${inv.token}/accept`);
    }

    const item = (title: string, flow_key: string, summary: string, who = 'po') =>
      call(who, 'POST', '/api/projects/HEL/work-items', { title, flow_key, summary });
    const doc = async (itemId: string, path: string, content: string, who = 'po') => {
      const w = await call(who, 'GET', `/api/work-items/${itemId}`);
      const a = w.artifacts.find((x: { path: string }) => x.path === path);
      if (a) await call(who, 'PUT', `/api/artifacts/${a.id}`, { content, note: 'seed' });
      else await call(who, 'POST', '/api/projects/HEL/artifacts', { path, content, work_item_id: itemId });
    };

    const scale = await item('Scale realtime collaboration across server instances', 'flow-feature',
      'Collaborative docs live in one process today. Two app instances behind a load balancer would split a room.');
    await doc(scale.id, 'brief.md', `# Brief: scale realtime collaboration

## Problem
Yjs documents are held in memory by the instance that opened them. With two instances, two editors of the
same doc can land on different instances and stop seeing each other's keystrokes until a save.

## Who is affected
Any team that runs more than one app instance (high availability, rolling deploys).

## Outcome we want
Two people on different instances see each other's edits within one second, and no edit is lost on deploy.

## Out of scope
Offline editing. Multi-region.

## Open questions
- Relay Yjs updates through Postgres NOTIFY (8 kB payload limit) or a dedicated table?
- Is sticky routing by artifact id enough for now?
`);
    await call('po', 'POST', `/api/work-items/${scale.id}/steps/frame`, { status: 'done', note: 'framed in seed' });
    await call('po', 'POST', `/api/work-items/${scale.id}/runs`, { stepId: 'grill', agent: 'elephant', skill: 'grill' });
    await call('dev', 'POST', `/api/work-items/${scale.id}/messages`, {
      body: 'Sticky sessions would buy us time, but rolling deploys still drop the room. I would rather relay updates through a table and keep NOTIFY for the wake-up.',
    });

    const split = await item('Code-split the web bundle', 'flow-lite',
      'The SPA ships as one 1.3 MB chunk. Lazy-load CodeMirror and the library editor.', 'dev');
    await doc(split.id, 'ticket.md', `# Ticket: code-split the web bundle

## Goal
First load under 500 kB gzipped-equivalent of today's 423 kB by lazy-loading the editor.

## Acceptance
- Board and Home render without downloading CodeMirror.
- Opening a doc loads the editor chunk once.
- \`vite build\` prints no chunk-size warning.

## Not doing
Server-side rendering.
`, 'dev');

    const jira = await item('Verify Jira and Bitbucket integrations against live sites', 'flow-feature',
      'Both clients are written to the public APIs but were only exercised against GitHub. Prove them on real sites before anyone relies on them.', 'qa');
    const spike = await item('Decide: Supabase Realtime or plain Postgres LISTEN/NOTIFY', 'flow-spike',
      'Time-boxed spike. Today we use plain Postgres; see docs/adr/0001-stack.md in the repo.', 'po');
    const bug = await item('Run deltas stop streaming after a socket reconnect', 'flow-bug',
      'If the WebSocket reconnects while an agent run is streaming, the run box stays empty until the run finishes.', 'qa');
    await doc(bug.id, 'report.md', `# Bug: run deltas stop after reconnect

## Steps
1. Start any agent run.
2. Kill the network for two seconds (DevTools → offline → online).

## Expected
The run box resumes streaming.

## Actual
It stays empty until the run finishes, then shows the full output.
`, 'qa');

    // Hierarchy: one horizon running its own flow, three arcs that roll up the days above
    // (they were grouped after the work started), and a few sparks.
    const make = (body: object) => call('po', 'POST', '/api/projects/HEL/work-items', body);
    const horizon = await make({ level: 'horizon', flow_key: 'flow-horizon', title: 'Teams run their whole delivery in Helion',
      summary: 'From idea to measured outcome without leaving the workspace: humans orchestrate, agents work, humans review.' });
    const arcs = {
      scale: await make({ level: 'arc', flow_key: 'none', parent_id: horizon.id, title: 'Reliable at team scale', summary: 'Several instances, flaky networks, many editors.' }),
      tools: await make({ level: 'arc', flow_key: 'none', parent_id: horizon.id, title: 'Plugs into the tools teams already use', summary: 'Jira, Bitbucket, GitHub and coding agents.' }),
      fast: await make({ level: 'arc', flow_key: 'none', parent_id: horizon.id, title: 'Fast and light to open', summary: 'First load and navigation feel instant.' }),
    };
    const under = (id: string, parent_id: string) => call('po', 'PATCH', `/api/work-items/${id}`, { parent_id });
    await under(scale.id, arcs.scale.id);
    await under(spike.id, arcs.scale.id);
    await under(bug.id, arcs.scale.id);
    await under(jira.id, arcs.tools.id);
    await under(split.id, arcs.fast.id);
    for (const title of ['Measure the current chunk sizes', 'Lazy-load the doc editor', 'Add a bundle-size check to CI'])
      await call('dev', 'POST', '/api/projects/HEL/work-items', { level: 'spark', parent_id: split.id, title });

    // This repository is the project's work source. Add a token under Sources to let agents read it.
    await call('po', 'POST', '/api/projects/HEL/sources', { kind: 'github', name: 'helion', purposes: ['context', 'work'], notes: 'The Helion monorepo: apps/server (Fastify, Postgres) and apps/web (React).', config: { owner: 'fourscience', repo: 'helion' } });

    console.log('Seeded project HEL with', people.length, 'people. Sign in with any of:');
    for (const p of people) console.log(`  ${p.email} / ${password}  (${p.roles.join(', ')})`);
  }
} finally {
  // Let in-flight mock runs finish writing before closing the pool.
  await new Promise((r) => setTimeout(r, 1500));
  await app.close();
  await sql.end();
}
