import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { useSave } from '../lib/form';
import { formatDateTime, formatMoney } from '../lib/format';
import { useSession } from '../lib/session';
import type { Branch, Vehicle } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Sheet, Status, Table, Td } from '../components/ui';

type Ownership = 'COMPANY' | 'CUSTODY';
type Unit = 'PIECE' | 'LITRE' | 'KG' | 'METRE' | 'SET' | 'BOX' | 'TONNE';
interface Store {
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  active: boolean;
}
interface Item {
  id: string;
  sku: string;
  name: string;
  unit: Unit;
  reorderLevel: number | null;
  averageCost: number | null;
  active: boolean;
}
interface StockRow {
  productId: string;
  sku: string;
  name: string;
  unit: Unit;
  reorderLevel: number | null;
  averageCost: number | null;
  companyQty: number;
  custodyQty: number;
  value: number;
  low: boolean;
}
interface StockList {
  summary: { items: number; value: number; low: number };
  items: StockRow[];
}
interface LedgerLine {
  id: string;
  kind: 'RECEIPT' | 'ISSUE' | 'TRANSFER_OUT' | 'TRANSFER_IN' | 'ADJUSTMENT';
  ownership: Ownership;
  qty: number;
  balanceAfter: number;
  unitCost: number | null;
  reference: string | null;
  note: string | null;
  warehouseName: string;
  registrationNo: string | null;
  by: string | null;
  createdAt: string;
}
interface Count {
  id: string;
  sku: string;
  productName: string;
  unit: Unit;
  warehouseName: string;
  ownership: Ownership;
  systemQty: number;
  countedQty: number;
  difference: number;
  note: string | null;
  countedByName: string | null;
  mine: boolean;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  decisionNote: string | null;
  createdAt: string;
}

const UNIT: Record<Unit, string> = { PIECE: 'pieces', LITRE: 'litres', KG: 'kg', METRE: 'metres', SET: 'sets', BOX: 'boxes', TONNE: 'tonnes' };
const KIND: Record<LedgerLine['kind'], string> = { RECEIPT: 'Received', ISSUE: 'Issued', TRANSFER_OUT: 'Moved out', TRANSFER_IN: 'Moved in', ADJUSTMENT: 'Corrected after a count' };
const qtyFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });
const q = (n: number, unit: Unit) => `${qtyFmt.format(n)} ${UNIT[unit]}`;
const newKey = () => crypto.randomUUID();

const useStores = () => useQuery({ queryKey: ['warehouses'], queryFn: () => api<{ items: Store[] }>('/v1/warehouses') });
const useItems = () => useQuery({ queryKey: ['products'], queryFn: () => api<{ items: Item[] }>('/v1/products') });

type Tab = 'stock' | 'counts' | 'setup';
type Action = { kind: 'receive' | 'issue' | 'move' | 'count'; productId?: string } | null;

export function Stock() {
  const { can } = useSession();
  const canWrite = can('inventory:write');
  const [tab, setTab] = useState<Tab>('stock');
  const [storeId, setStoreId] = useState('');
  const [action, setAction] = useState<Action>(null);
  const [card, setCard] = useState<StockRow | null>(null);
  const stores = useStores();
  const stock = useQuery({ queryKey: ['stock', storeId], queryFn: () => api<StockList>(`/v1/stock${storeId ? `?warehouseId=${storeId}` : ''}`) });
  const pending = useQuery({ queryKey: ['stock-counts', 'PENDING'], queryFn: () => api<{ items: Count[] }>('/v1/stock/counts?status=PENDING') });
  const openStores = (stores.data?.items ?? []).filter((s) => s.active);
  const ready = openStores.length > 0 && (stock.data?.items.length ?? 0) > 0;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Stock"
        description="Spare parts and consumables in your stores, and goods you are holding for customers. Every receipt, issue and move is recorded, and stock can never go below zero."
        actions={
          canWrite && tab === 'stock' && openStores.length ? (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setAction({ kind: 'receive' })}>Receive</Button>
              <Button variant="secondary" onClick={() => setAction({ kind: 'issue' })}>
                Issue
              </Button>
              {openStores.length > 1 ? (
                <Button variant="secondary" onClick={() => setAction({ kind: 'move' })}>
                  Move
                </Button>
              ) : null}
              <Button variant="secondary" onClick={() => setAction({ kind: 'count' })}>
                Count
              </Button>
            </div>
          ) : undefined
        }
      />
      <div role="tablist" aria-label="Stock sections" className="flex self-start border border-rule">
        {(
          [
            ['stock', 'Stock in hand'],
            ['counts', `Counts${pending.data?.items.length ? ` (${pending.data.items.length})` : ''}`],
            ['setup', 'Items and stores'],
          ] as Array<[Tab, string]>
        ).map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'bg-ink px-3 py-1.5 text-[14px] font-medium text-white' : 'px-3 py-1.5 text-[14px]'} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'stock' ? (
        stock.isLoading || stores.isLoading ? (
          <Loading />
        ) : stock.error ? (
          <ErrorNote error={stock.error} />
        ) : !ready && !stock.data?.items.length ? (
          <Empty title="Nothing in stock yet" action={canWrite ? <Button onClick={() => setTab('setup')}>Set up items and stores</Button> : undefined}>
            Add a store and the items you keep, then record what you receive.
          </Empty>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-4">
              <Select aria-label="Store" className="w-auto" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
                <option value="">All stores</option>
                {(stores.data?.items ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
              <p className="text-[14px] text-muted">
                Your stock is worth {formatMoney(stock.data!.summary.value)}
                {stock.data!.summary.low ? `. ${stock.data!.summary.low} ${stock.data!.summary.low === 1 ? 'item is' : 'items are'} running low.` : '.'}
              </p>
            </div>
            <Table head={['Item', 'Your stock', 'Held for customers', 'Average cost', 'Value', '']}>
              {stock.data!.items.map((r) => (
                <tr key={r.productId}>
                  <Td>
                    <div className="font-medium">{r.name}</div>
                    <div className="text-[13px] text-muted">{r.sku}</div>
                  </Td>
                  <Td>
                    {q(r.companyQty, r.unit)}
                    {r.low ? (
                      <div className="mt-1">
                        <Status value={`Low: reorder at ${qtyFmt.format(r.reorderLevel ?? 0)}`} tone="attention" />
                      </div>
                    ) : null}
                  </Td>
                  <Td>{r.custodyQty ? q(r.custodyQty, r.unit) : 'None'}</Td>
                  <Td className="whitespace-nowrap">{r.averageCost === null ? 'Not bought yet' : formatMoney(r.averageCost)}</Td>
                  <Td className="whitespace-nowrap">{formatMoney(r.value)}</Td>
                  <Td className="text-right">
                    <Button variant="secondary" onClick={() => setCard(r)}>
                      History
                    </Button>
                  </Td>
                </tr>
              ))}
            </Table>
          </>
        )
      ) : tab === 'counts' ? (
        <Counts />
      ) : (
        <Setup />
      )}

      {action ? <MoveSheet kind={action.kind} onClose={() => setAction(null)} /> : null}
      {card ? <CardSheet row={card} onClose={() => setCard(null)} /> : null}
    </div>
  );
}

const TITLE = { receive: 'Receive stock', issue: 'Issue stock', move: 'Move stock to another store', count: 'Record a stock count' } as const;
const SAVE = { receive: 'Record the receipt', issue: 'Record the issue', move: 'Move the stock', count: 'Save the count' } as const;
const PATH = { receive: '/v1/stock/receive', issue: '/v1/stock/issue', move: '/v1/stock/transfer', count: '/v1/stock/counts' } as const;

function MoveSheet({ kind, onClose }: { kind: 'receive' | 'issue' | 'move' | 'count'; onClose: () => void }) {
  const qc = useQueryClient();
  const stores = useStores();
  const items = useItems();
  const vehicles = useQuery({ queryKey: ['vehicles'], queryFn: () => api<{ items: Vehicle[] }>('/v1/vehicles'), enabled: kind === 'issue' });
  // One key for this form: pressing Save twice records the movement once.
  const [key] = useState(newKey);
  const [storeId, setStoreId] = useState('');
  const [toStoreId, setToStoreId] = useState('');
  const [productId, setProductId] = useState('');
  const [ownership, setOwnership] = useState<Ownership>('COMPANY');
  const [qty, setQty] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [matched, setMatched] = useState<number | null>(null);
  const openStores = (stores.data?.items ?? []).filter((s) => s.active);
  const liveItems = (items.data?.items ?? []).filter((i) => i.active);
  const item = liveItems.find((i) => i.id === productId);
  const save = useMutation({
    mutationFn: (body: unknown) => api<{ matches?: boolean; systemQty?: number }>(PATH[kind], { method: 'POST', body }),
    onSuccess: async (r) => {
      await Promise.all([['stock'], ['stock-counts'], ['products'], ['inbox']].map((k) => qc.invalidateQueries({ queryKey: k })));
      if (kind === 'count' && r.matches) setMatched(r.systemQty ?? 0);
      else onClose();
    },
  });
  const optional = (v: string) => v.trim() || undefined;

  if (matched !== null) {
    return (
      <Sheet open title="The count agrees" onClose={onClose}>
        <div className="flex flex-col gap-4">
          <p role="status" className="text-[15px]">
            Your count matches the books ({qtyFmt.format(matched)}{item ? ` ${UNIT[item.unit]}` : ''}), so nothing needs correcting.
          </p>
          <div className="flex justify-end">
            <Button onClick={onClose}>Close</Button>
          </div>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet open title={TITLE[kind]} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const common = { productId, ownership };
          if (kind === 'count') save.mutate({ ...common, warehouseId: storeId, countedQty: Number(qty), note: optional(note) });
          else if (kind === 'move') save.mutate({ ...common, fromWarehouseId: storeId, toWarehouseId: toStoreId, qty: Number(qty), note: optional(note), idempotencyKey: key });
          else if (kind === 'receive') save.mutate({ ...common, warehouseId: storeId, qty: Number(qty), unitCost: ownership === 'COMPANY' ? Number(unitCost) : undefined, reference: optional(reference), note: optional(note), idempotencyKey: key });
          else save.mutate({ ...common, warehouseId: storeId, qty: Number(qty), vehicleId: optional(vehicleId), note: optional(note), idempotencyKey: key });
        }}
      >
        {kind === 'count' ? <p className="text-[14px] text-muted">Count what is really on the shelf. If it differs from the books, someone else approves the correction.</p> : null}
        <Field label="Item">
          {(id) => (
            <Select id={id} value={productId} onChange={(e) => setProductId(e.target.value)} required>
              <option value="">Choose an item</option>
              {liveItems.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.sku})
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={kind === 'move' ? 'From store' : 'Store'}>
          {(id) => (
            <Select id={id} value={storeId} onChange={(e) => setStoreId(e.target.value)} required>
              <option value="">Choose a store</option>
              {openStores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {kind === 'move' ? (
          <Field label="To store">
            {(id) => (
              <Select id={id} value={toStoreId} onChange={(e) => setToStoreId(e.target.value)} required>
                <option value="">Choose a store</option>
                {openStores.filter((s) => s.id !== storeId).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <Field label="Whose stock" hint="Goods you hold for a customer are counted but are not part of your stock value.">
          {(id, d) => (
            <Select id={id} aria-describedby={d} value={ownership} onChange={(e) => setOwnership(e.target.value as Ownership)}>
              <option value="COMPANY">Your company's</option>
              <option value="CUSTODY">A customer's, held by you</option>
            </Select>
          )}
        </Field>
        <Field label={`${kind === 'count' ? 'Quantity counted' : 'Quantity'}${item ? ` (${UNIT[item.unit]})` : ''}`}>
          {(id) => <Input id={id} type="number" min={kind === 'count' ? 0 : 0.001} step="0.001" value={qty} onChange={(e) => setQty(e.target.value)} required />}
        </Field>
        {kind === 'receive' && ownership === 'COMPANY' ? (
          <Field label="Cost of each unit (₹)" hint="Before GST credit, as on the bill.">
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} step="0.01" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} required />}
          </Field>
        ) : null}
        {kind === 'receive' ? (
          <Field label="Bill or challan number" hint="Optional.">
            {(id, d) => <Input id={id} aria-describedby={d} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />}
          </Field>
        ) : null}
        {kind === 'issue' ? (
          <Field label="For which truck" hint="Optional.">
            {(id, d) => (
              <Select id={id} aria-describedby={d} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
                <option value="">Not for a truck</option>
                {(vehicles.data?.items ?? []).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registrationNo}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <Field label="Note" hint="Optional.">
          {(id, d) => <Input id={id} aria-describedby={d} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />}
        </Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" busy={save.isPending}>
            {SAVE[kind]}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

function CardSheet({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const card = useQuery({ queryKey: ['stock', 'card', row.productId], queryFn: () => api<{ items: LedgerLine[] }>(`/v1/products/${row.productId}/ledger`) });
  return (
    <Sheet open title={`History: ${row.name}`} onClose={onClose}>
      {card.isLoading ? (
        <Loading />
      ) : card.error ? (
        <ErrorNote error={card.error} />
      ) : !card.data?.items.length ? (
        <p className="text-[14px] text-muted">Nothing has been received or issued yet.</p>
      ) : (
        <ol className="flex flex-col divide-y divide-rule">
          {card.data.items.map((l) => (
            <li key={l.id} className="flex flex-col gap-0.5 py-3 text-[14px]">
              <div className="flex justify-between gap-3">
                <span className="font-medium">
                  {KIND[l.kind]}: {l.qty > 0 ? '+' : ''}
                  {q(l.qty, row.unit)}
                </span>
                <span className="whitespace-nowrap text-muted">{formatDateTime(l.createdAt)}</span>
              </div>
              <div className="text-muted">
                {l.warehouseName}
                {l.ownership === 'CUSTODY' ? ', held for a customer' : ''}, {qtyFmt.format(l.balanceAfter)} left there
                {l.unitCost !== null ? `, at ${formatMoney(l.unitCost)} each` : ''}
                {l.registrationNo ? `, for ${l.registrationNo}` : ''}
              </div>
              {l.reference || l.note ? <div>{[l.reference, l.note].filter(Boolean).join('. ')}</div> : null}
              {l.by ? <div className="text-[13px] text-muted">By {l.by}</div> : null}
            </li>
          ))}
        </ol>
      )}
    </Sheet>
  );
}

function Counts() {
  const { can } = useSession();
  const qc = useQueryClient();
  const [status, setStatus] = useState<Count['status']>('PENDING');
  const [rejecting, setRejecting] = useState<Count | null>(null);
  const [reason, setReason] = useState('');
  const list = useQuery({ queryKey: ['stock-counts', status], queryFn: () => api<{ items: Count[] }>(`/v1/stock/counts?status=${status}`) });
  const decide = useMutation({
    mutationFn: (v: { id: string; what: 'approve' | 'reject'; note?: string }) => api(`/v1/stock/counts/${v.id}/${v.what}`, { method: 'POST', body: { note: v.note } }),
    onSuccess: async () => {
      setRejecting(null);
      setReason('');
      await Promise.all([['stock'], ['stock-counts'], ['inbox']].map((k) => qc.invalidateQueries({ queryKey: k })));
    },
  });
  const items = list.data?.items ?? [];
  return (
    <div className="flex flex-col gap-4">
      <Select aria-label="Counts to show" className="w-auto self-start" value={status} onChange={(e) => setStatus(e.target.value as Count['status'])}>
        <option value="PENDING">Waiting for approval</option>
        <option value="APPROVED">Approved</option>
        <option value="REJECTED">Rejected</option>
      </Select>
      <ErrorNote error={decide.error} />
      {list.isLoading ? (
        <Loading />
      ) : list.error ? (
        <ErrorNote error={list.error} />
      ) : !items.length ? (
        <Empty title={status === 'PENDING' ? 'No counts waiting' : 'None yet'}>A count appears here when what was counted differs from the books.</Empty>
      ) : (
        <Table head={['Item', 'Store', 'In the books', 'Counted', 'Difference', 'Counted by', '']}>
          {items.map((c) => (
            <tr key={c.id}>
              <Td>
                <div className="font-medium">{c.productName}</div>
                <div className="text-[13px] text-muted">
                  {c.sku}
                  {c.ownership === 'CUSTODY' ? ', held for a customer' : ''}
                </div>
              </Td>
              <Td>{c.warehouseName}</Td>
              <Td>{qtyFmt.format(c.systemQty)}</Td>
              <Td>{q(c.countedQty, c.unit)}</Td>
              <Td>
                <Status value={`${c.difference > 0 ? '+' : ''}${qtyFmt.format(c.difference)}`} tone={c.difference < 0 ? 'exception' : 'attention'} />
              </Td>
              <Td>
                <div>{c.countedByName ?? 'Unknown'}</div>
                <div className="text-[13px] text-muted">{formatDateTime(c.createdAt)}</div>
                {c.note ? <div className="text-[13px]">{c.note}</div> : null}
                {c.decisionNote ? <div className="text-[13px]">Decision: {c.decisionNote}</div> : null}
              </Td>
              <Td className="text-right">
                {c.status !== 'PENDING' ? null : c.mine ? (
                  <span className="text-[13px] text-muted">Someone else must decide</span>
                ) : can('inventory:approve') ? (
                  <div className="flex justify-end gap-2">
                    <Button busy={decide.isPending} onClick={() => decide.mutate({ id: c.id, what: 'approve' })}>
                      Approve
                    </Button>
                    <Button variant="secondary" onClick={() => setRejecting(c)}>
                      Reject
                    </Button>
                  </div>
                ) : null}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {rejecting ? (
        <Sheet open title={`Reject the count of ${rejecting.productName}`} onClose={() => setRejecting(null)}>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              decide.mutate({ id: rejecting.id, what: 'reject', note: reason });
            }}
          >
            <Field label="Why" hint="The person who counted sees this.">
              {(id, d) => <Input id={id} aria-describedby={d} value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} />}
            </Field>
            <ErrorNote error={decide.error} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setRejecting(null)}>
                Cancel
              </Button>
              <Button type="submit" busy={decide.isPending}>
                Reject the count
              </Button>
            </div>
          </form>
        </Sheet>
      ) : null}
    </div>
  );
}

function Setup() {
  const { can } = useSession();
  const canWrite = can('inventory:write');
  const stores = useStores();
  const items = useItems();
  const [item, setItem] = useState<Item | 'new' | null>(null);
  const [store, setStore] = useState<Store | 'new' | null>(null);
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[18px] font-semibold">Stores</h2>
          {canWrite ? <Button onClick={() => setStore('new')}>Add a store</Button> : null}
        </div>
        {stores.isLoading ? (
          <Loading />
        ) : stores.error ? (
          <ErrorNote error={stores.error} />
        ) : !stores.data?.items.length ? (
          <p className="text-[14px] text-muted">No stores yet. A store is any place you keep stock: a workshop store room, a depot, a godown.</p>
        ) : (
          <Table head={['Store', 'Branch', '']}>
            {stores.data.items.map((s) => (
              <tr key={s.id}>
                <Td>
                  <span className="font-medium">{s.name}</span> {!s.active ? <Status value="Closed" tone="neutral" /> : null}
                </Td>
                <Td>{s.branchName}</Td>
                <Td className="text-right">
                  {canWrite ? (
                    <Button variant="secondary" onClick={() => setStore(s)}>
                      Change
                    </Button>
                  ) : null}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[18px] font-semibold">Items</h2>
          {canWrite ? <Button onClick={() => setItem('new')}>Add an item</Button> : null}
        </div>
        {items.isLoading ? (
          <Loading />
        ) : items.error ? (
          <ErrorNote error={items.error} />
        ) : !items.data?.items.length ? (
          <p className="text-[14px] text-muted">No items yet. Add each thing you keep in stock, such as engine oil, filters or brake pads.</p>
        ) : (
          <Table head={['Item', 'Code', 'Counted in', 'Reorder at', '']}>
            {items.data.items.map((i) => (
              <tr key={i.id}>
                <Td>
                  <span className="font-medium">{i.name}</span> {!i.active ? <Status value="Not in use" tone="neutral" /> : null}
                </Td>
                <Td>{i.sku}</Td>
                <Td>{UNIT[i.unit]}</Td>
                <Td>{i.reorderLevel === null ? 'No warning' : qtyFmt.format(i.reorderLevel)}</Td>
                <Td className="text-right">
                  {canWrite ? (
                    <Button variant="secondary" onClick={() => setItem(i)}>
                      Change
                    </Button>
                  ) : null}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </section>
      {item ? <ItemSheet item={item === 'new' ? null : item} onClose={() => setItem(null)} /> : null}
      {store ? <StoreSheet store={store === 'new' ? null : store} onClose={() => setStore(null)} /> : null}
    </div>
  );
}

function ItemSheet({ item, onClose }: { item: Item | null; onClose: () => void }) {
  const [sku, setSku] = useState(item?.sku ?? '');
  const [name, setName] = useState(item?.name ?? '');
  const [unit, setUnit] = useState<Unit>(item?.unit ?? 'PIECE');
  const [reorder, setReorder] = useState(item?.reorderLevel == null ? '' : String(item.reorderLevel));
  const [active, setActive] = useState(item?.active ?? true);
  const save = useSave<unknown>(item ? 'PUT' : 'POST', item ? `/v1/products/${item.id}` : '/v1/products', [['products'], ['stock']], onClose);
  return (
    <Sheet open title={item ? 'Change the item' : 'Add an item'} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ sku, name, unit, reorderLevel: reorder.trim() === '' ? null : Number(reorder), active });
        }}
      >
        <Field label="Name" error={save.errors['name']}>
          {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />}
        </Field>
        <Field label="Code" hint="Your own short code or the part number." error={save.errors['sku']}>
          {(id, d) => <Input id={id} aria-describedby={d} value={sku} onChange={(e) => setSku(e.target.value)} required maxLength={40} />}
        </Field>
        <Field label="Counted in" error={save.errors['unit']}>
          {(id) => (
            <Select id={id} value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
              {(Object.keys(UNIT) as Unit[]).map((u) => (
                <option key={u} value={u}>
                  {UNIT[u]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Warn me when stock falls to" hint="Across all stores. Leave empty for no warning." error={save.errors['reorderLevel']}>
          {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} step="0.001" value={reorder} onChange={(e) => setReorder(e.target.value)} />}
        </Field>
        {item ? (
          <label className="flex items-center gap-2 text-[15px]">
            <input type="checkbox" className="accent-[#1e5b3f]" checked={active} onChange={(e) => setActive(e.target.checked)} />
            We still use this item
          </label>
        ) : null}
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" busy={save.isPending}>
            Save item
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

function StoreSheet({ store, onClose }: { store: Store | null; onClose: () => void }) {
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<{ items: Branch[] }>('/v1/branches') });
  const [name, setName] = useState(store?.name ?? '');
  const [branchId, setBranchId] = useState(store?.branchId ?? '');
  const [active, setActive] = useState(store?.active ?? true);
  const save = useSave<unknown>(store ? 'PUT' : 'POST', store ? `/v1/warehouses/${store.id}` : '/v1/warehouses', [['warehouses'], ['stock']], onClose);
  const only = branches.data?.items.length === 1 ? branches.data.items[0]!.id : '';
  return (
    <Sheet open title={store ? 'Change the store' : 'Add a store'} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ name, branchId: branchId || only, active });
        }}
      >
        <Field label="Name" hint="For example: Workshop store." error={save.errors['name']}>
          {(id, d) => <Input id={id} aria-describedby={d} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />}
        </Field>
        <Field label="Branch" error={save.errors['branchId']}>
          {(id) => (
            <Select id={id} value={branchId || only} onChange={(e) => setBranchId(e.target.value)} required>
              <option value="">Choose a branch</option>
              {(branches.data?.items ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {store ? (
          <label className="flex items-center gap-2 text-[15px]">
            <input type="checkbox" className="accent-[#1e5b3f]" checked={active} onChange={(e) => setActive(e.target.checked)} />
            This store is open
          </label>
        ) : null}
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" busy={save.isPending}>
            Save store
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
