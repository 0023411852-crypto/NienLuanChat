import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import { prisma } from '../db/prisma';

dotenv.config();

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be configured and at least 32 characters');
}

export interface AuthUser {
  id: string;
  email: string;
  role: 'STUDENT' | 'LECTURER' | 'ADMIN';
  name: string;
  avatar?: string | null;
}

/** Nội dung JWT: chỉ dùng id + tv để xác định phiên; role/khoá luôn đọc lại từ CSDL. */
export interface TokenPayload extends AuthUser {
  tv?: number;
  exp?: number;
}

export function signToken(user: { id: string; email: string; role: string; name: string; tokenVersion?: number }): string {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role, name: user.name, tv: user.tokenVersion ?? 0 },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const p = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as TokenPayload;
    return typeof p?.id === 'string' ? p : null;
  } catch {
    return null;
  }
}

/**
 * Xác thực token đầy đủ (dùng chung REST + Socket): chữ ký, hạn dùng, người dùng còn tồn tại,
 * chưa bị khoá và tokenVersion khớp (chưa bị thu hồi). Trả về thông tin MỚI NHẤT từ CSDL.
 */
export type AuthResult = { ok: boolean; user?: AuthUser; exp?: number; status?: 401 | 403; code?: 'UNAUTHORIZED' | 'LOCKED' | 'SESSION_REPLACED'; error?: string };
export async function authenticateToken(token: unknown): Promise<AuthResult> {
  if (typeof token !== 'string' || !token || token.length > 4096) return { ok: false, status: 401, code: 'UNAUTHORIZED', error: 'Chưa đăng nhập' };
  const payload = verifyToken(token);
  if (!payload) return { ok: false, status: 401, code: 'UNAUTHORIZED', error: 'Token không hợp lệ hoặc đã hết hạn' };
  const user = await prisma.user.findUnique({
    where: { id: payload.id },
    select: { id: true, email: true, role: true, name: true, avatar: true, locked: true, tokenVersion: true },
  });
  if (!user) return { ok: false, status: 401, code: 'UNAUTHORIZED', error: 'Người dùng không tồn tại' };
  if (user.locked) return { ok: false, status: 403, code: 'LOCKED', error: 'Tài khoản đã bị khoá' };
  if ((payload.tv ?? 0) !== user.tokenVersion) return { ok: false, status: 401, code: 'SESSION_REPLACED', error: 'Phiên đăng nhập đã bị thu hồi hoặc tài khoản đăng nhập ở nơi khác, vui lòng đăng nhập lại' };
  return { ok: true, user: { id: user.id, email: user.email, role: user.role as AuthUser['role'], name: user.name, avatar: user.avatar }, exp: payload.exp };
}

/** bcrypt bản async: không chặn event loop (đăng nhập / nhập CSV không làm treo realtime của người khác). */
export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export function comparePassword(plain: string, hashed: string): Promise<boolean> {
  return bcrypt.compare(plain, hashed);
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export type AuthenticatedRequest = Request;

export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  let token: string | undefined = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
  // Thẻ <img>, link tải tệp, xem PDF không gửi được header Authorization -> chỉ riêng GET /api/files/* được dùng cookie.
  // Không dùng cookie cho các request ghi dữ liệu nên không mở thêm rủi ro CSRF.
  if (!token && req.method === 'GET' && req.path.startsWith('/api/files/')) token = readCookie(req.headers.cookie, FILE_COOKIE);

  if (!token) {
    return res.status(401).json({ error: 'Chưa đăng nhập', code: 'UNAUTHORIZED' });
  }

  const auth = await authenticateToken(token);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error, code: auth.code });
  req.user = auth.user!;
  next();
}

const FILE_COOKIE = 'kc_file';

function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return undefined; }
    }
  }
  return undefined;
}

/** Cấp cookie httpOnly (phạm vi /api/files) để trình duyệt tự gửi khi tải ảnh / tệp đính kèm. */
export function setFileCookie(req: Request, res: Response, token: string) {
  res.cookie(FILE_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/api/files', maxAge: 30 * 24 * 3600 * 1000 });
}

export function clearFileCookie(res: Response) {
  res.clearCookie(FILE_COOKIE, { path: '/api/files' });
}
