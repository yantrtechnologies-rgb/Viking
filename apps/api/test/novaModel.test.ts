import { describe, expect, it } from 'vitest';
import { plain } from '../src/assistant/novaModel.js';
import { modelFor } from '../src/assistant/model.js';

describe('Nova answers as plain text', () => {
  it('takes out bold and heading marks and keeps the words', () => {
    expect(plain('### Set up\n1. Open **Tracking → Geofences**.\n* Click **Add**')).toBe('Set up\n1. Open Tracking → Geofences.\n- Click Add');
  });
  it('leaves ordinary text and single stars alone', () => {
    expect(plain('Rate is 5 * 2.\n\n\n\nDone')).toBe('Rate is 5 * 2.\n\nDone');
  });
  it('picks a client for both model families', () => {
    expect(typeof modelFor('global.amazon.nova-2-lite-v1:0', 'ap-south-1').ask).toBe('function');
    expect(typeof modelFor('in.anthropic.claude-haiku-5-5', 'ap-south-1').ask).toBe('function');
  });
});
