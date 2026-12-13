import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link2, Trash2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useMe, useMeta, useProject, useProjectKey } from '../lib/hooks.ts';
import { Avatar, ErrorText, Markdown, PageHeader, ROLE_LABEL, ROLE_NAME } from '../components/ui.tsx';
import { useLibrary } from '../lib/flows.ts';
import type { Access, Role } from '../lib/types.ts';
import { CopyBlock } from './Profile.tsx';

export function MembersPage() {
  const key = useProjectKey();
  const project = useProject();
  const me = useMe();
  const meta = useMeta();
  const matrix = useLibrary('prompt');
  const data = useQuery({ queryKey: ['members', key], queryFn: () => api<{ members: any[]; invites: any[] }>(`/api/projects/${key}/members`) });
  const isAdmin = project.data?.me.access === 'admin';
  const inv = () => queryClient.invalidateQueries({ queryKey: ['members'] });
  const update = useMutation({ mutationFn: (m: { id: string; access: Access; roles: Role[] }) => api(`/api/projects/${key}/members/${m.id}`, { method: 'PUT', body: { access: m.access, roles: m.roles } }), onSuccess: () => { inv(); queryClient.invalidateQueries({ queryKey: ['project'] }); } });
  const remove = useMutation({ mutationFn: (id: string) => api(`/api/projects/${key}/members/${id}`, { method: 'DELETE' }), onSuccess: inv });
  const [invite, setInvite] = useState({ email: '', access: 'editor' as Access, roles: [] as Role[] });
  const createInvite = useMutation({ mutationFn: () => api(`/api/projects/${key}/invites`, { body: { ...invite, email: invite.email || undefined } }), onSuccess: inv });
  const roles = meta.data?.roles ?? [];
  return (
    <div className="mx-auto max-w-5xl p-6">
      <PageHeader title="People & roles" subtitle="Access decides what you may change. Roles decide which gates you sign and which steps wait for you. One person can wear several hats." />
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-xs uppercase text-stone-500">
            <tr><th className="p-3">Person</th><th className="p-3">Access</th>{roles.map((r) => <th key={r} className="p-3 text-center" title={ROLE_NAME[r]}>{ROLE_LABEL[r]}</th>)}<th /></tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {data.data?.members.map((m) => (
              <tr key={m.id}>
                <td className="p-3"><div className="flex items-center gap-2"><Avatar name={m.name} size={26} /><div><div className="font-medium">{m.name}{m.id === me.data?.user?.id && ' (you)'}</div><div className="text-xs text-stone-500">{m.email}</div></div></div></td>
                <td className="p-3">
                  <select className="input w-auto py-1" disabled={!isAdmin} value={m.access} onChange={(e) => update.mutate({ id: m.id, access: e.target.value as Access, roles: m.roles })}>
                    <option value="admin">admin</option><option value="editor">editor</option><option value="viewer">viewer</option>
                  </select>
                </td>
                {roles.map((r) => (
                  <td key={r} className="p-3 text-center">
                    <input type="checkbox" aria-label={`${m.name} ${ROLE_NAME[r]}`} disabled={!isAdmin} checked={m.roles.includes(r)}
                      onChange={(e) => update.mutate({ id: m.id, access: m.access, roles: e.target.checked ? [...m.roles, r] : m.roles.filter((x: Role) => x !== r) })} />
                  </td>
                ))}
                <td className="p-3 text-right">{isAdmin && m.id !== me.data?.user?.id && <button className="btn btn-ghost p-1" onClick={() => confirm(`Remove ${m.name}?`) && remove.mutate(m.id)} aria-label="Remove"><Trash2 size={14} /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ErrorText error={update.error} />
      {isAdmin && (
        <div className="card mt-6 space-y-3 p-4">
          <h2 className="flex items-center gap-2 font-semibold"><Link2 size={16} />Invite</h2>
          <div className="flex flex-wrap items-center gap-3">
            <input className="input w-64" placeholder="email (optional, for your records)" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} />
            <select className="input w-auto" value={invite.access} onChange={(e) => setInvite({ ...invite, access: e.target.value as Access })}><option value="editor">editor</option><option value="viewer">viewer</option><option value="admin">admin</option></select>
            {roles.map((r) => <label key={r} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={invite.roles.includes(r)} onChange={(e) => setInvite({ ...invite, roles: e.target.checked ? [...invite.roles, r] : invite.roles.filter((x) => x !== r) })} />{ROLE_LABEL[r]}</label>)}
            <button className="btn btn-primary" onClick={() => createInvite.mutate()}>Create invite link</button>
          </div>
          <ErrorText error={createInvite.error} />
          {data.data?.invites.map((i) => (
            <div key={i.id} className="text-sm">
              <div className="mb-1 text-xs text-stone-500">{i.email ?? 'anyone with the link'} · {i.access} · {i.roles.map((r: Role) => ROLE_LABEL[r]).join(', ') || 'no roles'}</div>
              <CopyBlock text={`${location.origin}/invite/${i.token}`} />
            </div>
          ))}
        </div>
      )}
      <div className="card mt-6 p-4">
        <Markdown>{matrix.data?.find((m) => m.name === 'roles-matrix')?.content ?? ''}</Markdown>
      </div>
    </div>
  );
}
