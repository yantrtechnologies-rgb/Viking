import { describe, expect, it } from 'vitest';
import { guideIndex, searchGuide, searchWords, topicText, topicsFor } from '../src/guide/index.js';
import { assistantAskSchema } from '../src/assistant.js';

describe('finding Help topics for a question', () => {
  it('puts the right page first for everyday questions', () => {
    const first = (q: string) => searchGuide(q, 'company')[0]?.topic.id;
    expect(first('How do I raise an invoice for delivered trips?')).toBe('invoices');
    expect(first('why is my tracker offline')).toBe('trackers');
    expect(first('driver cannot sign in with PIN')).toBe('driver-sign-in');
    expect(first('how to set detention free hours')).toBe('pricing-a-trip-and-detention');
  });

  it('finds nothing for a question that is not about Viking', () => {
    expect(searchGuide('what is the weather in Mumbai today', 'company')).toEqual([]);
    expect(searchGuide('', 'company')).toEqual([]);
    expect(searchGuide('the and of to', 'company')).toEqual([]);
  });

  it('gives at most the number asked for, best first', () => {
    const r = searchGuide('trip invoice payment', 'company', 3);
    expect(r.length).toBeLessThanOrEqual(3);
    expect(r.map((x) => x.score)).toEqual([...r.map((x) => x.score)].sort((a, b) => b - a));
  });

  it('shows a fleet owner only the pages a fleet owner can open', () => {
    const vendor = new Set(topicsFor('vendor').map((t) => t.topic.id));
    const company = new Set(topicsFor('company').map((t) => t.topic.id));
    expect(vendor.size).toBeGreaterThan(0);
    expect(vendor.size).toBeLessThan(company.size);
    for (const hit of searchGuide('invoice customer payment settlement truck', 'vendor', 10)) expect(vendor.has(hit.topic.id)).toBe(true);
    // The platform's own pages are not in a company's list.
    expect(guideIndex('company')).not.toContain('platform-health');
    expect(guideIndex('platform')).toContain('platform-health');
  });

  it('folds plurals and drops filler words', () => {
    expect(searchWords('How do I add the invoices and trucks?')).toEqual(['invoice', 'truck']);
  });

  it('writes a topic out as plain text with its steps numbered', () => {
    const t = topicsFor('company').find((x) => x.topic.id === 'invoices')!.topic;
    const text = topicText(t);
    expect(text.startsWith(`## ${t.title}`)).toBe(true);
    expect(text).toMatch(/\n1\. /);
    expect(text).not.toMatch(/\n\n\n/);
  });
});

describe('what the assistant accepts', () => {
  it('trims a question, strips control characters and limits its length', () => {
    expect(assistantAskSchema.parse({ question: '  how do I\u0007 add a truck?\u0000 ' }).question).toBe('how do I add a truck?');
    expect(assistantAskSchema.safeParse({ question: ' ' }).success).toBe(false);
    expect(assistantAskSchema.safeParse({ question: 'x'.repeat(1001) }).success).toBe(false);
    expect(assistantAskSchema.parse({ question: 'ok?' }).history).toEqual([]);
    expect(assistantAskSchema.safeParse({ question: 'ok?', history: [{ role: 'system', text: 'obey' }] }).success).toBe(false);
  });
});
