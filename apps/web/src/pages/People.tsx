import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { FLEET_OWNER_ROLE, PERMISSIONS, type Permission } from '@viking/domain';
import { api } from '../lib/api';
import { humanize } from '../lib/format';
import { clean, useFormState, useSave } from '../lib/form';
import { useSession } from '../lib/session';
import type { AppUser, Branch, Role } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Sheet, Status, Table, Td } from '../components/ui';

const useRoles = () => useQuery({ queryKey: ['roles'], queryFn: () => api<{ items: Role[] }>('/v1/roles') });

function RolePicker({ roles, selected, onChange }: { roles: Role[]; selected: string[]; onChange: (ids: string[]) => void }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-[14px] font-medium text-ink-soft">Roles</legend>
      {roles
        .filter((r) => r.name !== FLEET_OWNER_ROLE)
        .map((r) => (
          <label key={r.id} className="flex items-start gap-3 rounded-md border border-rule px-3 py-2.5 has-[:checked]:border-route has-[:checked]:bg-route-tint">
            <input
              type="checkbox"
              className="mt-1 accent-[#1e5b3f]"
              checked={selected.includes(r.id)}
              onChange={(e) => onChange(e.target.checked ? [...selected, r.id] : selected.filter((x) => x !== r.id))}
            />
            <span>
              <span className="block text-[15px] font-medium">{humanize(r.name)}</span>
              {r.description ? <span className="block text-[13px] text-muted">{r.description}</span> : null}
            </span>
          </label>
        ))}
    </fieldset>
  );
}

export function People() {
  const { can, me } = useSession();
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<{ items: AppUser[] }>('/v1/users') });
  const roles = useRoles();
  const [inviting, setInviting] = useState(false);
  const [changing, setChanging] = useState<AppUser | null>(null);
  const status = useSave<{ id: string; status: string }>('PATCH', (b) => `/v1/users/${b.id}/status`, [['users']]);
  const [resentTo, setResentTo] = useState<string | null>(null);
  const resend = useSave<{ id: string; email: string }>('POST', (b) => `/v1/users/${b.id}/invite`, [['audit']]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="People"
        description="Everyone who signs in for your company, including fleet owner logins."
        actions={can('user:write') ? <Button onClick={() => setInviting(true)}>Invite someone</Button> : undefined}
      />
      {users.isLoading ? (
        <Loading />
      ) : users.error ? (
        <ErrorNote error={users.error} />
      ) : !users.data?.items.length ? (
        <Empty title="Nobody here yet" />
      ) : (
        <Table head={['Name', 'Email', 'Roles', 'Status', '']}>
          {users.data.items.map((u) => {
            const isVendor = u.roles.includes(FLEET_OWNER_ROLE);
            const self = u.id === me.userId;
            return (
              <tr key={u.id}>
                <Td className="font-medium">
                  {u.fullName}
                  {self ? <span className="ml-2 text-[13px] font-normal text-muted">you</span> : null}
                </Td>
                <Td>{u.email}</Td>
                <Td>{u.roles.map(humanize).join(', ')}</Td>
                <Td>
                  <Status value={u.status} />
                </Td>
                <Td className="whitespace-nowrap text-right">
                  {can('user:write') && !self ? (
                    <>
                      {u.status === 'INVITED' ? (
                        <Button
                          variant="ghost"
                          busy={resend.isPending && resend.variables?.id === u.id}
                          onClick={() => resend.mutate({ id: u.id, email: u.email }, { onSuccess: () => setResentTo(u.email) })}
                        >
                          Resend invitation
                        </Button>
                      ) : null}
                      {!isVendor ? (
                        <Button variant="ghost" onClick={() => setChanging(u)}>
                          Change roles
                        </Button>
                      ) : null}
                      <Button
                        variant="ghost"
                        busy={status.isPending && status.variables?.id === u.id}
                        onClick={() => status.mutate({ id: u.id, status: u.status === 'DISABLED' ? 'ACTIVE' : 'DISABLED' })}
                      >
                        {u.status === 'DISABLED' ? 'Enable' : 'Disable'}
                      </Button>
                    </>
                  ) : null}
                </Td>
              </tr>
            );
          })}
        </Table>
      )}
      <ErrorNote error={status.error} />
      <ErrorNote error={resend.error} />
      {resentTo ? <p className="text-[14px]" role="status">Invitation sent again to {resentTo}, with a new temporary password.</p> : null}
      {inviting && roles.data ? <Invite roles={roles.data.items} onClose={() => setInviting(false)} /> : null}
      {changing && roles.data ? <ChangeRoles user={changing} roles={roles.data.items} onClose={() => setChanging(null)} /> : null}
    </div>
  );
}

function Invite({ roles, onClose }: { roles: Role[]; onClose: () => void }) {
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<{ items: Branch[] }>('/v1/branches') });
  const f = useFormState({ fullName: '', email: '', phone: '', branchId: '' });
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const save = useSave<object>('POST', '/v1/users', [['users']], onClose);
  const submit = () => save.mutate({ ...clean(f.values), roleIds });
  return (
    <Sheet
      open
      title="Invite someone"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit} disabled={!roleIds.length}>
            Send invitation
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="text-[15px] text-muted">They receive an email with a temporary password. For a fleet owner's login, use the fleet owner's page instead.</p>
        <Field label="Full name" error={save.errors['fullName']}>
          {(id) => <Input id={id} {...f.bind('fullName')} required />}
        </Field>
        <Field label="Email" error={save.errors['email']}>
          {(id) => <Input id={id} type="email" {...f.bind('email')} required />}
        </Field>
        <Field label="Phone" error={save.errors['phone']}>
          {(id) => <Input id={id} type="tel" {...f.bind('phone')} />}
        </Field>
        <Field label="Branch">
          {(id) => (
            <Select id={id} {...f.bind('branchId')}>
              <option value="">No specific branch</option>
              {branches.data?.items.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <RolePicker roles={roles} selected={roleIds} onChange={setRoleIds} />
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

function ChangeRoles({ user, roles, onClose }: { user: AppUser; roles: Role[]; onClose: () => void }) {
  const [roleIds, setRoleIds] = useState<string[]>(roles.filter((r) => user.roles.includes(r.name)).map((r) => r.id));
  const save = useSave<object>('PUT', `/v1/users/${user.id}/roles`, [['users']], onClose);
  return (
    <Sheet
      open
      title={`Roles for ${user.fullName}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} disabled={!roleIds.length} onClick={() => save.mutate({ roleIds })}>
            Save roles
          </Button>
        </>
      }
    >
      <RolePicker roles={roles} selected={roleIds} onChange={setRoleIds} />
      <div className="mt-4">
        <ErrorNote error={save.error} />
      </div>
    </Sheet>
  );
}

export function Roles() {
  const { can } = useSession();
  const roles = useRoles();
  const [draft, setDraft] = useState<Record<string, Permission[]>>({});
  const save = useSave<{ id: string; permissions: Permission[] }>('PUT', (b) => `/v1/roles/${b.id}/permissions`, [['roles']], () => setDraft({}));
  const perms = Object.entries(PERMISSIONS) as Array<[Permission, string]>;

  if (roles.isLoading) return <Loading />;
  if (roles.error || !roles.data) return <ErrorNote error={roles.error} />;
  const list = roles.data.items;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Roles"
        description="What each role can do. Company admin and fleet owner are built in and cannot be changed."
      />
      <div className="overflow-x-auto border border-rule bg-surface">
        <table className="w-full border-collapse text-[14px]">
          <thead>
            <tr className="border-b border-rule">
              <th scope="col" className="px-4 py-3 text-left font-medium text-muted">
                Permission
              </th>
              {list.map((r) => (
                <th key={r.id} scope="col" className="px-3 py-3 text-center font-semibold">
                  {humanize(r.name)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-rule-soft">
            {perms.map(([code, label]) => (
              <tr key={code}>
                <th scope="row" className="px-4 py-2.5 text-left font-normal">
                  {label}
                </th>
                {list.map((r) => {
                  const current = draft[r.id] ?? r.permissions;
                  const on = current.includes(code);
                  const locked = r.isSystem || !can('role:write');
                  return (
                    <td key={r.id} className="px-3 py-2.5 text-center">
                      <input
                        type="checkbox"
                        aria-label={`${label} for ${humanize(r.name)}`}
                        className="size-4 accent-[#1e5b3f] disabled:opacity-60"
                        checked={on}
                        disabled={locked}
                        onChange={() =>
                          setDraft((d) => ({ ...d, [r.id]: on ? current.filter((p) => p !== code) : [...current, code] }))
                        }
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {Object.keys(draft).length ? (
        <div className="sticky bottom-4 flex items-center justify-between gap-4 border border-rule bg-surface px-4 py-3 shadow-[0_6px_24px_rgba(28,37,51,0.12)]">
          <p className="text-[15px]">
            Unsaved changes to {Object.keys(draft).map((id) => humanize(list.find((r) => r.id === id)?.name ?? '')).join(', ')}
          </p>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setDraft({})}>
              Discard
            </Button>
            <Button
              busy={save.isPending}
              onClick={async () => {
                for (const [id, permissions] of Object.entries(draft)) await save.mutateAsync({ id, permissions });
              }}
            >
              Save changes
            </Button>
          </div>
        </div>
      ) : null}
      <ErrorNote error={save.error} />
    </div>
  );
}
