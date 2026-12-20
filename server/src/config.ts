/** Cấu hình chung: cổng chạy và thư mục lưu tệp tải lên */
import path from 'path';
import fs from 'fs';

export const PORT = process.env.PORT || 4001;

/** Chuẩn hoá email: bỏ khoảng trắng, chữ thường. */
export const normalizeEmail = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
export const isValidEmail = (e: string) => e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
export const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');
export const AVATAR_DIR = path.resolve(UPLOAD_DIR, 'avatars');
export const ATTACHMENT_DIR = path.resolve(UPLOAD_DIR, 'attachments');
for (const dir of [UPLOAD_DIR, AVATAR_DIR, ATTACHMENT_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}
