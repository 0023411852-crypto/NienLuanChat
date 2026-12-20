import React, { useEffect, useMemo, useState } from 'react';
import { useChat } from '../../state/ChatContext';
import { useToast } from '../../state/toast';
import { api } from '../../lib/api';
import { channelTitle, fmtShort, roleLabel } from '../../lib/format';
import { fmtSize, isImageName, isVideoName } from '../../lib/files';
import type { Channel, FileResult, LinkItem, Member } from '../../types';
import Avatar from '../profile/Avatar';
import GroupAvatar from '../profile/GroupAvatar';
import { FileIconBadge, Lightbox } from '../chat/AttachmentView';
import {
  BellIcon,
  BellOffIcon,
  ChevronDownIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileTextIcon,
  ImageIcon,
  LinkIcon,
  PinIcon,
  ShieldIcon,
  TrashIcon,
  UserPlusIcon,
  UsersIcon,
  VideoIcon,
  XIcon,
} from '../common/Icons';
import Modal, { btn } from '../common/Modal';
import MembersModal from '../channels/MembersModal';

export type PanelTab = 'members' | 'files' | 'pins';
const rank: Record<string, number> = { ADMIN: 0, LECTURER: 1, STUDENT: 2 };

function MembersTab({ channel, part = 'list' }: { channel: Channel; part?: 'list' | 'danger' }) {
  const { state, me, openDirect, selectChannel } = useChat();
  const [manage, setManage] = useState(false);
  const [confirmDisband, setConfirmDisband] = useState(false);
  const [disbanding, setDisbanding] = useState(false);
  const isOwner = channel.myRole === 'OWNER' || me.role === 'ADMIN';

  const sorted = [...(channel.members || [])].sort(
    (a, b) => Number(!!state.online[b.id]) - Number(!!state.online[a.id]) || rank[a.role] - rank[b.role] || a.name.localeCompare(b.name, 'vi'),
  );
  const online = sorted.filter((m) => state.online[m.id]);
  const offline = sorted.filter((m) => !state.online[m.id]);
  const row = (m: Member) => (
    <li key={m.id}>
      <button
        disabled={m.id === me.id}
        onClick={() => openDirect(m.id)}
        title={m.id === me.id ? undefined : `Nhắn tin riêng với ${m.name}`}
        className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-white/5 disabled:hover:bg-transparent"
      >
        <Avatar id={m.id} name={m.name} src={m.avatar} size={32} online={!!state.online[m.id]} />
        <div className="min-w-0">
          <div className={`truncate text-sm ${state.online[m.id] ? 'text-slate-800 dark:text-slate-200' : 'text-slate-500 dark:text-slate-400'}`}>
            {m.name} {m.id === me.id && <span className="text-xs text-slate-400 dark:text-slate-500">(bạn)</span>}
          </div>
          <div className="truncate text-[11px] text-slate-400 dark:text-slate-500">
            {roleLabel[m.role]}
            {m.memberRole === 'OWNER' ? ' · Chủ kênh' : m.memberRole === 'MODERATOR' ? ' · Quản lý' : ''}
          </div>
        </div>
      </button>
    </li>
  );

  const toast = useToast();

  const leaveChannel = async () => {
    if (!confirm('Bạn có chắc chắn muốn rời khỏi kênh này?')) return;

    try {
      await api(`/api/channels/${channel.id}/membership`, { method: 'DELETE' });
      toast.push({ kind: 'success', title: `Đã rời khỏi kênh ${channel.name}` });
      // UI will automatically update via realtime event 'channel:removed'
    } catch (e) {
      toast.push({ kind: 'error', title: 'Không thể rời khỏi kênh', body: (e as Error).message });
    }
  };

  const disbandModal = (
        <Modal
          title="Xác nhận lưu trữ nhóm"
          onClose={() => setConfirmDisband(false)}
          width="max-w-sm"
          footer={
            <>
              <button className={btn.secondary} onClick={() => setConfirmDisband(false)} disabled={disbanding}>
                Giữ lại
              </button>
              <button
                className={btn.danger}
                disabled={disbanding}
                onClick={async () => {
                  setDisbanding(true);
                  try {
                    await api(`/api/admin/channels/${channel.id}`, { method: 'DELETE' });
                    toast.push({ kind: 'success', title: `Đã lưu trữ nhóm "${channel.name}"` });
                    setConfirmDisband(false);
                    selectChannel(null);
                  } catch (e) {
                    toast.push({ kind: 'error', title: 'Không thể lưu trữ nhóm', body: (e as Error).message });
                  } finally {
                    setDisbanding(false);
                  }
                }}
              >
                {disbanding ? 'Đang lưu trữ...' : 'Lưu trữ ngay'}
              </button>
            </>
          }
        >
          <div className="space-y-2">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Bạn có chắc chắn muốn lưu trữ nhóm <span className="font-semibold text-slate-800 dark:text-white">{channel.name}</span> không?
            </p>
            <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">
              Nhóm chuyển sang chỉ đọc. Tin nhắn và tệp được giữ nguyên; quản trị viên có thể khôi phục nhóm.
            </p>
          </div>
        </Modal>
  );

  if (part === 'danger') {
    return (
      <>
        {channel.myRole !== 'OWNER' && channel.type !== 'DIRECT' && channel.type !== 'ANNOUNCEMENT' && (
          <button onClick={leaveChannel} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] text-rose-600 hover:bg-slate-100 dark:text-rose-400 dark:hover:bg-white/5">
            <XIcon className="h-5 w-5" /> Rời nhóm
          </button>
        )}
        {isOwner && !channel.archived && channel.type !== 'DIRECT' && (
          <button onClick={() => setConfirmDisband(true)} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] text-rose-600 hover:bg-slate-100 dark:text-rose-400 dark:hover:bg-white/5">
            <TrashIcon className="h-5 w-5" /> Lưu trữ nhóm
          </button>
        )}
        {confirmDisband && disbandModal}
      </>
    );
  }

  return (
    <>
      <h3 className="mb-2 text-[13px] font-semibold text-slate-500 dark:text-slate-400">Đang hoạt động ({online.length})</h3>
      <ul className="mb-4 space-y-0.5">{online.map(row)}</ul>
      <h3 className="mb-2 text-[13px] font-semibold text-slate-500 dark:text-slate-400">Ngoại tuyến ({offline.length})</h3>
      <ul className="space-y-0.5">{offline.map(row)}</ul>
      {manage && <MembersModal channelId={channel.id} onClose={() => setManage(false)} />}
    </>
  );
}

type FileCategory = 'image' | 'file' | 'link' | 'video';

function FilesTab({ channel }: { channel: Channel }) {
  const { jumpTo } = useChat();
  const [category, setCategory] = useState<FileCategory>('image');
  const [fileFilter, setFileFilter] = useState<'all' | 'pdf' | 'word' | 'excel' | 'ppt' | 'archive'>('all');
  const [files, setFiles] = useState<FileResult[] | null>(null);
  const [links, setLinks] = useState<LinkItem[] | null>(null);
  const [view, setView] = useState<number | null>(null);
  const lastId = channel.lastMessage?.id;

  useEffect(() => {
    let off = false;
    api<{ files: FileResult[] }>(`/api/channels/${channel.id}/files?limit=150`)
      .then((r) => !off && setFiles(r.files))
      .catch(() => !off && setFiles([]));

    api<{ links: LinkItem[] }>(`/api/channels/${channel.id}/links`)
      .then((r) => !off && setLinks(r.links))
      .catch(() => !off && setLinks([]));

    return () => {
      off = true;
    };
  }, [channel.id, lastId]);

  const images = useMemo(() => (files ?? []).filter((f) => isImageName(f.filename, f.mime)), [files]);
  const videos = useMemo(() => (files ?? []).filter((f) => isVideoName(f.filename, f.mime)), [files]);
  const allDocs = useMemo(
    () => (files ?? []).filter((f) => !isImageName(f.filename, f.mime) && !isVideoName(f.filename, f.mime)),
    [files],
  );

  const filteredDocs = useMemo(() => {
    if (fileFilter === 'all') return allDocs;
    return allDocs.filter((f) => {
      const lower = f.filename.toLowerCase();
      if (fileFilter === 'pdf') return lower.endsWith('.pdf') || f.mime.includes('pdf');
      if (fileFilter === 'word') return lower.endsWith('.doc') || lower.endsWith('.docx') || f.mime.includes('word');
      if (fileFilter === 'excel') return lower.endsWith('.xls') || lower.endsWith('.xlsx') || lower.endsWith('.csv') || f.mime.includes('sheet');
      if (fileFilter === 'ppt') return lower.endsWith('.ppt') || lower.endsWith('.pptx') || f.mime.includes('presentation');
      if (fileFilter === 'archive') return lower.endsWith('.zip') || lower.endsWith('.rar') || lower.endsWith('.7z') || f.mime.includes('zip');
      return true;
    });
  }, [allDocs, fileFilter]);

  const tabs: { key: FileCategory; label: string; icon: (props: { className?: string }) => React.ReactNode; count: number }[] = [
    { key: 'image', label: 'Ảnh', icon: ImageIcon, count: images.length },
    { key: 'file', label: 'File', icon: FileTextIcon, count: allDocs.length },
    { key: 'link', label: 'Link', icon: LinkIcon, count: links?.length ?? 0 },
    { key: 'video', label: 'Video', icon: VideoIcon, count: videos.length },
  ];

  const loading = files === null && links === null;

  return (
    <div data-files-tab className="space-y-3">
      {/* 4 Nhóm chính: Ảnh, File, Link, Video */}
      <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = category === t.key;
          return (
            <button
              key={t.key}
              onClick={() => setCategory(t.key)}
              className={`flex flex-col items-center justify-center py-2 px-1 rounded-lg text-xs font-semibold transition ${
                active
                  ? 'bg-white text-sky-700 shadow-sm dark:bg-slate-700 dark:text-sky-300'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <div className="flex items-center gap-1">
                <Icon className="h-4 w-4" />
                <span>{t.label}</span>
              </div>
              <span
                className={`text-[10px] mt-0.5 ${
                  active ? 'text-sky-600 dark:text-sky-400 font-bold' : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {t.count}
              </span>
            </button>
          );
        })}
      </div>

      {loading && <p className="py-6 text-center text-xs text-slate-400 dark:text-slate-500">Đang tải...</p>}

      {/* 1. TAB HÌNH ẢNH */}
      {category === 'image' && (
        <div>
          {images.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400 dark:text-slate-500">
              <ImageIcon className="h-8 w-8 mx-auto mb-2 opacity-40" />
              Chưa có hình ảnh nào được chia sẻ
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              {images.map((f, i) => (
                <button
                  key={f.id}
                  onClick={() => setView(i)}
                  title={f.filename}
                  className="group relative aspect-square overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-800 ring-1 ring-black/5 dark:ring-white/5"
                >
                  <img
                    src={f.url}
                    alt={f.filename}
                    loading="lazy"
                    className="h-full w-full object-cover transition group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-white text-[10px] p-1 text-center truncate">
                    {f.filename}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 2. TAB FILE (pptx, word, PDF, ...) */}
      {category === 'file' && (
        <div className="space-y-2">
          {/* Lọc nhanh định dạng file */}
          {allDocs.length > 0 && (
            <div className="flex flex-wrap gap-1 pb-1">
              {[
                { key: 'all' as const, label: 'Tất cả' },
                { key: 'pdf' as const, label: 'PDF' },
                { key: 'word' as const, label: 'Word' },
                { key: 'ppt' as const, label: 'PowerPoint' },
                { key: 'excel' as const, label: 'Excel' },
                { key: 'archive' as const, label: 'Nén' },
              ].map((f) => (
                <button
                  key={f.key}
                  onClick={() => setFileFilter(f.key)}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                    fileFilter === f.key
                      ? 'bg-sky-600 text-white shadow-sm'
                      : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700 dark:hover:bg-slate-700'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}

          {filteredDocs.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400 dark:text-slate-500">
              <FileTextIcon className="h-8 w-8 mx-auto mb-2 opacity-40" />
              {allDocs.length === 0
                ? 'Chưa có tệp tài liệu nào (Word, PowerPoint, PDF...)'
                : 'Không có tệp nào theo bộ lọc này'}
            </div>
          ) : (
            <ul className="space-y-1.5">
              {filteredDocs.map((f) => (
                <li
                  key={f.id}
                  className="group flex items-center gap-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-800/70 p-2 shadow-xs hover:border-sky-300 dark:hover:border-sky-700 transition"
                >
                  <FileIconBadge name={f.filename} mime={f.mime} size="h-9 w-9" />
                  <button
                    onClick={() => f.messageId && jumpTo(channel.id, f.messageId)}
                    className="min-w-0 flex-1 text-left"
                    title="Xem trong cuộc trò chuyện"
                  >
                    <p className="truncate text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-sky-600 dark:hover:text-sky-400">
                      {f.filename}
                    </p>
                    <p className="truncate text-[11px] text-slate-400 dark:text-slate-500">
                      {fmtSize(f.size)} · {f.uploader?.name || 'Người dùng'} · {fmtShort(f.createdAt)}
                    </p>
                  </button>
                  <a
                    href={`${f.url}?download=1`}
                    download={f.filename}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-sky-600 dark:text-slate-500 dark:hover:bg-slate-700 dark:hover:text-sky-400"
                    title="Tải xuống"
                  >
                    <DownloadIcon />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* 3. TAB LINK */}
      {category === 'link' && (
        <div>
          {!links || links.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400 dark:text-slate-500">
              <LinkIcon className="h-8 w-8 mx-auto mb-2 opacity-40" />
              Chưa có liên kết web nào được gửi
            </div>
          ) : (
            <ul className="space-y-2">
              {links.map((l) => (
                <li
                  key={l.id}
                  className="group flex items-start gap-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-800/70 p-2.5 shadow-xs hover:border-sky-300 dark:hover:border-sky-700 transition"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400 mt-0.5">
                    <LinkIcon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <a
                      href={l.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 max-w-full text-xs font-semibold text-sky-600 hover:underline dark:text-sky-400"
                      title={l.url}
                    >
                      <span className="truncate">{l.title || l.url}</span>
                      <ExternalLinkIcon className="h-3 w-3 shrink-0" />
                    </a>
                    <p className="truncate text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">{l.url}</p>
                    <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500 mt-1">
                      <span>
                        {l.sender.name} · {fmtShort(l.createdAt)}
                      </span>
                      <button
                        onClick={() => jumpTo(channel.id, l.messageId)}
                        className="text-slate-500 hover:text-sky-600 dark:text-slate-400 dark:hover:text-sky-300 font-medium"
                      >
                        Đến tin nhắn
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* 4. TAB VIDEO */}
      {category === 'video' && (
        <div>
          {videos.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400 dark:text-slate-500">
              <VideoIcon className="h-8 w-8 mx-auto mb-2 opacity-40" />
              Chưa có video nào được chia sẻ
            </div>
          ) : (
            <div className="space-y-3">
              {videos.map((f) => (
                <div
                  key={f.id}
                  className="rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-800/70 p-2.5 shadow-xs space-y-2"
                >
                  <video
                    src={f.url}
                    controls
                    preload="metadata"
                    className="w-full aspect-video rounded-lg bg-black object-contain"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p
                        className="truncate text-xs font-semibold text-slate-700 dark:text-slate-200"
                        title={f.filename}
                      >
                        {f.filename}
                      </p>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500">
                        {fmtSize(f.size)} · {f.uploader?.name || 'Người dùng'} · {fmtShort(f.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {f.messageId && (
                        <button
                          onClick={() => jumpTo(channel.id, f.messageId!)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-sky-600 dark:hover:bg-slate-700 dark:hover:text-sky-400"
                          title="Xem trong cuộc trò chuyện"
                        >
                          <ExternalLinkIcon className="h-4 w-4" />
                        </button>
                      )}
                      <a
                        href={`${f.url}?download=1`}
                        download={f.filename}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-sky-600 dark:hover:bg-slate-700 dark:hover:text-sky-400"
                        title="Tải xuống"
                      >
                        <DownloadIcon />
                      </a>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {view !== null && <Lightbox images={images} index={view} onClose={() => setView(null)} />}
    </div>
  );
}

function PinsTab({ channel }: { channel: Channel }) {
  const { state, loadPins, jumpTo, togglePin } = useChat();
  const pins = state.pins[channel.id];
  useEffect(() => {
    loadPins(channel.id);
  }, [channel.id, loadPins]);
  if (!pins) return <p className="text-xs text-slate-400 dark:text-slate-500">Đang tải...</p>;
  if (!pins.length) return <p className="py-6 text-center text-xs text-slate-400 dark:text-slate-500">Chưa có tin nào được ghim</p>;
  return (
    <ul className="space-y-2" data-pins-tab>
      {pins.map((p) => (
        <li key={p.id} className="group relative rounded-xl border border-amber-200 bg-white p-3 shadow-sm dark:border-amber-950/60 dark:bg-slate-800/90">
          <button onClick={() => jumpTo(channel.id, p.id)} className="block w-full text-left" title="Đi tới tin nhắn">
            <div className="mb-1 flex items-center gap-2">
              <Avatar id={p.sender.id} name={p.sender.name} src={p.sender.avatar} size={22} />
              <span className="truncate text-xs font-semibold text-slate-700 dark:text-slate-200">{p.sender.name}</span>
              <span className="ml-auto shrink-0 text-[10px] text-slate-400 dark:text-slate-500">{fmtShort(p.createdAt)}</span>
            </div>
            <p className="line-clamp-3 whitespace-pre-wrap text-xs text-slate-600 dark:text-slate-300">{p.content || (p.attachments?.length ? `📎 ${p.attachments.map((a) => a.filename).join(', ')}` : '')}</p>
            {p.content && (p.attachments?.length ?? 0) > 0 && <p className="mt-1 truncate text-[11px] text-indigo-600 dark:text-sky-400">📎 {p.attachments.length} tệp đính kèm</p>}
          </button>
          {channel.canPin && (
            <button onClick={() => togglePin(p.id, false)} title="Bỏ ghim" className="absolute right-2 top-2 hidden rounded-md bg-white p-1 text-slate-400 shadow hover:text-rose-600 dark:bg-slate-700 dark:text-slate-300 dark:hover:text-rose-400 group-hover:block">
              <XIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function Section({ title, open, onToggle, children, id }: { title: string; open: boolean; onToggle: () => void; children: React.ReactNode; id: string }) {
  return (
    <section data-section={id} className="border-b-8 border-slate-100 dark:border-[#1B1E22]">
      <button onClick={onToggle} className="flex w-full items-center justify-between px-4 py-3 text-left">
        <span className="text-[15px] font-semibold text-slate-900 dark:text-white">{title}</span>
        <ChevronDownIcon className={`h-4 w-4 text-slate-500 transition-transform dark:text-slate-400 ${open ? '' : '-rotate-90'}`} />
      </button>
      {open && <div className="px-3 pb-3">{children}</div>}
    </section>
  );
}

function ActionButton({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-[68px] flex-col items-center gap-1.5 text-center">
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-700 transition hover:bg-slate-200 dark:bg-[#2E3238] dark:text-slate-200 dark:hover:bg-[#3A3F46]">
        {icon}
      </span>
      <span className="text-[12px] leading-tight text-slate-600 dark:text-slate-300">{label}</span>
    </button>
  );
}

export default function RightPanel({ channel, tab, onTab, onClose }: { channel: Channel; tab: PanelTab; onTab: (t: PanelTab) => void; onClose: () => void }) {
  const { state, me, setNotifyLevel } = useChat();
  const toast = useToast();
  const [manage, setManage] = useState(false);
  const isDirect = channel.type === 'DIRECT';
  const current = isDirect && tab === 'members' ? 'files' : tab;
  const [open, setOpen] = useState<Record<PanelTab, boolean>>({ members: true, pins: true, files: true });
  const scrollRef = React.useRef<HTMLDivElement>(null);

  // Nút trên đầu khung chat (thành viên / tài liệu / ghim) mở và cuộn tới đúng mục
  // (lần đầu mở khung thì giữ ở trên cùng để thấy ảnh, tên và các nút như Zalo)
  const prevTab = React.useRef(current);
  useEffect(() => {
    if (prevTab.current === current) return;
    prevTab.current = current;
    setOpen((o) => ({ ...o, [current]: true }));
    const el = scrollRef.current?.querySelector(`[data-section="${current}"]`);
    if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }, [current]);
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); }, [channel.id]);

  const peer = isDirect ? (channel.members || []).find((m) => m.id !== me.id) : undefined;
  const kind = isDirect ? 'Tin nhắn riêng' : channel.type === 'CLASS' ? 'Lớp học phần' : channel.type === 'ANNOUNCEMENT' ? 'Kênh thông báo' : 'Cộng đồng';
  const muted = channel.notifyLevel === 'NONE';
  const toggle = (k: PanelTab) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const goTo = (k: PanelTab) => { onTab(k); setOpen((o) => ({ ...o, [k]: true })); };

  return (
    <aside className="flex h-full w-full shrink-0 flex-col border-l border-slate-200 bg-white dark:border-[#2E3238] dark:bg-[#22262B] md:h-auto md:w-80" data-right-panel>
      <div className="relative flex h-16 shrink-0 items-center justify-center border-b border-slate-200 px-10 dark:border-[#2E3238]">
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
          {isDirect ? 'Thông tin hội thoại' : channel.type === 'COMMUNITY' ? 'Thông tin nhóm' : 'Thông tin kênh'}
        </h2>
        <button onClick={onClose} className="absolute right-3 rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-slate-200" title="Đóng"><XIcon /></button>
      </div>

      <div ref={scrollRef} className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        {/* Ảnh, tên và các nút thao tác */}
        <div className="flex flex-col items-center gap-1.5 border-b-8 border-slate-100 px-4 pb-4 pt-5 text-center dark:border-[#1B1E22]">
          {peer ? (
            <Avatar id={peer.id} name={peer.name} src={peer.avatar} size={64} online={!!state.online[peer.id]} />
          ) : !channel.avatar && channel.type === 'COMMUNITY' ? (
            <GroupAvatar members={channel.members || []} meId={me.id} size={64} />
          ) : (
            <Avatar id={channel.id} name={channel.courseCode || channel.name} src={channel.avatar} size={64} />
          )}
          <p className="mt-1 line-clamp-2 text-[17px] font-semibold text-slate-900 dark:text-white">{channelTitle(channel, me)}</p>
          <p className="text-[13px] text-slate-500 dark:text-slate-400">{kind}</p>
          <div className="mt-3 flex flex-wrap justify-center gap-0.5">
            <ActionButton
              icon={muted ? <BellOffIcon className="h-5 w-5" /> : <BellIcon className="h-5 w-5" />}
              label={muted ? 'Bật thông báo' : 'Tắt thông báo'}
              onClick={async () => {
                try {
                  await setNotifyLevel(channel.id, muted ? 'DEFAULT' : 'NONE');
                } catch (e) {
                  toast.push({ kind: 'error', title: 'Không đổi được thông báo', body: (e as Error).message });
                }
              }}
            />
            <ActionButton icon={<PinIcon className="h-5 w-5" />} label="Tin đã ghim" onClick={() => goTo('pins')} />
            {!isDirect && channel.canManage && (
              <ActionButton icon={<UserPlusIcon className="h-5 w-5" />} label="Thêm thành viên" onClick={() => setManage(true)} />
            )}
            {!isDirect && channel.canManage && (
              <ActionButton icon={<ShieldIcon className="h-5 w-5" />} label="Quản lý nhóm" onClick={() => setManage(true)} />
            )}
          </div>
        </div>

        {!isDirect && (
          <Section id="members" title="Thành viên nhóm" open={open.members} onToggle={() => toggle('members')}>
            <p className="mb-2 flex items-center gap-2 px-1 text-sm text-slate-700 dark:text-slate-300">
              <UsersIcon className="h-4 w-4" /> {(channel.members || []).length} thành viên
            </p>
            <MembersTab channel={channel} />
          </Section>
        )}
        <Section id="pins" title={`Tin đã ghim${channel.pinnedCount ? ` (${channel.pinnedCount})` : ''}`} open={open.pins} onToggle={() => toggle('pins')}>
          <PinsTab channel={channel} />
        </Section>
        <Section id="files" title="Ảnh, file, link" open={open.files} onToggle={() => toggle('files')}>
          <FilesTab channel={channel} />
        </Section>
        {!isDirect && (
          <section className="py-1">
            <MembersTab channel={channel} part="danger" />
          </section>
        )}
      </div>
      {manage && <MembersModal channelId={channel.id} onClose={() => setManage(false)} />}
    </aside>
  );
}
