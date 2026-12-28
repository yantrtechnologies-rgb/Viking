import type { ModelClient } from './answer.js';
import { bedrockModel } from './bedrockModel.js';
import { novaModel } from './novaModel.js';

/** The client for a Bedrock model id: Claude ids go to the Claude client, Amazon Nova ids to the Nova one. */
export function modelFor(model: string, region: string): ModelClient {
  return model.includes('amazon.nova') ? novaModel(model, region) : bedrockModel(model, region);
}
