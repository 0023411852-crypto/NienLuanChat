/** Tìm kiếm tin nhắn và tệp */
import { Router } from 'express';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { formatMessage } from '../services/channels';
import { containsFilter } from '../services/search';

const router = Router();

// Tìm kiếm tổng hợp (Tin nhắn, theo từ khoá, kênh, người gửi, có tệp đính kèm)
router.get('/api/search', requireAuth, async (req: AuthenticatedRequest, res) => {
  const q = ((req.query.q as string) || '').trim();
  const channelId = req.query.channelId as string | undefined;
  const senderId = req.query.senderId as string | undefined;
  const hasFile = req.query.hasFile === 'true';

  if (!q && !channelId && !senderId && !hasFile) {
    return res.json({ ok: true, messages: [], total: 0 });
  }

  const userId = req.user!.id;
  const myMemberships = await prisma.channelMember.findMany({
    where: { userId },
    select: { channelId: true, clearedSeq: true },
  });
  const chIds = myMemberships.map((m) => m.channelId);
  // Không trả về tin đã 'xoá đoạn chat' phía mình
  const notCleared = { OR: myMemberships.map((m) => ({ channelId: m.channelId, seq: { gt: m.clearedSeq } })) };

  const where: any = {
    deletedAt: null,
  };
  if (q) {
    Object.assign(where, await containsFilter('Message', 'content', q));
  }
  if (channelId) {
    // Ràng buộc bảo mật: chỉ được tìm kiếm trong kênh mà mình là thành viên
    if (req.user!.role !== 'ADMIN' && !chIds.includes(channelId)) {
      return res.status(403).json({ error: 'Bạn không có quyền tìm kiếm trong kênh này' });
    }
    where.channelId = channelId;
  } else if (req.user!.role !== 'ADMIN') {
    where.channelId = { in: chIds };
  }
  if (senderId) {
    where.senderId = senderId;
  }
  if (hasFile) {
    where.attachments = { some: {} };
  }
  if (req.user!.role !== 'ADMIN') where.AND = [notCleared];

  const messages = await prisma.message.findMany({
    where,
    take: 50,
    orderBy: { createdAt: 'desc' },
    include: {
      sender: true,
      attachments: true,
      replyTo: { include: { sender: true, attachments: true } },
      mentions: { include: { user: true } },
    },
  });

  const formatted = messages.map(formatMessage);
  res.json({
    ok: true,
    messages: formatted,
    results: formatted.map((m) => ({ message: m, highlights: q ? [q] : [] })),
    total: formatted.length,
  });
});

// Tìm kiếm tin nhắn (giao diện SearchModal): mỗi kết quả là tin nhắn + kênh chứa nó.
// Giữ thêm trường `message`/`highlights` để tương thích với /api/search và các bài test.
router.get('/api/search/messages', requireAuth, async (req: AuthenticatedRequest, res) => {
  const q = ((req.query.q as string) || '').trim();
  const channelId = (req.query.channelId as string) || undefined;
  const senderId = (req.query.senderId as string) || undefined;
  const hasFile = req.query.hasFile === '1' || req.query.hasFile === 'true';
  if (!q && !senderId && !hasFile) return res.json({ results: [], total: 0 });

  const userId = req.user!.id;
  const isAdmin = req.user!.role === 'ADMIN';
  const myMemberships = await prisma.channelMember.findMany({
    where: { userId },
    select: { channelId: true, clearedSeq: true },
  });
  const chIds = myMemberships.map((m) => m.channelId);
  if (channelId && !isAdmin && !chIds.includes(channelId)) {
    return res.status(403).json({ error: 'Bạn không có quyền tìm kiếm trong kênh này' });
  }
  // Không trả về tin đã 'xoá đoạn chat' phía mình
  const notCleared = { OR: myMemberships.map((m) => ({ channelId: m.channelId, seq: { gt: m.clearedSeq } })) };

  const where: any = { deletedAt: null };
  if (q) Object.assign(where, await containsFilter('Message', 'content', q));
  if (channelId) where.channelId = channelId;
  else if (!isAdmin) where.channelId = { in: chIds };
  if (senderId) where.senderId = senderId;
  if (hasFile) where.attachments = { some: {} };
  if (!isAdmin) where.AND = [notCleared];

  const messages = await prisma.message.findMany({
    where,
    take: Math.min(Number(req.query.limit) || 30, 100),
    orderBy: { createdAt: 'desc' },
    include: {
      sender: true,
      channel: { select: { id: true, name: true, type: true, courseCode: true } },
      attachments: true,
      replyTo: { include: { sender: true, attachments: true } },
      mentions: { include: { user: true } },
    },
  });

  res.json({
    results: messages.map((m) => {
      const message = formatMessage(m);
      return { ...message, channel: m.channel, message, highlights: q ? [q] : [] };
    }),
    total: messages.length,
  });
});

// Tìm kiếm tệp
router.get('/api/search/files', requireAuth, async (req: AuthenticatedRequest, res) => {
  const q = (req.query.q as string || '').trim();
  const userId = req.user!.id;
  const myMemberships = await prisma.channelMember.findMany({
    where: { userId },
    select: { channelId: true, clearedSeq: true },
  });
  const chIds = myMemberships.map((m) => m.channelId);

  const where: any = {};
  if (q) Object.assign(where, await containsFilter('Attachment', 'filename', q));
  const channelId = req.query.channelId as string | undefined;
  if (channelId) {
    if (req.user!.role !== 'ADMIN' && !chIds.includes(channelId)) {
      return res.status(403).json({ error: 'Bạn không có quyền tìm kiếm tệp trong kênh này' });
    }
    where.channelId = channelId;
  } else if (req.user!.role !== 'ADMIN') {
    where.channelId = { in: chIds };
  }

  const files = await prisma.attachment.findMany({
    where,
    take: 30,
    orderBy: { createdAt: 'desc' },
    include: { uploader: true, channel: true },
  });
  res.json({
    files: files.map((f) => ({
      id: f.id,
      filename: f.filename,
      size: f.size,
      mime: f.mime,
      isImage: f.isImage,
      url: `/api/files/${f.id}`,
      createdAt: f.createdAt.toISOString(),
      channelId: f.channelId,
      messageId: f.messageId,
      uploader: {
        id: f.uploader?.id || f.uploaderId,
        name: f.uploader?.name || 'Người dùng',
      },
      channel: {
        id: f.channel?.id || f.channelId,
        name: f.channel?.name || '',
        type: f.channel?.type || 'CLASS',
        courseCode: f.channel?.courseCode || null,
      },
    })),
    total: files.length,
  });
});

export default router;
