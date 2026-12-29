import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Amplify } from 'aws-amplify';
import { signOut } from 'aws-amplify/auth';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import './index.css';
import { Shell } from './components/Shell';
import { ErrorNote, Loading } from './components/ui';
import { ApiError } from './lib/api';
import { loadConfig } from './lib/config';
import { SessionProvider, useMe } from './lib/session';
import { Customers } from './pages/Customers';
import { FleetOwnerDetail, FleetOwners } from './pages/FleetOwners';
import { LiveMap } from './pages/LiveMap';
import { Discrepancies } from './pages/Cargo';
import { Connections } from './pages/Connections';
import { FuelAndExpenses } from './pages/Fuel';
import { CreditNotePage } from './pages/CreditNote';
import { InvoiceDetailPage, Invoices } from './pages/Invoices';
import { CustomerStatementPage, Receivables } from './pages/Receivables';
import { SettlementDetailPage, Settlements } from './pages/Settlements';
import { RateCardPage, RateCards } from './pages/RateCards';
import { Tally } from './pages/Tally';
import { MfaSetup } from './pages/MfaSetup';
import { Alerts } from './pages/Alerts';
import { Geofences } from './pages/Geofences';
import { Maintenance } from './pages/Maintenance';
import { Tyres } from './pages/Tyres';
import { Quotations } from './pages/Quotations';
import { Notifications } from './pages/Notifications';
import { RegularBookings } from './pages/RegularBookings';
import { Stock } from './pages/Stock';
import { RevenueProtection } from './pages/RevenueProtection';
import { Attendance, MyAttendance } from './pages/Attendance';
import { Inbox } from './pages/Inbox';
import { PlannedRoutes } from './pages/PlannedRoutes';
import { Profitability } from './pages/Profitability';
import { Savings } from './pages/Savings';
import { Roi } from './pages/Roi';
import { Scorecards } from './pages/Scorecards';
import { Login } from './pages/Login';
import { LocalSignIn } from './pages/LocalSignIn';
import { isLocalDemo, leaveLocalPerson } from './lib/devAuth';
import { Audit, Overview } from './pages/Overview';
import { People, Roles } from './pages/People';
import { Platform } from './pages/Platform';
import { PlatformUsage } from './pages/PlatformUsage';
import { TripDetailPage, Trips } from './pages/Trips';
import { VehicleDetail, Vehicles } from './pages/Vehicles';

// If the server says two-step sign-in is now required (for example after an update, in a tab
// that was already open), re-read the profile so the set-up screen takes over.
const onMfaRequired = (err: unknown) => {
  if (err instanceof ApiError && err.code === 'MFA_REQUIRED') void queryClient.invalidateQueries({ queryKey: ['me'] });
};

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onMfaRequired }),
  mutationCache: new MutationCache({ onError: onMfaRequired }),
  defaultOptions: {
    queries: {
      retry: (n, err) => n < 2 && !(err instanceof ApiError && err.status < 500),
      refetchOnWindowFocus: false,
    },
  },
});

const companyRouter = createBrowserRouter([
  {
    element: <Shell />,
    children: [
      { path: '/', element: <Overview /> },
      { path: '/map', element: <LiveMap /> },
      { path: '/alerts', element: <Alerts /> },
      { path: '/geofences', element: <Geofences /> },
      { path: '/connections', element: <Connections /> },
      { path: '/trackers', lazy: async () => ({ Component: (await import('./pages/Trackers')).Trackers }) },
      { path: '/discrepancies', element: <Discrepancies /> },
      { path: '/costs', element: <FuelAndExpenses /> },
      { path: '/invoices', element: <Invoices /> },
      { path: '/invoices/:id', element: <InvoiceDetailPage /> },
      { path: '/credit-notes/:id', element: <CreditNotePage /> },
      { path: '/receivables', element: <Receivables /> },
      { path: '/receivables/:id', element: <CustomerStatementPage /> },
      { path: '/rates', element: <RateCards /> },
      { path: '/tally', element: <Tally /> },
      { path: '/profitability', element: <Profitability /> },
      { path: '/scorecards', element: <Scorecards /> },
      { path: '/savings', element: <Savings /> },
      { path: '/roi', element: <Roi /> },
      { path: '/rates/:id', element: <RateCardPage /> },
      { path: '/settlements', element: <Settlements /> },
      { path: '/settlements/:id', element: <SettlementDetailPage /> },
      { path: '/trips', element: <Trips /> },
      { path: '/trips/:id', element: <TripDetailPage /> },
      { path: '/vehicles', element: <Vehicles /> },
      { path: '/vehicles/:id', element: <VehicleDetail /> },
      { path: '/maintenance', element: <Maintenance /> },
      { path: '/tyres', element: <Tyres /> },
      { path: '/quotations', element: <Quotations /> },
      { path: '/whatsapp-alerts', element: <Notifications /> },
      { path: '/regular-bookings', element: <RegularBookings /> },
      { path: '/stock', element: <Stock /> },
      { path: '/revenue-protection', element: <RevenueProtection /> },
      { path: '/my-attendance', element: <MyAttendance /> },
      { path: '/attendance', element: <Attendance /> },
      { path: '/inbox', element: <Inbox /> },
      { path: '/routes', element: <PlannedRoutes /> },
      { path: '/fleet-owners', element: <FleetOwners /> },
      { path: '/fleet-owners/:id', element: <FleetOwnerDetail /> },
      { path: '/customers', element: <Customers /> },
      { path: '/people', element: <People /> },
      { path: '/roles', element: <Roles /> },
      { path: '/audit', element: <Audit /> },
      // The guide is long; it loads only when someone opens it.
      { path: '/help', lazy: async () => ({ Component: (await import('./pages/Help')).Help }) },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

const vendorRouter = createBrowserRouter([
  {
    element: <Shell />,
    children: [
      { path: '/map', element: <LiveMap /> },
      { path: '/connections', element: <Connections /> },
      { path: '/trips', element: <Trips /> },
      { path: '/trips/:id', element: <TripDetailPage /> },
      { path: '/vehicles', element: <Vehicles /> },
      { path: '/vehicles/:id', element: <VehicleDetail /> },
      { path: '/costs', element: <FuelAndExpenses /> },
      { path: '/fleet-owners', element: <FleetOwners /> },
      { path: '/fleet-owners/:id', element: <FleetOwnerDetail /> },
      { path: '/settlements', element: <Settlements /> },
      { path: '/settlements/:id', element: <SettlementDetailPage /> },
      // The guide is long; it loads only when someone opens it.
      { path: '/help', lazy: async () => ({ Component: (await import('./pages/Help')).Help }) },
      { path: '*', element: <Navigate to="/vehicles" replace /> },
    ],
  },
]);

const platformRouter = createBrowserRouter([
  {
    element: <Shell />,
    children: [
      { path: '/platform', element: <Platform /> },
      { path: '/platform/usage', element: <PlatformUsage /> },
      { path: '/platform/health', lazy: async () => ({ Component: (await import('./pages/PlatformHealth')).PlatformHealth }) },
      // The guide is long; it loads only when someone opens it.
      { path: '/help', lazy: async () => ({ Component: (await import('./pages/Help')).Help }) },
      { path: '*', element: <Navigate to="/platform" replace /> },
    ],
  },
]);

function Root() {
  const me = useMe();
  if (me.isLoading) return <Loading label="Opening Viking" />;
  if (me.error) {
    const err = me.error;
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      return (
        <div className="mx-auto flex max-w-[460px] flex-col gap-4 px-6 py-20">
          <h1 className="text-[24px] font-semibold">You can't open Viking with this account</h1>
          <ErrorNote error={err} />
          <button className="self-start text-route underline" onClick={() => (isLocalDemo() ? Promise.resolve(leaveLocalPerson()) : signOut()).then(() => location.assign('/'))}>
            Sign in with a different account
          </button>
        </div>
      );
    }
    return <ErrorNote error={err} />;
  }
  if (!me.data) return isLocalDemo() ? <LocalSignIn /> : <Login />;
  if (me.data.mfaRequired) return <MfaSetup email={me.data.email} />;
  const router = me.data.tenantId ? (me.data.fleetOwnerId ? vendorRouter : companyRouter) : platformRouter;
  return (
    <SessionProvider me={me.data}>
      <RouterProvider router={router} />
    </SessionProvider>
  );
}

const root = createRoot(document.getElementById('root')!);
const driverApp = location.pathname === '/driver' || location.pathname.startsWith('/driver/');
const appStart = /^\/app\/?$/.test(location.pathname);
const trackToken = /^\/track\/([A-Za-z0-9_-]+)\/?$/.exec(location.pathname)?.[1];
const privacyPage = /^\/privacy\/?$/.test(location.pathname);
const portalToken = /^\/portal\/([A-Za-z0-9_-]+)\/?$/.exec(location.pathname)?.[1];
loadConfig()
  .then(async (cfg) => {
    if (privacyPage) {
      // The privacy policy: public, and what the app stores link to.
      const { PrivacyPage } = await import('./pages/Privacy');
      root.render(
        <StrictMode>
          <PrivacyPage />
        </StrictMode>,
      );
      return;
    }
    if (trackToken) {
      // A customer's tracking page: no account and no sign-in code at all.
      const { TrackPage } = await import('./pages/Track');
      root.render(
        <StrictMode>
          <TrackPage token={trackToken} />
        </StrictMode>,
      );
      return;
    }
    if (portalToken) {
      // A customer's own page of consignments and dues: no account and no sign-in code at all.
      const { PortalPage } = await import('./pages/Portal');
      root.render(
        <StrictMode>
          <PortalPage token={portalToken} />
        </StrictMode>,
      );
      return;
    }
    if (appStart) {
      // The phone app opens here: straight in for someone signed in, otherwise a choice of sign-in.
      const { AppStart } = await import('./pages/AppStart');
      root.render(
        <StrictMode>
          <AppStart />
        </StrictMode>,
      );
      return;
    }
    if (driverApp) {
      // The driver app has its own sign-in (Employee ID + PIN) and loads separately.
      const { DriverApp, installDriverTokens } = await import('./pages/driver/DriverApp');
      installDriverTokens();
      root.render(
        <StrictMode>
          <DriverApp />
        </StrictMode>,
      );
      return;
    }
    if (!cfg.devPeople?.length) Amplify.configure({ Auth: { Cognito: { userPoolId: cfg.userPoolId, userPoolClientId: cfg.userPoolClientId } } });
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <Root />
        </QueryClientProvider>
      </StrictMode>,
    );
  })
  .catch((err: Error) => root.render(<ErrorNote error={err} />));
