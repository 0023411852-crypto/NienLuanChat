import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import type { ContactUser } from '../../types';

export function useDirectory(query: string) {
  const [users, setUsers] = useState<ContactUser[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [err, setError] = useState('');
  useEffect(() => { setPage(1); }, [query]);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const data = await api<{contacts: ContactUser[]; hasMore: boolean}>(
          '/api/contacts?' + new URLSearchParams({q: query, page: String(page)}));
        if (!active) return;
        setUsers(prev => page === 1 ? data.contacts : prev.concat(data.contacts));
        setMore(data.hasMore);
        setError('');
      } catch {
        if (active) setError('Không tải được danh bạ');
      }
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [query, page]);
  return { users, err, more, next: () => { setMore(false); setPage(p=>p+1); } };
}
