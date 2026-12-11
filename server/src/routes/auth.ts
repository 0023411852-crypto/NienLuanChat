/** Đăng ký / đăng nhập / đăng xuất / ảnh đại diện người dùng */
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { io } from '../core/context';
import { prisma } from '../db/prisma';
import { ALLOW_PUBLIC_REGISTER, REGISTER_EMAIL_DOMAIN, isValidEmail, normalizeEmail } from '../config';
import { revokeSessions } from '../services/sessions';
import { rateLimit, checkLoginRateLimit, clearFailedLogin, recordFailedLogin } from '../lib/rateLimit';
import { avatarUpload, checkAvatarMagicBytes } from '../lib/uploads';
import { AuthenticatedRequest, clearFileCookie, comparePassword, hashPassword, requireAuth, setFileCookie, signToken } from '../middleware/auth';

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

  // Một tài khoản chỉ có một phiên: tăng tokenVersion làm mọi token/cookie cũ hết hiệu lực,
  // rồi đá các kết nối realtime ĐANG có (chốt danh sách trước, để kết nối của phiên mới không bị ngắt nhầm)
  const stale = await io.in(`user:${user.id}`).fetchSockets();
  const fresh = await prisma.user.update({ where: { id: user.id }, data: { tokenVersion: { increment: 1 } } });
  for (const sk of stale) sk.emit('session:replaced');
  if (stale.length) setTimeout(() => stale.forEach((sk) => sk.disconnect(true)), 300);

  const token = signToken(fresh);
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
    },
  });
});

router.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.id },
    select: { id: true, email: true, name: true, role: true, avatar: true, studentCode: true, locked: true },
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

router.get('/api/auth/config', (_req, res) => {
  res.json({ allowRegister: ALLOW_PUBLIC_REGISTER, emailDomain: REGISTER_EMAIL_DOMAIN || null });
});

router.post('/api/auth/register', rateLimit('register', 5, 10 * 60_000), async (req, res) => {
  if (!ALLOW_PUBLIC_REGISTER) {
    return res.status(403).json({ error: 'Đăng ký công khai đang tắt. Vui lòng liên hệ quản trị viên Khoa để được cấp tài khoản.', code: 'REGISTRATION_DISABLED' });
  }
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const studentCode = typeof req.body?.studentCode === 'string' ? req.body.studentCode.trim().slice(0, 32) : '';
  if (!email || !password || !name) return res.status(400).json({ error: 'Vui lòng điền đầy đủ thông tin', code: 'BAD_REQUEST' });
  if (!isValidEmail(email)) return res.status(400).json({ error: 'Email không hợp lệ', code: 'BAD_REQUEST' });
  if (REGISTER_EMAIL_DOMAIN && !email.endsWith('@' + REGISTER_EMAIL_DOMAIN)) {
    return res.status(400).json({ error: `Chỉ chấp nhận email @${REGISTER_EMAIL_DOMAIN}`, code: 'BAD_REQUEST' });
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: 'Mật khẩu phải từ 8 đến 128 ký tự', code: 'BAD_REQUEST' });
  }
  if (name.length > 100) return res.status(400).json({ error: 'Tên tối đa 100 ký tự', code: 'BAD_REQUEST' });

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return res.status(400).json({ error: 'Email này đã được sử dụng', code: 'BAD_REQUEST' });

  // Vai trò luôn do server quyết định (STUDENT); chỉ tự vào kênh THÔNG BÁO chung, không tự vào nhóm cộng đồng
  const user = await prisma.user.create({
    data: { email, password: await hashPassword(password), name, studentCode: studentCode || null, role: 'STUDENT' },
  });
  const announcements = await prisma.channel.findMany({ where: { type: 'ANNOUNCEMENT', archived: false }, select: { id: true } });
  if (announcements.length) {
    await prisma.channelMember.createMany({
      data: announcements.map((ch) => ({ channelId: ch.id, userId: user.id, role: 'MEMBER' as const })),
      skipDuplicates: true,
    });
  }

  const token = signToken(user);
  setFileCookie(req, res, token);
  res.json({
    token,
    user: { id: user.id, email: user.email, name: user.name, role: user.role, avatar: user.avatar, studentCode: user.studentCode },
  });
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
    },
  });
});

export default router;
