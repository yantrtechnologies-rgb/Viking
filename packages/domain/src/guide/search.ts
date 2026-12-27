/**
 * Finding the Help topics that bear on a question, for the in-app assistant. No AI here: plain
 * word matching, so it is quick, free and predictable. The assistant is then given only these
 * topics to answer from.
 */
import { guideFor } from './index.js';
import type { GuideTopic } from './types.js';

export type GuideReader = 'company' | 'vendor' | 'platform';

export interface FoundTopic {
  topic: GuideTopic;
  section: string;
  score: number;
}

/** Words too common to tell topics apart. */
const STOP = new Set(
  'a an and add new are as at be but by can do does for from how i in is it me my of on or our so that the this to we what when where which who why will with you your not no if then than there their them they was were has have had about into out up down over more most some any all only also very just get got make made use used using want need help please show tell viking app page screen'.split(' '),
);

/** Words people use for the same thing. The guide says "truck" in its text and "Vehicles" in the menu. */
const SAME: Record<string, string> = { vehicle: 'truck', lorry: 'truck', bill: 'invoice', geofence: 'place', gps: 'tracker', salary: 'payroll', vendor: 'owner' };

/** Below this a topic only happens to share a common word with the question. */
const MIN_SCORE = 6;

/** Lowercase words of three letters or more, with plurals folded onto the singular. */
export function searchWords(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((w) => w.length >= 3 && !STOP.has(w))
    .map((w) => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .map((w) => SAME[w] ?? w);
}

/** A topic as plain text, the way the assistant reads it. */
export function topicText(t: GuideTopic): string {
  const lines = [`## ${t.title}`, t.where ? `Where: ${t.where}` : '', `Who: ${t.who}`, '', ...t.purpose];
  if (t.setup) {
    lines.push('', 'Settings:');
    if (t.setup.intro) lines.push(t.setup.intro);
    for (const s of t.setup.settings) lines.push(`- ${s.name}: ${s.meaning}`);
  }
  for (const task of t.tasks) {
    lines.push('', `To ${task.title.charAt(0).toLowerCase()}${task.title.slice(1)}:`);
    task.steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
    if (task.note) lines.push(`Note: ${task.note}`);
  }
  if (t.goodToKnow?.length) {
    lines.push('', 'Good to know:');
    for (const g of t.goodToKnow) lines.push(`- ${g}`);
  }
  return lines.filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
}

/** Every topic the reader may see, with its section's title. */
export function topicsFor(reader: GuideReader): Array<{ topic: GuideTopic; section: string }> {
  return guideFor(reader).flatMap((s) => s.topics.map((topic) => ({ topic, section: s.title })));
}

/**
 * The topics that best match the question, best first. A word in the title or in a task's
 * title counts for much more than the same word in the body.
 */
export function searchGuide(question: string, reader: GuideReader, limit = 4): FoundTopic[] {
  const words = [...new Set(searchWords(question))];
  if (!words.length) return [];
  const scored: FoundTopic[] = [];
  for (const { topic, section } of topicsFor(reader)) {
    const title = new Set(searchWords(`${topic.title} ${topic.where ?? ''}`));
    const name = new Set(searchWords(topic.title));
    const tasks = new Set(searchWords(topic.tasks.map((t) => t.title).join(' ')));
    const body = searchWords(topicText(topic));
    const counts = new Map<string, number>();
    for (const w of body) counts.set(w, (counts.get(w) ?? 0) + 1);
    let score = 0;
    let matched = 0;
    for (const w of words) {
      const inBody = Math.min(counts.get(w) ?? 0, 5);
      const s = (title.has(w) ? 8 : 0) + (tasks.has(w) ? 5 : 0) + inBody;
      if (s > 0) matched++;
      score += s;
    }
    // A page whose whole name is what was asked about ("Vehicles" for "truck") is the page
    // for it; a long title that merely mentions the word is not.
    const named = name.size ? words.filter((w) => name.has(w)).length / name.size : 0;
    // A topic that covers more of the question's words beats one that repeats a single word.
    if (score > 0) scored.push({ topic, section, score: (score + 12 * named) * (0.5 + matched / words.length) });
  }
  // A word or two that merely turn up somewhere in a long page are not a match.
  return scored.filter((t) => t.score >= MIN_SCORE).sort((a, b) => b.score - a.score).slice(0, limit);
}

/** One line per topic: enough for the assistant to say where something is, or to pick topics itself. */
export function guideIndex(reader: GuideReader): string {
  return topicsFor(reader)
    .map(({ topic }) => `${topic.id} | ${topic.title}${topic.where ? ` | ${topic.where}` : ''}`)
    .join('\n');
}
