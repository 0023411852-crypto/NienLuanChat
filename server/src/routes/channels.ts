/** Danh sách kênh, cài đặt, rời kênh, xoá đoạn chat, tạo cộng đồng */
import { leaveChannelRoom } from '../services/sessions';
import { Router } from 'express';
import crypto from 'crypto';
import { io } from '../core/context';
import { createMessage, prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { checkChannelAccess, getFormattedChannel } from '../services/channels';
import { onlineUsers } from '../state/presence';

const router = Router();

// ==========================================
// 2. CHANNELS & MESSAGES
// ==========================================
router.get('/api/channels', requireAuth, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const memberships = await prisma.channelMember.findMany({
    where: { userId },
    select: { channelId: true },
  });

  const channels = await Promise.all(
    memberships.map((m) => getFormattedChannel(m.channelId, userId, req.user!.role))
  );

  res.json({ channels: channels.filter(Boolean), online: Array.from(onlineUsers) });
});

router.get('/api/channels/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const access = await checkChannelAccess(req.params.id, req.user!.id, req.user!.role);
  if (!access.channel) return res.status(404).json({ error: 'Kênh không tồn tại' });
  if (!access.canView) {
    return res.status(403).json({ error: 'Bạn không có quyền truy cập kênh này' });
  }
  const ch = await getFormattedChannel(req.params.id, req.user!.id, req.user!.role);
  res.json({ channel: ch });
});

router.patch('/api/channels/:id/settings', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!(await checkChannelAccess(req.params.id, req.user!.id, req.user!.role)).membership) return res.status(403).json({error:"Không phải thành viên"});
  const { notifyLevel } = req.body;
  const channelId = req.params.id;
  const userId = req.user!.id;

  await prisma.channelMember.updateMany({
    where: { channelId, userId },
    data: { notifyLevel: notifyLevel || 'DEFAULT' },
  });

  const ch = await getFormattedChannel(channelId, userId, req.user!.role);
  res.json({ channel: ch });
});

router.delete('/api/channels/:id/membership', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channelId = req.params.id;
  const userId = req.user!.id;

  const ch = await prisma.channel.findUnique({ where: { id: channelId } });
  if (!ch) return res.status(404).json({ error: 'Kênh không tồn tại' });

  // Ràng buộc nghiệp vụ: Không cho phép tự rời kênh thông báo khoa hoặc kênh lớp học phần bắt buộc
  if (ch.type === 'ANNOUNCEMENT') {
    return res.status(400).json({ error: 'Không thể rời khỏi kênh thông báo chung của khoa' });
  }
  if (ch.type === 'CLASS' && req.user!.role === 'STUDENT') {
    return res.status(400).json({ error: 'Sinh viên không thể tự ý rời khỏi kênh lớp học phần bắt buộc' });
  }

  await prisma.channelMember.deleteMany({
    where: { channelId, userId },
  });
  leaveChannelRoom(userId, channelId);

  io.to(`channel:${channelId}`).emit('channel:changed', { channelId });
  res.json({ ok: true });
});

// 'Xoá đoạn chat' phía mình (kiểu Zalo): ẩn lịch sử hiện có với riêng người này, người khác vẫn giữ nguyên.
// Đoạn chat tự hiện lại khi có tin mới; tin mới vẫn đến bình thường.
router.post('/api/channels/:id/clear', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channelId = req.params.id;
  const userId = req.user!.id;
  const ch = await prisma.channel.findUnique({ where: { id: channelId }, select: { lastSeq: true } });
  if (!ch) return res.status(404).json({ error: 'Kênh không tồn tại' });
  const member = await prisma.channelMember.findUnique({ where: { channelId_userId: { channelId, userId } } });
  if (!member) return res.status(403).json({ error: 'Bạn không phải thành viên của kênh này' });

  await prisma.channelMember.update({
    where: { id: member.id },
    data: { clearedSeq: ch.lastSeq, lastReadSeq: Math.max(member.lastReadSeq, ch.lastSeq), lastReadAt: new Date() },
  });
  const channel = await getFormattedChannel(channelId, userId, req.user!.role);
  io.to(`user:${userId}`).emit('channel:cleared', { channel }); // đồng bộ mọi thiết bị của người này
  res.json({ channel });
});

router.post('/api/channels/community', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { name, description, memberIds } = req.body;
  const myId = req.user!.id;

  const channel = await prisma.channel.create({
    data: {
      type: 'COMMUNITY',
      name: name || 'Cộng đồng mới',
      description: description || null,
      members: {
        create: [
          { userId: myId, role: 'OWNER' },
          ...(memberIds || []).filter((id: string) => id !== myId).map((id: string) => ({ userId: id, role: 'MEMBER' })),
        ],
      },
    },
  });

  // Tạo tin nhắn hệ thống kiểu Zalo: "A, B được X thêm vào nhóm"
  const added = await prisma.user.findMany({
    where: { id: { in: (memberIds || []).filter((id: string) => id !== myId) } },
    select: { name: true },
  });
  const addedNames = added.map((u) => u.name);
  await createMessage({
    data: {
      clientId: crypto.randomUUID(),
      channelId: channel.id,
      senderId: myId,
      type: 'SYSTEM',
      content: addedNames.length
        ? `🎉 [Hệ thống] ${addedNames.join(', ')} được ${req.user!.name} thêm vào nhóm`
        : `🎉 [Hệ thống] ${req.user!.name} đã tạo nhóm "${channel.name}"`,
    },
  });

  const allUserIds = [myId, ...(memberIds || []).filter((id: string) => id !== myId)];
  for (const uid of allUserIds) {
    io.in(`user:${uid}`).socketsJoin(`channel:${channel.id}`);
    io.to(`user:${uid}`).emit('channel:new', { channelId: channel.id });
  }

  const ch = await getFormattedChannel(channel.id, myId, req.user!.role);
  res.json({ channel: ch });
});

export default router;
