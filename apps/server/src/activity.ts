import { sql } from './db.ts';
import { publish } from './hub.ts';

export async function logActivity(a: {
  projectId: string | null;
  workItemId?: string | null;
  userId?: string | null;
  agent?: string | null;
  action: string;
  summary: string;
  detail?: Record<string, unknown>;
}) {
  const [row] = await sql`
    insert into activity (project_id, work_item_id, actor_user_id, actor_agent, action, summary, detail)
    values (${a.projectId}, ${a.workItemId ?? null}, ${a.userId ?? null}, ${a.agent ?? null}, ${a.action}, ${a.summary}, ${sql.json((a.detail ?? {}) as never)})
    returning id`;
  if (a.projectId) publish({ projectId: a.projectId, type: 'activity', workItemId: a.workItemId ?? undefined, id: String(row.id) });
}
