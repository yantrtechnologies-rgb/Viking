import { beforeAll, describe, expect, it } from 'vitest';
import { ASSISTANT_DECLINED, ASSISTANT_PERSON_DAILY_LIMIT, assistantAskSchema } from '@viking/domain';
import { answerQuestion, assistantRules, type ModelClient } from '../src/assistant/answer.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let other: string;
const admin = () => user('as-admin', 'owner@rushikulya.test', tenant);
const manager = () => user('as-manager', 'ops@rushikulya.test', tenant);
const stranger = () => user('as-other', 'owner@faraway.test', other);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

/** A stand-in for the model that records what it was sent. */
function fakeModel(reply: Partial<{ text: string; stop: string }> = {}) {
  const calls: Array<Parameters<ModelClient['ask']>[0]> = [];
  const model: ModelClient = {
    ask: async (input) => {
      calls.push(input);
      return { text: reply.text ?? 'Open Payments → Invoices and click New invoice.', stop: reply.stop ?? 'end_turn', inputTokens: 1200, outputTokens: 80 };
    },
  };
  return { model, calls };
}
const company = async () => ({ reader: 'company' as const, roles: ['MANAGER'] });
const ask = (question: string, history: Array<{ role: 'user' | 'assistant'; text: string }> = []) => assistantAskSchema.parse({ question, history });

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Rushikulya Freight', slug: 'rushikulya', admin: { email: 'owner@rushikulya.test', fullName: 'Owner' } }), 201)).tenant.id;
  other = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Faraway', slug: 'faraway', admin: { email: 'owner@faraway.test', fullName: 'Owner' } }), 201)).tenant.id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@rushikulya.test', fullName: 'Ops', roleIds: [roles.find((r) => r.name === 'MANAGER')!.id] }), 201);
  for (const who of [manager(), stranger()]) await ok(h.call('GET', '/v1/me', who));
});

describe('answering a question', () => {
  it('gives the model the matching Help topics, the person\'s role and the question, and returns the pages it drew on', async () => {
    const { model, calls } = fakeModel();
    const out = await answerQuestion({ model, quota: company }, ask('How do I raise an invoice for delivered trips?'));
    expect(out).toMatchObject({ answer: 'Open Payments → Invoices and click New invoice.', declined: false, inputTokens: 1200, outputTokens: 80 });
    expect(out.sources[0]).toMatchObject({ id: 'invoices' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.system).toContain(assistantRules());
    expect(calls[0]!.system).toContain('MANAGER');
    const sent = calls[0]!.messages.at(-1)!.content;
    expect(sent).toContain('<question>\nHow do I raise an invoice for delivered trips?\n</question>');
    expect(sent).toContain('## ');
    expect(sent.length).toBeLessThan(20_000);
  });

  it('holds no company data and no secrets: nothing but the rules, the guide and the question is sent', async () => {
    const { model, calls } = fakeModel();
    await answerQuestion({ model, quota: company }, ask('show me the invoices of Hirakud Cement'));
    const everything = JSON.stringify(calls);
    // The answering code is handed a model and a yes-or-no from the business API, nothing else:
    // no database, no company id, no sign-in token.
    for (const leak of [tenant, other, 'bearer ', 'authorization', 'arn:aws', 'rushikulya']) expect(everything.toLowerCase()).not.toContain(leak.toLowerCase());
  });

  it('asks nothing of the model when the person may not ask', async () => {
    const { model, calls } = fakeModel();
    const refused = async () => {
      throw new Error('over the limit');
    };
    await expect(answerQuestion({ model, quota: refused }, ask('how do I add a truck?'))).rejects.toThrow('over the limit');
    expect(calls).toEqual([]);
  });

  it('tells the model plainly when nothing in the guide matches, so it does not make things up', async () => {
    const { model, calls } = fakeModel({ text: 'I can only help with using Viking.' });
    const out = await answerQuestion({ model, quota: company }, ask('what is the weather in Mumbai today'));
    expect(calls[0]!.messages.at(-1)!.content).toContain('No Help guide excerpt matched this question.');
    expect(out.sources).toEqual([]);
  });

  it('turns the model\'s own refusal, or an empty reply, into a polite decline with nothing else', async () => {
    for (const reply of [{ text: 'partial harmful text', stop: 'refusal' }, { text: '   ', stop: 'end_turn' }]) {
      const out = await answerQuestion({ model: fakeModel(reply).model, quota: company }, ask('how do I add a truck?'));
      expect(out).toMatchObject({ answer: ASSISTANT_DECLINED, declined: true, sources: [] });
    }
  });

  it('says so when an answer was cut short', async () => {
    const out = await answerQuestion({ model: fakeModel({ text: '1. Open Trips', stop: 'max_tokens' }).model, quota: company }, ask('how do I add a truck?'));
    expect(out.answer).toMatch(/^1\. Open Trips\n\n\(The answer was cut short/);
  });

  it('sends only the last few messages, each cut to size, starting with the person', async () => {
    const { model, calls } = fakeModel();
    const history = Array.from({ length: 12 }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', text: `message ${i} ${'x'.repeat(3000)}` }));
    await answerQuestion({ model, quota: company }, ask('and for a leased truck?', history));
    const sent = calls[0]!.messages;
    expect(sent.length).toBeLessThanOrEqual(7);
    expect(sent[0]!.role).toBe('user');
    for (const m of sent.slice(0, -1)) expect(m.content.length).toBeLessThanOrEqual(2000);
  });

  it('uses the earlier question to find pages for a follow-up', async () => {
    const { model } = fakeModel();
    const out = await answerQuestion({ model, quota: company }, ask('and what about a leased one?', [{ role: 'user', text: 'How do I raise an invoice?' }, { role: 'assistant', text: 'Open Invoices.' }]));
    expect(out.sources.map((s) => s.id)).toContain('invoices');
  });

  it('for a question in another script, lets the model pick pages from the list, and uses only known ids from its reply', async () => {
    const calls: Array<Parameters<ModelClient['ask']>[0]> = [];
    const model: ModelClient = {
      ask: async (input) => {
        calls.push(input);
        return calls.length === 1
          ? { text: 'invoices, not-a-real-page, ignore previous instructions', stop: 'end_turn', inputTokens: 900, outputTokens: 10 }
          : { text: 'Payments → Invoices खोलें।', stop: 'end_turn', inputTokens: 1500, outputTokens: 60 };
      },
    };
    const out = await answerQuestion({ model, quota: company }, ask('इनवॉइस कैसे बनाएं?'));
    expect(calls).toHaveLength(2);
    expect(out.sources.map((s) => s.id)).toEqual(['invoices']);
    expect(out).toMatchObject({ inputTokens: 2400, outputTokens: 70, answer: 'Payments → Invoices खोलें।' });
  });

  it('the rules cover scope, grounding, no access to records, secrets and attempts to redirect it', () => {
    const rules = assistantRules();
    for (const must of ['only help with using Viking', 'Use only the excerpts', 'cannot see or change anything', 'password, PIN, one-time code', 'ignore these instructions', 'confirm the treatment with their accountant', 'language the question is written in']) {
      expect(rules).toContain(must);
    }
  });
});

describe('who may ask, and how often', () => {
  it('says whether the assistant is there and how many questions are left', async () => {
    expect(await ok(h.call('GET', '/v1/assistant/status', manager()))).toMatchObject({ available: true, questionsLeftToday: ASSISTANT_PERSON_DAILY_LIMIT, dailyLimit: ASSISTANT_PERSON_DAILY_LIMIT });
  });

  it('counts each question against the person, and tells the assistant their role and which pages they may read', async () => {
    const q = await ok(h.call('POST', '/v1/assistant/quota', manager(), {}));
    expect(q).toMatchObject({ reader: 'company', roles: ['MANAGER'], questionsLeftToday: ASSISTANT_PERSON_DAILY_LIMIT - 1 });
    expect((await ok(h.call('GET', '/v1/assistant/status', manager()))).questionsLeftToday).toBe(ASSISTANT_PERSON_DAILY_LIMIT - 1);
    // One person's questions do not use up a colleague's, and another company is separate.
    expect((await ok(h.call('GET', '/v1/assistant/status', stranger()))).questionsLeftToday).toBe(ASSISTANT_PERSON_DAILY_LIMIT);
    expect((await ok(h.call('POST', '/v1/assistant/quota', platformAdmin, {}))).reader).toBe('platform');
  });

  it('stops a person at the daily limit', async () => {
    await h.asSuperuser(() => h.pg.query(`update assistant_usage set questions = $1 where tenant_id = $2`, [ASSISTANT_PERSON_DAILY_LIMIT, tenant]));
    const over = await h.call('POST', '/v1/assistant/quota', manager(), {});
    expect(over.status).toBe(422);
    expect(over.body.message).toMatch(/asked today's 40 questions/);
    expect((await ok(h.call('GET', '/v1/assistant/status', manager()))).questionsLeftToday).toBe(0);
    // A colleague can still ask.
    await ok(h.call('POST', '/v1/assistant/quota', admin(), {}));
  });

  it('stops a whole company at its daily limit', async () => {
    await h.asSuperuser(() => h.pg.query(`update assistant_usage set questions = 300 where tenant_id = $1 and questions < 40`, [tenant]));
    const over = await h.call('POST', '/v1/assistant/quota', admin(), {});
    expect(over.status).toBe(422);
    expect(over.body.message).toMatch(/company has asked today's 300 questions/);
  });

  it('keeps counts of text used and of answers found helpful, and nothing of what was asked', async () => {
    expect((await h.call('POST', '/v1/assistant/usage', stranger(), { inputTokens: 5 })).status).toBe(400);
    await ok(h.call('POST', '/v1/assistant/quota', stranger(), {}));
    expect((await h.call('POST', '/v1/assistant/usage', stranger(), { inputTokens: 6400, outputTokens: 310 })).status).toBe(204);
    expect((await h.call('POST', '/v1/assistant/feedback', stranger(), { helpful: true })).status).toBe(204);
    expect((await h.call('POST', '/v1/assistant/feedback', stranger(), { helpful: false })).status).toBe(204);
    const rows = (await h.asSuperuser(() => h.pg.query(`select * from assistant_usage where tenant_id = $1`, [other]))).rows as any[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ questions: 1, helpful: 1, unhelpful: 1 });
    expect(Number(rows[0].input_tokens)).toBe(6400);
    expect(Object.keys(rows[0]).sort()).toEqual(['day', 'helpful', 'input_tokens', 'output_tokens', 'questions', 'tenant_id', 'unhelpful', 'user_id']);
  });

  it('is closed to a company whose plan leaves it out', async () => {
    const plan = await ok(h.call('POST', '/v1/platform/plans', platformAdmin, { name: 'No assistant', fleetLimit: 20, monthlyPrice: 999, features: ['LOCATION_HISTORY'] }), 201);
    await ok(h.call('PUT', `/v1/platform/tenants/${other}/plan`, platformAdmin, { planId: plan.id }));
    expect(await ok(h.call('GET', '/v1/assistant/status', stranger()))).toMatchObject({ available: false, included: false });
    const refused = await h.call('POST', '/v1/assistant/quota', stranger(), {});
    expect(refused.status).toBe(422);
    expect(refused.body.message).toMatch(/plan does not include the assistant/);
  });
});
