import type { GuideTopic } from './types.js';

/** The Help page about the assistant itself. Shown under Getting started. */
export const assistantTopic: GuideTopic = {
  id: 'ask-viking',
  title: 'Ask Viking: the built-in assistant',
  where: 'The "Ask Viking" button at the bottom right of every page',
  who: 'Everyone who signs in to the web app, when the company\u2019s plan includes the assistant.',
  purpose: [
    'Ask Viking answers "how do I..." questions about using Viking. Type a question in your own words and it gives you the steps, taken from this Help guide, with links to the pages it used. It saves hunting through the guide when you know what you want to do but not where it is.',
    'It only knows how Viking works. It cannot see your company\u2019s trips, trucks, invoices or people, and it cannot change anything. That is deliberate: an assistant that cannot read your records cannot show them to anyone else.',
  ],
  tasks: [
    {
      title: 'Ask a question',
      steps: [
        'Click "Ask Viking" at the bottom right of any page.',
        'Type what you want to do, for example "How do I raise an invoice for delivered trips?", and press Enter.',
        'Read the steps. Under the answer are links to the Help pages it came from: open one to check, or to read more.',
        'Ask a follow-up if you need to. It remembers the last few messages of the conversation.',
      ],
      note: 'Press Shift and Enter together for a new line without sending.',
    },
    {
      title: 'Say whether an answer helped',
      steps: ['Under an answer, click the thumbs up or the thumbs down.', 'Only the count is kept. It tells Xolnet which parts of the guide need to be clearer.'],
    },
    {
      title: 'Start again',
      steps: ['Click "Start a new conversation" under the last answer.', 'The earlier messages are cleared from your screen and are no longer sent with your next question.'],
    },
  ],
  goodToKnow: [
    'Answers come from the Help guide and are written by an AI model, so they can be wrong. Check the linked page before relying on one, above all for money and tax.',
    'It answers only about Viking. Ask it about anything else and it will say so.',
    'It cannot tell you your own figures, such as how many trips ran last month. It will tell you which page shows them.',
    'You can ask in English, Hindi or Odia. Menu and button names stay in English, as they are on the screen.',
    'Do not type passwords, PINs, one-time codes or personal details. They are not needed, and the assistant is told not to repeat them.',
    'Each person can ask 40 questions a day, and a company 300 a day altogether. The count resets at midnight. The panel shows how many you have left.',
    'Your questions and the answers are not stored by Viking. The conversation is kept only in your browser tab and is cleared when you sign out or close the tab. Viking keeps counts: how many questions, how much text, and how many thumbs up or down.',
    'Each question is sent to an AI model (Amazon Nova) run by Amazon Web Services, together with the matching Help pages and your role. AWS may process it outside India. Nothing from your company\u2019s records is sent.',
    'For tax and legal questions it says what Viking does and suggests you confirm with your accountant.',
    'If the button is not there, the assistant is not part of your company\u2019s plan or is switched off. The Help guide is always available from the menu.',
  ],
};
