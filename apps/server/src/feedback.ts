// Open human comments on a work item's artifacts, formatted for agents.
// Humans comment on drafts; agents read the open comments as context and address them;
// only a human resolves a comment.
import { sql } from './db.ts';

export type Feedback = { id: string; path: string; quote: string | null; body: string; author: string; roles: string[]; created_at: string };

export async function openFeedback(workItemId: string, paths?: string[]): Promise<Feedback[]> {
  return sql<Feedback[]>`
    select c.id, a.path, c.quote, c.body, coalesce(u.name, 'someone') as author, coalesce(pm.roles, '{}') as roles, c.created_at
    from comments c join artifacts a on a.id = c.artifact_id
    left join users u on u.id = c.user_id
    left join project_members pm on pm.user_id = c.user_id and pm.project_id = c.project_id
    where c.work_item_id = ${workItemId} and not c.resolved ${paths ? sql`and a.path = any(${paths})` : sql``}
    order by a.path, c.created_at`;
}

export function formatFeedback(items: Feedback[]) {
  if (!items.length) return '';
  return items.map((f) => {
    const who = `${f.author}${f.roles.length ? ` (${f.roles.join('/').toUpperCase()})` : ''}`;
    const quote = f.quote ? `\n> ${f.quote.trim().split('\n').join('\n> ')}` : '';
    return `- on \`${f.path}\` from ${who}:${quote}\n  ${f.body.trim().split('\n').join('\n  ')}`;
  }).join('\n');
}

export const FEEDBACK_RULES =
  'Humans left these comments on the drafts. When you write a document, address every comment on it. ' +
  'Where you disagree or a comment needs a decision you cannot make, keep the text and add the point under "## Open questions". ' +
  'Do not claim a comment is resolved: humans resolve comments.';
