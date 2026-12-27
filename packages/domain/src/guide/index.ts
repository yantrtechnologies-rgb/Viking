import { assistantTopic } from './assistant.js';
import { fleetSections } from './fleet.js';
import { moneySections } from './money.js';
import { startSections } from './start.js';
import { telematicsTopics } from './telematics.js';
import { trackingSections } from './tracking.js';
import { tripSections } from './trips.js';
import type { GuideSection } from './types.js';

export type { GuideSection, GuideSetting, GuideTask, GuideTopic } from './types.js';

/** Telematics pages that are for Xolnet, not for a transport company. */
const PLATFORM_ONLY = new Set(['plan-features', 'platform-health']);

const all = [...startSections, ...tripSections, ...trackingSections, ...moneySections, ...fleetSections].map((s) =>
  s.id === 'tracking'
    ? { ...s, topics: [...s.topics, ...telematicsTopics.filter((t) => !PLATFORM_ONLY.has(t.id))] }
    : s.id === 'getting-started'
      ? { ...s, topics: [...s.topics, assistantTopic] }
    : s.id === 'platform'
      ? { ...s, topics: [...s.topics, ...telematicsTopics.filter((t) => PLATFORM_ONLY.has(t.id))] }
      : s,
);
const byId = new Map(all.map((s) => [s.id, s]));

/** The order follows the side menu, then the driver app, then the platform. */
const ORDER = ['getting-started', 'trips', 'tracking', 'customers', 'payments', 'vendors', 'fleet', 'reports', 'team', 'driver-app', 'platform'];

export const guide: GuideSection[] = [
  ...ORDER.map((id) => byId.get(id)).filter((s): s is GuideSection => Boolean(s)),
  ...all.filter((s) => !ORDER.includes(s.id)),
];

/** Pages a fleet owner's login can open; the guide shows them these and nothing about the office's own work. */
const VENDOR_PATHS = new Set(['/map', '/connections', '/trips', '/vehicles', '/costs', '/fleet-owners', '/settlements']);
const VENDOR_SECTIONS = new Set(['getting-started', 'vendors']);

export function guideFor(reader: 'company' | 'vendor' | 'platform'): GuideSection[] {
  if (reader === 'platform') return guide;
  if (reader === 'company') return guide.filter((s) => s.id !== 'platform');
  return guide
    .filter((s) => s.id !== 'platform' && s.id !== 'driver-app')
    .map((s) => ({
      ...s,
      topics: s.topics.filter((t) => (t.path ? VENDOR_PATHS.has(t.path) : VENDOR_SECTIONS.has(s.id))),
    }))
    .filter((s) => s.topics.length > 0);
}

export { guideIndex, searchGuide, searchWords, topicText, topicsFor, type FoundTopic, type GuideReader } from './search.js';
