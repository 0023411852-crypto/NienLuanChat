/** Tin nhắn: lịch sử, ghim, sửa, xoá, đã đọc, xác nhận đã xem */
import { Router } from 'express';
import { io } from '../core/context';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { checkChannelAccess, formatMessage } from '../services/channels';
import { setDeliveredSeq } from '../state/delivered';

const router = Router();

router.get('/api/channels/:id/messages', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channelId = req.params.id;
  const limit = Math.min(parseInt(req.query.limit as string) || 30, 100);
  const before = req.query.before ? parseInt(req.query.before as string) : undefined;
  const after = req.query.after ? parseInt(req.query.after as string) : undefined;

  const ch = await prisma.channel.findUnique({ where: { id: channelId } });
  if (!ch) return res.status(404).json({ error: 'Kênh không tồn tại' });

  // Kiểm tra quyền xem tin nhắn trong kênh riêng tư (ngoại trừ ADMIN hoặc kênh thông báo khoa công khai)
  if (req.user!.role !== 'ADMIN' && ch.type !== 'ANNOUNCEMENT') {
    const isMember = await prisma.channelMember.findUnique({
      where: { channelId_userId: { channelId, userId: req.user!.id } },
    });
    if (!isMember) {
      return res.status(403).json({ error: 'Bạn không có quyền xem tin nhắn trong kênh này' });
    }
  }

  // Tin đã bị 'xoá đoạn chat' phía người dùng này thì không trả về
  const myMember = await prisma.channelMember.findUnique({
    where: { channelId_userId: { channelId, userId: req.user!.id } },
    select: { clearedSeq: true },
  });
  const clearedSeq = myMember?.clearedSeq || 0;
  let where: any = { channelId, seq: { gt: clearedSeq } };
  if (before) where.seq = { gt: clearedSeq, lt: before };
  if (after) where.seq = { gt: Math.max(clearedSeq, after) };

  const [messages, members] = await Promise.all([
    prisma.message.findMany({
      where,
      // Mặc định / 'before': lấy limit tin MỚI NHẤT (rồi đảo lại cho đúng thứ tự); 'after': lấy limit tin ngay sau mốc
      orderBy: { seq: after ? 'asc' : 'desc' },
      take: limit,
      include: {
        sender: true,
        attachments: true,
        replyTo: { include: { sender: true, attachments: true } },
        mentions: { include: { user: true } },
      },
    }),
    prisma.channelMember.findMany({
      where: { channelId },
      select: { userId: true, lastReadSeq: true, lastDeliveredSeq: true },
    }),
  ]);
  if (!after) messages.reverse();

  const formattedMessages = messages.map((m) => {
    const ackUserIds = members
      .filter((mb) => {
        const delSeq = mb.lastDeliveredSeq;
        return mb.lastReadSeq >= m.seq || delSeq >= m.seq;
      })
      .map((mb) => mb.userId);

    return {
      ...formatMessage(m),
      ackUserIds,
    };
  });

  res.json({
    messages: formattedMessages,
    hasMore: messages.length === limit,
    hasNewer: false,
  });
});

// Endpoint đếm tổng số tin nhắn trong kênh - dùng cho kiểm thử idempotency (Test 10)
router.get('/api/channels/:id/message-count', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channelId = req.params.id;
  const ch = await prisma.channel.findUnique({ where: { id: channelId } });
  if (!ch) return res.status(404).json({ error: 'Kênh không tồn tại' });
  if (req.user!.role !== 'ADMIN' && ch.type !== 'ANNOUNCEMENT') {
    const isMember = await prisma.channelMember.findUnique({
      where: { channelId_userId: { channelId, userId: req.user!.id } },
    });
    if (!isMember) return res.status(403).json({ error: 'Không có quyền truy cập kênh này' });
  }
  const total = await prisma.message.count({ where: { channelId } });
  res.json({ channelId, total });
});

router.get('/api/channels/:id/pins', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channelId = req.params.id;
  const access = await checkChannelAccess(channelId, req.user!.id, req.user!.role);
  if (!access.channel) return res.status(404).json({ error: 'Kênh không tồn tại' });
  if (!access.canView) {
    return res.status(403).json({ error: 'Bạn không có quyền xem tin ghim của kênh này' });
  }

  const [pins, members] = await Promise.all([
    prisma.message.findMany({
      where: { channelId, pinned: true, seq: { gt: (await prisma.channelMember.findUnique({ where: { channelId_userId: { channelId, userId: req.user!.id } }, select: { clearedSeq: true } }))?.clearedSeq || 0 } },
      orderBy: { pinnedAt: 'desc' },
      include: {
        sender: true,
        attachments: true,
        replyTo: { include: { sender: true, attachments: true } },
        mentions: { include: { user: true } },
      },
    }),
    prisma.channelMember.findMany({
      where: { channelId },
      select: { userId: true, lastReadSeq: true, lastDeliveredSeq: true },
    }),
  ]);

  const formattedPins = pins.map((m) => {
    const ackUserIds = members
      .filter((mb) => {
        const delSeq = mb.lastDeliveredSeq;
        return mb.lastReadSeq >= m.seq || delSeq >= m.seq;
      })
      .map((mb) => mb.userId);

    return {
      ...formatMessage(m),
      ackUserIds,
    };
  });

  res.json({ messages: formattedPins });
});

// Ghim / Bỏ ghim tin nhắn
router.post('/api/messages/:id/pin', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { id } = req.params;
  const { pinned } = req.body;
  const msg = await prisma.message.findUnique({ where: { id } });
  if (!msg) return res.status(404).json({ error: 'Tin nhắn không tồn tại' });

  const access = await checkChannelAccess(msg.channelId, req.user!.id, req.user!.role);
  if (!access.canView || !access.canPin) {
    return res.status(403).json({ error: 'Bạn không có quyền ghim tin nhắn trong kênh này' });
  }
  if (access.channel?.archived) return res.status(403).json({ error: 'Kênh đã được lưu trữ, chỉ có thể đọc' });

  const isPinned = pinned !== undefined ? !!pinned : !msg.pinned;
  const updated = await prisma.message.update({
    where: { id },
    data: {
      pinned: isPinned,
      pinnedAt: isPinned ? new Date() : null,
      pinnedById: isPinned ? req.user!.id : null,
    },
    include: {
      sender: true,
      attachments: true,
      replyTo: { include: { sender: true, attachments: true } },
      mentions: { include: { user: true } },
    },
  });
  const formatted = formatMessage(updated);
  io.to(`channel:${msg.channelId}`).emit('message:updated', formatted);
  res.json({ ok: true, message: formatted });
});

// Chỉnh sửa tin nhắn
router.patch('/api/messages/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { id } = req.params;
  const { content } = req.body;
  const msg = await prisma.message.findUnique({ where: { id } });
  if (!msg) return res.status(404).json({ error: 'Tin nhắn không tồn tại' });
  if (msg.senderId !== req.user!.id) {
    return res.status(403).json({ error: 'Bạn chỉ có thể sửa tin của mình' });
  }
  const chArchived = await prisma.channel.findUnique({ where: { id: msg.channelId }, select: { archived: true } });
  if (chArchived?.archived) return res.status(403).json({ error: 'Kênh đã được lưu trữ, chỉ có thể đọc' });
  const updated = await prisma.message.update({
    where: { id },
    data: { content: content || '', editedAt: new Date() },
    include: {
      sender: true,
      attachments: true,
      replyTo: { include: { sender: true, attachments: true } },
      mentions: { include: { user: true } },
    },
  });
  const formatted = formatMessage(updated);
  io.to(`channel:${msg.channelId}`).emit('message:updated', formatted);
  res.json({ ok: true, message: formatted });
});

// Xoá / Thu hồi tin nhắn
router.delete('/api/messages/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { id } = req.params;
  const msg = await prisma.message.findUnique({ where: { id } });
  if (!msg) return res.status(404).json({ error: 'Tin nhắn không tồn tại' });
  if (msg.senderId !== req.user!.id && req.user!.role === 'STUDENT') {
    return res.status(403).json({ error: 'Bạn không có quyền xoá tin này' });
  }
  const updated = await prisma.message.update({
    where: { id },
    data: { deletedAt: new Date() },
    include: {
      sender: true,
      attachments: true,
      replyTo: { include: { sender: true, attachments: true } },
      mentions: { include: { user: true } },
    },
  });
  const formatted = formatMessage(updated);
  io.to(`channel:${msg.channelId}`).emit('message:updated', formatted);
  res.json({ ok: true, message: formatted });
});

router.post('/api/channels/:id/read', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channelId = req.params.id;
  const messageId = typeof req.body?.messageId === 'string' ? req.body.messageId : null;
  let maxSeq = Number.isInteger(req.body?.maxSeq) ? req.body.maxSeq : 0;
  const access = await checkChannelAccess(channelId, req.user!.id, req.user!.role);
  if (!access.channel) return res.status(404).json({ error: 'Kênh không tồn tại' });
  if (!access.canView) return res.status(403).json({ error: 'Bạn không có quyền truy cập kênh này' });

  if (messageId) {
    const message = await prisma.message.findUnique({ where: { id: messageId } });
    if (!message || message.channelId !== channelId) {
      return res.status(400).json({ error: 'Tin nhắn không thuộc kênh được chỉ định', code: 'INVALID_MESSAGE' });
    }
    maxSeq = Math.max(maxSeq, message.seq);
  }

  await prisma.channelMember.updateMany({
    where: { channelId, userId: req.user!.id, lastReadSeq: { lt: maxSeq } },
    data: {
      lastReadSeq: maxSeq,
      lastReadMessageId: messageId || undefined,
      lastReadAt: new Date(),
    },
  });
  const member = await prisma.channelMember.findUnique({
    where: { channelId_userId: { channelId, userId: req.user!.id } },
  });
  const state = {
    channelId,
    messageId: member?.lastReadMessageId || null,
    seq: member?.lastReadSeq || 0,
    userId: req.user!.id,
    at: new Date().toISOString(),
  };
  await setDeliveredSeq(channelId, req.user!.id, state.seq);
  io.to(`channel:${channelId}`).emit('channel:read', state);
  io.to(`user:${req.user!.id}`).emit('channel:read', state);
  res.json({ ok: true, ...state });
});

// Báo cáo xác nhận đã đọc thông báo (Dùng ChannelMember.lastReadSeq theo đề xuất của Thầy)
router.get('/api/messages/:id/acks', requireAuth, async (req: AuthenticatedRequest, res) => {
  const msg = await prisma.message.findUnique({
    where: { id: req.params.id },
    include: {
      channel: { include: { members: { include: { user: true } } } },
    },
  });
  if (!msg) return res.status(404).json({ error: 'Tin nhắn không tồn tại' });

  // Kiểm tra quyền: người gọi API phải có quyền xem kênh chứa tin nhắn này
  const access = await checkChannelAccess(msg.channelId, req.user!.id, req.user!.role);
  if (!access.canView) {
    return res.status(403).json({ error: 'Bạn không có quyền xem thông tin đọc tin nhắn của kênh này' });
  }

  const students = msg.channel.members.filter((m) => m.user.role === 'STUDENT');

  const acked: any[] = [];
  const pending: any[] = [];

  students.forEach((m) => {
    const isRead = Boolean(m.lastReadSeq >= msg.seq);
    const row = {
      id: m.user.id,
      name: m.user.name,
      studentCode: m.user.studentCode,
      avatar: m.user.avatar,
      ackedAt: isRead ? (m.lastReadAt?.toISOString() || msg.createdAt.toISOString()) : null,
      seen: isRead,
    };
    if (isRead) acked.push(row);
    else pending.push(row);
  });

  res.json({
    total: students.length,
    acked,
    pending,
  });
});

export default router;
