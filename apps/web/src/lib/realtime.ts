// One WebSocket per tab: project events (-> query invalidation), presence, run streams and Yjs docs.
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import { queryClient } from './query.ts';

type Msg = Record<string, any>;
type Presence = { userId: string; name: string; workItemId?: string; artifactId?: string; view?: string };

const b64 = (u: Uint8Array) => {
  let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

class Realtime {
  ws?: WebSocket;
  projects = new Set<string>();
  presence: Msg | null = null;
  presenceByProject = new Map<string, Presence[]>();
  runText = new Map<string, string>();
  listeners = new Set<(m: Msg) => void>();
  doc?: { artifactId: string; onMessage: (m: Msg) => void; onOpen: () => void };
  status: 'connecting' | 'open' | 'closed' = 'closed';
  private retry = 0;

  connect() {
    if (this.ws && this.ws.readyState <= 1) return;
    this.status = 'connecting';
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.status = 'open';
      this.retry = 0;
      for (const p of this.projects) this.raw({ t: 'sub', projectId: p });
      if (this.presence) this.raw(this.presence);
      this.doc?.onOpen();
      this.emit({ t: 'status' });
    };
    ws.onclose = () => {
      this.status = 'closed';
      this.emit({ t: 'status' });
      setTimeout(() => this.connect(), Math.min(10_000, 500 * 2 ** this.retry++));
    };
    ws.onmessage = (ev) => this.handle(JSON.parse(ev.data));
  }

  raw(m: Msg) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m));
  }

  subscribe(projectId: string) {
    this.projects.add(projectId);
    this.raw({ t: 'sub', projectId });
  }

  setPresence(p: { projectId: string; workItemId?: string; artifactId?: string; view?: string } | null) {
    this.presence = p ? { t: 'presence', ...p } : { t: 'presence' };
    this.raw(this.presence);
  }

  on(fn: (m: Msg) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private emit(m: Msg) {
    for (const l of this.listeners) l(m);
  }

  private handle(m: Msg) {
    if (m.t === 'event') this.onEvent(m);
    else if (m.t === 'presence') this.presenceByProject.set(m.projectId, m.users);
    else if (m.t === 'y' && this.doc && this.doc.artifactId === m.artifactId) this.doc.onMessage(m);
    this.emit(m);
  }

  private onEvent(e: Msg) {
    const inv = (key: unknown[]) => queryClient.invalidateQueries({ queryKey: key });
    switch (e.type) {
      case 'run.delta':
        this.runText.set(e.id, (this.runText.get(e.id) ?? '') + e.data);
        return;
      case 'run.updated':
        inv(['runs']);
        inv(['run', e.id]);
        if (e.workItemId) inv(['item', e.workItemId]);
        if (e.data?.chatId) inv(['chat', e.data.chatId]);
        return;
      case 'work_item.created':
      case 'work_item.updated':
        inv(['items']);
        inv(['inbox']);
        inv(['my-work']);
        if (e.id) inv(['item', e.id]);
        return;
      case 'artifact.created':
      case 'artifact.updated':
      case 'artifact.deleted':
        inv(['artifacts']);
        inv(['artifact', e.id]);
        if (e.workItemId) inv(['item', e.workItemId]);
        return;
      case 'artifact.edited':
        inv(['artifact-meta', e.id]);
        return;
      case 'message.created':
        if (e.data?.chatId) {
          inv(['chat-messages', e.data.chatId]);
          inv(['chats']);
          return;
        }
        inv(['messages', e.workItemId]);
        inv(['my-work']);
        return;
      case 'comment.created':
        inv(['comments', e.id]);
        return;
      case 'activity':
        inv(['activity']);
        return;
      case 'members.updated':
        inv(['members']);
        return;
      case 'library.updated':
        inv(['library']);
        return;
      case 'project.updated':
        inv(['project']);
        return;
    }
  }

  /** Bind a Y.Doc to an artifact on the server. Returns a cleanup function. */
  joinDoc(artifactId: string, doc: Y.Doc, awareness: awarenessProtocol.Awareness, onSynced: (canEdit: boolean) => void) {
    const onUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin !== this) this.raw({ t: 'y', artifactId, kind: 'update', data: b64(update) });
    };
    const onAwareness = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === this) return;
      this.raw({ t: 'y', artifactId, kind: 'awareness', data: b64(awarenessProtocol.encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed])) });
    };
    doc.on('update', onUpdate);
    awareness.on('update', onAwareness);
    this.doc = {
      artifactId,
      onOpen: () => this.raw({ t: 'y-join', artifactId }),
      onMessage: (m) => {
        if (m.kind === 'sync') {
          Y.applyUpdate(doc, unb64(m.data), this);
          // Send back anything we have that the server lacks (edits made while offline).
          this.raw({ t: 'y', artifactId, kind: 'update', data: b64(Y.encodeStateAsUpdate(doc)) });
          this.raw({ t: 'y', artifactId, kind: 'awareness', data: b64(awarenessProtocol.encodeAwarenessUpdate(awareness, [doc.clientID])) });
          onSynced(!!m.canEdit);
        } else if (m.kind === 'update') Y.applyUpdate(doc, unb64(m.data), this);
        else if (m.kind === 'awareness') awarenessProtocol.applyAwarenessUpdate(awareness, unb64(m.data), this);
      },
    };
    this.raw({ t: 'y-join', artifactId });
    return () => {
      doc.off('update', onUpdate);
      awareness.off('update', onAwareness);
      awarenessProtocol.removeAwarenessStates(awareness, [doc.clientID], 'leave');
      this.raw({ t: 'y', artifactId, kind: 'awareness', data: b64(awarenessProtocol.encodeAwarenessUpdate(awareness, [doc.clientID])) });
      this.raw({ t: 'y-leave', artifactId });
      if (this.doc?.artifactId === artifactId) this.doc = undefined;
    };
  }
}

export const rt = new Realtime();
