import {
  BookOpenCheck,
  Building2,
  ClipboardList,
  Fuel,
  ReceiptIndianRupee,
  Landmark,
  Activity,
  Gauge,
  LogOut,
  ShieldCheck,
  Tags,
  Award,
  Calculator,
  PiggyBank,
  TrendingUp,
  Truck,
  UserRoundCog,
  Users,
  HandCoins,
  Handshake,
  MapPinned,
  PackageX,
  Satellite,
  Route,
  Wrench,
  CircleDot,
  FileSignature,
  MessageCircle,
  Boxes,
  Repeat,
  ShieldAlert,
  CalendarCheck,
  CalendarDays,
  Inbox as InboxIcon,
  Signpost,
  ChevronDown,
  Radio,
  LifeBuoy,
  type LucideIcon, Hexagon, Siren } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { Assistant } from './Assistant';
import type { Permission, PlanFeature } from '@viking/domain';
import { useSession } from '../lib/session';
import { cn } from './ui';
import { useInboxCount } from '../pages/Inbox';
import { SosBanner } from '../pages/Alerts';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  permission?: Permission;
  anyOf?: Permission[];
  operatorOnly?: boolean;
  /** Shown only when the company's plan includes this. */
  feature?: PlanFeature;
}

interface NavGroup {
  /** No label: the items sit at the top of the menu without a heading. */
  label?: string;
  icon?: LucideIcon;
  items: NavItem[];
}

const companyNav: NavGroup[] = [
  {
    items: [
      { to: '/', label: 'Overview', icon: Gauge, operatorOnly: true },
      { to: '/inbox', label: 'Inbox', icon: InboxIcon, operatorOnly: true, feature: 'DISCREPANCIES_INBOX' },
    ],
  },
  {
    label: 'Trips',
    icon: Route,
    items: [
      { to: '/trips', label: 'Trips', icon: Route, anyOf: ['trip:read', 'trip:progress'] },
      { to: '/regular-bookings', label: 'Regular bookings', icon: Repeat, permission: 'trip:read', operatorOnly: true, feature: 'REGULAR_BOOKINGS' },
      { to: '/discrepancies', label: 'Discrepancies', icon: PackageX, permission: 'pod:verify', feature: 'DISCREPANCIES_INBOX' },
    ],
  },
  {
    label: 'Tracking',
    icon: MapPinned,
    items: [
      { to: '/map', label: 'Live fleet', icon: MapPinned, permission: 'vehicle:read' },
      { to: '/alerts', label: 'Alerts', icon: Siren, permission: 'alert:read' },
      { to: '/whatsapp-alerts', label: 'WhatsApp alerts', icon: MessageCircle, permission: 'alert:read', operatorOnly: true, feature: 'ALERT_MESSAGES' },
      { to: '/routes', label: 'Routes', icon: Signpost, permission: 'vehicle:read', operatorOnly: true, feature: 'ROUTE_PLANNING' },
      { to: '/geofences', label: 'Geofences', icon: Hexagon, permission: 'vehicle:read', operatorOnly: true },
      { to: '/connections', label: 'GPS connections', icon: Satellite, permission: 'integration:write' },
      { to: '/trackers', label: 'Trackers', icon: Radio, permission: 'device:write', operatorOnly: true },
    ],
  },
  {
    label: 'Customers',
    icon: Building2,
    items: [
      { to: '/customers', label: 'Customers', icon: Building2, permission: 'customer:read' },
      { to: '/quotations', label: 'Quotations', icon: FileSignature, permission: 'quote:read', operatorOnly: true, feature: 'QUOTATIONS' },
      { to: '/rates', label: 'Rate cards', icon: Tags, permission: 'rate:read', operatorOnly: true, feature: 'RATE_CARDS' },
    ],
  },
  {
    label: 'Payments',
    icon: ReceiptIndianRupee,
    items: [
      { to: '/invoices', label: 'Invoices', icon: ReceiptIndianRupee, permission: 'invoice:read', operatorOnly: true },
      { to: '/receivables', label: 'Receivables', icon: Landmark, permission: 'invoice:read', operatorOnly: true },
      { to: '/costs', label: 'Fuel and expenses', icon: Fuel, anyOf: ['expense:read', 'expense:write'] },
      { to: '/revenue-protection', label: 'Revenue protection', icon: ShieldAlert, permission: 'leakage:read', operatorOnly: true, feature: 'REVENUE_PROTECTION' },
      { to: '/tally', label: 'Tally', icon: BookOpenCheck, permission: 'accounts:export', operatorOnly: true, feature: 'TALLY' },
    ],
  },
  {
    label: 'Vendors',
    icon: Handshake,
    items: [
      { to: '/fleet-owners', label: 'Fleet owners', icon: Handshake, permission: 'fleet_owner:read', feature: 'FLEET_OWNERS' },
      { to: '/settlements', label: 'Settlements', icon: HandCoins, permission: 'settlement:read', feature: 'FLEET_OWNERS' },
    ],
  },
  {
    label: 'Fleet',
    icon: Truck,
    items: [
      { to: '/vehicles', label: 'Vehicles', icon: Truck, permission: 'vehicle:read' },
      { to: '/maintenance', label: 'Maintenance', icon: Wrench, permission: 'vehicle:read', operatorOnly: true, feature: 'MAINTENANCE' },
      { to: '/tyres', label: 'Tyres', icon: CircleDot, permission: 'vehicle:read', operatorOnly: true, feature: 'TYRES' },
      { to: '/stock', label: 'Stock', icon: Boxes, permission: 'inventory:read', operatorOnly: true, feature: 'INVENTORY' },
    ],
  },
  {
    label: 'Reports',
    icon: TrendingUp,
    items: [
      { to: '/profitability', label: 'Profitability', icon: TrendingUp, permission: 'report:read', operatorOnly: true, feature: 'PROFITABILITY' },
      { to: '/scorecards', label: 'Scorecards', icon: Award, permission: 'report:read', operatorOnly: true, feature: 'SCORECARDS' },
      { to: '/savings', label: 'Savings', icon: PiggyBank, permission: 'report:read', operatorOnly: true, feature: 'SAVINGS_ROI' },
      { to: '/roi', label: 'ROI', icon: Calculator, permission: 'report:read', operatorOnly: true, feature: 'SAVINGS_ROI' },
    ],
  },
  {
    label: 'Team',
    icon: Users,
    items: [
      { to: '/my-attendance', label: 'My attendance', icon: CalendarCheck, permission: 'attendance:self', operatorOnly: true, feature: 'ATTENDANCE' },
      { to: '/attendance', label: 'Attendance', icon: CalendarDays, permission: 'attendance:read', operatorOnly: true, feature: 'ATTENDANCE' },
      { to: '/people', label: 'People', icon: Users, permission: 'user:read' },
      { to: '/roles', label: 'Roles', icon: UserRoundCog, permission: 'role:read' },
      { to: '/audit', label: 'Audit trail', icon: ClipboardList, permission: 'audit:read', feature: 'AUDIT_TRAIL' },
    ],
  },
  { items: [{ to: '/help', label: 'Help', icon: LifeBuoy }] },
];

const platformNav: NavGroup[] = [
  {
    items: [
      { to: '/platform', label: 'Companies', icon: ShieldCheck },
      { to: '/platform/usage', label: 'Plans and usage', icon: Gauge },
      { to: '/platform/health', label: 'Platform health', icon: Activity },
      { to: '/help', label: 'Help', icon: LifeBuoy },
    ],
  },
];

/** With this few pages a person sees them all at once; headings would only add clicks. */
const FLAT_MENU_LIMIT = 8;
const OPEN_GROUPS_KEY = 'viking.menu.open';

const isExact = (to: string) => to === '/' || to === '/platform';
const onPage = (to: string, path: string) => (isExact(to) ? path === to : path === to || path.startsWith(`${to}/`));

function readOpenGroups(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(OPEN_GROUPS_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function Shell() {
  const { me, can, has, signOut } = useSession();
  const { pathname } = useLocation();
  const vendor = Boolean(me.fleetOwnerId);
  const allowed = (me.tenantId ? companyNav : platformNav)
    .map((g) => ({
      ...g,
      items: g.items.filter(
        (i) => (!i.permission || can(i.permission)) && (!i.anyOf || i.anyOf.some(can)) && !(i.operatorOnly && vendor) && (!i.feature || has(i.feature)),
      ),
    }))
    .filter((g) => g.items.length > 0);
  const total = allowed.reduce((n, g) => n + g.items.length, 0);
  const groups: NavGroup[] = total <= FLAT_MENU_LIMIT ? [{ items: allowed.flatMap((g) => g.items) }] : allowed;
  const currentGroup = groups.find((g) => g.label && g.items.some((i) => onPage(i.to, pathname)))?.label;

  const [openGroups, setOpenGroups] = useState<string[]>(readOpenGroups);
  // Opening a page from a link elsewhere (the Inbox, a search) still shows where it sits in the menu.
  useEffect(() => {
    if (currentGroup) setOpenGroups((open) => (open.includes(currentGroup) ? open : [...open, currentGroup]));
  }, [currentGroup]);
  useEffect(() => {
    try {
      localStorage.setItem(OPEN_GROUPS_KEY, JSON.stringify(openGroups));
    } catch {
      /* private browsing: the menu still works, it just forgets what was open */
    }
  }, [openGroups]);
  const toggle = (label: string) =>
    setOpenGroups((open) => (open.includes(label) ? open.filter((l) => l !== label) : [...open, label]));

  // Phones show one heading's pages at a time.
  const [phoneGroup, setPhoneGroup] = useState<string | undefined>(currentGroup);
  useEffect(() => setPhoneGroup(currentGroup), [currentGroup]);
  const phoneItems = groups.find((g) => g.label === phoneGroup)?.items ?? [];
  const topItems = groups.filter((g) => !g.label).flatMap((g) => g.items);

  const inboxCount = useInboxCount(Boolean(me.tenantId) && !vendor && has('DISCREPANCIES_INBOX'));
  const orgName = me.tenantId ? (vendor ? me.fleetOwnerName : me.tenantName) : 'Viking platform';
  const subtitle = me.tenantId ? (vendor ? `Fleet owner with ${me.tenantName}` : me.fullName) : 'Platform administration';

  const sideLink = ({ to, label, icon: Icon }: NavItem, nested: boolean) => (
    <li key={to}>
      <NavLink
        to={to}
        end={isExact(to)}
        className={({ isActive }) =>
          cn(
            'flex items-center gap-3 rounded-md border-l-[3px] border-transparent py-[7px] pr-3 hover:bg-white/5 hover:text-white',
            nested ? 'pl-[30px] text-[14px]' : 'pl-3 text-[15px]',
            isActive && 'border-marigold bg-white/[0.07] font-medium text-white',
          )
        }
      >
        <Icon size={nested ? 16 : 18} strokeWidth={1.75} aria-hidden />
        {label}
        {to === '/inbox' && inboxCount > 0 ? (
          <span className="ml-auto rounded-full bg-marigold px-2 font-plate text-[12px] font-semibold leading-5 text-ink" aria-label={`${inboxCount} waiting`}>
            {inboxCount > 99 ? '99+' : inboxCount}
          </span>
        ) : null}
      </NavLink>
    </li>
  );

  return (
    <div className="flex min-h-dvh">
      <Assistant />
      <aside className="sticky top-0 hidden h-dvh print:!hidden w-[248px] shrink-0 flex-col bg-ink text-[#d5dae2] md:flex">
        <div className="shrink-0 px-5 pb-5 pt-6">
          <p className="font-plate text-[22px] font-bold tracking-[0.02em] text-white">Viking</p>
          <p className="mt-3 text-[15px] font-medium leading-snug text-white">{orgName}</p>
          <p className="text-[13px] text-[#9aa3b0]">{subtitle}</p>
        </div>
        {/* The list can be longer than a laptop screen: it scrolls inside the dark panel instead of spilling onto the page. */}
        <nav className="sidebar-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-3" aria-label="Main">
          {groups.map((group, index) => {
            if (!group.label) {
              return (
                <ul key={`top-${index}`} className={cn('flex flex-col gap-0.5', index === 0 ? 'mb-2' : 'border-t border-white/[0.07] pt-2')}>
                  {group.items.map((item) => sideLink(item, false))}
                </ul>
              );
            }
            const open = openGroups.includes(group.label);
            const GroupIcon = group.icon;
            const panelId = `menu-${group.label.toLowerCase()}`;
            return (
              <div key={group.label} className="border-t border-white/[0.07] py-1">
                <button
                  type="button"
                  onClick={() => toggle(group.label!)}
                  aria-expanded={open}
                  aria-controls={panelId}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-[15px] font-medium hover:bg-white/5 hover:text-white',
                    group.label === currentGroup ? 'text-white' : 'text-[#c3cad4]',
                  )}
                >
                  {GroupIcon ? <GroupIcon size={18} strokeWidth={1.75} aria-hidden /> : null}
                  {group.label}
                  <ChevronDown
                    size={16}
                    aria-hidden
                    className={cn('ml-auto text-[#9aa3b0] transition-transform motion-reduce:transition-none', open && 'rotate-180')}
                  />
                </button>
                {open ? (
                  <ul id={panelId} className="mb-1 flex flex-col gap-0.5">
                    {group.items.map((item) => sideLink(item, true))}
                  </ul>
                ) : null}
              </div>
            );
          })}
        </nav>
        <div className="shrink-0 border-t border-white/10 px-5 py-4">
          <p className="truncate text-[13px] text-[#9aa3b0]">{me.email ?? 'Signed in'}</p>
          <button onClick={signOut} className="mt-2 inline-flex items-center gap-2 text-[14px] text-white hover:underline">
            <LogOut size={15} aria-hidden /> Sign out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between border-b border-rule bg-ink px-4 py-3 text-white md:hidden print:!hidden">
          <span className="font-plate text-[19px] font-bold">Viking</span>
          <button onClick={signOut} className="text-[14px]">
            Sign out
          </button>
        </div>
        <nav className="border-b border-rule bg-surface md:hidden print:!hidden" aria-label="Main">
          <div className="flex gap-1 overflow-x-auto px-3 py-2">
            {topItems.map(({ to, label }) => (
              <NavLink
                key={to}
                to={to}
                end={isExact(to)}
                className={({ isActive }) =>
                  cn('whitespace-nowrap rounded px-2.5 py-1 text-[14px]', isActive ? 'bg-route text-white' : 'text-ink-soft')
                }
              >
                {label}
                {to === '/inbox' && inboxCount > 0 ? ` (${inboxCount > 99 ? '99+' : inboxCount})` : ''}
              </NavLink>
            ))}
            {groups.map((group) =>
              group.label ? (
                <button
                  key={group.label}
                  type="button"
                  aria-expanded={phoneGroup === group.label}
                  onClick={() => setPhoneGroup((g) => (g === group.label ? undefined : group.label))}
                  className={cn(
                    'whitespace-nowrap rounded px-2.5 py-1 text-[14px] font-medium',
                    phoneGroup === group.label ? 'bg-route-tint text-route-dark' : 'text-ink',
                  )}
                >
                  {group.label}
                </button>
              ) : null,
            )}
          </div>
          {phoneItems.length > 0 ? (
            <div className="flex gap-1 overflow-x-auto border-t border-rule-soft px-3 py-2">
              {phoneItems.map(({ to, label }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={({ isActive }) =>
                    cn('whitespace-nowrap rounded px-2.5 py-1 text-[14px]', isActive ? 'bg-route text-white' : 'text-ink-soft')
                  }
                >
                  {label}
                </NavLink>
              ))}
            </div>
          ) : null}
        </nav>
        {me.tenantId && !vendor && can('alert:read') ? <SosBanner /> : null}
        <main className="mx-auto w-full max-w-[1240px] flex-1 px-5 py-8 md:px-10 print:max-w-none print:p-0">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
