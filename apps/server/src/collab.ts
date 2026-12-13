// Real-time co-editing of artifacts with Yjs. One Y.Doc per open artifact,
// held in memory by this server instance and persisted to Postgres (plain
// text + Yjs state) a moment after the last change.
// Limitation (POC): docs live in one instance's memory; run a single instance
// or add sticky routing by artifact id before scaling out.
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import { sql } from './db.ts';
import { publish } from './hub.ts';

type Conn = { send: (msg: object) => void; canEdit: boolean; clientIds: Set<number> };
type Room = {
  artifactId: string;
  projectId: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  conns: Set<Conn>;
  timer?: NodeJS.Timeout;
  lastEditor?: string;
};

const rooms = new Map<string, Room>();
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));

async function openRoom(artifactId: string): Promise<Room | undefined> {
  const existing = rooms.get(artifactId);
  if (existing) return existing;
  const [a] = await sql`select id, project_id, content, ydoc from artifacts where id = ${artifactId}`;
  if (!a) return undefined;
  const again = rooms.get(artifactId); // another join may have raced us
  if (again) return again;
  const doc = new Y.Doc();
  if (a.ydoc) Y.applyUpdate(doc, new Uint8Array(a.ydoc));
  const text = doc.getText('content');
  if (text.toString() !== a.content) {
    // Content was changed outside the editor (API, agent) - text wins.
    doc.transact(() => {
      text.delete(0, text.length);
      text.insert(0, a.content);
    });
  }
  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null);
  const room: Room = { artifactId, projectId: a.project_id, doc, awareness, conns: new Set() };
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    for (const c of room.conns) if (c !== origin) c.send({ t: 'y', artifactId, kind: 'update', data: b64(update) });
    schedulePersist(room);
  });
  awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    const changed = [...added, ...updated, ...removed];
    if (origin && typeof origin === 'object' && 'clientIds' in (origin as Conn)) {
      for (const id of added) (origin as Conn).clientIds.add(id);
      for (const id of removed) (origin as Conn).clientIds.delete(id);
    }
    const data = b64(awarenessProtocol.encodeAwarenessUpdate(awareness, changed));
    for (const c of room.conns) if (c !== origin) c.send({ t: 'y', artifactId, kind: 'awareness', data });
  });
  rooms.set(artifactId, room);
  return room;
}

function schedulePersist(room: Room) {
  clearTimeout(room.timer);
  room.timer = setTimeout(() => void persist(room), 800);
}

async function persist(room: Room) {
  const content = room.doc.getText('content').toString();
  const state = Buffer.from(Y.encodeStateAsUpdate(room.doc));
  await sql`update artifacts set content = ${content}, ydoc = ${state}, updated_at = now(), updated_by = coalesce(${room.lastEditor ?? null}, updated_by) where id = ${room.artifactId}`;
  publish({ projectId: room.projectId, type: 'artifact.edited', id: room.artifactId });
}

export async function joinDoc(artifactId: string, conn: Conn) {
  const room = await openRoom(artifactId);
  if (!room) return;
  room.conns.add(conn);
  conn.send({ t: 'y', artifactId, kind: 'sync', data: b64(Y.encodeStateAsUpdate(room.doc)), canEdit: conn.canEdit });
  const states = [...room.awareness.getStates().keys()];
  if (states.length) conn.send({ t: 'y', artifactId, kind: 'awareness', data: b64(awarenessProtocol.encodeAwarenessUpdate(room.awareness, states)) });
}

export function handleDocMessage(artifactId: string, conn: Conn, kind: string, data: string, userId: string) {
  const room = rooms.get(artifactId);
  if (!room || !room.conns.has(conn)) return;
  if (kind === 'update') {
    if (!conn.canEdit) return;
    room.lastEditor = userId;
    Y.applyUpdate(room.doc, unb64(data), conn);
  } else if (kind === 'awareness') {
    awarenessProtocol.applyAwarenessUpdate(room.awareness, unb64(data), conn);
  }
}

export function leaveDoc(artifactId: string, conn: Conn) {
  const room = rooms.get(artifactId);
  if (!room) return;
  room.conns.delete(conn);
  if (conn.clientIds.size) awarenessProtocol.removeAwarenessStates(room.awareness, [...conn.clientIds], null);
  if (room.conns.size === 0) {
    clearTimeout(room.timer);
    void persist(room).finally(() => {
      if (room.conns.size === 0) {
        rooms.delete(artifactId);
        room.doc.destroy();
      }
    });
  }
}

/** Replace a document's text from outside the editor (agent run, API). Open editors update live. */
export function replaceOpenDoc(artifactId: string, content: string): boolean {
  const room = rooms.get(artifactId);
  if (!room) return false;
  const text = room.doc.getText('content');
  if (text.toString() === content) return true;
  room.doc.transact(() => {
    text.delete(0, text.length);
    text.insert(0, content);
  });
  return true;
}

export function openDocText(artifactId: string): string | undefined {
  return rooms.get(artifactId)?.doc.getText('content').toString();
}
