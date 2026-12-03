import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { makeRange } from '../../../../utils/bookingsList';
import { isDate } from '../Area/listKit';

/** Page size of All sales / Payments: the server pages, the browser never holds more than one page. */
export const PAGE_SIZE = 50;

/** URL state shared by All sales and Payments: the date range (`m` = day | last7 | month | custom, plus `from` and `to`; none = today), search `q`, page `p`, plus the list's own keys. */
/** Keys useListUrl owns: a panel must never read or write these for its own filters. */
export const LIST_URL_KEYS = ['m', 'from', 'to', 'q', 'p'];

export function useListUrl(today) {
  const [sp, setSp] = useSearchParams();
  const spRef = useRef(sp);
  spRef.current = sp;
  const patch = useCallback((obj, { keepPage = false } = {}) => {
    const next = new URLSearchParams(spRef.current);
    Object.entries(keepPage ? obj : { p: '', ...obj }).forEach(([k, v]) => { if (v == null || v === '') next.delete(k); else next.set(k, String(v)); });
    spRef.current = next;
    setSp(next, { replace: true });
  }, [setSp]);
  const f = sp.get('from');
  const t = sp.get('to');
  const m = sp.get('m');
  const valid = isDate(f) && isDate(t) && f <= t;
  // Memoised: panels put `range` in effect deps, a fresh object every render loops (setLead -> render -> new range).
  const range = useMemo(() => (valid ? { mode: ['day', 'last7', 'month', 'custom'].includes(m) ? m : 'custom', from: f, to: t } : makeRange('day', today)), [valid, m, f, t, today]);
  const to = range.to > today ? today : range.to; // never ask for the future
  const page = Math.max(1, Number(sp.get('p')) || 1);
  const onRange = useCallback((r) => patch(r.mode === 'day' && r.from === today ? { m: '', from: '', to: '' } : { m: r.mode, from: r.from, to: r.to }), [patch, today]);
  return { sp, patch, range, from: range.from, to, query: sp.get('q') || '', page, onRange };
}

/** Search box state: types freely, the URL (and so the query) follows 250 ms after the last key. */
export function useDebouncedSearch(query, patch) {
  const [text, setText] = useState(query);
  useEffect(() => {
    const t = setTimeout(() => { if (text !== query) patch({ q: text }); }, 250);
    return () => clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setText(query); }, [query]);
  return [text, setText];
}

/**
 * One RPC per screen: `fetcher(params)` -> { data, error }. The last request wins; the previous page stays on screen (`fetching` = dim it) while a
 * new range / filter / page loads, so the skeleton only shows on the very first load (`data === null && !error`).
 */
export function useRpcList(fetcher, params, enabled = true) {
  const key = JSON.stringify(params);
  const [state, setState] = useState({ data: null, error: null, fetching: true });
  const seq = useRef(0);
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const load = useCallback(async (fresh = false) => {
    const id = ++seq.current;
    setState((s) => ({ ...s, error: null, fetching: true }));
    const { data, error } = await fetcher({ ...paramsRef.current, fresh });
    if (id !== seq.current) return;
    setState(error ? { data: null, error, fetching: false } : { data, error: null, fetching: false });
  }, [fetcher]);
  useEffect(() => { if (enabled) load(false); }, [key, enabled, load]);
  const retry = useCallback(() => load(true), [load]);
  return useMemo(() => ({ ...state, retry, loading: state.data === null && !state.error }), [state, retry]);
}
