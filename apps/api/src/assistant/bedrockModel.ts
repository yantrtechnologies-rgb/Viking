/**
 * Claude on Amazon Bedrock, for the in-app assistant. The function's own AWS role is the
 * credential: there is no API key to store or leak.
 */
import { AnthropicBedrock } from '@anthropic-ai/bedrock-sdk';
import type { ModelClient } from './answer.js';

export function bedrockModel(model: string, region: string): ModelClient {
  const client = new AnthropicBedrock({ awsRegion: region });
  return {
    async ask({ system, messages, maxTokens }) {
      const res = await client.messages.create(
        {
          model,
          max_tokens: maxTokens,
          system,
          messages,
          // Short how-to answers do not need deep reasoning; low effort keeps them quick and cheap.
          output_config: { effort: 'low' },
        },
        // The web request behind this gives up at about 29 seconds.
        { timeout: 22_000, maxRetries: 1 },
      );
      return {
        text: res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join(''),
        stop: res.stop_reason,
        inputTokens: res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0),
        outputTokens: res.usage.output_tokens,
      };
    },
  };
}
