import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { roleLabel } from '../../lib/format';
import type { Role } from '../../types';
import Avatar from '../profile/Avatar';
import { inputCls } from './Modal';

export interface LookupUser { id: string; name: string; email: string; role: Role; studentCode: string | null; avatar: string | null }

/** Ô tìm người dùng (tên / email / MSSV) -> chọn */
export default function UserPicker({ onPick, exclude = [], excludeAdmins = false, role, placeholder = 'Tìm theo tên, email hoặc MSSV...', options }: {
  onPick: (u: LookupUser) => void; exclude?: string[]; excludeAdmins?: boolean; role?: Role; placeholder?: string;
  options?: LookupUser[];
}) {
  const [q, setQ] = useState('');
  const [list, setList] = useState<LookupUser[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    if (options && !q.trim()) {
      setList(options);
      return;
    }
    const t = window.setTimeout(() => {
      const p = new URLSearchParams({ q: q.trim() });
      if (role) p.set('role', role);
      api<{ users: LookupUser[] }>(`/api/users/lookup?${p}`)
        .then((r) => {
          const matchedContacts = options ? options.filter(f => `${f.name} ${f.email} ${f.studentCode ?? ''}`.toLowerCase().includes(q.toLowerCase())) : [];
          const combined = [...matchedContacts];
          for (const u of r.users) {
            if (!combined.some(c => c.id === u.id)) combined.push(u);
          }
          setList(combined);
        })
        .catch(() => {
          if (options) {
            setList(options.filter(f => `${f.name} ${f.email} ${f.studentCode ?? ''}`.toLowerCase().includes(q.toLowerCase())));
          } else {
            setList([]);
          }
        });
    }, 200);
    return () => window.clearTimeout(t);
  }, [q, role, open, options]);
  const shown = list.filter((u) => (!excludeAdmins || u.role !== 'ADMIN') && !exclude.includes(u.id));
  return (
    <div className="relative">
      <input value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} placeholder={placeholder} className={inputCls} autoComplete="off" name="khoachat-user-search" />
      {open && shown.length > 0 && (
        <ul className="scroll-thin absolute z-10 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl dark:border-[#3A3F46] dark:bg-[#2B2F35]">
          {shown.map((u) => (
            <li key={u.id}>
              <button onMouseDown={(e) => { e.preventDefault(); onPick(u); setQ(''); }} className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-sky-50 dark:hover:bg-[#3A3F46]">
                <Avatar id={u.id} name={u.name} src={u.avatar} size={28} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-slate-800 dark:text-slate-100">{u.name}</p>
                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">{u.email}{u.studentCode ? ` · ${u.studentCode}` : ''}</p>
                </div>
                <span className="shrink-0 text-[11px] text-slate-400">{roleLabel[u.role]}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
