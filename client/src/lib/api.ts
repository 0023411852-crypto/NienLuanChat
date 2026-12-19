const TOKEN_KEY = 'khoachat.token';
const USER_KEY = 'khoachat.user';

/**
 * Phiên đăng nhập theo từng tab:
 *  - sessionStorage: riêng của tab này -> làm mới (F5) vẫn giữ đúng tài khoản của tab, dù tab khác đăng nhập tài khoản khác.
 *  - localStorage: tài khoản đăng nhập gần nhất -> tab mới mở sẽ dùng tài khoản này.
 */
function sessionValue(key: string) {
  return {
    get: (): string | null => {
      const own = sessionStorage.getItem(key);
      if (own !== null) return own;
      const shared = localStorage.getItem(key);
      if (shared !== null) sessionStorage.setItem(key, shared); // tab mới: nhận tài khoản gần nhất làm của mình
      return shared;
    },
    set: (v: string) => {
      sessionStorage.setItem(key, v);
      localStorage.setItem(key, v);
    },
    clear: () => {
      const own = sessionStorage.getItem(key);
      sessionStorage.removeItem(key);
      // Chỉ xoá bản dùng chung nếu nó đúng là của tab này (không đăng xuất nhầm tài khoản của tab khác)
      if (own === null || localStorage.getItem(key) === own) localStorage.removeItem(key);
    },
  };
}

export const tokenStore = sessionValue(TOKEN_KEY);
const userBase = sessionValue(USER_KEY);
export const userStore = {
  ...userBase,
  // Chỉ cập nhật bản dùng chung khi tài khoản dùng chung đúng là tài khoản của tab này
  set: (v: string) => {
    sessionStorage.setItem(USER_KEY, v);
    if (localStorage.getItem(TOKEN_KEY) === sessionStorage.getItem(TOKEN_KEY)) localStorage.setItem(USER_KEY, v);
  },
};

/** Cookie tải ảnh/tệp dùng chung cho cả trình duyệt: ghi nhớ tab (token) nào đang giữ nó. */
const FILE_COOKIE_OWNER = 'khoachat.fileCookieOwner';
export const fileCookieOwner = {
  get: () => localStorage.getItem(FILE_COOKIE_OWNER),
  set: (t: string) => localStorage.setItem(FILE_COOKIE_OWNER, t),
};

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  const token = tokenStore.get();
  if (token) headers.authorization = `Bearer ${token}`;
  let body = init.body;
  if (init.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(init.json);
  }
  let res: Response;
  try {
    res = await fetch(path, { credentials: 'same-origin', ...init, headers, body });
  } catch {
    throw new ApiError(0, 'Không kết nối được máy chủ', 'NETWORK');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Vite proxy trả 500/502 khi server tắt -> coi như mất mạng
    if ((res.status === 502 || res.status === 504 || res.status === 500) && !data.code) {
      throw new ApiError(0, 'Không kết nối được máy chủ', 'NETWORK');
    }
    if (res.status === 401 && data.code === 'SESSION_REPLACED') window.dispatchEvent(new CustomEvent('khoachat:session-replaced'));
    throw new ApiError(res.status, data.error ?? 'Có lỗi xảy ra', data.code);
  }
  return data as T;
}

/** Tải tệp lên kèm tiến độ (XMLHttpRequest vì fetch chưa hỗ trợ upload progress). */
export function uploadFile<T>(
  path: string,
  file: Blob,
  filename: string,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal,
  clientId?: string,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    const token = tokenStore.get();
    if (token) xhr.setRequestHeader('authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let data: { error?: string; code?: string } = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
      else if (xhr.status >= 500 && !data.code) reject(new ApiError(0, 'Không kết nối được máy chủ', 'NETWORK'));
      else reject(new ApiError(xhr.status, data.error ?? 'Tải tệp thất bại', data.code));
    };
    xhr.onerror = () => reject(new ApiError(0, 'Không kết nối được máy chủ', 'NETWORK'));
    xhr.onabort = () => reject(new ApiError(0, 'Đã huỷ', 'ABORTED'));
    signal?.addEventListener('abort', () => xhr.abort());
    const fd = new FormData();
    fd.append('file', file, filename);
    if (clientId) fd.append('clientId', clientId);
    xhr.send(fd);
  });
}

// Chỉ dùng đường dẫn cũ nếu máy chủ chưa triển khai API danh bạ mới.
export async function fetchContacts<T>(): Promise<{ contacts: T[] }> {
  try {
    return await api<{ contacts: T[] }>('/api/contacts');
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 404) throw err;
    const legacy = await api<{ friends: T[] }>('/api/friends');
    return { contacts: legacy.friends };
  }
}
