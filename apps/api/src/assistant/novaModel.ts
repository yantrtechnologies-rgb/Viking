/**
 * Amazon Nova on Amazon Bedrock, for the in-app assistant, through Bedrock's Converse API.
 * As with Claude, the function's own AWS role is the credential: there is no key to store.
 */
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import type { ModelClient } from './answer.js';

/** The app shows answers as plain text, and Nova likes to add bold and heading marks: take them out. */
export function plain(text: string): string {
  return text
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^(\s*)[-*]\s+/gm, '$1- ')
    .replace(/\n{3,}/g, '\n\n');
}

export function novaModel(model: string, region: string): ModelClient {
  // One retry, like the Claude client; the web request behind this gives up at about 29 seconds.
  const client = new BedrockRuntimeClient({ region, maxAttempts: 2 });
  return {
    async ask({ system, messages, maxTokens }) {
      const res = await client.send(
        new ConverseCommand({
          modelId: model,
          system: [{ text: system }],
          messages: messages.map((m) => ({ role: m.role, content: [{ text: m.content }] })),
          // A low temperature keeps how-to answers close to the Help pages they are drawn from.
          inferenceConfig: { maxTokens, temperature: 0.2 },
        }),
        { abortSignal: AbortSignal.timeout(22_000) },
      );
      const text = plain((res.output?.message?.content ?? []).flatMap((b) => (b.text ? [b.text] : [])).join(''));
      // Bedrock's names for the model's own content filter; the answer code knows it as a refusal.
      const filtered = res.stopReason === 'content_filtered' || res.stopReason === 'guardrail_intervened';
      return {
        text,
        stop: filtered ? 'refusal' : (res.stopReason ?? null),
        inputTokens: res.usage?.inputTokens ?? 0,
        outputTokens: res.usage?.outputTokens ?? 0,
      };
    },
  };
}
