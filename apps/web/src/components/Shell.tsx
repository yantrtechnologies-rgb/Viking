import {
  BookOpenCheck,
  Building2,
  ClipboardList,
  Fuel,
  ReceiptIndianRupee,
  Landmark,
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
  type LucideIcon, Hexagon, Siren } from 'lucide-react';
import { NavLink, Outlet } from 'react-router';
import type { Permission } from '@viking/domain';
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
}

const companyNav: NavItem[] = [
  { to: '/', label: 'Overview', icon: Gauge, operatorOnly: true },
  { to: '/inbox', label: 'Inbox', icon: InboxIcon, operatorOnly: true },
  { to: '/profitability', label: 'Profitability', icon: TrendingUp, permission: 'report:read', operatorOnly: true },
  { to: '/scorecards', label: 'Scorecards', icon: Award, permission: 'report:read', operatorOnly: true },
  { to: '/savings', label: 'Savings', icon: PiggyBank, permission: 'report:read', operatorOnly: true },
  { to: '/roi', label: 'ROI', icon: Calculator, permission: 'report:read', operatorOnly: true },
  { to: '/map', label: 'Live fleet', icon: MapPinned, permission: 'vehicle:read' },
  { to: '/alerts', label: 'Alerts', icon: Siren, permission: 'alert:read' },
  { to: '/whatsapp-alerts', label: 'WhatsApp alerts', icon: MessageCircle, permission: 'alert:read', operatorOnly: true },
  { to: '/geofences', label: 'Geofences', icon: Hexagon, permission: 'vehicle:read', operatorOnly: true },
  { to: '/routes', label: 'Routes', icon: Signpost, permission: 'vehicle:read', operatorOnly: true },
  { to: '/connections', label: 'GPS connections', icon: Satellite, permission: 'integration:write' },
  { to: '/quotations', label: 'Quotations', icon: FileSignature, permission: 'quote:read', operatorOnly: true },
  { to: '/regular-bookings', label: 'Regular bookings', icon: Repeat, permission: 'trip:read', operatorOnly: true },
  { to: '/trips', label: 'Trips', icon: Route, anyOf: ['trip:read', 'trip:progress'] },
  { to: '/discrepancies', label: 'Discrepancies', icon: PackageX, permission: 'pod:verify' },
  { to: '/costs', label: 'Fuel and expenses', icon: Fuel, anyOf: ['expense:read', 'expense:write'] },
  { to: '/rates', label: 'Rate cards', icon: Tags, permission: 'rate:read', operatorOnly: true },
  { to: '/invoices', label: 'Invoices', icon: ReceiptIndianRupee, permission: 'invoice:read', operatorOnly: true },
  { to: '/receivables', label: 'Receivables', icon: Landmark, permission: 'invoice:read', operatorOnly: true },
  { to: '/revenue-protection', label: 'Revenue protection', icon: ShieldAlert, permission: 'leakage:read', operatorOnly: true },
  { to: '/settlements', label: 'Settlements', icon: HandCoins, permission: 'settlement:read' },
  { to: '/tally', label: 'Tally', icon: BookOpenCheck, permission: 'accounts:export', operatorOnly: true },
  { to: '/vehicles', label: 'Vehicles', icon: Truck, permission: 'vehicle:read' },
  { to: '/maintenance', label: 'Maintenance', icon: Wrench, permission: 'vehicle:read', operatorOnly: true },
  { to: '/tyres', label: 'Tyres', icon: CircleDot, permission: 'vehicle:read', operatorOnly: true },
  { to: '/stock', label: 'Stock', icon: Boxes, permission: 'inventory:read', operatorOnly: true },
  { to: '/fleet-owners', label: 'Fleet owners', icon: Handshake, permission: 'fleet_owner:read' },
  { to: '/customers', label: 'Customers', icon: Building2, permission: 'customer:read' },
  { to: '/my-attendance', label: 'My attendance', icon: CalendarCheck, permission: 'attendance:self', operatorOnly: true },
  { to: '/attendance', label: 'Attendance', icon: CalendarDays, permission: 'attendance:read', operatorOnly: true },
  { to: '/people', label: 'People', icon: Users, permission: 'user:read' },
  { to: '/roles', label: 'Roles', icon: UserRoundCog, permission: 'role:read' },
  { to: '/audit', label: 'Audit trail', icon: ClipboardList, permission: 'audit:read' },
];

const platformNav: NavItem[] = [
  { to: '/platform', label: 'Companies', icon: ShieldCheck },
  { to: '/platform/usage', label: 'Plans and usage', icon: Gauge },
];

export function Shell() {
  const { me, can, signOut } = useSession();
  const vendor = Boolean(me.fleetOwnerId);
  const items = me.tenantId
    ? companyNav.filter(
        (i) => (!i.permission || can(i.permission)) && (!i.anyOf || i.anyOf.some(can)) && !(i.operatorOnly && vendor),
      )
    : platformNav;
  const inboxCount = useInboxCount(Boolean(me.tenantId) && !vendor);
  const orgName = me.tenantId ? (vendor ? me.fleetOwnerName : me.tenantName) : 'Viking platform';
  const subtitle = me.tenantId ? (vendor ? `Fleet owner with ${me.tenantName}` : me.fullName) : 'Platform administration';

  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh print:!hidden w-[248px] shrink-0 flex-col bg-ink text-[#d5dae2] md:flex">
        <div className="shrink-0 px-5 pb-5 pt-6">
          <p className="font-plate text-[22px] font-bold tracking-[0.02em] text-white">Viking</p>
          <p className="mt-3 text-[15px] font-medium leading-snug text-white">{orgName}</p>
          <p className="text-[13px] text-[#9aa3b0]">{subtitle}</p>
        </div>
        {/* The list is longer than a laptop screen: it scrolls inside the dark panel instead of spilling onto the page. */}
        <nav className="sidebar-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-3" aria-label="Main">
          <ul className="flex flex-col gap-0.5">
            {items.map(({ to, label, icon: Icon }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={to === '/' || to === '/platform'}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-3 rounded-md border-l-[3px] border-transparent px-3 py-[7px] text-[15px] hover:bg-white/5 hover:text-white',
                      isActive && 'border-marigold bg-white/[0.07] font-medium text-white',
                    )
                  }
                >
                  <Icon size={18} strokeWidth={1.75} aria-hidden />
                  {label}
                  {to === '/inbox' && inboxCount > 0 ? (
                    <span className="ml-auto rounded-full bg-marigold px-2 font-plate text-[12px] font-semibold leading-5 text-ink" aria-label={`${inboxCount} waiting`}>
                      {inboxCount > 99 ? '99+' : inboxCount}
                    </span>
                  ) : null}
                </NavLink>
              </li>
            ))}
          </ul>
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
        <nav className="flex gap-1 overflow-x-auto border-b border-rule bg-surface px-3 py-2 md:hidden print:!hidden" aria-label="Main">
          {items.map(({ to, label }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/' || to === '/platform'}
              className={({ isActive }) =>
                cn('whitespace-nowrap rounded px-2.5 py-1 text-[14px]', isActive ? 'bg-route text-white' : 'text-ink-soft')
              }
            >
              {label}
              {to === '/inbox' && inboxCount > 0 ? ` (${inboxCount > 99 ? '99+' : inboxCount})` : ''}
            </NavLink>
          ))}
        </nav>
        {me.tenantId && !vendor && can('alert:read') ? <SosBanner /> : null}
        <main className="mx-auto w-full max-w-[1240px] flex-1 px-5 py-8 md:px-10 print:max-w-none print:p-0">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
