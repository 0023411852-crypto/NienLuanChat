import { useCallback, useEffect, useState } from 'react';
import { outbox } from '../lib/outbox';
import { api, ApiError, fileCookieOwner, tokenStore, userStore } from '../lib/api';
import { disablePush, registerSW } from '../lib/notify';
import type { User } from '../types';
import LoginPage from '../components/auth/LoginPage';
import AppLayout from '../components/layout/AppLayout';
import ToastContainer from '../components/layout/ToastContainer';
import { ChatProvider } from '../state/ChatContext';
import { ToastProvider } from '../state/toast';


export default function App() {
  const [me, setMe] = useState<User | null>(() => {
    const token = tokenStore.get();
    const raw = userStore.get();
    return raw && token ? (JSON.parse(raw) as User) : null;
  });

  /** Phiên hết hạn / bị khoá: chỉ xoá dữ liệu cục bộ */
  const clearSession = useCallback(() => {
    // Xoá thông tin người dùng trước token để so khớp đúng bản dùng chung của tab này
    userStore.clear();
    tokenStore.clear();
    setMe(null);
  }, []);

  /** Người dùng bấm đăng xuất: huỷ đăng ký push trên trình duyệt này + xoá cookie */
  const logout = useCallback(async () => {
    // Còn tin chưa gửi: cảnh báo. Tin vẫn giữ trong IndexedDB của tài khoản này (không bị gửi dưới tài khoản khác)
    const pending = me ? (await outbox.list(me.id).catch(() => [])).length : 0;
    if (pending && !window.confirm(`Còn ${pending} tin chưa gửi được. Tin vẫn được giữ trên máy này và sẽ tự gửi khi bạn đăng nhập lại. Vẫn đăng xuất?`)) return;
    await disablePush();
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    clearSession();
    if (location.hash) history.replaceState(null, '', location.pathname);
  }, [clearSession, me]);

  useEffect(() => {
    registerSW().then(async reg => {
      if (!reg) return;
      const ready = await navigator.serviceWorker.ready;
      const urls = performance.getEntriesByType('resource').map(entry => entry.name);
      ready.active?.postMessage({type:'CACHE_SHELL',urls});
    }).catch(() => {});
  }, []);

  // Tài khoản đăng nhập ở nơi khác (API trả SESSION_REPLACED) -> về màn hình đăng nhập
  useEffect(() => {
    window.addEventListener('khoachat:session-replaced', clearSession);
    return () => window.removeEventListener('khoachat:session-replaced', clearSession);
  }, [clearSession]);

  useEffect(() => {
    const onUserUpdated = (event: Event) => {
      const user = (event as CustomEvent<User>).detail;
      if (!user || user.id !== me?.id) return;
      userStore.set(JSON.stringify(user));
      setMe(user);
    };
    window.addEventListener('khoachat:user-updated', onUserUpdated);
    return () => window.removeEventListener('khoachat:user-updated', onUserUpdated);
  }, [me?.id]);

  // Mở nhiều tab với tài khoản khác nhau: khi quay lại tab này thì đổi cookie tải ảnh/tệp về đúng tài khoản của tab
  useEffect(() => {
    if (!me) return;
    const sync = () => {
      const token = tokenStore.get();
      if (document.visibilityState !== 'visible' || !token || fileCookieOwner.get() === token) return;
      api('/api/auth/me').then(() => fileCookieOwner.set(token)).catch(() => {});
    };
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [me]);

  // Kiểm tra lại phiên đăng nhập (nếu mất mạng thì vẫn dùng thông tin đã lưu -> xem được tin cũ & soạn tin offline)
  useEffect(() => {
    const token = tokenStore.get();
    if (!token) return;
    api<{ user: User }>('/api/auth/me')
      .then(({ user }) => {
        fileCookieOwner.set(token); // /api/auth/me vừa cấp cookie tải tệp cho tài khoản của tab này
        userStore.set(JSON.stringify(user));
        setMe(user);
      })
      .catch((e) => {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) clearSession();
      });
  }, [clearSession]);

  const onLogin = (token: string, user: User) => {
    tokenStore.set(token);
    fileCookieOwner.set(token);
    userStore.set(JSON.stringify(user));
    setMe(user);
  };

  return (
    <ToastProvider>
      {me ? (
        <ChatProvider key={me.id} me={me} onUnauthorized={clearSession}>
          <AppLayout onLogout={logout} />
        </ChatProvider>
      ) : (
        <LoginPage onLogin={onLogin} />
      )}
      <ToastContainer />
    </ToastProvider>
  );
}

// Bọc an toàn chống lỗi sập trang (Trắng màn hình)
import { Component, type ErrorInfo, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean; error: Error | null }> {
  state = { hasError: false, error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Lỗi giao diện:', error, errorInfo);
  }

  handleReset = () => {
    localStorage.clear();
    sessionStorage.clear();
    location.href = '/';
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-full items-center justify-center bg-slate-50 p-6 text-center">
          <div className="max-w-md rounded-2xl bg-white p-8 shadow-xl">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-rose-100 text-rose-600">
              ⚠️
            </div>
            <h2 className="text-xl font-bold text-slate-800">Đã xảy ra sự cố hiển thị</h2>
            <p className="mt-2 text-sm text-slate-500">
              Bộ nhớ tạm (cache) của phiên đăng nhập trước có thể bị lỗi. Nhấn nút bên dưới để khôi phục lại trang.
            </p>
            {this.state.error && (
              <pre className="mt-4 max-h-48 overflow-auto rounded-xl bg-rose-50 p-3 text-left text-xs font-mono text-rose-700 border border-rose-200">
                <strong>{this.state.error.message}</strong>
                {'\n\n'}
                {this.state.error.stack}
              </pre>
            )}
            <button
              onClick={this.handleReset}
              className="mt-6 w-full rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-200 transition hover:bg-indigo-700"
            >
              Xóa bộ nhớ tạm &amp; Về trang Đăng nhập
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
