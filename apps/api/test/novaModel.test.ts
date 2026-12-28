import { describe, expect, it } from 'vitest';
import { plain } from '../src/assistant/novaModel.js';
import { modelFor } from '../src/assistant/model.js';
import { answerLanguage } from '../src/assistant/answer.js';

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

describe('The language an answer is written in', () => {
  it('is English for anything typed in Latin letters, typos and all', () => {
    expect(answerLanguage('how to add fleet vendor and gps')).toBe('English');
    expect(answerLanguage('truck kaise add kare?')).toBe('English');
    expect(answerLanguage('Wie füge ich einen LKW hinzu?')).toBe('English');
  });
  it('follows an Indian script', () => {
    expect(answerLanguage('ट्रक कैसे जोड़ें?')).toContain('Devanagari');
    expect(answerLanguage('ଟ୍ରିପ୍ କିପରି ବୁକ୍ କରିବି?')).toBe('Odia');
    expect(answerLanguage('டிரக்கை எப்படி சேர்ப்பது?')).toBe('Tamil');
  });
});
