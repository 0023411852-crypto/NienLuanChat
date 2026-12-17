import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../../lib/api';
import type { User } from '../../types';

const DEMO = [
  { label: 'Sinh viên', email: 'sv01@khoachat.edu.vn', password: 'SinhVien@123' },
  { label: 'Giảng viên', email: 'gv.an@khoachat.edu.vn', password: 'GiangVien@123' },
  { label: 'Quản trị', email: 'admin@khoachat.edu.vn', password: 'Admin@123' },
];

export default function LoginPage({ onLogin }: { onLogin: (token: string, user: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [studentCode, setStudentCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Đăng ký công khai do server cấu hình (mặc định tắt)
  const [allowRegister, setAllowRegister] = useState(false);
  useEffect(() => {
    api<{ allowRegister: boolean }>('/api/auth/config').then((c) => setAllowRegister(!!c.allowRegister)).catch(() => setAllowRegister(false));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api<{ token: string; user: User }>('/api/auth/login', { method: 'POST', json: { email, password } })
          : await api<{ token: string; user: User }>('/api/auth/register', {
              method: 'POST',
              json: { email, password, name, studentCode: studentCode || undefined },
            });
      onLogin(res.token, res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Có lỗi xảy ra');
    } finally {
      setLoading(false);
    }
  }

  const input =
    'h-12 w-full rounded-[10px] border border-slate-300 bg-white px-3.5 text-[15px] text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-sky-600 focus:ring-4 focus:ring-sky-100 dark:border-slate-600 dark:bg-slate-900 dark:text-white dark:focus:border-sky-400 dark:focus:ring-sky-950';
  const label = 'mb-1.5 block text-sm font-semibold text-slate-800 dark:text-slate-200';

  return (
    <div className="grid min-h-full md:grid-cols-[1.1fr_0.9fr]">
      {/* Nửa trái: ảnh trường phủ xanh nước biển, chữ lớn */}
      <section
        className="relative flex flex-col justify-between gap-10 overflow-hidden bg-board px-6 py-8 text-board-chalk sm:px-10 md:px-16 md:py-14"
      >
        {/* Ảnh trường: làm nét nhẹ (ảnh gốc độ phân giải thấp) rồi phủ lớp xanh nước biển để chữ dễ đọc */}
        <svg width="0" height="0" className="absolute" aria-hidden="true">
          <filter id="kc-sharpen">
            <feConvolveMatrix order="3" kernelMatrix="0 -0.6 0 -0.6 3.4 -0.6 0 -0.6 0" preserveAlpha="true" />
          </filter>
        </svg>
        <img
          src="/campus-dthu-2.jpg"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
          style={{ objectPosition: '42% 50%', filter: 'saturate(1.08)' }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ background: 'linear-gradient(100deg, rgba(10,52,92,.86) 0%, rgba(15,76,129,.62) 45%, rgba(15,76,129,.15) 100%)' }}
        />
        <div className="relative flex items-center gap-3.5">
          <img src="/logo-dthu.png" alt="Logo Trường Đại học Đồng Tháp" className="h-14 w-14 rounded-full bg-white p-[3px]" />
          <div>
            <p className="text-[17px] font-bold">KhoaChat</p>
            <p className="text-[13px] text-board-dim">Khoa Công nghệ &amp; Kỹ thuật, Trường Đại học Đồng Tháp</p>
          </div>
        </div>
        <h2
          className="relative max-w-[16ch] text-[36px] font-extrabold leading-[1.06] tracking-[-0.025em] sm:text-5xl lg:text-[64px]"
          style={{ textShadow: '0 2px 18px rgba(6,30,56,.55)', textWrap: 'balance' } as React.CSSProperties}
        >
          <span className="block">Ứng dụng nhắn tin nội bộ</span>
          <span className="block text-[#CFE2F6]">cho lớp học và khoa.</span>
        </h2>
        <div className="relative hidden max-w-xl gap-10 text-sm md:flex" style={{ textShadow: '0 1px 8px rgba(6,30,56,.7)' }}>
          <p className="flex-1"><strong className="mb-0.5 block font-semibold">Đúng người, đúng lớp</strong>Mỗi lớp học phần có kênh riêng, chỉ sinh viên trong lớp mới đọc được.</p>
          <p className="flex-1"><strong className="mb-0.5 block font-semibold">Không lỡ thông báo</strong>Mất mạng vẫn soạn được, tin tự gửi khi có mạng trở lại.</p>
        </div>
      </section>

      {/* Nửa phải: tờ giấy trắng với form */}
      <section className="flex items-center justify-center bg-white px-6 py-12 dark:bg-[#1C1F26]">
        <div className="w-full max-w-[360px]">
          <h1 className="text-[28px] font-bold tracking-[-0.015em] text-slate-900 dark:text-white">{mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}</h1>
          <p className="mb-8 mt-1.5 text-slate-500 dark:text-slate-400">
            {mode === 'login' ? 'Dùng email trường cấp cho bạn.' : 'Tài khoản mới mặc định là sinh viên.'}
          </p>

          <form onSubmit={submit} className="space-y-[18px]">
            {mode === 'register' && (
              <>
                <div>
                  <label className={label} htmlFor="reg-name">Họ và tên</label>
                  <input id="reg-name" className={input} value={name} onChange={(e) => setName(e.target.value)} required placeholder="Nguyễn Văn A" />
                </div>
                <div>
                  <label className={label} htmlFor="reg-code">Mã số sinh viên</label>
                  <input id="reg-code" className={input} value={studentCode} onChange={(e) => setStudentCode(e.target.value)} placeholder="0023411852" />
                </div>
              </>
            )}
            <div>
              <label className={label} htmlFor="login-email">Email</label>
              <input id="login-email" className={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="mssv@khoachat.edu.vn" autoComplete="username" />
            </div>
            <div>
              <label className={label} htmlFor="login-pw">Mật khẩu</label>
              <input id="login-pw" className={input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
            </div>
            {error && <div className="rounded-[10px] border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">{error}</div>}
            <button
              type="submit"
              disabled={loading}
              className="h-12 w-full rounded-[10px] bg-sky-600 text-base font-semibold text-white transition hover:bg-sky-700 disabled:opacity-60 dark:bg-sky-400 dark:text-[#16112A] dark:hover:bg-sky-300"
            >
              {loading ? 'Đang đăng nhập...' : mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}
            </button>
          </form>

          <div className="mt-7 border-t border-slate-200 pt-5 text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
            {!allowRegister && mode === 'login' ? (
              <p>Chưa có tài khoản? Liên hệ văn phòng khoa để được cấp. Mỗi tài khoản chỉ đăng nhập ở một nơi tại một thời điểm.</p>
            ) : (
              <p>
                {mode === 'login' ? 'Chưa có tài khoản? ' : 'Đã có tài khoản? '}
                <button className="font-semibold text-sky-600 hover:underline dark:text-sky-400" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null); }}>
                  {mode === 'login' ? 'Tạo tài khoản' : 'Đăng nhập'}
                </button>
              </p>
            )}

            {mode === 'login' && (
              <div className="mt-5">
                <p className="mb-2 font-medium text-slate-600 dark:text-slate-300">Điền nhanh tài khoản thử</p>
                <div className="flex flex-wrap gap-2">
                  {DEMO.map((d) => (
                    <button
                      key={d.email}
                      type="button"
                      onClick={() => { setEmail(d.email); setPassword(d.password); }}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-[13px] text-slate-700 transition hover:border-sky-400 hover:bg-sky-50 hover:text-sky-700 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-sky-950/50 dark:hover:text-sky-300"
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
