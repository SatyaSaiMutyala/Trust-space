/* Use these instead of importing useDispatch / useSelector directly. */
import { useDispatch, useSelector } from 'react-redux';

export const useAppDispatch = useDispatch;
export const useAppSelector = useSelector;

import { useEffect, useMemo, useState } from 'react';
import { useListQuery } from './api';

/** A paged, searchable server list. Returns { items, total, page, hasMore, loadMore, search, setSearch, isLoading, isFetching, error, refetch }. */
/** The value as it was `ms` ago, for search boxes: the server is asked once typing pauses. */
export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export function useList(resource, filters = {}, { limit = 20, sort, order } = {}) {
  const [search, setSearch] = useState('');
  const q0 = useDebounced(search.trim(), 300);
  const [page, setPage] = useState(1);
  const [acc, setAcc] = useState({ key: '', items: [] });
  const key = JSON.stringify([resource, filters, q0, sort, order]);
  const params = { page, limit, ...(q0 ? { search: q0 } : {}), ...(sort ? { sort, order: order || 'asc' } : {}), ...filters };
  const q = useListQuery({ resource, params });
  // currentData is the reply for THESE args (q.data keeps the previous search's reply while a new one loads)
  const reply = q.currentData;
  // pages accumulate while the key (filters/search) stays the same; a new key starts again from page 1
  useEffect(() => {
    if (!reply) return;
    const fresh = reply.data || [];
    setAcc(prev => ({ key, items: page === 1 || prev.key !== key ? fresh : [...prev.items.filter(x => !fresh.some(y => y.id === x.id)), ...fresh] }));
  }, [reply, key, page]);
  // The effect above lands one render after the reply. Until it has, show the reply's own rows (page 1) rather than an
  // empty list, and stay "loading" while nothing for this key has arrived — so the empty state never flashes before the data.
  const settled = acc.key === key;
  const items = settled ? acc.items : (reply ? reply.data || [] : []);
  const pg = reply?.pagination;
  return {
    items, total: pg?.total ?? 0, page, hasMore: !!pg?.hasNext, message: reply?.message,
    loadMore: () => { if (pg?.hasNext && !q.isFetching) setPage(p => p + 1); },
    search, setSearch: v => { setSearch(v); setPage(1); },
    isLoading: q.isLoading || (!settled && !reply), isFetching: q.isFetching, error: q.error, refetch: () => { setPage(1); q.refetch(); },
  };
}

/** Small lookup maps for names: useLookup('properties') → { byId, name(id) }. Loads up to 100 records once and caches. */
export function useLookup(resource) {
  const q = useListQuery({ resource, params: { limit: 100 } });
  return useMemo(() => {
    const byId = Object.fromEntries((q.data?.data || []).map(r => [r.id, r]));
    return { byId, list: q.data?.data || [], name: id => byId[id]?.name || '', isLoading: q.isLoading };
  }, [q.data, q.isLoading]);
}
