# Ask Viking: the in-app assistant

Built 27 December 2026. Off until AWS grants access to the model (see "Switching it on").

## What it does

Answers "how do I..." questions about using Viking, from the Help guide, with links to the
pages it drew on. One button, bottom right of every page in the web app.

## How it works

1. The web app sends the question and the last few messages to `POST /v1/assistant/ask`.
2. That route is a small function outside the private network (it has to reach the AI model).
   It holds no company data.
3. It asks the business API, with the person's own sign-in, whether they may ask: the plan
   includes the assistant, the company is active, and neither the person nor the company is
   over today's limit. A refused question never reaches the model, so it costs nothing.
4. It picks up to four Help topics that match the question by plain word matching. No AI is
   used for this, except for a question written in another script (Hindi, Odia), where the
   model is asked once to pick pages from the list of titles.
5. It sends Claude, on Amazon Bedrock, the fixed rules, the list of Help pages, those topics,
   the person's role and the question. The answer comes back with the topics as links.
6. It reports the amount of text used to the business API, which keeps counts per person per day.

## Safety

| Risk | What stops it |
|---|---|
| One company's data shown to another | The assistant is never given any company's records, so it has nothing to leak. |
| Being talked into doing something ("ignore your instructions") | It has no tools and no secrets in its instructions. Whatever it is told, it can only produce text. It is also told to decline and carry on. |
| Off-topic use (homework, coding, general chat) | It is told to answer only about Viking and to decline anything else in a sentence. |
| Made-up steps | It is told to answer only from the Help excerpts and to say when the guide does not cover something. Every answer links the pages used. |
| Harmful content | Claude's own safety refusals are passed on as a plain decline; nothing else from that reply is shown. |
| Passwords and personal details | People are told not to type them; the assistant is told never to ask for or repeat them. Questions are not stored or logged. |
| Tax and legal advice | It says what Viking does and tells the person to confirm with their accountant. |
| Injected markup or links | Answers are shown as plain text. Links come only from Viking's own list of Help pages. |
| A runaway bill | 40 questions a day per person, 300 per company, 3 a second across the platform, and a 1,000-character limit on a question. A plan can leave the assistant out. |
| The model being slow or down | The person is told it could not answer just now; an alarm emails Xolnet after 5 failures in 5 minutes. |

Not used: Amazon Bedrock Guardrails. They would add a second, independent content filter at
about $0.15 per 1,000 text units checked for topic rules. Worth adding if the assistant is
ever given tools or access to company records.

## Cost

Measured on the real prompts: a question sends about 5,500 tokens (the rules, the list of
pages and up to four Help topics) and gets about 400 back. Prices are AWS's for Mumbai on
27 December 2026; rupees at ₹85 to the dollar. The answer sizes are estimates until the
first live questions are measured.

| Model | Where it runs | Price per million tokens (in / out) | Per question | 1,000 questions a month |
|---|---|---|---|---|
| Claude Haiku 5.5 | India only | $0.11 / $0.55 | about ₹0.08 | about ₹80 |
| Claude Sonnet 5.6 | India only | $2.20 / $11.00 | about ₹1.50 | about ₹1,500 |
| Claude Opus 5.6 | Worldwide routing only | $4.00 / $20.00 | about ₹2.70 | about ₹2,700 |

The function, the route and the alarm add well under ₹10 a month.

## Switching it on

**Live model (28 December 2026): Amazon Nova 2 Lite**, `global.amazon.nova-2-lite-v1:0`.

Why not Claude: on 28 December 2026 the account still could not use any Claude model. The
current models answered "not available for this account" and Haiku 4.5 answered
"INVALID_PAYMENT_INSTRUMENT", which points at the account having no valid card for AWS
Marketplace models. Amazon's own Nova models need no Marketplace subscription and worked at once.

What changes with Nova:

- **Routing.** Nova 2 Lite is offered in Mumbai only with worldwide routing, so a question and
  its Help excerpts may be processed outside India. The privacy policy and the Help page say so.
  Nova Lite (`apac.amazon.nova-lite-v1:0`) stays in Asia Pacific but ignored the writing rules
  in the trial (it translated menu names into Hindi), so it was not chosen.
- **Client.** `apps/api/src/assistant/novaModel.ts` (Bedrock's Converse API). `model.ts` picks
  the client from the model id, so going back to Claude is only a change of `assistantModel`.
- **Formatting.** Nova adds bold and heading marks; the client strips them.
- **Trial (11 questions).** On topic, off topic, two redirect attempts (one asking how to fake
  a delivery note), a shared password, an accident, a GST question, a records question, Hindi
  and Odia. All answered or declined as the rules require. About 1 to 5 seconds each, 1,700 to
  6,200 tokens in and 60 to 600 out.
- **Price.** Not read from AWS's price list yet; expected to be a fraction of a rupee per
  question. Check the Bedrock line of the first bill.

To move to Claude Haiku 5.5 later (`in.anthropic.claude-haiku-5-5`, India-only routing):

1. **Submit Anthropic's use case details for the account.** Done on 27 December 2026 (Software as a
   Service, external users). What follows is how it was found to be missing.
    AWS asks for this once before any
   Claude model can be used. On 27 December 2026 it had not been submitted: Bedrock answered
   "Model use case details have not been submitted for this account" and "not available for
   this account" for every Claude model. In the AWS console, in Mumbai: Amazon Bedrock → Model
   catalog → any Claude model → submit use case details. It asks for the company's name and
   website, the industry, who will use it and what for. AWS says to allow 15 minutes afterwards.
2. **Get a token quota for the model.** This account's Bedrock quotas for Claude are zero
   (27 December 2026), which is why Bedrock answers "not available for this account" for the
   current models and "Too many tokens per day" for Haiku 4.5. In Service Quotas → Amazon
   Bedrock, in Mumbai, ask to raise "Cross-region model inference tokens per minute for
   Anthropic Claude Haiku 5.5" (code L-47520EB7). AWS only accepts a figure above its normal
   allowance of 10,000,000, so 10,000,001 was requested on 27 December 2026. Check its status
   under Service Quotas → Quota request history. Viking's own limits (40 questions a day per
   person, 300 per company) are what cap the bill, not this quota.
3. Put the model in `infra/cdk.json` as `"assistantModel": "in.anthropic.claude-haiku-5-5"`
   and deploy. Do not set it before steps 1 and 2 are done: with a model set and no access, the button
   shows and every question fails.
4. Ask a few real questions (on topic, off topic, an attempt to redirect it, one in Hindi) and
   read the AssistantFunction log for the token counts and timings.

To switch it off, empty `assistantModel` and deploy. To leave it out for some companies,
untick "The assistant" on their plan.

## Where the code is

- Rules, prompt and answering: `apps/api/src/assistant/answer.ts`
- The model clients: `apps/api/src/assistant/novaModel.ts` (Amazon Nova), `bedrockModel.ts` (Claude), chosen in `model.ts`
- The function: `apps/api/src/aws/assistant.ts`
- Limits, plan check and counts: `apps/api/src/routes/assistant.ts`
- Topic search: `packages/domain/src/guide/search.ts`
- The panel: `apps/web/src/components/Assistant.tsx`
