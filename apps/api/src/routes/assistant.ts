/**
 * The business API's side of the in-app assistant. The assistant itself runs outside the
 * private network (it has to reach the AI model) and holds no company data. Before every
 * answer it asks here, with the person's own token, whether they may ask: the plan includes
 * the assistant, and neither the person nor the company is over today's limit.
 */
import { and, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { schema, withScope } from '@viking/db';
import {
  AppError,
  ASSISTANT_COMPANY_DAILY_LIMIT,
  ASSISTANT_PERSON_DAILY_LIMIT,
  assistantFeedbackSchema,
  assistantUsageSchema,
  hasFeature,
} from '@viking/domain';
import type { AppEnv, Principal } from '../context.js';
import { parseBody } from '../http.js';
import { todayIst } from '../ledger.js';

export const assistantRoutes = new Hono<AppEnv>();

// The assistant is for people who work in Viking. A sign-in with no role at all (someone
// invited and then stripped of every role) gets nothing here, as everywhere else.
assistantRoutes.use('/assistant/*', async (c, next) => {
  const p = c.get('principal');
  if (p.tenantId && p.permissions.size === 0) throw new AppError('FORBIDDEN', 'Your sign-in has no role in this company');
  await next();
});

/** Who is reading: it decides which Help topics the assistant may draw on. */
const readerOf = (p: Principal) => (!p.tenantId ? 'platform' : p.fleetOwnerId ? 'vendor' : 'company') as 'platform' | 'vendor' | 'company';

async function today(c: { get: (k: 'deps') => AppEnv['Variables']['deps'] }, p: Principal) {
  if (!p.tenantId || !p.userId) return { included: true, mine: 0, company: 0 };
  return withScope(c.get('deps').db, { tenantId: p.tenantId }, async (tx) => {
    const [t] = await tx.select({ features: schema.tenant.features }).from(schema.tenant).where(eq(schema.tenant.id, p.tenantId!));
    const [sum] = await tx
      .select({ n: sql<string>`coalesce(sum(${schema.assistantUsage.questions}), 0)` })
      .from(schema.assistantUsage)
      .where(eq(schema.assistantUsage.day, todayIst()));
    const [me] = await tx
      .select({ n: schema.assistantUsage.questions })
      .from(schema.assistantUsage)
      .where(and(eq(schema.assistantUsage.userId, p.userId!), eq(schema.assistantUsage.day, todayIst())));
    return { included: hasFeature(t?.features, 'ASSISTANT'), mine: me?.n ?? 0, company: Number(sum?.n ?? 0) };
  });
}

/** Whether the assistant is there for this person, and how many questions they have left today. */
assistantRoutes.get('/assistant/status', async (c) => {
  const p = c.get('principal');
  const switchedOn = Boolean(c.get('deps').assistant?.enabled);
  const t = await today(c, p);
  const left = p.tenantId ? Math.max(0, Math.min(ASSISTANT_PERSON_DAILY_LIMIT - t.mine, ASSISTANT_COMPANY_DAILY_LIMIT - t.company)) : ASSISTANT_PERSON_DAILY_LIMIT;
  return c.json({ available: switchedOn && t.included, switchedOn, included: t.included, questionsLeftToday: left, dailyLimit: ASSISTANT_PERSON_DAILY_LIMIT });
});

/**
 * Counts one question, or refuses. The person's own count is raised in one statement, so two
 * questions sent together cannot both take the last one.
 */
assistantRoutes.post('/assistant/quota', async (c) => {
  const p = c.get('principal');
  if (!c.get('deps').assistant?.enabled) throw new AppError('NOT_FOUND', 'The assistant is not switched on');
  const reader = readerOf(p);
  // The platform admin at Xolnet is not counted: there is no company to count against.
  if (!p.tenantId || !p.userId) return c.json({ reader, roles: ['Platform admin'], questionsLeftToday: ASSISTANT_PERSON_DAILY_LIMIT });
  const t = await today(c, p);
  if (!t.included) throw new AppError('LIMIT_REACHED', 'Your plan does not include the assistant. Ask Xolnet to add it to your plan.');
  if (t.company >= ASSISTANT_COMPANY_DAILY_LIMIT) throw new AppError('LIMIT_REACHED', `Your company has asked today's ${ASSISTANT_COMPANY_DAILY_LIMIT} questions. The assistant is back tomorrow; Help in the menu has the full guide.`);
  const out = await withScope(c.get('deps').db, { tenantId: p.tenantId }, async (tx) => {
    const rows = await tx
      .insert(schema.assistantUsage)
      .values({ tenantId: p.tenantId!, userId: p.userId!, day: todayIst(), questions: 1 })
      .onConflictDoUpdate({
        target: [schema.assistantUsage.tenantId, schema.assistantUsage.userId, schema.assistantUsage.day],
        set: { questions: sql`${schema.assistantUsage.questions} + 1` },
        setWhere: sql`${schema.assistantUsage.questions} < ${ASSISTANT_PERSON_DAILY_LIMIT}`,
      })
      .returning({ n: schema.assistantUsage.questions });
    const roles = await tx
      .select({ name: schema.role.name })
      .from(schema.userRole)
      .innerJoin(schema.role, and(eq(schema.role.id, schema.userRole.roleId), eq(schema.role.tenantId, schema.userRole.tenantId)))
      .where(eq(schema.userRole.userId, p.userId!));
    return { used: rows[0]?.n ?? null, roles: roles.map((r) => r.name) };
  });
  if (out.used === null) throw new AppError('LIMIT_REACHED', `You have asked today's ${ASSISTANT_PERSON_DAILY_LIMIT} questions. The assistant is back tomorrow; Help in the menu has the full guide.`);
  return c.json({ reader, roles: out.roles, questionsLeftToday: Math.max(0, Math.min(ASSISTANT_PERSON_DAILY_LIMIT - out.used, ASSISTANT_COMPANY_DAILY_LIMIT - t.company - 1)) });
});

/** The assistant reports how much text an answer used, so Xolnet can see what each company costs. */
assistantRoutes.post('/assistant/usage', async (c) => {
  const p = c.get('principal');
  const { inputTokens, outputTokens } = await parseBody(c, assistantUsageSchema);
  if (p.tenantId && p.userId) {
    await withScope(c.get('deps').db, { tenantId: p.tenantId }, (tx) =>
      tx
        .update(schema.assistantUsage)
        .set({ inputTokens: sql`${schema.assistantUsage.inputTokens} + ${inputTokens}`, outputTokens: sql`${schema.assistantUsage.outputTokens} + ${outputTokens}` })
        .where(and(eq(schema.assistantUsage.userId, p.userId!), eq(schema.assistantUsage.day, todayIst()))),
    );
  }
  return c.body(null, 204);
});

/** Thumbs up or down on an answer. Only the count is kept. */
assistantRoutes.post('/assistant/feedback', async (c) => {
  const p = c.get('principal');
  const { helpful } = await parseBody(c, assistantFeedbackSchema);
  if (p.tenantId && p.userId) {
    await withScope(c.get('deps').db, { tenantId: p.tenantId }, (tx) =>
      tx
        .update(schema.assistantUsage)
        .set(helpful ? { helpful: sql`${schema.assistantUsage.helpful} + 1` } : { unhelpful: sql`${schema.assistantUsage.unhelpful} + 1` })
        .where(and(eq(schema.assistantUsage.userId, p.userId!), eq(schema.assistantUsage.day, todayIst()))),
    );
  }
  return c.body(null, 204);
});
