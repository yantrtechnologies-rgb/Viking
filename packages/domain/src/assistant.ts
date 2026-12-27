/**
 * The in-app assistant: limits and the shape of a question. The assistant answers how-to
 * questions about Viking from the Help guide. It cannot read a company's records, so it can
 * never show one company's data to another.
 */
import { z } from 'zod';

/** Most questions one person may ask in a day (India time), and one company altogether. */
export const ASSISTANT_PERSON_DAILY_LIMIT = 40;
export const ASSISTANT_COMPANY_DAILY_LIMIT = 300;
export const ASSISTANT_QUESTION_MAX_CHARS = 1000;
/** Earlier messages sent along for context: this many, each cut to this length. */
export const ASSISTANT_HISTORY_MESSAGES = 6;
export const ASSISTANT_HISTORY_MAX_CHARS = 2000;

/** Control characters do nothing useful in a question and can confuse what is logged or shown. */
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();

export const assistantAskSchema = z.object({
  question: z.string().transform(clean).pipe(z.string().min(2, 'Type a question').max(ASSISTANT_QUESTION_MAX_CHARS, `Keep the question under ${ASSISTANT_QUESTION_MAX_CHARS} characters`)),
  /** What was said before, oldest first, so a follow-up such as "and for a leased truck?" makes sense. */
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().transform(clean).pipe(z.string().min(1).max(8000)) }))
    .max(40)
    .default([]),
});
export type AssistantAsk = z.infer<typeof assistantAskSchema>;

export const assistantUsageSchema = z.object({ inputTokens: z.number().int().min(0).max(5_000_000), outputTokens: z.number().int().min(0).max(1_000_000) });
export const assistantFeedbackSchema = z.object({ helpful: z.boolean() });

/** What the person is told when the assistant will not, or cannot, answer. */
export const ASSISTANT_DECLINED = 'I can only help with using Viking. Ask me how to do something in the app, for example how to raise an invoice or add a truck.';
export const ASSISTANT_UNAVAILABLE = 'The assistant could not answer just now. Please try again in a moment, or open Help in the menu.';
