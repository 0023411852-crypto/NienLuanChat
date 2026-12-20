/** Đăng ký / đăng nhập / đăng xuất / ảnh đại diện người dùng */
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { io } from '../core/context';
import { prisma } from '../db/prisma';
import { normalizeEmail } from '../config';
import { revokeSessions } from '../services/sessions';
import { rateLimit, checkLoginRateLimit, clearFailedLogin, recordFailedLogin } from '../lib/rateLimit';
import { avatarUpload, checkAvatarMagicBytes } from '../lib/uploads';
import { AuthenticatedRequest, clearFileCookie, comparePassword, requireAuth, setFileCookie, signToken } from '../middleware/auth';

const router = Router();

// ==========================================
// 1. AUTH ROUTES
// ==========================================
router.post('/api/auth/login', rateLimit('login', 30, 60_000), async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;
  if (!email || typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Vui lòng nhập email và mật khẩu' });
  }

  // req.ip chỉ dùng X-Forwarded-For khi đã cấu hình TRUST_PROXY (không tin header tuỳ ý từ client)
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  const rateLimitKey = `${clientIp}:${email}`;

  if (!checkLoginRateLimit(rateLimitKey)) {
    return res.status(429).json({ error: 'Quá nhiều lần đăng nhập không thành công. Vui lòng thử lại sau 1 phút.' });
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !(await comparePassword(password, user.password))) {
    recordFailedLogin(rateLimitKey);
    return res.status(401).json({ error: 'Email hoặc mật khẩu không chính xác' });
  }
  if (user.locked) {
    return res.status(403).json({ error: 'Tài khoản đã bị khoá', code: 'LOCKED' });
  }

  clearFailedLogin(rateLimitKey);

  const token = signToken(user);
  setFileCookie(req, res, token);
  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      avatar: user.avatar,
      studentCode: user.studentCode,
      adminClass: user.adminClass,
      cohort: user.cohort,
    },
  });
});

router.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.id },
    select: { id: true, email: true, name: true, role: true, avatar: true, studentCode: true, adminClass: true, cohort: true, locked: true },
  });
  if (!user || user.locked) return res.status(401).json({ error: 'Tài khoản không hợp lệ hoặc đã bị khoá' });
  const bearer = req.headers.authorization;
  if (bearer?.startsWith('Bearer ')) setFileCookie(req, res, bearer.slice(7)); // phiên cũ chưa có cookie tải tệp
  res.json({ user });
});

// Đăng xuất phía máy này: client xoá token. Muốn thu hồi phiên ở MỌI thiết bị dùng /api/auth/logout-all.
router.post('/api/auth/logout', (_req, res) => {
  clearFileCookie(res);
  res.json({ ok: true });
});

router.post('/api/auth/logout-all', requireAuth, async (req: AuthenticatedRequest, res) => {
  await revokeSessions(req.user!.id, 'Bạn đã đăng xuất khỏi mọi thiết bị');
  clearFileCookie(res);
  res.json({ ok: true });
});

// Tài khoản chỉ được tạo hoặc nhập CSV qua API quản trị.
router.get('/api/auth/config', (_req, res) => {
  res.json({ allowRegister: false, emailDomain: null });
});

router.post('/api/auth/register', (_req, res) => {
  res.status(403).json({ error: 'Vui lòng liên hệ quản trị viên khoa để được cấp tài khoản.', code: 'REGISTRATION_DISABLED' });
});

router.post('/api/auth/avatar', requireAuth, avatarUpload.single('file'), async (req: AuthenticatedRequest, res) => {
  if (!req.file) return res.status(400).json({ error: 'Không tìm thấy tệp' });
  const ext = path.extname(req.file.originalname).toLowerCase();
  if (!checkAvatarMagicBytes(req.file.path, ext)) {
    try { fs.unlinkSync(req.file.path); } catch {}
    return res.status(400).json({ error: 'Tệp ảnh đại diện không hợp lệ hoặc lỗi chữ ký nhị phân' });
  }
  const avatarUrl = `/uploads/avatars/${req.file.filename}`;
  const updated = await prisma.user.update({
    where: { id: req.user!.id },
    data: { avatar: avatarUrl },
  });
  io.emit('user:avatar', { id: updated.id, avatar: updated.avatar });
  res.json({
    user: {
      id: updated.id,
      email: updated.email,
      name: updated.name,
      role: updated.role,
      avatar: updated.avatar,
      studentCode: updated.studentCode,
      adminClass: updated.adminClass,
      cohort: updated.cohort,
    },
  });
});

router.delete('/api/auth/avatar', requireAuth, async (req: AuthenticatedRequest, res) => {
  const updated = await prisma.user.update({
    where: { id: req.user!.id },
    data: { avatar: null },
  });
  io.emit('user:avatar', { id: updated.id, avatar: null });
  res.json({
    user: {
      id: updated.id,
      email: updated.email,
      name: updated.name,
      role: updated.role,
      avatar: null,
      studentCode: updated.studentCode,
      adminClass: updated.adminClass,
      cohort: updated.cohort,
    },
  });
});

export default router;
