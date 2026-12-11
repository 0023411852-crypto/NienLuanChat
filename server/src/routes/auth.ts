/** Đăng ký / đăng nhập / đăng xuất / ảnh đại diện người dùng */
import { Router } from 'express';
import { randomUUID } from 'crypto';
import path from 'path';
import fs from 'fs';
import { io } from '../core/context';
import { prisma } from '../db/prisma';
import { checkLoginRateLimit, clearFailedLogin, recordFailedLogin } from '../lib/rateLimit';
import { avatarUpload, checkAvatarMagicBytes } from '../lib/uploads';
import { AuthenticatedRequest, comparePassword, hashPassword, requireAuth, setAuthCookie, clearAuthCookie, signToken } from '../middleware/auth';

const router = Router();

// ==========================================
// 1. AUTH ROUTES
// ==========================================
router.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Vui lòng nhập email và mật khẩu' });
  }

  const clientIp = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || 'unknown';
  const rateLimitKey = `${clientIp}:${email}`;

  if (!checkLoginRateLimit(rateLimitKey)) {
    return res.status(429).json({ error: 'Quá nhiều lần đăng nhập không thành công. Vui lòng thử lại sau 1 phút.' });
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !comparePassword(password, user.password)) {
    recordFailedLogin(rateLimitKey);
    return res.status(401).json({ error: 'Email hoặc mật khẩu không chính xác' });
  }
  if (user.locked) {
    return res.status(403).json({ error: 'Tài khoản đã bị khoá', code: 'LOCKED' });
  }

  clearFailedLogin(rateLimitKey);

  // Một tài khoản chỉ có một phiên: đổi mã phiên rồi báo + ngắt các kết nối realtime của phiên cũ
  const sid = randomUUID();
  await prisma.user.update({ where: { id: user.id }, data: { sessionId: sid } });
  if (user.sessionId) {
    // Chỉ đá các kết nối ĐANG có lúc này; kết nối của phiên mới (mở ngay sau khi đăng nhập) không được bị ảnh hưởng
    const stale = await io.in(`user:${user.id}`).fetchSockets();
    for (const sk of stale) sk.emit('session:replaced');
    setTimeout(() => stale.forEach((sk) => sk.disconnect(true)), 300);
  }

  const token = signToken(user, sid);
  setAuthCookie(res, token);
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
  // Phiên đã đăng nhập từ trước (chưa có cookie): bổ sung cookie để ảnh / tệp đính kèm tải được
  const bearer = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : undefined;
  if (bearer) setAuthCookie(res, bearer);
  res.json({ user });
});

router.post('/api/auth/logout', (_req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.post('/api/auth/register', async (req, res) => {
  const { email, password, name, studentCode } = req.body;
  if (!email || !password || !name) {
    return res.status(400).json({ error: 'Vui lòng điền đầy đủ thông tin' });
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    return res.status(400).json({ error: 'Email này đã được sử dụng' });
  }

  const user = await prisma.user.create({
    data: {
      email,
      password: hashPassword(password),
      name,
      studentCode: studentCode || null,
      role: 'STUDENT',
    },
  });

  // Tự động thêm vào các kênh công cộng / thông báo
  const publicChannels = await prisma.channel.findMany({
    where: { type: { in: ['ANNOUNCEMENT', 'COMMUNITY'] } },
  });
  for (const ch of publicChannels) {
    await prisma.channelMember.create({
      data: { channelId: ch.id, userId: user.id, role: 'MEMBER' },
    });
  }

  const token = signToken(user);
  setAuthCookie(res, token);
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
