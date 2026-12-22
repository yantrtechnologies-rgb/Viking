import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { formatDate } from '../lib/format';
import { useFormState, useSave } from '../lib/form';
import type { Tenant } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Sheet, Status, Table, Td } from '../components/ui';

export function Platform() {
  const tenants = useQuery({ queryKey: ['tenants'], queryFn: () => api<{ items: Tenant[] }>('/v1/platform/tenants') });
  const [open, setOpen] = useState(false);
  const f = useFormState({ name: '', slug: '', fleetLimit: '50', email: '', fullName: '', phone: '' });
  const onboard = useSave<object, { tenant: Tenant }>('POST', '/v1/platform/tenants', [['tenants']], () => {
    setOpen(false);
    f.reset();
  });
  const status = useSave<{ id: string; status: string }>('PATCH', (b) => `/v1/platform/tenants/${b.id}/status`, [['tenants']]);
  const [resent, setResent] = useState<{ name: string; sent: string[] } | null>(null);
  const resend = useSave<{ id: string; name: string }, { sent: string[] }>('POST', (b) => `/v1/platform/tenants/${b.id}/resend-invitations`, []);

  const submit = () =>
    onboard.mutate({
      name: f.values.name,
      slug: f.values.slug,
      fleetLimit: Number(f.values.fleetLimit),
      admin: { email: f.values.email, fullName: f.values.fullName, phone: f.values.phone || undefined },
    });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Companies"
        description="Transport companies using Viking. Each has its own data, people and fleet owners."
        actions={<Button onClick={() => setOpen(true)}>Onboard a company</Button>}
      />
      {tenants.isLoading ? (
        <Loading />
      ) : tenants.error ? (
        <ErrorNote error={tenants.error} />
      ) : !tenants.data?.items.length ? (
        <Empty title="No companies yet" action={<Button onClick={() => setOpen(true)}>Onboard the first company</Button>}>
          Onboarding creates the company, its head office, standard roles, and invites its administrator by email.
        </Empty>
      ) : (
        <Table head={['Company', 'Address in Viking', 'Fleet limit', 'Joined', 'Status', '']}>
          {tenants.data.items.map((t) => (
            <tr key={t.id}>
              <Td className="font-medium">{t.name}</Td>
              <Td className="text-muted">{t.slug}</Td>
              <Td>{t.fleetLimit} vehicles</Td>
              <Td>{formatDate(t.createdAt)}</Td>
              <Td>
                <Status value={t.status} />
              </Td>
              <Td className="whitespace-nowrap text-right">
                <Button
                  variant="ghost"
                  busy={resend.isPending && resend.variables?.id === t.id}
                  onClick={() => resend.mutate({ id: t.id, name: t.name }, { onSuccess: (r) => setResent({ name: t.name, sent: r.sent }) })}
                >
                  Resend admin invitation
                </Button>
                <Button
                  variant={t.status === 'ACTIVE' ? 'danger' : 'secondary'}
                  busy={status.isPending && status.variables?.id === t.id}
                  onClick={() => {
                    const next = t.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
                    if (next === 'SUSPENDED' && !confirm(`Suspend ${t.name}? Everyone at this company loses access until you reactivate it.`)) return;
                    status.mutate({ id: t.id, status: next });
                  }}
                >
                  {t.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'}
                </Button>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      <ErrorNote error={status.error} />
      <ErrorNote error={resend.error} />
      {resent ? (
        <p className="text-[14px]" role="status">
          {resent.sent.length
            ? `Invitation sent again to ${resent.sent.join(', ')} at ${resent.name}, with a new temporary password.`
            : `Everyone who administers ${resent.name} has already signed in. They can reset a forgotten password on the sign-in page.`}
        </p>
      ) : null}

      <Sheet
        open={open}
        title="Onboard a company"
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button busy={onboard.isPending} onClick={submit}>
              Onboard company
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <Field label="Company name" error={onboard.errors['name']}>
            {(id) => <Input id={id} {...f.bind('name')} required />}
          </Field>
          <Field label="Short name" hint="Lowercase letters, digits and hyphens, for example mahanadi-logistics." error={onboard.errors['slug']}>
            {(id, d) => <Input id={id} aria-describedby={d} {...f.bind('slug')} required />}
          </Field>
          <Field label="Fleet limit" hint="Most vehicles this company can run on its plan." error={onboard.errors['fleetLimit']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={1} {...f.bind('fleetLimit')} />}
          </Field>
          <h3 className="mt-3 text-[16px] font-semibold">Company administrator</h3>
          <p className="-mt-2 text-[14px] text-muted">They receive an email with a temporary password.</p>
          <Field label="Full name" error={onboard.errors['admin.fullName']}>
            {(id) => <Input id={id} {...f.bind('fullName')} required />}
          </Field>
          <Field label="Email" hint="Must not already be used for another Viking login." error={onboard.errors['admin.email']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="email" {...f.bind('email')} required />}
          </Field>
          <Field label="Phone" error={onboard.errors['admin.phone']}>
            {(id) => <Input id={id} type="tel" {...f.bind('phone')} />}
          </Field>
          <ErrorNote error={onboard.error} />
        </form>
      </Sheet>
    </div>
  );
}
