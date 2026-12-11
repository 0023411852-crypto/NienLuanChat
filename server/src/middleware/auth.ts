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
  /** Mã phiên đăng nhập (so với User.sessionId để biết phiên còn hiệu lực) */
  sid?: string;
}

export function signToken(user: { id: string; email: string; role: string; name: string }, sid?: string): string {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role, name: user.name, sid },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
}

export function verifyToken(token: string): AuthUser | null {
  try {
    return jwt.verify(token, JWT_SECRET) as AuthUser;
  } catch {
    return null;
  }
}

/** Token cũ (chưa có sid) chỉ hợp lệ khi tài khoản chưa từng đăng nhập theo cơ chế một phiên */
export function isSessionCurrent(currentSid: string | null | undefined, tokenSid: string | undefined): boolean {
  if (!currentSid) return true;
  return currentSid === tokenSid;
}

export const TOKEN_COOKIE = 'khoachat_token';
const COOKIE_MAX_AGE_MS = 30 * 24 * 3600 * 1000;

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

/** Ghi cookie đăng nhập (HttpOnly, SameSite=Lax) để ảnh / tệp đính kèm tải được khi trình duyệt không gửi Authorization */
export function setAuthCookie(res: Response, token: string) {
  res.cookie(TOKEN_COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: COOKIE_MAX_AGE_MS, secure: process.env.NODE_ENV === 'production' });
}
export function clearAuthCookie(res: Response) {
  res.clearCookie(TOKEN_COOKIE, { path: '/' });
}

export function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, 10);
}

export function comparePassword(plain: string, hashed: string): boolean {
  return bcrypt.compareSync(plain, hashed);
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
  // Thẻ <img>/<a download> của trình duyệt không gửi được header Authorization -> với GET cho phép dùng cookie đăng nhập
  const cookieToken = req.method === 'GET' || req.method === 'HEAD' ? readCookie(req.headers.cookie, TOKEN_COOKIE) : undefined;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : cookieToken;

  if (!token) {
    return res.status(401).json({ error: 'Chưa đăng nhập', code: 'UNAUTHORIZED' });
  }

  const payload = verifyToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Token không hợp lệ hoặc đã hết hạn', code: 'UNAUTHORIZED' });
  }

  const user = await prisma.user.findUnique({ where: { id: payload.id } });
  if (!user) {
    return res.status(401).json({ error: 'Người dùng không tồn tại', code: 'UNAUTHORIZED' });
  }
  if (user.locked) {
    return res.status(403).json({ error: 'Tài khoản đã bị khoá', code: 'LOCKED' });
  }
  if (!isSessionCurrent(user.sessionId, payload.sid)) {
    return res.status(401).json({ error: 'Tài khoản đã được đăng nhập ở nơi khác', code: 'SESSION_REPLACED' });
  }

  req.user = { id: user.id, email: user.email, role: user.role as any, name: user.name };
  next();
}
