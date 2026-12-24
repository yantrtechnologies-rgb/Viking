/**
 * Customer page: one link a customer can keep open to see all their consignments with this
 * transporter and what they owe, without an account. Like a tracking link, it carries a
 * random token of which only the hash is stored, it expires, and it can be withdrawn.
 */
import { z } from 'zod';

export const portalLinkSchema = z.object({
  expiresInDays: z.number().int().min(7).max(90).default(30),
});

/** Delivered consignments stay on the page this long. */
export const PORTAL_DELIVERED_DAYS = 60;
/** Most consignments shown in each list. */
export const PORTAL_LIST_LIMIT = 50;
