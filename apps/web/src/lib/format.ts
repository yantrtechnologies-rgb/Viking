const dateFmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const numberFmt = new Intl.NumberFormat('en-IN');
const rupeeFmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

export const formatDate = (iso: string | null | undefined) => (iso ? dateFmt.format(new Date(iso)) : '');
export const formatDateTime = (iso: string) => dateTimeFmt.format(new Date(iso));
export const formatNumber = (n: number | null | undefined) => (n == null ? '' : numberFmt.format(n));
const moneyFmt = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Rupees to the paisa without the symbol, for invoices: 73,500.00 */
export const formatMoney = (n: number | null | undefined) => (n == null ? '' : moneyFmt.format(n));
export const formatRupees = (n: number | null | undefined) => (n == null ? '' : rupeeFmt.format(n));

export function daysUntil(isoDate: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((new Date(isoDate).getTime() - today.getTime()) / 86_400_000);
}

const words: Record<string, string> = {
  HUF: 'HUF (Hindu Undivided Family)',
  REGISTRATION_CERTIFICATE: 'Registration certificate',
  PUC: 'PUC certificate',
  ROAD_TAX: 'Road tax',
  UNDER_MAINTENANCE: 'Under maintenance',
  IN_TRANSIT: 'In transit',
  THIRD_PARTY: 'Third party',
  COMPANY_ADMIN: 'Company admin',
  FLEET_OWNER: 'Fleet owner',
  POLICE_RTO: 'Police or RTO',
};

/** Turns enum codes such as IN_TRANSIT into readable text. */
export function humanize(code: string): string {
  return words[code] ?? code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ');
}

/**
 * A name that starts with = + - or @ would run as a formula when the file is opened in a
 * spreadsheet; a leading apostrophe makes it plain text. Numbers are left as they are.
 */
export const csvCell = (c: string | number): string => {
  const text = typeof c === 'string' && /^[=+\-@\t\r]/.test(c) ? `'${c}` : String(c);
  return `"${text.replace(/"/g, '""')}"`;
};
