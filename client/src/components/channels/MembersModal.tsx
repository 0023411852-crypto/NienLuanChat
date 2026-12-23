import { readMemberFile, uniqueMembers } from '../../lib/memberFile';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { roleLabel } from '../../lib/format';
import { useChat } from '../../state/ChatContext';
import { useToast } from '../../state/toast';
import type { MemberRole, Role } from '../../types';
import Avatar from '../profile/Avatar';
import Modal, { btn, inputCls } from '../common/Modal';
import UserPicker from '../common/UserPicker';
import { LockIcon, SearchIcon, TrashIcon, UploadIcon } from '../common/Icons';

interface Row { id: string; name: string; email: string; role: Role; studentCode: string | null; avatar: string | null; locked: boolean; memberRole: MemberRole; isMuted?: boolean }
interface ContactOption { id: string; name: string; email: string; role: Role; studentCode: string | null; avatar: string | null; locked?: boolean }
interface ChannelInfo { name: string; courseCode: string | null; type: string; createdById: string | null; isChannelLocked?: boolean; canManage?: boolean }

const groupRoleLabel: Record<MemberRole, string> = { OWNER: 'Trưởng nhóm', MODERATOR: 'Phó nhóm', MEMBER: 'Thành viên' };
const channelRoleLabel: Record<MemberRole, string> = { OWNER: 'Chủ kênh', MODERATOR: 'Quản lý', MEMBER: 'Thành viên' };
const sectionTitle = 'mb-2 text-[13px] font-semibold text-slate-700 dark:text-slate-200';

export default function MembersModal({ channelId, onClose }: { channelId: string; onClose: () => void }) {
  const { me } = useChat();
  const toast = useToast();
  const [data, setData] = useState<{ channel: ChannelInfo; members: Row[] } | null>(null);
  const [bulk, setBulk] = useState('');
  const [filter, setFilter] = useState('');

  const load = useCallback(() => {
    api<{ channel: ChannelInfo; members: Row[] }>(`/api/admin/channels/${channelId}/members`)
      .then(setData).catch((e) => toast.push({ kind: 'error', title: e.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId]);
  useEffect(load, [load]);

  const add = async (body: { userIds?: string[]; identifiers?: string[] }) => {
    try {
      const r = await api<{ added: number; alreadyMember: number; skippedAdmins: number; notFound: string[] }>(`/api/admin/channels/${channelId}/members`, { method: 'POST', json: body });
      toast.push({
        kind: r.notFound.length || r.skippedAdmins ? 'error' : 'success',
        title: `Đã thêm ${r.added} thành viên`,
        body: [r.skippedAdmins ? 'Đã bỏ qua tài khoản quản trị viên' : '', r.alreadyMember ? `${r.alreadyMember} người đã có trong nhóm` : '', r.notFound.length ? `Không tìm thấy: ${r.notFound.slice(0, 5).join(', ')}${r.notFound.length > 5 ? '...' : ''}` : ''].filter(Boolean).join(' · ') || undefined,
      });
      load();
      return true;
    } catch (e) {
      toast.push({ kind: 'error', title: (e as Error).message });
      return false;
    }
  };
  const myMembership = data?.members.find((m) => m.id === me.id);
  const canEditRole = me.role === 'ADMIN' || (data?.channel.type === 'COMMUNITY' && myMembership?.memberRole === 'OWNER');
  const canManage = !!data?.channel.canManage;

  const setRole = async (u: Row, role: MemberRole) => {
    if (!canEditRole) return;
    try {
      await api(`/api/admin/channels/${channelId}/members/${u.id}`, { method: 'PATCH', json: { role } });
      load();
    } catch (e) {
      toast.push({ kind: 'error', title: (e as Error).message });
    }
  };
  const remove = async (u: Row) => {
    if (!confirm(`Xoá ${u.name} khỏi nhóm?`)) return;
    try {
      await api(`/api/admin/channels/${channelId}/members/${u.id}`, { method: 'DELETE' });
      load();
    } catch (e) {
      toast.push({ kind: 'error', title: (e as Error).message });
    }
  };
  const toggleMute = async (u: Row) => {
    try {
      const r = await api<{ ok: boolean; muted: boolean }>(`/api/channels/${channelId}/mute/${u.id}`, { method: 'POST' });
      toast.push({ kind: r.muted ? 'info' : 'success', title: r.muted ? `Đã cấm chat ${u.name}` : `Đã mở cấm chat cho ${u.name}` });
      load();
    } catch (e) {
      toast.push({ kind: 'error', title: (e as Error).message });
    }
  };
  const toggleLockChat = async () => {
    try {
      const r = await api<{ ok: boolean; locked: boolean }>(`/api/channels/${channelId}/lock-chat`, { method: 'POST' });
      toast.push({
        kind: r.locked ? 'info' : 'success',
        title: r.locked ? 'Đã khoá chat nhóm' : 'Đã mở chat nhóm cho mọi thành viên',
        body: r.locked ? 'Chỉ người quản lý được gửi tin nhắn' : undefined,
      });
      load();
    } catch (e) {
      toast.push({ kind: 'error', title: (e as Error).message });
    }
  };

  const ids = uniqueMembers(bulk);
  const [pending, setPending] = useState(false);

  async function importMembers(file: File) {
    setPending(true);
    try {
      if (file.size > 1024 * 1024) throw new Error('Vui lòng chọn tệp dưới 1 MB.');
      const entries = readMemberFile(await file.text());
      setBulk(previous => uniqueMembers([previous, ...entries].join('\n')).join('\n'));
    } catch (error) {
      toast.push({ kind: 'error', title: (error as Error).message });
    } finally {
      setPending(false);
    }
  }

  async function submitMembers() {
    setPending(true);
    try {
      if (await add({ identifiers: ids })) setBulk('');
    } finally {
      setPending(false);
    }
  }

  const q = filter.trim().toLowerCase();
  const shown = (data?.members ?? []).filter((m) => !q || `${m.name} ${m.email} ${m.studentCode ?? ''}`.toLowerCase().includes(q));
  const lockable = !!data && (data.channel.type === 'CLASS' || data.channel.type === 'COMMUNITY') && canManage;
  const locked = !!data?.channel.isChannelLocked;
  const memberRoleLabel = data?.channel.type === 'COMMUNITY' ? groupRoleLabel :
    data?.channel.type === 'CLASS' ? { ...channelRoleLabel, OWNER: 'Phụ trách', MODERATOR: 'Thành viên' } : channelRoleLabel;

  return (
    <Modal title={data ? `Thành viên · ${data.channel.courseCode ? `${data.channel.courseCode} ` : ''}${data.channel.name}` : 'Thành viên'} onClose={onClose} width="max-w-4xl">
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_300px]">
        {/* Danh sách thành viên */}
        <div className="min-w-0">
          <div className="mb-3 flex items-center gap-2">
            <h4 className="text-[13px] font-semibold text-slate-700 dark:text-slate-200">Thành viên ({data?.members.length ?? 0})</h4>
            <div className="ml-auto flex items-center gap-2">
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Tìm thành viên"
                  autoComplete="off"
                  className="w-40 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2 text-xs outline-none focus:border-sky-400 focus:bg-white dark:border-[#3A3F46] dark:bg-[#2B2F35] dark:text-slate-100 dark:placeholder:text-slate-400 dark:focus:border-sky-500"
                />
              </div>
              {lockable && (
                <button
                  onClick={toggleLockChat}
                  title={locked ? 'Mở lại chat cho mọi thành viên' : 'Chỉ người quản lý được nhắn tin'}
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                    locked
                      ? 'bg-rose-50 text-rose-700 hover:bg-rose-100 dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-500/25'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#2B2F35] dark:text-slate-200 dark:hover:bg-[#3A3F46]'
                  }`}
                >
                  <LockIcon className="h-3.5 w-3.5" />
                  {locked ? 'Đang khoá chat' : 'Khoá chat'}
                </button>
              )}
            </div>
          </div>

          <ul className="scroll-thin -mx-2 max-h-[55vh] overflow-y-auto" data-members-list>
            {shown.map((u) => {
              const isMe = u.id === me.id;
              return (
                <li key={u.id} className="group flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-slate-50 dark:hover:bg-[#2B2F35]">
                  <Avatar id={u.id} name={u.name} src={u.avatar} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className={`flex items-center gap-1.5 text-sm font-medium ${u.locked ? 'text-slate-400 line-through' : 'text-slate-800 dark:text-slate-100'}`}>
                      <span className="truncate">{u.name}</span>
                      {isMe && <span className="shrink-0 text-xs font-normal text-slate-400">(bạn)</span>}
                      {u.isMuted && <span className="shrink-0 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">Bị cấm chat</span>}
                    </p>
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">{roleLabel[u.role]} · {u.studentCode ?? u.email}</p>
                  </div>

                  <div className="flex w-[110px] shrink-0 justify-start">
                  {canEditRole && !isMe && (data?.channel.type !== 'CLASS' || u.role === 'LECTURER') ? (
                    <select
                      value={u.memberRole}
                      onChange={(e) => setRole(u, e.target.value as MemberRole)}
                      className="cursor-pointer rounded-md border border-transparent bg-transparent py-1 pl-2 pr-1 text-xs text-slate-600 outline-none hover:border-slate-200 focus:border-sky-400 dark:text-slate-300 dark:hover:border-[#3A3F46] [&>option]:dark:bg-[#2B2F35]"
                    >
                      {((data?.channel.type === 'CLASS' ? ['MEMBER','OWNER'] : ['MEMBER','MODERATOR','OWNER']) as MemberRole[]).map((r) => <option key={r} value={r}>{memberRoleLabel[r]}</option>)}
                    </select>
                  ) : (
                    <span className={`shrink-0 rounded px-2 py-0.5 text-xs ${u.memberRole === 'MEMBER' ? 'text-slate-500 dark:text-slate-400' : 'bg-sky-50 font-medium text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'}`}>
                      {memberRoleLabel[u.memberRole]}
                    </span>
                  )}
                  </div>

                  {canManage && (
                    <div className="flex w-[112px] shrink-0 items-center justify-end gap-0.5">
                      {!isMe && u.memberRole !== 'OWNER' && (data?.channel.type !== 'CLASS' || me.role === 'ADMIN' || u.role === 'STUDENT') && (
                        <button
                          onClick={() => toggleMute(u)}
                          title={u.isMuted ? 'Cho phép người này nhắn tin lại' : 'Không cho người này gửi tin nhắn'}
                          className={`rounded-md px-2 py-1 text-xs transition ${
                            u.isMuted
                              ? 'font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/15'
                              : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-[#3A3F46] dark:hover:text-slate-100'
                          }`}
                        >
                          {u.isMuted ? 'Bỏ cấm' : 'Cấm chat'}
                        </button>
                      )}
                      {!isMe && (
                        <button
                          onClick={() => remove(u)}
                          title="Xoá khỏi nhóm"
                          aria-label={`Xoá ${u.name} khỏi nhóm`}
                          className="rounded-md p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                        >
                          <TrashIcon className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
            {data && shown.length === 0 && (
              <li className="px-2 py-6 text-center text-sm text-slate-500 dark:text-slate-400">Không có thành viên nào khớp "{filter}".</li>
            )}
          </ul>
        </div>

        {/* Thêm thành viên */}
        {canManage && (
          <div className="space-y-5 border-t border-slate-100 pt-5 md:border-l md:border-t-0 md:pl-6 md:pt-0 dark:border-[#3A3F46]">
            <div>
              <h4 className={sectionTitle}>Thêm thành viên</h4>
              <UserPicker excludeAdmins exclude={data?.members.map((m) => m.id)} onPick={(u) => add({ userIds: [u.id] })} placeholder="Tìm theo tên, email hoặc MSSV" />
            </div>
            <div>
              <h4 className={sectionTitle}>Thêm nhiều người cùng lúc</h4>
              <label className={`${btn.secondary} mb-2 flex cursor-pointer items-center justify-center gap-2`}>
                <UploadIcon /> Chọn tệp CSV hoặc TXT
                <input type="file" accept=".csv,.txt" className="sr-only" disabled={pending} onChange={e => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void importMembers(file);
                }} />
              </label>
              <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">Dùng CSV sinh viên hoặc nhập email, MSSV của tài khoản đã có, mỗi người một dòng.</p>
              <textarea disabled={pending} value={bulk} onChange={(e) => setBulk(e.target.value)} rows={5} className={`${inputCls} font-mono text-xs`} placeholder={'B2100006\nsv07@khoachat.edu.vn'} />
              <button className={`${btn.primary} mt-2 w-full`} disabled={pending || !ids.length} onClick={submitMembers}>
                {ids.length ? `Thêm ${ids.length} người` : 'Thêm vào nhóm'}
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
