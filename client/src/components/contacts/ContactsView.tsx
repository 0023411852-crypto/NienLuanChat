import { useState, useMemo, useEffect, type ReactNode } from 'react';
import { api } from '../../lib/api';
import { useChat } from '../../state/ChatContext';
import { roleLabel, channelTitle } from '../../lib/format';
import { unaccent } from '../../lib/text';
import type { Channel, ContactUser } from '../../types';
import Avatar from '../profile/Avatar';
import { ChatBubbleIcon, HashIcon, MegaphoneIcon, SearchIcon, ShieldIcon, UsersIcon, XIcon } from '../common/Icons';

interface XemDanhBaProps {
  onOpenDirect: (userId: string) => void;
  onOpenChannel: (channelId: string) => void;
}

type RoleCategory = 'ALL' | 'STUDENT' | 'LECTURER' | 'ADMIN' | 'GROUPS';
type SortMode = 'AZ' | 'ZA';

const MENU: { key: RoleCategory; label: string; title: string; icon: ReactNode }[] = [
  { key: 'ALL', label: 'Tất cả thành viên', title: 'Danh sách thành viên', icon: <UsersIcon className="h-5 w-5" /> },
  { key: 'STUDENT', label: 'Sinh viên', title: 'Danh sách sinh viên', icon: <UsersIcon className="h-5 w-5" /> },
  { key: 'LECTURER', label: 'Giảng viên', title: 'Danh sách giảng viên', icon: <UsersIcon className="h-5 w-5" /> },
  { key: 'ADMIN', label: 'Quản trị viên', title: 'Danh sách quản trị viên', icon: <ShieldIcon className="h-5 w-5" /> },
  { key: 'GROUPS', label: 'Nhóm và cộng đồng', title: 'Danh sách nhóm và cộng đồng', icon: <HashIcon className="h-5 w-5" /> },
];

/** Chữ cái đầu để chia nhóm A, B, C… (bỏ dấu, bỏ học hàm như "TS.", "ThS."). */
const stripTitle = (name: string) => name.replace(/^(GS|PGS|TS|ThS|CN|KS)\.?\s+/i, '').trim();

function firstLetter(name: string) {
  const ch = unaccent(stripTitle(name)).charAt(0).toUpperCase();
  return /[A-Z]/.test(ch) ? ch : '#';
}

function groupByLetter<T>(items: T[], nameOf: (x: T) => string, sort: SortMode) {
  const sorted = [...items].sort((a, b) => {
    const r = unaccent(stripTitle(nameOf(a))).localeCompare(unaccent(stripTitle(nameOf(b))), 'vi');
    return sort === 'AZ' ? r : -r;
  });
  const out: { letter: string; items: T[] }[] = [];
  for (const it of sorted) {
    const l = firstLetter(nameOf(it));
    const last = out[out.length - 1];
    if (last && last.letter === l) last.items.push(it);
    else out.push({ letter: l, items: [it] });
  }
  return out;
}

export default function ContactsView({ onOpenDirect, onOpenChannel }: XemDanhBaProps) {
  const { state, me } = useChat();
  const canFilterStudentProfile = me.role === 'ADMIN';
  const [roleFilter, setRoleFilter] = useState<RoleCategory>('ALL');
  const [keyword, setKeyword] = useState('');
  const [sort, setSort] = useState<SortMode>('AZ');
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [adminClass, setAdminClass] = useState('');
  const [cohort, setCohort] = useState('');
  const [classId, setClassId] = useState('');

  // Danh bạ tải từng trang từ máy chủ (tìm kiếm + lọc vai trò chạy ở máy chủ, phù hợp khi có hàng nghìn người dùng)
  const [list, setList] = useState<ContactUser[]>([]);
  const [roleCounts, setRoleCounts] = useState({ ALL: 0, STUDENT: 0, LECTURER: 0, ADMIN: 0 });
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(keyword.trim()), 250);
    return () => window.clearTimeout(t);
  }, [keyword]);
  useEffect(() => { setPage(1); }, [debounced, roleFilter, classId, adminClass, cohort, onlineOnly, sort]);
  useEffect(() => {
    if (roleFilter === 'GROUPS') return;
    let active = true;
    setLoading(true);
    const p = new URLSearchParams({ page: String(page), pageSize: '50' });
    if (debounced) p.set('q', debounced);
    if (roleFilter !== 'ALL') p.set('role', roleFilter);
    if (canFilterStudentProfile) {
      p.set('adminClass', adminClass.trim());
      p.set('cohort', cohort.trim());
    }
    p.set('sort', sort);
    p.set('online', String(onlineOnly));
    if (classId) p.set('channelId', classId);
    api<{ contacts: ContactUser[]; total: number; hasMore: boolean; counts: typeof roleCounts }>(`/api/contacts?${p}`)
      .then((r) => {
        if (!active) return;
        setList((prev) => (page === 1 ? r.contacts : [...prev, ...r.contacts]));
        setTotal(r.total);
        setHasMore(r.hasMore);
        setRoleCounts(r.counts);
      })
      .catch(() => { /* offline: giữ danh sách đang có */ })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, debounced, roleFilter, classId, adminClass, cohort, onlineOnly, sort, canFilterStudentProfile]);

  const classChannels = useMemo(
    () => Object.values(state.channels).filter((c) => c.type === 'CLASS' && !c.archived),
    [state.channels],
  );

  const counts: Record<RoleCategory, number> = useMemo(
    () => ({ ...roleCounts, GROUPS: Object.values(state.channels).filter((c) => c.type !== 'DIRECT').length }),
    [roleCounts, state.channels],
  );

  const filteredMembers = useMemo(
    () => (onlineOnly ? list.filter((f) => !!state.online[f.id]) : list),
    [list, onlineOnly, state.online],
  );

  const groups = useMemo(() => {
    const q = unaccent(keyword.trim());
    return Object.values(state.channels)
      .filter((c) => c.type !== 'DIRECT')
      .filter((c) => !q || unaccent(channelTitle(c, me)).includes(q) || unaccent(c.courseCode ?? '').includes(q));
  }, [state.channels, keyword, me]);

  const isGroups = roleFilter === 'GROUPS';
  const current = MENU.find((m) => m.key === roleFilter)!;
  const shownCount = isGroups ? groups.length : onlineOnly ? filteredMembers.length : total;

  const memberSections = useMemo(() => groupByLetter(filteredMembers, (f) => f.name, sort), [filteredMembers, sort]);
  const groupSections = useMemo(() => groupByLetter(groups, (c) => channelTitle(c, me), sort), [groups, sort, me]);

  const rowCls =
    'group flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left transition hover:bg-slate-100 dark:hover:bg-white/5';

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-white md:flex-row dark:bg-[#1B1E22]">
      {/* Cột trái: menu danh bạ kiểu Zalo */}
      <aside className="flex w-full shrink-0 flex-col border-b border-slate-200 bg-white select-none md:h-full md:w-80 md:border-b-0 md:border-r dark:border-[#2E3238] dark:bg-[#22262B]">
        <div className="flex h-16 shrink-0 items-center border-b border-slate-200 px-4 dark:border-[#2E3238]">
          <h1 className="text-[17px] font-semibold text-slate-900 dark:text-white">Danh bạ</h1>
        </div>
        <nav className="scroll-thin flex gap-1 overflow-x-auto p-2 md:block md:flex-1 md:space-y-0.5 md:overflow-y-auto">
          {MENU.map((m) => {
            const active = roleFilter === m.key;
            return (
              <button
                key={m.key}
                onClick={() => setRoleFilter(m.key)}
                className={`flex shrink-0 items-center gap-3 whitespace-nowrap rounded-md px-3 py-2.5 text-[15px] transition md:w-full ${
                  active
                    ? 'bg-[#E5EFFF] font-semibold text-slate-900 dark:bg-[#2E3238] dark:text-white'
                    : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/5'
                }`}
              >
                <span className={active ? 'text-sky-600 dark:text-sky-400' : 'text-slate-500 dark:text-slate-400'}>{m.icon}</span>
                <span className="flex-1 text-left">{m.label}</span>
                <span className="text-[13px] font-normal text-slate-400 dark:text-slate-500">{counts[m.key]}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Cột phải */}
      <section className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#EEF0F1] dark:bg-[#1B1E22]">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-5 dark:border-[#2E3238] dark:bg-[#22262B]">
          <span className="text-slate-700 dark:text-slate-200">{current.icon}</span>
          <h2 className="text-[17px] font-semibold text-slate-900 dark:text-white">{current.title}</h2>
        </header>

        <div className="scroll-thin flex-1 overflow-y-auto px-4 pb-4 md:px-5">
          <p className="py-4 text-[15px] font-semibold text-slate-800 dark:text-slate-100">
            {current.label} ({shownCount})
          </p>

          <div className="rounded-md bg-white dark:bg-[#22262B]">
            {/* Thanh tìm / sắp xếp / lọc */}
            <div className="flex flex-wrap items-center gap-2 p-4">
              <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-md border border-slate-300 px-3 py-2 focus-within:border-sky-500 dark:border-[#3A3F46] dark:focus-within:border-sky-500">
                <SearchIcon className="h-4 w-4 shrink-0 text-slate-400" />
                <input
                  type="text"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder={isGroups ? 'Tìm nhóm, mã học phần...' : 'Tìm theo tên, MSSV, email...'}
                  className="w-full bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
                {keyword && (
                  <button type="button" onClick={() => setKeyword('')} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200" title="Xoá">
                    <XIcon className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as SortMode)}
                className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 outline-none dark:border-[#3A3F46] dark:bg-[#22262B] dark:text-slate-200"
              >
                <option value="AZ">Tên (A-Z)</option>
                <option value="ZA">Tên (Z-A)</option>
              </select>
              {!isGroups && canFilterStudentProfile && <>
                <input className="w-32 rounded-md border bg-transparent px-2 py-2" value={adminClass} onChange={e=>setAdminClass(e.target.value)} placeholder="Lớp hành chính" />
                <input className="w-24 rounded-md border bg-transparent px-2 py-2" value={cohort} onChange={e=>setCohort(e.target.value)} placeholder="Khóa" />
              </>}
              {!isGroups && classChannels.length > 0 && (
                <select
                  value={classId}
                  onChange={(e) => setClassId(e.target.value)}
                  className="max-w-[220px] cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 outline-none dark:border-[#3A3F46] dark:bg-[#2A2E34] dark:text-slate-200"
                  title="Lọc thành viên cùng lớp học phần"
                >
                  <option value="">Mọi lớp học phần</option>
                  {classChannels.map((c) => <option key={c.id} value={c.id}>{channelTitle(c, me)}</option>)}
                </select>
              )}
              {!isGroups && (
                <select
                  value={onlineOnly ? 'online' : 'all'}
                  onChange={(e) => setOnlineOnly(e.target.value === 'online')}
                  className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 outline-none dark:border-[#3A3F46] dark:bg-[#22262B] dark:text-slate-200"
                >
                  <option value="all">Tất cả</option>
                  <option value="online">Đang hoạt động</option>
                </select>
              )}
            </div>

            {shownCount === 0 ? (
              <div className="px-4 pb-10 pt-6 text-center">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  {keyword
                    ? isGroups ? 'Không tìm thấy nhóm nào khớp từ khoá' : 'Không tìm thấy thành viên nào khớp từ khoá'
                    : isGroups ? 'Bạn chưa tham gia nhóm nào' : onlineOnly ? 'Không có ai đang hoạt động' : 'Chưa có thành viên nào'}
                </p>
                {keyword && !isGroups && (
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Thử tìm với họ tên, MSSV hoặc email khác.</p>
                )}
              </div>
            ) : isGroups ? (
              <div className="px-1 pb-3">
                {groupSections.map((sec) => (
                  <div key={sec.letter}>
                    <p className="px-3 pb-1 pt-3 text-[15px] font-semibold text-slate-800 dark:text-slate-100">{sec.letter}</p>
                    {sec.items.map((c: Channel) => (
                      <button key={c.id} onClick={() => onOpenChannel(c.id)} className={rowCls}>
                        {c.avatar ? (
                          <Avatar id={c.id} name={c.name} src={c.avatar} size={48} />
                        ) : (
                          <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${c.type === 'ANNOUNCEMENT' ? 'bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300' : 'bg-sky-100 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300'}`}>
                            {c.type === 'ANNOUNCEMENT' ? <MegaphoneIcon className="h-6 w-6" /> : <UsersIcon className="h-6 w-6" />}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[15px] font-medium text-slate-900 dark:text-white">{channelTitle(c, me)}</p>
                          <p className="truncate text-[13px] text-slate-500 dark:text-slate-400">
                            {c.type === 'CLASS' ? 'Lớp học phần' : c.type === 'ANNOUNCEMENT' ? 'Kênh thông báo' : 'Cộng đồng'} · {c.members.length} thành viên
                            {c.archived ? ' · Đã lưu trữ' : ''}
                          </p>
                        </div>
                        {c.unreadCount > 0 && (
                          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1.5 text-[11px] font-bold text-white">
                            {c.unreadCount > 99 ? '99+' : c.unreadCount}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            ) : (
              <div className="px-1 pb-3">
                {memberSections.map((sec) => (
                  <div key={sec.letter}>
                    <p className="px-3 pb-1 pt-3 text-[15px] font-semibold text-slate-800 dark:text-slate-100">{sec.letter}</p>
                    {sec.items.map((f: ContactUser) => (
                      <div key={f.id} role="button" tabIndex={0} onClick={() => onOpenDirect(f.id)} onKeyDown={(e) => e.key === 'Enter' && onOpenDirect(f.id)} className={`${rowCls} cursor-pointer`}>
                        <Avatar id={f.id} name={f.name} src={f.avatar} size={48} online={!!state.online[f.id]} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[15px] font-medium text-slate-900 dark:text-white">{f.name}</p>
                          <p className="truncate text-[13px] text-slate-500 dark:text-slate-400">
                            {roleLabel[f.role]} · {f.studentCode ? `MSSV ${f.studentCode}` : f.email}
                            {f.adminClass && ' · '+f.adminClass}{f.cohort && ' · '+f.cohort}
                            {state.online[f.id] ? ' · Đang hoạt động' : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); onOpenDirect(f.id); }}
                          className="flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium text-sky-600 opacity-100 transition hover:bg-sky-50 md:opacity-0 md:group-hover:opacity-100 dark:text-sky-400 dark:hover:bg-white/10"
                          title={`Nhắn tin cho ${f.name}`}
                        >
                          <ChatBubbleIcon className="h-4 w-4" /> Nhắn tin
                        </button>
                      </div>
                    ))}
                  </div>
                ))}
                {hasMore && (
                  <div className="px-3 pt-3">
                    <button type="button" disabled={loading} onClick={() => setPage((n) => n + 1)} className="w-full rounded-md border border-slate-300 py-2 text-sm font-medium text-sky-600 hover:bg-slate-50 disabled:opacity-60 dark:border-[#3A3F46] dark:hover:bg-white/5">
                      {loading ? 'Đang tải...' : 'Xem thêm'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
