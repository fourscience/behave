// Actions the elephant proposes from a chat or a work item thread: create or update work items and
// write docs. The elephant never changes anything itself. It ends its reply with a fenced
// `helion-actions` block, which we store on the message as proposals; a human with edit access
// applies them, with their own permissions. Plain text, so it works with every AI provider.
// Gates and steps are not actions: humans own the gates.
import { z } from 'zod';
import { sql } from './db.ts';
import { httpError } from './auth.ts';
import { publish } from './hub.ts';
import { logActivity } from './activity.ts';
import { LEVEL_KEYS, type Level } from './domain.ts';
import { listLibrary } from './library.ts';
import { createWorkItem, getWorkItem, reparent, type WorkItem } from './workitems.ts';
import { getOrCreateArtifact, resolvePath, writeVersion } from './artifacts.ts';
import { docWriteRefusal } from './context.ts';

/**
 * Proposals are written by a model that reads outside text (references, docs), so their paths are narrow:
 * no "..", no dot folders, and project docs only as the glossary or under docs/ - never AGENTS.md,
 * CLAUDE.md or other files a repository export would hand to coding agents.
 */
const SAFE_PATH = 'Not a path the elephant may write: use a work item doc such as brief.md, or /GLOSSARY.md, /docs/… or a context doc /context/…';
function safePath(p: string) {
  const parts = p.replace(/^\//, '').split('/');
  if (parts.some((x) => !x || x.startsWith('.'))) return false;
  // docs/METHOD.md is handed to coding agents by the repository export, like AGENTS.md.
  // Context docs (/context/…) too: agents read them, but a person holding the doc's editor role applies the change.
  if (p.startsWith('/')) return p === '/GLOSSARY.md' || (p.startsWith('/docs/') && p !== '/docs/METHOD.md') || p.startsWith('/context/');
  return true;
}

const itemRef = z.string().trim().min(1).max(60);
const level = z.enum(LEVEL_KEYS as [Level, ...Level[]]);

export const ActionSchema = z.discriminatedUnion('do', [
  z.object({
    do: z.literal('create'),
    ref: z.string().trim().max(30).optional(),
    level: level.optional(),
    title: z.string().trim().min(1).max(200),
    summary: z.string().max(4000).optional(),
    parent: itemRef.optional(),
    flow: z.string().trim().max(60).optional(),
    maturity: z.enum(['idea', 'proof', 'committed']).optional(),
  }),
  z.object({
    do: z.literal('update'),
    item: itemRef,
    title: z.string().trim().min(1).max(200).optional(),
    summary: z.string().max(4000).optional(),
    parent: itemRef.optional(),
  }),
  z.object({
    do: z.literal('write_doc'),
    item: itemRef.optional(),
    path: z.string().trim().min(1).max(200).regex(/^\/?[\w./-]+\.md$/, 'A markdown path such as brief.md or /GLOSSARY.md').refine(safePath, SAFE_PATH),
    content: z.string().min(1).max(200_000),
    mode: z.enum(['replace', 'append']).default('append'),
  }),
]);
export type Action = z.infer<typeof ActionSchema>;
export type StoredAction = Action & { status: 'proposed' | 'applied' | 'failed' | 'dismissed'; result?: { key?: string; workItemId?: string; artifactId?: string; path?: string; version?: number }; error?: string };

const MAX_ACTIONS = 30;
const OPEN = '```helion-actions';

/**
 * Finds the proposal blocks. Doc content often holds code fences of its own, so a block does not end at
 * the first fence: it ends at the first closing fence after which the JSON parses.
 */
function findBlocks(text: string) {
  const blocks: { start: number; end: number; json?: unknown; error?: string }[] = [];
  let from = 0;
  for (;;) {
    const start = text.indexOf(OPEN, from);
    if (start < 0) return blocks;
    const bodyAt = text.indexOf('\n', start);
    if (bodyAt < 0) return [...blocks, { start, end: text.length, error: 'the block is not closed' }];
    let close = bodyAt;
    let found: { end: number; json: unknown } | undefined;
    let error = 'the block is not closed';
    while ((close = text.indexOf('\n```', close + 1)) >= 0) {
      try {
        found = { end: close + 4, json: JSON.parse(text.slice(bodyAt + 1, close)) };
        break;
      } catch (e) {
        error = (e as Error).message;
      }
    }
    if (!found) return [...blocks, { start, end: text.length, error }];
    blocks.push({ start, end: found.end, json: found.json });
    from = found.end;
  }
}

/** Splits a reply into what people read and the actions it proposes. A block we cannot read stays visible with the reason. */
export function parseActions(text: string): { body: string; actions: StoredAction[] | null; error?: string } {
  const blocks = findBlocks(text);
  if (!blocks.length) return { body: text, actions: null };
  const actions: StoredAction[] = [];
  try {
    for (const b of blocks) {
      if (b.error) throw new Error(b.error);
      const list = z.array(ActionSchema).parse(Array.isArray(b.json) ? b.json : [b.json]);
      actions.push(...list.map((a) => ({ ...a, status: 'proposed' as const })));
    }
    if (actions.length > MAX_ACTIONS) throw new Error(`at most ${MAX_ACTIONS} changes at a time`);
    if (actions.some((a) => a.do === 'update' && a.title === undefined && a.summary === undefined && a.parent === undefined)) throw new Error('an update changes the title, summary or parent');
    const refs = actions.flatMap((a) => (a.do === 'create' && a.ref ? [a.ref.replace(/^#/, '')] : []));
    if (new Set(refs).size !== refs.length) throw new Error('two creates use the same ref');
  } catch (e) {
    const why = e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join('.') || 'change'}: ${i.message}`).slice(0, 3).join('; ') : (e as Error).message;
    return { body: `${text.trim()}\n\n_(Helion could not read the proposed actions: ${why})_`, actions: null, error: why };
  }
  let body = '';
  let at = 0;
  for (const b of blocks) { body += text.slice(at, b.start); at = b.end; }
  body = (body + text.slice(at)).trim() || 'Proposed changes:';
  return { body, actions: actions.length ? actions : null };
}

/** The part of the elephant's system prompt that teaches it to propose actions. */
export async function actionsPrompt(projectId: string, projectKey: string, inItem: boolean) {
  const flows = (await listLibrary(projectId, 'flow')).map((f) => f.name).sort();
  const here = inItem ? ' or "this" (the work item of this thread)' : '';
  return [
    '\n# Proposing changes',
    'You can propose changes to the project. You never apply them: a human reviews your proposal and applies it with one click.',
    'To propose, end your reply with ONE fenced block tagged helion-actions holding a JSON array, and say in one plain line before it what it does:',
    '```helion-actions',
    `[{"do":"create","ref":"h1","level":"horizon","title":"Teams run their delivery in Helion","summary":"Why it matters","flow":"none"},`,
    ` {"do":"create","ref":"a1","level":"arc","parent":"#h1","title":"Onboarding without help"},`,
    ` {"do":"write_doc","item":"#a1","path":"arc.md","content":"# Arc: Onboarding without help\\n…","mode":"replace"}]`,
    '```',
    'Actions:',
    `- create: a work item. level is horizon, arc, ray, slice or spark (levels only go down: horizon > arc > ray > slice > spark; any level can be skipped). parent is a work item key such as ${projectKey}-12, "#ref" of an earlier create in the same block${here}. Leave parent out for top level. flow is optional: one of ${flows.join(', ')}, or "none" for a horizon or arc that only rolls up its children. ref names the item for later actions in the block. maturity "idea" marks an ambitious idea not yet bet on (it stays in sunrise until its G1 commits it); leave it out for committed work.`,
    `- update: change the title, summary or parent of a work item ("item" as above; parent "none" moves it to the top).`,
    `- write_doc: write a markdown document of a work item (item as above) as a new version, e.g. brief.md, arcs.md, rays.md, spec.md. Leave item out and start the path with "/" for a project document such as /GLOSSARY.md. mode is "append" unless you say "replace", which writes the whole document: replace only a document you can see in full here (Helion refuses otherwise). You may write to project documents only as /GLOSSARY.md, under /docs/ (e.g. /docs/adr/0003-name.md), or to a context doc under /context/ (e.g. /context/project.md); a context doc is applied only by someone holding one of its editor roles.`,
    'Rules: propose only what the human asked for or agreed to, and use the glossary terms. Keep titles short and summaries to one or two sentences. Never propose signing gates or completing steps: humans own the gates. If something is unclear, ask one question instead of proposing.',
  ].join('\n');
}

type Home = { projectId: string; workItemId: string | null };

async function findItem(projectId: string, projectKey: string, ref: string, refs: Map<string, WorkItem>, home: Home): Promise<WorkItem> {
  if (ref.startsWith('#') && !/^#\d+$/.test(ref)) {
    const w = refs.get(ref.slice(1));
    if (!w) throw new Error(`${ref} is not created earlier in this proposal`);
    return w;
  }
  if (ref.startsWith('#') && refs.has(ref.slice(1))) return refs.get(ref.slice(1))!;
  if (ref === 'this') {
    if (!home.workItemId) throw new Error('"this" only works in a work item thread');
    return getWorkItem(home.workItemId);
  }
  const m = ref.match(/^(?:([A-Za-z][A-Za-z0-9]*)-)?#?(\d+)$/);
  if (!m) throw new Error(`"${ref}" is not a work item key like ${projectKey}-12`);
  if (m[1] && m[1].toUpperCase() !== projectKey) throw new Error(`${ref} belongs to another project`);
  const [w] = await sql<WorkItem[]>`select * from work_items where project_id = ${projectId} and number = ${Number(m[2])}`;
  if (!w) throw new Error(`${ref} not found`);
  return w;
}

type Seen = { path: string; version: number | null; chars: number }[];

async function applyOne(a: Action, ctx: { projectId: string; projectKey: string; userId: string; home: Home; refs: Map<string, WorkItem>; seen: Seen }): Promise<StoredAction['result']> {
  const { projectId, projectKey, userId, home, refs } = ctx;
  const key = (w: WorkItem) => `${projectKey}-${w.number}`;
  switch (a.do) {
    case 'create': {
      const parent = a.parent ? await findItem(projectId, projectKey, a.parent, refs, home) : null;
      const w = await createWorkItem({ projectId, userId, title: a.title, summary: a.summary ?? '', flowKey: a.flow ?? '', parentId: parent?.id ?? null, level: a.level, maturity: a.maturity });
      if (a.ref) refs.set(a.ref.replace(/^#/, ''), w);
      return { key: key(w), workItemId: w.id };
    }
    case 'update': {
      const w = await findItem(projectId, projectKey, a.item, refs, home);
      if (a.parent !== undefined) {
        const parent = a.parent === 'none' ? null : await findItem(projectId, projectKey, a.parent, refs, home);
        await reparent(w, parent?.id ?? null, userId);
      }
      await sql`update work_items set title = coalesce(${a.title ?? null}, title), summary = coalesce(${a.summary ?? null}, summary), updated_at = now() where id = ${w.id}`;
      publish({ projectId, type: 'work_item.updated', id: w.id });
      return { key: key(w), workItemId: w.id };
    }
    case 'write_doc': {
      const projectLevel = a.path.startsWith('/');
      if (projectLevel && a.item) throw new Error('A path starting with "/" is a project document: leave out item');
      if (!projectLevel && !a.item) throw new Error('Name the work item the document belongs to, or start the path with "/" for a project document');
      const w = a.item ? await findItem(projectId, projectKey, a.item, refs, home) : null;
      const r = await resolvePath(projectId, w, a.path);
      const refusal = await docWriteRefusal(projectId, r.workItemId, r.path, userId);
      if (refusal) throw new Error(refusal);
      const doc = await getOrCreateArtifact(projectId, r.workItemId, r.path, userId);
      const [cur] = await sql`select content, version from artifacts where id = ${doc.id}`;
      const createdNow = !!w && [...refs.values()].some((x) => x.id === w.id);
      if (a.mode === 'replace' && cur.content.trim() && !createdNow) {
        // Replace only what the elephant read in full, at the version that is there now.
        const asSeen = !w || w.id === home.workItemId ? r.path : `${key(w)}/${r.path}`;
        const saw = ctx.seen.find((d) => d.path === asSeen);
        if (!saw || saw.version !== cur.version || saw.chars !== cur.content.length) {
          throw new Error(`The elephant did not see the current ${r.path} in full, so it may not replace it. Ask it to append, or mention the work item so it reads the doc, and propose again`);
        }
      }
      const content = a.mode === 'append' && cur.content.trim() ? `${cur.content.trimEnd()}\n\n${a.content.trim()}\n` : `${a.content.trim()}\n`;
      const out = await writeVersion(doc.id, content, { userId, source: 'agent', note: 'proposed by the elephant, applied from chat' });
      return { key: w ? key(w) : undefined, workItemId: w?.id, artifactId: doc.id, path: r.path, version: out.version };
    }
  }
}

const STALE_APPLY = '10 minutes';

/**
 * Apply (or dismiss) the actions proposed in one message. Each action runs on its own; one failing does not
 * undo the others. Progress is saved after every action, so an apply cut short (a crash) can be resumed:
 * after a while the claim expires and applying again skips what is already done.
 */
export async function decideActions(messageId: string, decision: 'apply' | 'dismiss', userId: string) {
  const [claimed] = await sql`
    update messages set actions_status = ${decision === 'apply' ? 'applying' : 'dismissed'}, actions_claimed_at = now()
    where id = ${messageId} and (actions_status = 'proposed'
      or (${decision === 'apply'} and actions_status = 'applying' and actions_claimed_at < now() - ${STALE_APPLY}::interval))
    returning *`;
  if (!claimed) throw httpError(409, 'These changes were already applied or dismissed, or are being applied');
  const actions = claimed.actions as StoredAction[];
  const save = (status: string) => sql`update messages set actions = ${sql.json(actions as never)}, actions_status = ${status} where id = ${messageId}`;
  let home: Home;
  try {
    home = claimed.chat_id
      ? { projectId: (await sql`select project_id from chats where id = ${claimed.chat_id}`)[0].project_id, workItemId: null }
      : { projectId: (await getWorkItem(claimed.work_item_id)).project_id, workItemId: claimed.work_item_id };
  } catch (e) {
    // Release the claim: back to proposed if nothing ran yet, else resumable right away.
    const started = actions.some((a) => a.status === 'applied' || a.status === 'failed');
    await sql`update messages set actions_status = ${started ? 'applying' : 'proposed'}, actions_claimed_at = now() - interval '1 day' where id = ${messageId}`;
    throw e;
  }
  const audience = claimed.chat_id ? { data: { chatId: claimed.chat_id }, userId } : {};
  try {
    if (decision === 'dismiss') {
      for (const a of actions) if (a.status === 'proposed') a.status = 'dismissed';
    } else {
      const [{ key: projectKey }] = await sql`select key from projects where id = ${home.projectId}`;
      const [run] = claimed.run_id ? await sql`select context from agent_runs where id = ${claimed.run_id}` : [];
      const seen = (run?.context?.documents ?? []) as Seen;
      const refs = new Map<string, WorkItem>();
      for (const a of actions) {
        // Resumed after a crash: keep what was done, and its refs.
        if (a.status === 'applied') {
          if (a.do === 'create' && a.ref && a.result?.workItemId) refs.set(a.ref.replace(/^#/, ''), await getWorkItem(a.result.workItemId));
          continue;
        }
        if (a.status !== 'proposed') continue;
        try {
          a.result = await applyOne(ActionSchema.parse(a), { projectId: home.projectId, projectKey, userId, home, refs, seen });
          a.status = 'applied';
        } catch (e) {
          a.status = 'failed';
          a.error = (e as Error).message;
        }
        await save('applying');
      }
      const ok = actions.filter((a) => a.status === 'applied');
      const created = ok.filter((a) => a.do === 'create' && a.result?.key).map((a) => a.result!.key);
      await logActivity({
        projectId: home.projectId, workItemId: home.workItemId, userId, action: 'actions.applied',
        summary: `applied ${ok.length} of ${actions.length} change(s) the elephant proposed${created.length ? `: created ${created.join(', ')}` : ''}`,
      });
    }
  } finally {
    // Whatever happened, the message leaves "applying": what did not run is reported, not left hanging.
    for (const a of actions) if (decision === 'apply' && a.status === 'proposed') { a.status = 'failed'; a.error ??= 'Not applied: something went wrong first'; }
    await save(decision === 'apply' ? 'applied' : 'dismissed');
    publish({ projectId: home.projectId, type: 'message.created', id: messageId, workItemId: home.workItemId ?? undefined, ...audience });
  }
  return { actions, status: decision === 'apply' ? 'applied' : 'dismissed' };
}
