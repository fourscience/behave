// WebSocket endpoint: project event subscriptions, presence, and Yjs co-editing.
import type { FastifyInstance } from 'fastify';
import { membership, userFromToken, type User } from './auth.ts';
import { onEvent } from './hub.ts';
import { sql } from './db.ts';
import { handleDocMessage, joinDoc, leaveDoc } from './collab.ts';
import { docWriteRefusal } from './context.ts';

type Presence = { userId: string; name: string; workItemId?: string; artifactId?: string; view?: string };
type Client = {
  user: User;
  send: (m: object) => void;
  projects: Set<string>;
  presence?: Presence & { projectId: string };
  docs: Set<string>;
  docConn: { send: (m: object) => void; canEdit: boolean; clientIds: Set<number> };
};

const clients = new Set<Client>();

function broadcastPresence(projectId: string) {
  const list = [...clients].filter((c) => c.presence?.projectId === projectId).map((c) => c.presence!);
  const unique = [...new Map(list.map((p) => [p.userId + (p.workItemId ?? '') + (p.artifactId ?? ''), p])).values()];
  for (const c of clients) if (c.projects.has(projectId)) c.send({ t: 'presence', projectId, users: unique });
}

export function realtime(app: FastifyInstance) {
  onEvent((e) => {
    for (const c of clients) if (c.projects.has(e.projectId) && (!e.userId || e.userId === c.user.id)) c.send({ t: 'event', ...e });
  });

  app.get('/ws', { websocket: true }, async (socket, req) => {
    const bearer = (req.query as { token?: string }).token;
    const user = bearer ? undefined : await userFromToken(req.cookies['helion_session']);
    if (!user) {
      socket.close(4401, 'unauthorized');
      return;
    }
    const send = (m: object) => {
      if (socket.readyState === 1) socket.send(JSON.stringify(m));
    };
    const client: Client = { user, send, projects: new Set(), docs: new Set(), docConn: { send, canEdit: false, clientIds: new Set() } };
    clients.add(client);

    socket.on('message', async (raw: Buffer) => {
      let msg: Record<string, string>;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.t === 'sub') {
        const m = await membership(msg.projectId, user.id);
        if (m || user.is_admin) {
          client.projects.add(msg.projectId);
          broadcastPresence(msg.projectId);
        }
      } else if (msg.t === 'unsub') {
        client.projects.delete(msg.projectId);
      } else if (msg.t === 'presence') {
        const prev = client.presence?.projectId;
        client.presence = msg.projectId ? { projectId: msg.projectId, userId: user.id, name: user.name, workItemId: msg.workItemId, artifactId: msg.artifactId, view: msg.view } : undefined;
        if (prev && prev !== msg.projectId) broadcastPresence(prev);
        if (msg.projectId) broadcastPresence(msg.projectId);
      } else if (msg.t === 'y-join') {
        const [a] = await sql`select project_id from artifacts where id = ${msg.artifactId}`;
        if (!a) return;
        const m = await membership(a.project_id, user.id);
        if (!m && !user.is_admin) return;
        // One socket can edit one document at a time in this POC.
        for (const d of client.docs) leaveDoc(d, client.docConn);
        client.docs.clear();
        // Editors may type, except in a context doc they don't hold an editor role of (they read it live).
        const [doc] = await sql`select project_id, work_item_id, path from artifacts where id = ${msg.artifactId}`;
        const canEdit = (user.is_admin || (m?.access ?? 'viewer') !== 'viewer') && !(await docWriteRefusal(doc.project_id, doc.work_item_id, doc.path, user.id));
        client.docConn = { send, canEdit, clientIds: new Set() };
        client.docs.add(msg.artifactId);
        await joinDoc(msg.artifactId, client.docConn);
      } else if (msg.t === 'y-leave') {
        leaveDoc(msg.artifactId, client.docConn);
        client.docs.delete(msg.artifactId);
      } else if (msg.t === 'y') {
        handleDocMessage(msg.artifactId, client.docConn, msg.kind, msg.data, user.id);
      } else if (msg.t === 'ping') {
        send({ t: 'pong' });
      }
    });

    socket.on('close', () => {
      clients.delete(client);
      for (const d of client.docs) leaveDoc(d, client.docConn);
      if (client.presence) broadcastPresence(client.presence.projectId);
    });
  });
}
