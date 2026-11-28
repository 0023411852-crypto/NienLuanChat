/** Cấm chat thành viên / khoá chat toàn nhóm */
import { Router } from 'express';
import crypto from 'crypto';
import { io } from '../core/context';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { formatMessage } from '../services/channels';
import { channelChatLocked, mutedMembers, saveModerationData } from '../state/moderation';

const router = Router();

// Cấm chat / Mở cấm chat cho 1 thành viên
router.post('/api/channels/:id/mute/:userId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channel = await prisma.channel.findUnique({
    where: { id: req.params.id },
    include: { members: { include: { user: true } } },
  });
  if (!channel) return res.status(404).json({ error: 'Kênh không tồn tại' });

  const myMembership = channel.members.find((m) => m.userId === req.user!.id);
  const canManage = req.user!.role === 'ADMIN' || myMembership?.role === 'OWNER' || myMembership?.role === 'MODERATOR';
  if (!canManage) {
    return res.status(403).json({ error: 'Bạn không có quyền cấm chat thành viên trong kênh này' });
  }

  const targetMember = channel.members.find((m) => m.userId === req.params.userId);
  if (!targetMember) return res.status(404).json({ error: 'Thành viên không có trong kênh' });

  if (targetMember.role === 'OWNER' || targetMember.user.role === 'ADMIN') {
    return res.status(400).json({ error: 'Không thể cấm chat chủ kênh hoặc quản trị viên' });
  }

  const key = `${channel.id}:${req.params.userId}`;
  const currentlyMuted = mutedMembers.has(key);
  if (currentlyMuted) {
    mutedMembers.delete(key);
  } else {
    mutedMembers.add(key);
  }
  saveModerationData();

  const sysContent = currentlyMuted
    ? `${req.user!.name} đã mở cấm chat cho ${targetMember.user.name}`
    : `${req.user!.name} đã cấm chat thành viên ${targetMember.user.name}`;

  const sysMsg = await prisma.message.create({
    data: {
      clientId: crypto.randomUUID(),
      channelId: channel.id,
      senderId: req.user!.id,
      type: 'SYSTEM',
      content: `📢 [Hệ thống] ${sysContent}`,
    },
    include: { sender: true, attachments: true, replyTo: true, mentions: true },
  });

  io.to(`channel:${channel.id}`).emit('message:new', { ...formatMessage(sysMsg), ackUserIds: [req.user!.id] });
  io.to(`channel:${channel.id}`).emit('channel:changed', { channelId: channel.id });
  io.to(`user:${req.params.userId}`).emit('channel:changed', { channelId: channel.id });

  res.json({ ok: true, muted: !currentlyMuted });
});

// Khoá chat / Mở chat toàn bộ nhóm
router.post('/api/channels/:id/lock-chat', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channel = await prisma.channel.findUnique({
    where: { id: req.params.id },
    include: { members: true },
  });
  if (!channel) return res.status(404).json({ error: 'Kênh không tồn tại' });

  const myMembership = channel.members.find((m) => m.userId === req.user!.id);
  const canManage = req.user!.role === 'ADMIN' || myMembership?.role === 'OWNER' || myMembership?.role === 'MODERATOR';
  if (!canManage) {
    return res.status(403).json({ error: 'Bạn không có quyền khoá/mở chat kênh này' });
  }

  const currentlyLocked = channelChatLocked.has(channel.id);
  if (currentlyLocked) {
    channelChatLocked.delete(channel.id);
  } else {
    channelChatLocked.add(channel.id);
  }
  saveModerationData();

  const sysContent = currentlyLocked
    ? `${req.user!.name} đã mở lại chat nhóm cho tất cả thành viên`
    : `${req.user!.name} đã bật chế độ cấm chat nhóm (chỉ quản lý mới được gửi tin)`;

  const sysMsg = await prisma.message.create({
    data: {
      clientId: crypto.randomUUID(),
      channelId: channel.id,
      senderId: req.user!.id,
      type: 'SYSTEM',
      content: `🔒 [Hệ thống] ${sysContent}`,
    },
    include: { sender: true, attachments: true, replyTo: true, mentions: true },
  });

  io.to(`channel:${channel.id}`).emit('message:new', { ...formatMessage(sysMsg), ackUserIds: [req.user!.id] });
  io.to(`channel:${channel.id}`).emit('channel:changed', { channelId: channel.id });

  res.json({ ok: true, locked: !currentlyLocked });
});

export default router;
