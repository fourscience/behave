// Realtime event hub. Events go through Postgres NOTIFY so several server
// instances can share them; every instance LISTENs and fans out to its sockets.
// Events are small "something changed" hints - clients refetch what they need.
import { EventEmitter } from 'node:events';
import { sql } from './db.ts';

export type HubEvent = {
  projectId: string;
  type: string;            // e.g. work_item.updated, artifact.updated, run.delta
  id?: string;             // entity id
  workItemId?: string;
  data?: unknown;
  /** Only this user's sockets get the event (a private chat). */
  userId?: string;
};

const local = new EventEmitter();
local.setMaxListeners(0);
let listening = false;

export async function startHub() {
  if (listening) return;
  listening = true;
  await sql.listen('helion_events', (payload) => {
    try {
      local.emit('event', JSON.parse(payload));
    } catch {
      /* ignore malformed */
    }
  });
}

export function publish(event: HubEvent) {
  const payload = JSON.stringify(event);
  if (!listening || payload.length > 7500) {
    local.emit('event', event);
    return;
  }
  sql.notify('helion_events', payload).catch(() => local.emit('event', event));
}

export function onEvent(fn: (e: HubEvent) => void) {
  local.on('event', fn);
  return () => local.off('event', fn);
}
