/**
 * The in-app assistant. Runs outside the private network, because it has to reach the AI
 * model and the business API has no way out. It holds no company data: it reads the Help
 * guide that ships with it, asks the business API whether the person may ask (plan, daily
 * limits), and asks Claude on Amazon Bedrock. API Gateway lets only signed-in web users in.
 *
 * Nothing a person types is stored or logged: only how long an answer took and how much text
 * it used.
 */
import { handle } from '@hono/aws-lambda';
import Anthropic from '@anthropic-ai/sdk';
import { Hono } from 'hono';
import { AppError, ASSISTANT_UNAVAILABLE, assistantAskSchema, type ErrorCode } from '@viking/domain';
import type { GuideReader } from '@viking/domain/guide';
import { answerQuestion } from '../assistant/answer.js';
import { bedrockModel } from '../assistant/bedrockModel.js';
import { toResponse } from '../http.js';

const CODES = new Set<string>(['UNAUTHENTICATED', 'FORBIDDEN', 'LIMIT_REACHED', 'TENANT_SUSPENDED', 'MFA_REQUIRED', 'NOT_FOUND']);
const core = (path: string, authorization: string, body: unknown) =>
  fetch(`${process.env.CORE_API_URL}/v1/assistant/${path}`, {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(6000),
  });

const app = new Hono();
app.onError((err, c) => {
  const { status, body } = toResponse(err);
  if (status >= 500) console.error(JSON.stringify({ level: 'error', msg: 'assistant request failed', err: String((err as Error)?.stack ?? err).slice(0, 600) }));
  return c.json(body, status as 400);
});
app.notFound((c) => c.json({ error: 'NOT_FOUND', message: 'Not found' }, 404));

app.post('/v1/assistant/ask', async (c) => {
  const model = process.env.ASSISTANT_MODEL;
  if (!model) throw new AppError('NOT_FOUND', 'The assistant is not switched on');
  const parsed = assistantAskSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new AppError('VALIDATION', parsed.error.issues[0]?.message ?? 'Type a question');
  const authorization = c.req.header('authorization') ?? '';
  const started = Date.now();
  let left: number | null = null;
  try {
    const out = await answerQuestion(
      {
        model: bedrockModel(model, process.env.AWS_REGION ?? 'ap-south-1'),
        // The business API decides: plan, company status, two-step sign-in and the daily limits.
        // Anything but a clear yes refuses the question, so a fault there can never mean free use.
        quota: async () => {
          const res = await core('quota', authorization, {});
          const body = (await res.json().catch(() => null)) as { error?: string; message?: string; reader?: GuideReader; roles?: string[]; questionsLeftToday?: number } | null;
          if (res.ok && body?.reader) {
            left = body.questionsLeftToday ?? null;
            return { reader: body.reader, roles: body.roles ?? [] };
          }
          if (body?.error && CODES.has(body.error)) throw new AppError(body.error as ErrorCode, body.message ?? 'Not allowed');
          throw new Error(`assistant quota check failed with ${res.status}`);
        },
      },
      parsed.data,
    );
    // Counts only. A failure to record them must not lose the person their answer.
    await core('usage', authorization, { inputTokens: out.inputTokens, outputTokens: out.outputTokens }).catch(() => undefined);
    console.log(JSON.stringify({ level: 'info', msg: 'assistant answered', ms: Date.now() - started, inputTokens: out.inputTokens, outputTokens: out.outputTokens, sources: out.sources.length, declined: out.declined }));
    return c.json({ answer: out.answer, sources: out.sources, declined: out.declined, questionsLeftToday: left });
  } catch (err) {
    if (err instanceof AppError) throw err;
    // The model was busy, slow or unreachable: say so kindly; the person can ask again.
    const kind = err instanceof Anthropic.RateLimitError ? 'rate limited' : err instanceof Anthropic.APIConnectionError ? 'no connection' : err instanceof Anthropic.APIError ? `model error ${err.status}` : 'error';
    console.error(JSON.stringify({ level: 'error', msg: 'assistant could not answer', kind, ms: Date.now() - started, err: String((err as Error)?.message ?? err).slice(0, 300) }));
    return c.json({ answer: ASSISTANT_UNAVAILABLE, sources: [], declined: false, unavailable: true, questionsLeftToday: left });
  }
});

export const handler = handle(app);
