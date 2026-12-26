import { clsx, type ClassValue } from 'clsx';
import { X } from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { twMerge } from 'tailwind-merge';
import { humanize } from '../lib/format';

export const cn = (...v: ClassValue[]) => twMerge(clsx(v));

// ------------------------------------------------------------------ number plate
/**
 * Indian registration numbers shown the way they look on the truck: a white high-security
 * plate with the blue IND strip, grouped as state, district, series, number.
 */
export function splitRegistration(reg: string): string[] {
  const bh = reg.match(/^(\d{2})(BH)(\d{4})([A-Z]{1,2})$/);
  if (bh) return bh.slice(1);
  const m = reg.match(/^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{4})$/);
  return m ? m.slice(1).filter(Boolean) : [reg];
}

export function Plate({ reg, size = 'md' }: { reg: string; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span
      className={cn(
        'inline-flex items-stretch overflow-hidden rounded-[3px] border-[1.5px] border-ink bg-white font-plate font-bold leading-none text-ink',
        size === 'sm' && 'text-[13px]',
        size === 'md' && 'text-[15px]',
        size === 'lg' && 'text-[26px] border-2 rounded-[5px]',
      )}
      aria-label={`Registration ${reg}`}
    >
      <span
        className={cn(
          'flex flex-col items-center justify-center bg-[#1d4fa0] font-sans font-semibold text-white',
          size === 'lg' ? 'w-7 text-[9px]' : 'w-4 text-[6px]',
        )}
        aria-hidden
      >
        IND
      </span>
      <span className={cn('flex items-center gap-[0.35em] whitespace-nowrap', size === 'lg' ? 'px-3 py-2' : 'px-1.5 py-1')}>
        {splitRegistration(reg).map((part, i) => (
          <span key={i}>{part}</span>
        ))}
      </span>
    </span>
  );
}

// ------------------------------------------------------------------ status
type Tone = 'neutral' | 'progress' | 'attention' | 'exception' | 'done';

const toneClass: Record<Tone, string> = {
  neutral: 'bg-rule-soft text-ink-soft',
  progress: 'bg-transit-tint text-transit',
  attention: 'bg-marigold-tint text-[#8a5a00]',
  exception: 'bg-signal-tint text-signal',
  done: 'bg-route-tint text-route',
};

const statusTone: Record<string, Tone> = {
  AVAILABLE: 'done',
  ACTIVE: 'done',
  ASSIGNED: 'progress',
  LOADING: 'progress',
  IN_TRANSIT: 'progress',
  UNLOADING: 'progress',
  INVITED: 'attention',
  UNDER_MAINTENANCE: 'attention',
  BREAKDOWN: 'exception',
  SUSPENDED: 'exception',
  DISABLED: 'neutral',
  INACTIVE: 'neutral',
};

export function Status({ value, tone }: { value: string; tone?: Tone }) {
  const t = tone ?? statusTone[value] ?? 'neutral';
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[13px] font-medium', toneClass[t])}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {humanize(value)}
    </span>
  );
}

// ------------------------------------------------------------------ buttons and inputs
type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; busy?: boolean }
>(function Button({ variant = 'primary', busy, className, children, disabled, ...rest }, ref) {
  return (
    <button
      ref={ref}
      disabled={disabled || busy}
      className={cn(
        'inline-flex h-9 items-center justify-center gap-2 rounded-md px-3.5 text-[15px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-55',
        variant === 'primary' && 'bg-route text-white hover:bg-route-dark',
        variant === 'secondary' && 'border border-rule bg-surface text-ink hover:bg-paper',
        variant === 'ghost' && 'text-ink-soft hover:bg-rule-soft',
        variant === 'danger' && 'border border-signal/30 bg-surface text-signal hover:bg-signal-tint',
        className,
      )}
      {...rest}
    >
      {busy ? <span className="size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden /> : null}
      {children}
    </button>
  );
});

const control =
  'h-9 w-full rounded-md border border-rule bg-surface px-3 text-[15px] text-ink placeholder:text-muted/70 focus:border-route focus:outline-none focus:ring-2 focus:ring-route/15 aria-[invalid=true]:border-signal';

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: (id: string, describedBy?: string) => ReactNode;
}) {
  const id = useId();
  const msgId = `${id}-msg`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[14px] font-medium text-ink-soft">
        {label}
      </label>
      {children(id, error || hint ? msgId : undefined)}
      {error ? (
        <p id={msgId} className="text-[13px] text-signal">
          {error}
        </p>
      ) : hint ? (
        <p id={msgId} className="text-[13px] text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cn(control, className)} {...rest} />;
});

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(control, 'pr-8', className)} {...rest}>
      {children}
    </select>
  );
}

// ------------------------------------------------------------------ layout pieces
export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-5">
      <div className="max-w-[62ch]">
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.01em]">{title}</h1>
        {description ? <p className="mt-1 text-[15px] text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex gap-2">{actions}</div> : null}
    </header>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 border border-dashed border-rule bg-surface px-6 py-10">
      <p className="text-[17px] font-semibold">{title}</p>
      {children ? <div className="max-w-[60ch] text-[15px] text-muted">{children}</div> : null}
      {action}
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : 'Something went wrong.';
  return (
    <p role="alert" className="border-l-[3px] border-signal bg-signal-tint px-3 py-2 text-[14px] text-signal">
      {message}
    </p>
  );
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <p className="py-10 text-[15px] text-muted" role="status">
      {label}…
    </p>
  );
}

// ------------------------------------------------------------------ table
export function Table({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto border border-rule bg-surface">
      <table className="w-full border-collapse text-left text-[15px]">
        <thead>
          <tr className="border-b border-rule bg-paper/60">
            {head.map((h, i) => (
              <th key={i} scope="col" className="whitespace-nowrap px-4 py-2.5 text-[13px] font-medium text-muted">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-rule-soft">{children}</tbody>
      </table>
    </div>
  );
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cn('px-4 py-3 align-middle', className)}>{children}</td>;
}

// ------------------------------------------------------------------ sheet (side panel)
/** A panel that slides over the right edge for create and edit forms. */
export function Sheet({
  open,
  title,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={onClose}
      className="ml-auto mr-0 h-dvh max-h-dvh w-full max-w-[480px] bg-surface p-0 text-ink shadow-[-12px_0_32px_rgba(28,37,51,0.18)] backdrop:bg-ink/35 open:flex open:flex-col"
    >
      <div className="flex items-center justify-between border-b border-rule px-6 py-4">
        <h2 className="text-[19px] font-semibold">{title}</h2>
        <button onClick={onClose} className="rounded p-1 text-muted hover:bg-rule-soft" aria-label="Close">
          <X size={18} />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
      {footer ? <div className="flex justify-end gap-2 border-t border-rule px-6 py-4">{footer}</div> : null}
    </dialog>
  );
}
