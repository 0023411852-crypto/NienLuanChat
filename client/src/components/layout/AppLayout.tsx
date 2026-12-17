import { useCallback, useEffect, useMemo, useState } from 'react';
import { useChat } from '../../state/ChatContext';
import Sidebar from './Sidebar';
import ChannelView from '../chat/ChannelView';
import SearchModal from '../search/SearchModal';
import type { PanelTab } from './RightPanel';
import AdminPage from '../admin/AdminPage';
import NavRail, { type MainNavTab } from './NavRail';
import ContactsView from '../contacts/ContactsView';
import EditAvatarModal from '../profile/EditAvatarModal';
import { api } from '../../lib/api';
import { useToast } from '../../state/toast';

function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

export default function AppLayout({ onLogout }: { onLogout: () => void }) {
  const { state, me, selectChannel, openDirect } = useChat();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<MainNavTab>('chats');
  const [panel, setPanel] = useState<PanelTab | null>(() => window.innerWidth < 1024 ? null : (localStorage.getItem('khoachat.panel') as PanelTab | null) || 'members');
  const [search, setSearch] = useState<{ channelId?: string } | null>(null);
  const [showChinhSuaAnhDaiDien, setShowChinhSuaAnhDaiDien] = useState(false);
  const hash = useHash();
  const joinToken = hash.match(/^#\/join\/([A-Za-z0-9_-]{40,50})$/)?.[1] ?? null;
  const adminRoute = hash.startsWith('#/admin') && me.role === 'ADMIN' ? hash.slice('#/admin'.length).replace(/^\//, '') : null;

  useEffect(() => {
    if (hash.startsWith('#/admin') && me.role !== 'ADMIN') location.hash = '#/';
  }, [hash, me.role]);

  // Quản trị viên vừa đăng nhập / mở ứng dụng (chưa có đường dẫn) -> vào thẳng Trang quản trị
  useEffect(() => {
    if (me.role === 'ADMIN' && !location.hash) location.hash = '#/admin';
  }, [me.role]);

  useEffect(() => {
    if (!joinToken || !state.ready) return;
    let active = true;
    api<{ channel: { id: string } }>(`/api/channels/join/${joinToken}`, { method: 'POST', json: {} })
      .then(({ channel }) => {
        if (!active) return;
        location.hash = '#/';
        selectChannel(channel.id);
        setActiveTab('chats');
        toast.push({ kind: 'success', title: 'Đã tham gia nhóm' });
      })
      .catch((e) => {
        if (active) toast.push({ kind: 'error', title: (e as Error).message || 'Không thể tham gia nhóm' });
      });
    return () => { active = false; };
  }, [joinToken, state.ready, selectChannel, toast]);

  const totalUnread = useMemo(
    () => Object.values(state.channels).reduce((acc, c) => acc + (c.unreadCount || 0), 0),
    [state.channels],
  );

  const onPanel = useCallback((t: PanelTab | null) => {
    setPanel(t);
    localStorage.setItem('khoachat.panel', t ?? '');
  }, []);

  useEffect(() => {
    const open = (e: Event) => onPanel(((e as CustomEvent).detail as PanelTab) || 'members');
    window.addEventListener('khoachat:open-panel', open);
    return () => window.removeEventListener('khoachat:open-panel', open);
  }, [onPanel]);

  // Tự chọn kênh gần nhất khi mở app
  useEffect(() => {
    if (!state.ready || (state.activeId && state.channels[state.activeId])) return;
    if (window.innerWidth < 768) return; // điện thoại: hiện danh sách kênh trước
    const last = localStorage.getItem('khoachat.lastChannel');
    const list = Object.values(state.channels);
    const pick = (last && state.channels[last]) || list.find((c) => c.type === 'CLASS') || list[0];
    if (pick) selectChannel(pick.id);
  }, [state.ready, state.channels, state.activeId, selectChannel]);

  // Ctrl/Cmd + K: tìm kiếm toàn cục
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearch((s) => (s ? null : {}));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Nhảy tới tin nhắn (từ tìm kiếm / thông báo) khi đang ở trang quản trị -> về khung chat
  const jumpNonce = state.jump?.nonce;
  useEffect(() => {
    if (jumpNonce) {
      if (location.hash.startsWith('#/admin')) location.hash = '#/';
      setActiveTab('chats');
    }
  }, [jumpNonce]);

  const active = state.activeId ? state.channels[state.activeId] : null;
  const closeSearch = useCallback(() => setSearch(null), []);

  const handleOpenDirect = useCallback(async (userId: string) => {
    await openDirect(userId);
    setActiveTab('chats');
  }, [openDirect]);

  const handleOpenChannel = useCallback((channelId: string) => {
    selectChannel(channelId);
    setActiveTab('chats');
  }, [selectChannel]);

  // Khi ở route admin, hiển thị toàn màn hình không có NavRail/Sidebar
  if (adminRoute !== null) {
    return (
      <div className="flex h-full w-full bg-white dark:bg-[#18191a]">
        <AdminPage route={adminRoute} onLogout={onLogout} />
      </div>
    );
  }

  return (
    <div className="flex h-full w-full overflow-hidden bg-slate-100 dark:bg-[#18191a]">
      {/* Zalo-style Navigation Rail (Desktop Web App) */}
      <div className={`${activeTab === 'chats' && active ? 'hidden md:flex' : 'flex'} h-full shrink-0`}>
      <NavRail
        activeTab={activeTab}
        onTabChange={(tab) => setActiveTab(tab)}
        unreadTotal={totalUnread}
        me={me}
        onOpenProfile={() => setShowChinhSuaAnhDaiDien(true)}
        onOpenAdmin={() => (location.hash = '#/admin')}
        onLogout={onLogout}
      />
      </div>

      {/* Main App Container */}
      {activeTab === 'chats' ? (
        <div className="flex min-w-0 flex-1 h-full overflow-hidden">
          {/* Chat Sidebar (Channel list) */}
          <div className={`${active ? 'hidden md:flex' : 'flex'} h-full w-full min-w-0 md:w-auto md:shrink-0`}>
            <Sidebar onSearch={() => setSearch({})} adminActive={adminRoute !== null} />
          </div>

          {/* Chat Window */}
          <main className={`${active ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col overflow-hidden bg-white dark:bg-[#18191a]`}>
            {state.connection === 'offline' && (
              <div className="flex items-center justify-center gap-2 bg-amber-50 dark:bg-amber-950/60 px-4 py-2 text-sm text-amber-800 dark:text-amber-200 border-b border-amber-200 dark:border-amber-900/60">
                <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" />
                Mất kết nối mạng — tin nhắn bạn soạn sẽ được lưu lại và tự gửi khi có mạng trở lại.
              </div>
            )}
            {active ? (
              <ChannelView key={active.id} channel={active} panel={panel} onPanel={onPanel} onSearch={(channelId) => setSearch({ channelId })} />
            ) : (
              <div className="flex flex-1 items-center justify-center text-slate-400 dark:text-slate-500">
                {state.ready ? 'Chọn một kênh để bắt đầu trò chuyện' : 'Đang tải...'}
              </div>
            )}
          </main>
        </div>
      ) : (
        /* Contacts / Friends Tab */
        <main className="flex min-w-0 flex-1 h-full overflow-hidden bg-white dark:bg-[#18191a]">
          <ContactsView onOpenDirect={handleOpenDirect} onOpenChannel={handleOpenChannel} />
        </main>
      )}

      {search && <SearchModal initialChannelId={search.channelId} onClose={closeSearch} />}
      {showChinhSuaAnhDaiDien && (
        <EditAvatarModal
          me={me}
          onClose={() => setShowChinhSuaAnhDaiDien(false)}
          onUpdated={(user) => window.dispatchEvent(new CustomEvent('khoachat:user-updated', { detail: user }))}
        />
      )}
    </div>
  );
}
