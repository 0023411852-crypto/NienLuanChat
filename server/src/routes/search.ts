/** Tìm kiếm tin nhắn và tệp */
import { Router } from 'express';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { formatMessage, MESSAGE_INCLUDE, PUBLIC_USER_SELECT } from '../services/channels';
import { containsFilter } from '../services/search';
import { checkChannelAccess } from '../services/channels';
import { rateLimit } from '../lib/rateLimit';

const router = Router();

// Tìm kiếm tổng hợp (Tin nhắn, theo từ khoá, kênh, người gửi, có tệp đính kèm)
router.get('/api/search', requireAuth, rateLimit('search', 60, 60_000), async (req: AuthenticatedRequest, res) => {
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
  const notCleared = { OR: [{ channelId: { notIn: chIds } }, ...myMemberships.map((m) => ({ channelId: m.channelId, seq: { gt: m.clearedSeq } }))] };

  const where: any = {
    deletedAt: null,
  };
  if (q) {
    Object.assign(where, await containsFilter('Message', 'content', q));
  }
  if (channelId) {
    // Ràng buộc bảo mật: chỉ tìm trong kênh được phép xem (chính sách chung; DM chỉ người tham gia)
    if (!(await checkChannelAccess(channelId, userId, req.user!.role)).canView) {
      return res.status(403).json({ error: 'Bạn không có quyền tìm kiếm trong kênh này' });
    }
    where.channelId = channelId;
  } else {
    where.channelId = { in: chIds }; // kể cả ADMIN: chỉ kênh mình tham gia
  }
  if (senderId) {
    where.senderId = senderId;
  }
  if (hasFile) {
    where.attachments = { some: {} };
  }
  where.AND = [notCleared];

  const messages = await prisma.message.findMany({
    where,
    take: 50,
    orderBy: { createdAt: 'desc' },
    include: MESSAGE_INCLUDE,
  });

  const formatted = messages.map(formatMessage);
  res.json({
    ok: true,
    messages: formatted,
    results: formatted.map((m) => ({ message: m, highlights: q ? [q] : [] })),
    total: formatted.length,
  });
});

// Tìm kiếm tin nhắn
router.get('/api/search/messages', requireAuth, rateLimit('search', 60, 60_000), async (req: AuthenticatedRequest, res) => {
  const q = (req.query.q as string || '').trim();
  const channelId = typeof req.query.channelId === 'string' && req.query.channelId ? req.query.channelId : null;
  const senderId = typeof req.query.senderId === 'string' && req.query.senderId ? req.query.senderId : null;
  const hasFile = req.query.hasFile === '1' || req.query.hasFile === 'true';
  const limit = Math.min(Math.max(parseInt(String(req.query.limit), 10) || 30, 1), 50);
  // Cần ít nhất một điều kiện (từ khoá, người gửi hoặc có tệp)
  if (!q && !senderId && !hasFile) return res.json({ results: [], total: 0 });

  const userId = req.user!.id;
  const myMemberships = await prisma.channelMember.findMany({
    where: { userId },
    select: { channelId: true, clearedSeq: true },
  });
  const chIds = myMemberships.map((m) => m.channelId);
  // Không trả về tin đã 'xoá đoạn chat' phía mình
  const notCleared = { OR: [{ channelId: { notIn: chIds } }, ...myMemberships.map((m) => ({ channelId: m.channelId, seq: { gt: m.clearedSeq } }))] };

  const where: any = {
    ...(q ? await containsFilter('Message', 'content', q) : {}),
    deletedAt: null,
  };
  // Kể cả ADMIN: không tìm trong DM / kênh mình không tham gia; channelId chỉ thu hẹp trong các kênh được phép
  where.channelId = channelId ? { in: chIds.filter((id) => id === channelId) } : { in: chIds };
  where.AND = [notCleared];
  if (senderId) where.senderId = senderId;
  if (hasFile) where.attachments = { some: {} };

  const messages = await prisma.message.findMany({
    where,
    take: limit,
    orderBy: { createdAt: 'desc' },
    include: { ...MESSAGE_INCLUDE, channel: { select: { id: true, name: true, type: true, courseCode: true } } },
  });

  res.json({
    // Dạng phẳng (message + channel) cho giao diện; giữ thêm message/highlights cho tương thích
    results: messages.map((m: any) => ({
      ...formatMessage(m),
      channel: m.channel,
      message: formatMessage(m),
      highlights: q ? [q] : [],
    })),
    total: messages.length,
  });
});

// Tìm kiếm tệp
router.get('/api/search/files', requireAuth, rateLimit('search', 60, 60_000), async (req: AuthenticatedRequest, res) => {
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
    if (!(await checkChannelAccess(channelId, userId, req.user!.role)).canView) {
      return res.status(403).json({ error: 'Bạn không có quyền tìm kiếm tệp trong kênh này' });
    }
    where.channelId = channelId;
  } else {
    where.channelId = { in: chIds };
  }
  // Chỉ tệp đã gửi trong tin chưa thu hồi (không lộ tệp đang chờ gửi / đã thu hồi)
  where.message = { is: { deletedAt: null } };

  const files = await prisma.attachment.findMany({
    where,
    take: 30,
    orderBy: { createdAt: 'desc' },
    include: { uploader: { select: PUBLIC_USER_SELECT }, channel: { select: { id: true, name: true, type: true, courseCode: true } } },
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
