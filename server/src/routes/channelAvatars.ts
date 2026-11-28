/** Ảnh đại diện và biểu tượng của kênh */
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { io } from '../core/context';
import { prisma } from '../db/prisma';
import { avatarUpload, checkAvatarMagicBytes } from '../lib/uploads';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { checkChannelAccess, getFormattedChannel } from '../services/channels';

const router = Router();

// Channel Avatars & Presets (Yêu cầu quyền quản lý kênh canManage)
router.post('/api/channel-avatars/:id', requireAuth, avatarUpload.single('file'), async (req: AuthenticatedRequest, res) => {
  const channelId = req.params.id;
  const access = await checkChannelAccess(channelId, req.user!.id, req.user!.role);
  if (!access.channel) {
    if (req.file) try { fs.unlinkSync(req.file.path); } catch {}
    return res.status(404).json({ error: 'Kênh không tồn tại' });
  }
  if (!access.canManage) {
    if (req.file) try { fs.unlinkSync(req.file.path); } catch {}
    return res.status(403).json({ error: 'Bạn không có quyền quản lý ảnh đại diện kênh này' });
  }
  if (!req.file) return res.status(400).json({ error: 'Không có tệp ảnh' });

  const ext = path.extname(req.file.originalname).toLowerCase();
  if (!checkAvatarMagicBytes(req.file.path, ext)) {
    try { fs.unlinkSync(req.file.path); } catch {}
    return res.status(400).json({ error: 'Tệp ảnh không hợp lệ hoặc lỗi chữ ký nhị phân' });
  }

  const avatarUrl = `/uploads/avatars/${req.file.filename}`;
  await prisma.channel.update({
    where: { id: channelId },
    data: { avatar: avatarUrl },
  });
  io.to(`channel:${channelId}`).emit('channel:changed', { channelId });
  const ch = await getFormattedChannel(channelId, req.user!.id, req.user!.role);
  res.json({ channel: ch });
});

router.put('/api/channel-avatars/:id/preset', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channelId = req.params.id;
  const access = await checkChannelAccess(channelId, req.user!.id, req.user!.role);
  if (!access.channel) return res.status(404).json({ error: 'Kênh không tồn tại' });
  if (!access.canManage) {
    return res.status(403).json({ error: 'Bạn không có quyền thay đổi biểu tượng kênh này' });
  }
  const { preset } = req.body;
  const avatarUrl = `/api/channel-avatars/presets/${preset}.svg`;
  await prisma.channel.update({
    where: { id: channelId },
    data: { avatar: avatarUrl },
  });
  io.to(`channel:${channelId}`).emit('channel:changed', { channelId });
  const ch = await getFormattedChannel(channelId, req.user!.id, req.user!.role);
  res.json({ channel: ch });
});

router.delete('/api/channel-avatars/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channelId = req.params.id;
  const access = await checkChannelAccess(channelId, req.user!.id, req.user!.role);
  if (!access.channel) return res.status(404).json({ error: 'Kênh không tồn tại' });
  if (!access.canManage) {
    return res.status(403).json({ error: 'Bạn không có quyền xoá ảnh đại diện kênh này' });
  }
  await prisma.channel.update({
    where: { id: channelId },
    data: { avatar: null },
  });
  io.to(`channel:${channelId}`).emit('channel:changed', { channelId });
  const ch = await getFormattedChannel(channelId, req.user!.id, req.user!.role);
  res.json({ channel: ch });
});

router.get('/api/channel-avatars/presets/:preset.svg', (req, res) => {
  const colors: Record<string, string> = {
    book: '#3b82f6',
    code: '#10b981',
    science: '#8b5cf6',
    bell: '#f59e0b',
    chat: '#06b6d4',
    team: '#ec4899',
  };
  const bg = colors[req.params.preset] || '#6366f1';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" rx="48" fill="${bg}"/><text x="50%" y="55%" font-size="32" font-family="sans-serif" font-weight="bold" fill="#fff" text-anchor="middle" dominant-baseline="middle">${(req.params.preset || 'KC').slice(0, 2).toUpperCase()}</text></svg>`;
  res.setHeader('Content-Type', 'image/svg+xml');
  res.send(svg);
});

export default router;
