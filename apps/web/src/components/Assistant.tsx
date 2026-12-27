import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageCircleQuestion, Send, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { Button, ErrorNote, Sheet } from './ui';

interface Status {
  available: boolean;
  questionsLeftToday: number;
  dailyLimit: number;
}
interface Source {
  id: string;
  title: string;
  where: string | null;
  path: string | null;
}
interface Reply {
  answer: string;
  sources: Source[];
  declined: boolean;
  unavailable?: boolean;
  questionsLeftToday: number | null;
}
interface Turn {
  role: 'user' | 'assistant';
  text: string;
  sources?: Source[];
  /** Declines and "could not answer" notes are not sent back as history, and cannot be rated. */
  note?: boolean;
  rated?: 'up' | 'down';
}

const MAX = 1000;
const KEY = 'viking.assistant.turns';
const STARTERS = ['How do I raise an invoice for delivered trips?', 'How do I add a truck and its documents?', 'How do I get an alert when a truck is late?'];

/** The conversation lives in this browser tab only. It is never sent anywhere but with the next question. */
function load(): Turn[] {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as Turn[];
  } catch {
    return [];
  }
}

/**
 * "Ask Viking": answers how-to questions from the Help guide. The button shows only when the
 * company's plan includes the assistant and it is switched on.
 */
export function Assistant() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['assistant-status'], queryFn: () => api<Status>('/v1/assistant/status'), staleTime: 5 * 60_000, retry: false });
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>(load);
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    sessionStorage.setItem(KEY, JSON.stringify(turns.slice(-40)));
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns, open]);

  const ask = useMutation({
    mutationFn: (question: string) =>
      api<Reply>('/v1/assistant/ask', {
        method: 'POST',
        body: { question, history: turns.filter((t) => !t.note).slice(-6).map((t) => ({ role: t.role, text: t.text })) },
      }),
    onMutate: (question) => {
      setTurns((t) => [...t, { role: 'user', text: question }]);
      setText('');
    },
    onSuccess: (r) => {
      setTurns((t) => [...t, { role: 'assistant', text: r.answer, sources: r.sources, note: r.declined || r.unavailable }]);
      void qc.invalidateQueries({ queryKey: ['assistant-status'] });
    },
    // The question was not answered: take it back off the list so it is not sent as history.
    onError: () => setTurns((t) => (t.at(-1)?.role === 'user' ? t.slice(0, -1) : t)),
  });
  const rate = useMutation({ mutationFn: (helpful: boolean) => api('/v1/assistant/feedback', { method: 'POST', body: { helpful } }) });

  if (!status.data?.available) return null;
  const left = status.data.questionsLeftToday;
  const send = () => {
    const q = text.trim();
    if (q.length < 2 || ask.isPending || left <= 0) return;
    ask.mutate(q);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-5 right-5 z-30 inline-flex items-center gap-2 rounded-full bg-route px-4 py-3 text-[15px] font-medium text-white shadow-[0_6px_20px_rgba(28,37,51,0.28)] hover:bg-route-dark print:hidden"
      >
        <MessageCircleQuestion size={18} aria-hidden />
        Ask Viking
      </button>
      <Sheet
        open={open}
        title="Ask Viking"
        onClose={() => setOpen(false)}
        footer={
          <form
            className="flex w-full flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <div className="flex items-end gap-2">
              <textarea
                aria-label="Your question"
                className="min-h-[44px] flex-1 resize-none rounded-md border border-rule bg-surface px-3 py-2 text-[15px] outline-none focus-visible:border-route focus-visible:ring-2 focus-visible:ring-route/25"
                rows={2}
                maxLength={MAX}
                placeholder={left > 0 ? 'Ask how to do something in Viking' : 'No questions left today'}
                value={text}
                disabled={left <= 0}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
              />
              <Button type="submit" busy={ask.isPending} disabled={text.trim().length < 2 || left <= 0} aria-label="Send question">
                <Send size={16} aria-hidden />
              </Button>
            </div>
            <p className="text-[12px] leading-snug text-muted">
              Answers come from the Help guide and can be wrong: check the linked page before relying on one. The assistant cannot see your company&apos;s records. Do not type passwords, PINs or personal details.{' '}
              {left > 0 ? `${left} ${left === 1 ? 'question' : 'questions'} left today.` : `You have used today's ${status.data.dailyLimit} questions.`}
            </p>
          </form>
        }
      >
        <div className="flex flex-col gap-4" aria-live="polite">
          {turns.length === 0 ? (
            <div className="flex flex-col gap-3">
              <p className="text-[15px]">Ask how to do something in Viking and I&apos;ll give you the steps from the Help guide.</p>
              <ul className="flex flex-col gap-2">
                {STARTERS.map((s) => (
                  <li key={s}>
                    <button type="button" className="w-full rounded-md border border-rule px-3 py-2 text-left text-[14px] hover:bg-paper" onClick={() => ask.mutate(s)}>
                      {s}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {turns.map((t, i) =>
            t.role === 'user' ? (
              <p key={i} className="ml-8 self-end whitespace-pre-wrap rounded-lg bg-route-tint px-3 py-2 text-[15px]">
                {t.text}
              </p>
            ) : (
              <div key={i} className="mr-4 flex flex-col gap-2">
                {/* Plain text on purpose: nothing the model writes is treated as a link or as markup. */}
                <p className="whitespace-pre-wrap text-[15px] leading-relaxed">{t.text}</p>
                {t.sources?.length ? (
                  <ul className="flex flex-col gap-1 border-l-[3px] border-rule pl-3 text-[13px]">
                    <li className="text-muted">From the Help guide:</li>
                    {t.sources.slice(0, 3).map((s) => (
                      <li key={s.id}>
                        <Link to={`/help#${s.id}`} className="text-route underline" onClick={() => setOpen(false)}>
                          {s.title}
                        </Link>
                        {s.where ? <span className="text-muted"> ({s.where})</span> : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {!t.note ? (
                  <div className="flex items-center gap-1 text-[13px] text-muted">
                    {t.rated ? (
                      <span>Thanks for telling us.</span>
                    ) : (
                      <>
                        <span>Did this help?</span>
                        {(['up', 'down'] as const).map((v) => (
                          <button
                            key={v}
                            type="button"
                            aria-label={v === 'up' ? 'Yes, this helped' : 'No, this did not help'}
                            className="rounded p-1 hover:bg-rule-soft"
                            onClick={() => {
                              rate.mutate(v === 'up');
                              setTurns((all) => all.map((x, j) => (j === i ? { ...x, rated: v } : x)));
                            }}
                          >
                            {v === 'up' ? <ThumbsUp size={14} aria-hidden /> : <ThumbsDown size={14} aria-hidden />}
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            ),
          )}
          {ask.isPending ? <p className="text-[14px] text-muted">Looking in the Help guide…</p> : null}
          <ErrorNote error={ask.error} />
          {turns.length ? (
            <button
              type="button"
              className="self-start text-[13px] text-route underline"
              onClick={() => {
                setTurns([]);
                ask.reset();
              }}
            >
              Start a new conversation
            </button>
          ) : null}
          <div ref={end} />
        </div>
      </Sheet>
    </>
  );
}
