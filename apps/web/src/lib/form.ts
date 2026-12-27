import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useState } from 'react';
import { api, fieldErrors } from './api';

/** Keeps a flat form state; empty strings become undefined so optional fields stay optional. */
export function useFormState<T extends Record<string, string>>(initial: T) {
  const [values, setValues] = useState<T>(initial);
  const bind = (name: keyof T) => ({
    value: values[name],
    onChange: (e: { target: { value: string } }) => setValues((v) => ({ ...v, [name]: e.target.value })),
  });
  return { values, setValues, bind, reset: () => setValues(initial) };
}

export function clean<T extends Record<string, unknown>>(v: T): Partial<T> {
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x !== undefined)) as Partial<T>;
}

/** A create/update call that refreshes the listed queries and exposes per-field errors. */
export function useSave<TBody, TResult = unknown>(
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string | ((body: TBody) => string),
  invalidate: QueryKey[],
  onDone?: (r: TResult) => void,
) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (body: TBody) => api<TResult>(typeof path === 'function' ? path(body) : path, { method, body }),
    onSuccess: async (r) => {
      await Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: k })));
      onDone?.(r);
    },
  });
  return { ...m, errors: fieldErrors(m.error) };
}
