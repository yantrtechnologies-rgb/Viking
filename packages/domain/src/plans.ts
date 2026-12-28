/**
 * Platform plans and usage. A plan is what a transport company has bought: how many active
 * trucks it may run and what it pays each month. Usage is what it actually did in a month,
 * so the platform owner can see who is near a limit and what each company costs to serve.
 */
import { z } from 'zod';

/**
 * What a plan can switch on. The everyday core (trips, the driver app, proof of delivery,
 * invoices and receipts, fuel and expense entry, the live map, marked places, trucks and their
 * documents, people and roles) is part of every plan and has no switch.
 * A company with no plan has all of them.
 */
export const PLAN_FEATURES = [
  'LOCATION_HISTORY', 'GPS_CONNECTIONS', 'ALERT_MESSAGES', 'FUEL_SENSOR', 'BILLING_CHECK', 'ASSISTANT',
  'REGULAR_BOOKINGS', 'DISCREPANCIES_INBOX', 'QUOTATIONS', 'RATE_CARDS',
  'DRIVING_ALERTS', 'ROUTE_PLANNING', 'GPS_ALERTS', 'ESCALATIONS', 'MULTI_GPS',
  'DETENTION', 'TALLY', 'REVENUE_PROTECTION', 'EXPENSE_CONTROL',
  'FLEET_OWNERS', 'OWNER_CONTRIBUTION',
  'MAINTENANCE', 'TYRES', 'INVENTORY',
  'ATTENDANCE', 'CUSTOM_ROLES', 'AUDIT_TRAIL',
  'PROFITABILITY', 'SCORECARDS', 'SAVINGS_ROI',
] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];
export const PLAN_FEATURE_LABEL: Record<PlanFeature, { name: string; what: string }> = {
  LOCATION_HISTORY: { name: 'Location history', what: 'Where a truck has been: its trail, a trip\u2019s journey and playback, and visits to marked places.' },
  GPS_CONNECTIONS: { name: 'GPS connections', what: 'Connecting GPS providers and trackers other than the driver\u2019s phone.' },
  ALERT_MESSAGES: { name: 'Alert messages', what: 'Sending alerts by WhatsApp and email. Alerts still show in the app without it.' },
  FUEL_SENSOR: { name: 'Fuel from the tracker', what: 'Tank level, fills, sudden drops and mileage from a tracker\u2019s fuel sensor.' },
  BILLING_CHECK: { name: 'GPS check before billing', what: 'GPS waiting time and distance beside what a trip is billed on.' },
  ASSISTANT: { name: 'The assistant', what: 'Answers how-to questions about Viking from the Help guide. Each question costs a little to answer.' },
  REGULAR_BOOKINGS: { name: 'Regular bookings', what: 'Trips that are booked again on the days chosen.' },
  DISCREPANCIES_INBOX: { name: 'Discrepancies and the inbox', what: 'The list of goods discrepancies to settle, and the inbox of what is waiting for approval.' },
  QUOTATIONS: { name: 'Quotations', what: 'Quotations for customers, and turning an accepted one into a trip.' },
  RATE_CARDS: { name: 'Rate cards', what: 'Agreed prices by customer and lane, used to price trips.' },
  DRIVING_ALERTS: { name: 'Speeding and stop alerts', what: 'Alerts for speeding, long stops, idling, moving without a trip and running late.' },
  ROUTE_PLANNING: { name: 'Routes and off-route alerts', what: 'Planned routes for trips, and an alert when a truck leaves its route.' },
  GPS_ALERTS: { name: 'Lost-signal alerts', what: 'Alerts when a tracker stops reporting or loses power.' },
  ESCALATIONS: { name: 'Alert escalations', what: 'Telling a second group of people when nobody responds to an alert.' },
  MULTI_GPS: { name: 'More than one GPS provider', what: 'Connecting a second and further GPS providers. Without it a company has one connection.' },
  EXPENSE_CONTROL: { name: 'Expense approvals and fuel flags', what: 'Fuel and expenses wait for approval, and unusual fills are flagged. Without it, what is recorded counts at once and nothing is flagged.' },
  DETENTION: { name: 'Detention charges', what: 'Working out waiting charges from a trip\u2019s stage times and adding them to invoices.' },
  TALLY: { name: 'Tally files', what: 'Files of invoices, receipts and settlements to import into Tally.' },
  REVENUE_PROTECTION: { name: 'Revenue protection', what: 'Finding delivered trips not billed and charges missed, and tracking what is recovered.' },
  FLEET_OWNERS: { name: 'Fleet owners and settlements', what: 'Fleet owner records and their login, hire terms, advances, deductions and settlements.' },
  OWNER_CONTRIBUTION: { name: 'Contribution by fleet owner', what: 'The profitability report grouped by fleet owner.' },
  MAINTENANCE: { name: 'Maintenance', what: 'Service schedules, workshop jobs and their costs.' },
  TYRES: { name: 'Tyres', what: 'Each tyre\u2019s life: fitting, inspection, retreading and scrapping.' },
  INVENTORY: { name: 'Stock', what: 'Spare parts and other stock across stores, with counts.' },
  ATTENDANCE: { name: 'Attendance and leave', what: 'Staff attendance, leave requests and allowances.' },
  CUSTOM_ROLES: { name: 'Custom roles', what: 'Making new roles and changing what a role may do.' },
  AUDIT_TRAIL: { name: 'Audit trail', what: 'The record of who did what, with its tamper check.' },
  PROFITABILITY: { name: 'Profitability reports', what: 'Contribution by trip, truck, customer and lane, with CSV download.' },
  SCORECARDS: { name: 'Scorecards', what: 'Performance scorecards for drivers and trucks.' },
  SAVINGS_ROI: { name: 'Savings and ROI', what: 'Estimated, validated and verified savings, and the ROI calculator.' },
};

/** Which plan switch an alert kind needs; kinds not listed here are raised on every plan. */
export const ALERT_KIND_FEATURE: Record<string, PlanFeature> = {
  OVERSPEED: 'DRIVING_ALERTS', STOPPAGE: 'DRIVING_ALERTS', IDLING: 'DRIVING_ALERTS', UNPLANNED_MOVEMENT: 'DRIVING_ALERTS', DELAYED: 'DRIVING_ALERTS',
  ROUTE_DEVIATION: 'ROUTE_PLANNING',
  NO_SIGNAL: 'GPS_ALERTS', POWER_CUT: 'GPS_ALERTS',
};

/**
 * Which requests a plan switch covers: method ('*' = any, 'WRITE' = anything but GET) and the
 * path after /v1. A few read-only requests that other pages rely on are left open on purpose
 * (the list of fleet owners, a trip's planned route); they simply come back empty.
 */
export const PLAN_GATES: Array<[method: '*' | 'WRITE', path: RegExp, feature: PlanFeature]> = [
  ['*', /^\/booking-templates(\/|$)/, 'REGULAR_BOOKINGS'],
  ['*', /^\/(discrepancies|inbox)(\/|$)/, 'DISCREPANCIES_INBOX'],
  ['*', /^\/quotations(\/|$)/, 'QUOTATIONS'],
  ['*', /^\/(rate-cards|rate-lanes)(\/|$)/, 'RATE_CARDS'],
  ['*', /^\/planned-routes(\/|$)/, 'ROUTE_PLANNING'],
  ['WRITE', /^\/trips\/[^/]+\/route$/, 'ROUTE_PLANNING'],
  ['*', /^\/trips\/[^/]+\/detention(\/|$)/, 'DETENTION'],
  ['*', /^\/tally(\/|$)/, 'TALLY'],
  ['WRITE', /^\/fleet-owners\/?$/, 'FLEET_OWNERS'],
  ['*', /^\/fleet-owners\/.+/, 'FLEET_OWNERS'],
  ['*', /^\/settlements(\/|$)/, 'FLEET_OWNERS'],
  ['*', /^\/maintenance(\/|$)/, 'MAINTENANCE'],
  ['*', /^\/tyres(\/|$)/, 'TYRES'],
  ['*', /^\/(warehouses|products|stock)(\/|$)/, 'INVENTORY'],
  ['*', /^\/(attendance|leave|leave-allowances)(\/|$)/, 'ATTENDANCE'],
  ['*', /^\/me\/(attendance|leave)(\/|$)/, 'ATTENDANCE'],
  ['*', /^\/leakage(\/|$)/, 'REVENUE_PROTECTION'],
  ['*', /^\/reports\/profitability$/, 'PROFITABILITY'],
  ['*', /^\/reports\/scorecards$/, 'SCORECARDS'],
  ['*', /^\/(savings|roi)(\/|$)/, 'SAVINGS_ROI'],
  ['WRITE', /^\/roles(\/|$)/, 'CUSTOM_ROLES'],
  ['*', /^\/audit$/, 'AUDIT_TRAIL'],
];

/** The plan switch a request needs, if any. `path` is what follows /v1. */
export function gateFor(method: string, path: string): PlanFeature | null {
  const write = method.toUpperCase() !== 'GET';
  return PLAN_GATES.find(([m, re]) => (m === '*' || write) && re.test(path))?.[2] ?? null;
}

// ------------------------------------------------------------------ the three plans on sale
const STARTER: PlanFeature[] = ['LOCATION_HISTORY', 'GPS_CONNECTIONS'];
const PROFESSIONAL: PlanFeature[] = [
  ...STARTER, 'ALERT_MESSAGES', 'FUEL_SENSOR', 'BILLING_CHECK', 'REGULAR_BOOKINGS', 'DISCREPANCIES_INBOX', 'QUOTATIONS', 'RATE_CARDS',
  'DRIVING_ALERTS', 'ROUTE_PLANNING', 'GPS_ALERTS', 'DETENTION', 'TALLY', 'FLEET_OWNERS', 'MAINTENANCE', 'ATTENDANCE', 'PROFITABILITY', 'EXPENSE_CONTROL',
];
const EXPERT: PlanFeature[] = [
  ...PROFESSIONAL, 'ESCALATIONS', 'MULTI_GPS', 'REVENUE_PROTECTION', 'OWNER_CONTRIBUTION', 'TYRES', 'INVENTORY', 'CUSTOM_ROLES', 'AUDIT_TRAIL', 'SCORECARDS', 'SAVINGS_ROI', 'ASSISTANT',
];

/** Starter, Professional and Expert as sold (sales brochure, December 2026). Prices are rupees before GST. */
export const STANDARD_PLANS = [
  { name: 'Starter', aim: 'Digitize', forWhom: 'Small transporters', perTruckMonthly: 1999, perTruckAnnual: 21989, onboardingFee: 9999, minTrucks: 5, support: 'Email', reviews: 'Not included', features: STARTER,
    headline: ['Live GPS tracking', 'Trip and driver management', 'Digital delivery proof', 'GST invoicing and receipts'] },
  { name: 'Professional', aim: 'Optimize', forWhom: 'Growing transport businesses', perTruckMonthly: 2999, perTruckAnnual: 32989, onboardingFee: 19999, minTrucks: 5, support: 'Phone and email', reviews: 'Quarterly', features: PROFESSIONAL,
    headline: ['Everything in Starter', 'Advanced tracking and alerts', 'Fuel and cost control', 'Vendor settlement and Tally'] },
  { name: 'Expert', aim: 'Maximize', forWhom: 'Industrial fleet operators', perTruckMonthly: 3999, perTruckAnnual: 43989, onboardingFee: 29999, minTrucks: 5, support: 'Priority', reviews: 'Monthly', features: EXPERT,
    headline: ['Everything in Professional', 'Revenue protection', 'Fleet ERP and scorecards', 'Savings and ROI', 'AI assistant'] },
] as const;

/** The comparison shown on the website: S, P, E = included in Starter, Professional, Expert. */
export const PLAN_COMPARISON: Array<{ group: string; rows: Array<[feature: string, from: 'S' | 'P' | 'E']> }> = [
  { group: 'Trips and customers', rows: [
    ['Business and fleet dashboard', 'S'], ['Trip booking, freight, assignment and stages', 'S'], ['Trip list, board and calendar', 'S'], ['Driver app and digital proof of delivery', 'S'],
    ['Loading and unloading evidence', 'S'], ['Customer tracking links and customer records', 'S'], ['Regular bookings', 'P'], ['Goods discrepancies and approval inbox', 'P'],
    ['Quotations, and quotation to trip', 'P'], ['Customer rate cards and lane pricing', 'P'] ] },
  { group: 'GPS tracking and safety', rows: [
    ['Live vehicle tracking and a GPS connection', 'S'], ['Geofences', 'S'], ['Speeding and unscheduled-stop alerts', 'P'], ['Route planning and off-route alerts', 'P'],
    ['Alerts when a tracker stops reporting', 'P'], ['WhatsApp alert rules', 'P'], ['WhatsApp escalations and more than one GPS provider', 'E'] ] },
  { group: 'Billing, fuel and revenue', rows: [
    ['GST invoices, drafts and issued invoices', 'S'], ['Receipts, payment tracking and ageing', 'S'], ['Fuel and trip expense recording', 'S'], ['Expense approvals and unusual fuel flags', 'P'],
    ['Detention charges', 'P'], ['Files for Tally', 'P'], ['Unbilled trips and missed charges found', 'E'], ['Revenue recovery tracking', 'E'] ] },
  { group: 'Fleet owners and settlements', rows: [
    ['Fleet owner records and their own login', 'P'], ['Vehicle lease and hire terms', 'P'], ['Settlements and approvals', 'P'], ['Advance, expense and TDS deductions', 'P'], ['Contribution by fleet owner', 'E'] ] },
  { group: 'Fleet and stock', rows: [
    ['Vehicle records', 'S'], ['Vehicle documents and expiry reminders', 'S'], ['Preventive maintenance and service schedules', 'P'], ['Workshop jobs and service costs', 'P'],
    ['Tyre life and retreading', 'E'], ['Spare parts and stores', 'E'] ] },
  { group: 'People and control', rows: [
    ['Users and role-based access', 'S'], ['Attendance and leave', 'P'], ['Custom role permissions', 'E'], ['Audit trail with tamper check', 'E'] ] },
  { group: 'Reports', rows: [
    ['Revenue and fleet use dashboards', 'S'], ['Contribution by trip and vehicle', 'P'], ['Contribution by customer and lane', 'P'], ['CSV downloads', 'P'],
    ['Driver and vehicle scorecards', 'E'], ['Estimated, validated and verified savings', 'E'], ['ROI calculator', 'E'], ['AI assistant', 'E'] ] },
];

/** The platform keeps positions this long, whatever a plan says. */
export const HISTORY_DAYS_MAX = 90;

/** Whether a company may use a feature. No list means everything, as before plans had features. */
export const hasFeature = (features: readonly string[] | null | undefined, feature: PlanFeature) => !features || features.includes(feature);

export const planSchema = z.object({
  name: z.string().trim().min(2).max(60),
  fleetLimit: z.number().int().min(1).max(100_000),
  /** Rupees a month, before GST: for each truck when `perTruck` is set, otherwise for the company. */
  monthlyPrice: z.number().min(0).max(1e8),
  /** Priced per subscribed truck. The company keeps its own truck count; `fleetLimit` is then unused. */
  perTruck: z.boolean().default(false),
  /** Rupees a year for each truck (or the company), before GST, when paid yearly. */
  annualPrice: z.number().min(0).max(1e9).nullable().optional(),
  /** One-time implementation fee in rupees, before GST. */
  onboardingFee: z.number().min(0).max(1e8).nullable().optional(),
  /** Fewest trucks a company on the plan pays for. */
  minTrucks: z.number().int().min(1).max(100_000).nullable().optional(),
  /** Left out: the plan includes every add-on. */
  /** Days of location history the plan allows; left out or null = the platform's 90. */
  historyDays: z.number().int().min(7).max(90).nullable().optional(),
  /** Most marked places a company on the plan may keep; left out or null = no limit. */
  geofenceLimit: z.number().int().min(1).max(10_000).nullable().optional(),
  features: z.array(z.enum(PLAN_FEATURES)).max(PLAN_FEATURES.length).transform((f) => [...new Set(f)]).default([...PLAN_FEATURES]),
  active: z.boolean().default(true),
});
export type PlanInput = z.infer<typeof planSchema>;

export const assignPlanSchema = z.object({
  planId: z.uuid().nullable(),
  /** Trucks the company subscribes to, for a plan priced per truck. Left out: its present allowance. */
  trucks: z.number().int().min(1).max(100_000).optional(),
});

export const usageMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month like 2026-12');

/** First instant of an India-time month and of the next one. */
export function istMonthBounds(month: string): { from: Date; to: Date; firstDay: string; nextFirstDay: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { from: new Date(`${month}-01T00:00:00+05:30`), to: new Date(`${next}-01T00:00:00+05:30`), firstDay: `${month}-01`, nextFirstDay: `${next}-01` };
}

/** How full the truck allowance is, and the word for it. */
export function fleetHeadroom(activeVehicles: number, fleetLimit: number): { share: number; state: 'OK' | 'NEAR' | 'FULL' } {
  const share = fleetLimit > 0 ? activeVehicles / fleetLimit : 1;
  return { share: Math.round(share * 100) / 100, state: share >= 1 ? 'FULL' : share >= 0.9 ? 'NEAR' : 'OK' };
}
