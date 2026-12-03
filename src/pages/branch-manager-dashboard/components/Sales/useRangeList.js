import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RANGES, rangeFor } from '../../../../services/membershipsView';
import { isDate } from '../Area/listKit';

/** Page size of All sales / Payments: the server pages, the browser never holds more than one page. */
export const PAGE_SIZE = 50;

/** URL state shared by All sales and Payments: range (`r`, or `from`+`to`), search `q`, page `p`, plus the list's own keys. */
export function useListUrl(today, defaultRange = 'month') {
  const [sp, setSp] = useSearchParams();
  const spRef = useRef(sp);
  spRef.current = sp;
  const patch = useCallback((obj, { keepPage = false } = {}) => {
    const next = new URLSearchParams(spRef.current);
    Object.entries(keepPage ? obj : { p: '', ...obj }).forEach(([k, v]) => { if (v == null || v === '') next.delete(k); else next.set(k, String(v)); });
    spRef.current = next;
    setSp(next, { replace: true });
  }, [setSp]);
  const rParam = sp.get('r');
  const custom = rParam === 'custom' && isDate(sp.get('from')) && isDate(sp.get('to'));
  const rangeId = custom ? 'custom' : (RANGES.some((r) => r.id === rParam) ? rParam : defaultRange);
  const { from, to } = custom ? { from: sp.get('from'), to: sp.get('to') } : rangeFor(rangeId, today);
  const page = Math.max(1, Number(sp.get('p')) || 1);
  const onPickRange = (id, f, t) => patch(id === 'custom' ? { r: 'custom', from: f, to: t } : { r: id === defaultRange ? '' : id, from: '', to: '' });
  return { sp, patch, rangeId, from, to, query: sp.get('q') || '', page, onPickRange };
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
