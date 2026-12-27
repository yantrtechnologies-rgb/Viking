/**
 * Permission catalog and default role templates.
 *
 * Permissions are global codes; roles are per tenant and can be customised by the
 * Company Admin. Every check happens on the backend (spec section 4): the web and
 * mobile apps only hide what the API already refuses.
 */

export const PERMISSIONS = {
  'branch:read': 'View branches and warehouses',
  'branch:write': 'Create and edit branches and warehouses',
  'vehicle:read': 'View vehicles and their documents',
  'vehicle:write': 'Create and edit vehicles and their documents',
  'vehicle:delete': 'Deactivate vehicles',
  'fleet_owner:read': 'View fleet owners (vendors)',
  'fleet_owner:write': 'Onboard and edit fleet owners and their logins',
  'device:write': 'Register and retire GPS trackers on vehicles',
  'tracking:history': 'See where a truck has been (location history and playback)',
  'integration:write': 'Connect GPS providers and telematics accounts',
  'cargo:write': 'Record goods, loading and unloading',
  'pod:verify': 'Verify proof of delivery and resolve goods discrepancies',
  'expense:write': 'Record fuel and trip expenses',
  'expense:approve': 'Approve or reject fuel and expenses (never your own)',
  'expense:read': 'View fuel and expenses of all trucks',
  'invoice:read': 'View invoices',
  'invoice:write': 'Prepare draft invoices',
  'invoice:issue': 'Issue and cancel invoices, and change billing settings',
  'payment:write': 'Record and reverse customer payments',
  'accounts:export': 'Set up and download exports to Tally',
  'report:read': 'View dashboards, profitability, scorecards, savings and ROI',
  'savings:write': 'Record and validate savings, and keep ROI scenarios',
  'savings:verify': 'Approve savings baselines and verify savings (not ones you validated)',
  'rate:read': 'View freight rate cards',
  'rate:write': 'Create and change freight rate cards',
  'settlement:read': 'View fleet-owner settlements',
  'settlement:write': 'Set lease terms, record advances to fleet owners and prepare settlements',
  'settlement:approve': 'Approve, pay and cancel fleet-owner settlements (not ones you prepared)',
  'trip:read': 'View all trips',
  'trip:write': 'Create, plan, assign and cancel trips',
  'trip:progress': 'Move assigned trips through their stages (drivers see only their own trips)',
  'customer:read': 'View customers',
  'customer:write': 'Create and edit customers',
  'user:read': 'View users',
  'user:write': 'Invite users and change their roles',
  'role:read': 'View roles and permissions',
  'role:write': 'Create and edit roles',
  'audit:read': 'Read the audit log',
  'geofence:write': 'Create and change geofences',
  'alert:read': 'View alerts',
  'alert:write': 'Acknowledge alerts and change alert settings',
  'notification:write': 'Decide who is told on WhatsApp about alerts',
  'inventory:read': 'View stores, items and stock',
  'inventory:write': 'Receive, issue, move and count stock; add items and stores',
  'inventory:approve': 'Approve stock counts made by someone else',
  'maintenance:write': 'Record workshop visits, service schedules and tyres',
  'quote:read': "View quotations and customers' credit position",
  'quote:write': "Prepare quotations and record the customer's answer",
  'leakage:read': 'View money earned but not billed',
  'leakage:write': 'Check for unbilled money and confirm, recover or dismiss each case',
  'attendance:self': 'Mark your own attendance and ask for leave',
  'attendance:read': "View everyone's attendance and leave",
  'attendance:write': 'Correct attendance, decide leave requests and set leave allowances',
} as const;

export type Permission = keyof typeof PERMISSIONS;

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export function isPermission(value: string): value is Permission {
  return Object.hasOwn(PERMISSIONS, value);
}

/**
 * Holding any of these means handling money, accounts or who can do what, so the account must
 * sign in with a second factor (spec §10: MFA for admin and accountant roles). Tied to the
 * permissions rather than role names, so a renamed or custom role is covered too.
 */
export const MFA_PERMISSIONS: readonly Permission[] = [
  'invoice:issue',
  'payment:write',
  'settlement:approve',
  'accounts:export',
  'savings:verify',
  'user:write',
  'role:write',
];

export const COMPANY_ADMIN_ROLE = 'COMPANY_ADMIN';
export const FLEET_OWNER_ROLE = 'FLEET_OWNER';

/** Roles created for every new tenant. System roles (admin, vendor) cannot be edited. */
export const DEFAULT_ROLES: ReadonlyArray<{
  name: string;
  description: string;
  isSystem: boolean;
  permissions: readonly Permission[];
}> = [
  {
    name: COMPANY_ADMIN_ROLE,
    description: 'Business owner / company administrator',
    isSystem: true,
    permissions: ALL_PERMISSIONS,
  },
  {
    name: 'MANAGER',
    description: 'Operations manager',
    isSystem: false,
    permissions: [
      'branch:read',
      'vehicle:read',
      'vehicle:write',
      'fleet_owner:read',
      'fleet_owner:write',
      'device:write',
      'integration:write',
      'tracking:history',
      'trip:read',
      'trip:write',
      'trip:progress',
      'cargo:write',
      'pod:verify',
      'expense:write',
      'expense:approve',
      'expense:read',
      'invoice:read',
      'invoice:write',
      'settlement:read',
      'settlement:write',
      'rate:read',
      'rate:write',
      'report:read',
      'savings:write',
      'customer:read',
      'customer:write',
      'user:read',
      'geofence:write',
      'alert:read',
      'alert:write',
      'maintenance:write',
      'attendance:self',
      'attendance:read',
      'attendance:write',
      'leakage:read',
      'quote:read',
      'quote:write',
      'inventory:read',
      'inventory:write',
      'inventory:approve',
    ],
  },
  {
    name: 'ACCOUNTANT',
    description: 'Accounts and invoicing',
    isSystem: false,
    permissions: ['branch:read', 'vehicle:read', 'fleet_owner:read', 'trip:read', 'expense:read', 'expense:approve', 'invoice:read', 'invoice:write', 'invoice:issue', 'payment:write', 'settlement:read', 'settlement:write', 'settlement:approve', 'rate:read', 'rate:write', 'accounts:export', 'report:read', 'savings:write', 'customer:read', 'customer:write', 'attendance:self', 'attendance:read', 'leakage:read', 'leakage:write', 'quote:read', 'inventory:read'],
  },
  {
    // Vendor portal. The database confines these users to their own fleet owner's
    // trucks (restrictive RLS on app.fleet_owner_id), whatever roles they hold.
    name: FLEET_OWNER_ROLE,
    description: 'Fleet owner / vendor who supplies trucks (vendor portal)',
    isSystem: true,
    permissions: ['vehicle:read', 'fleet_owner:read', 'trip:read', 'integration:write', 'tracking:history', 'expense:read', 'settlement:read'],
  },
  {
    name: 'DRIVER',
    description: 'Driver (mobile app)',
    isSystem: false,
    permissions: ['vehicle:read', 'trip:progress', 'cargo:write', 'expense:write', 'attendance:self'],
  },
  {
    name: 'HELPER',
    description: 'Helper (mobile app)',
    isSystem: false,
    permissions: ['vehicle:read', 'trip:progress', 'cargo:write', 'expense:write', 'attendance:self'],
  },
  {
    name: 'CUSTOMER',
    description: 'Customer portal user',
    isSystem: false,
    permissions: [],
  },
];
