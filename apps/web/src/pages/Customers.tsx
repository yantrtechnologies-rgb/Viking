import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { formatRupees } from '../lib/format';
import { clean, useFormState, useSave } from '../lib/form';
import { useSession } from '../lib/session';
import type { Customer } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Sheet, Table, Td } from '../components/ui';
import { CustomerPortalLinks } from './CustomerPortalLinks';

export function Customers() {
  const { can } = useSession();
  const [q, setQ] = useState('');
  const customers = useQuery({
    queryKey: ['customers', q],
    queryFn: () => api<{ items: Customer[] }>(`/v1/customers${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  });
  const [editing, setEditing] = useState<Customer | 'new' | null>(null);
  const [sharing, setSharing] = useState<Customer | null>(null);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Customers"
        description="Who you carry goods for, with GST details and payment terms used for billing."
        actions={can('customer:write') ? <Button onClick={() => setEditing('new')}>Add customer</Button> : undefined}
      />
      <Input type="search" placeholder="Search by name" className="max-w-sm" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" />
      {customers.isLoading ? (
        <Loading />
      ) : customers.error ? (
        <ErrorNote error={customers.error} />
      ) : !customers.data?.items.length ? (
        <Empty title={q ? `No customers match "${q}"` : 'No customers yet'} action={!q && can('customer:write') ? <Button onClick={() => setEditing('new')}>Add the first customer</Button> : undefined}>
          {q ? 'Check the spelling or search for part of the name.' : 'Add customers to book trips and raise invoices for them.'}
        </Empty>
      ) : (
        <Table head={['Customer', 'GSTIN', 'Phone', 'Payment terms', 'Credit limit', '']}>
          {customers.data.items.map((c) => (
            <tr key={c.id}>
              <Td className="font-medium">{c.name}</Td>
              <Td className="tabular-nums">{c.gstin}</Td>
              <Td className="tabular-nums">{c.phone}</Td>
              <Td>{c.paymentTermsDays} days</Td>
              <Td className="tabular-nums">{formatRupees(c.creditLimit)}</Td>
              <Td className="whitespace-nowrap text-right">
                <Button variant="ghost" onClick={() => setSharing(c)}>
                  Customer page
                </Button>
                {can('customer:write') ? (
                  <Button variant="ghost" onClick={() => setEditing(c)}>
                    Edit
                  </Button>
                ) : null}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {editing ? <CustomerForm customer={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      {sharing ? <CustomerPortalLinks customer={sharing} onClose={() => setSharing(null)} /> : null}
    </div>
  );
}

function CustomerForm({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  const f = useFormState({
    name: customer?.name ?? '',
    gstin: customer?.gstin ?? '',
    billingAddress: customer?.billingAddress ?? '',
    phone: customer?.phone ?? '',
    email: customer?.email ?? '',
    paymentTermsDays: String(customer?.paymentTermsDays ?? 30),
    creditLimit: customer?.creditLimit != null ? String(customer.creditLimit) : '',
  });
  const save = useSave<object>(customer ? 'PATCH' : 'POST', customer ? `/v1/customers/${customer.id}` : '/v1/customers', [['customers']], onClose);
  const submit = () =>
    save.mutate({
      ...clean({ ...f.values, paymentTermsDays: undefined, creditLimit: undefined }),
      paymentTermsDays: Number(f.values.paymentTermsDays || 30),
      ...(f.values.creditLimit ? { creditLimit: Number(f.values.creditLimit) } : {}),
      ...(customer ? { version: customer.version } : {}),
    });
  return (
    <Sheet
      open
      title={customer ? `Edit ${customer.name}` : 'Add customer'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit}>
            {customer ? 'Save changes' : 'Add customer'}
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Name" error={save.errors['name']}>
          {(id) => <Input id={id} {...f.bind('name')} required />}
        </Field>
        <Field label="GSTIN" hint="15 characters, for example 21AAACO1234F1Z5." error={save.errors['gstin']}>
          {(id, d) => <Input id={id} aria-describedby={d} className="uppercase" {...f.bind('gstin')} />}
        </Field>
        <Field label="Billing address" error={save.errors['billingAddress']}>
          {(id) => <Input id={id} {...f.bind('billingAddress')} />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Phone" error={save.errors['phone']}>
            {(id) => <Input id={id} type="tel" {...f.bind('phone')} />}
          </Field>
          <Field label="Email" error={save.errors['email']}>
            {(id) => <Input id={id} type="email" {...f.bind('email')} />}
          </Field>
          <Field label="Payment terms (days)" error={save.errors['paymentTermsDays']}>
            {(id) => <Input id={id} type="number" min={0} max={365} {...f.bind('paymentTermsDays')} />}
          </Field>
          <Field label="Credit limit (₹)" error={save.errors['creditLimit']}>
            {(id) => <Input id={id} type="number" min={0} {...f.bind('creditLimit')} />}
          </Field>
        </div>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}
