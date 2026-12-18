/** Tin nhắn: lịch sử, ghim, sửa, xoá, đã đọc, xác nhận đã xem */
import { Router } from 'express';
import { io } from '../core/context';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { checkChannelAccess, formatMessage, MESSAGE_INCLUDE } from '../services/channels';
import { deleteMessage, editMessage, pinMessage } from '../services/messages';
import { markRead } from '../services/reads';

const router = Router();

/**
 * Lịch sử tin theo keyset trên seq (limit 1..100, lấy limit+1 để biết chắc còn hay hết):
 * - mặc định: `limit` tin mới nhất            -> hasMore = còn tin cũ hơn
 * - ?before=<seq>: tin cũ hơn mốc            -> hasMore
 * - ?after=<seq>:  tin mới hơn mốc           -> hasNewer
 * - ?around=<messageId>: tin quanh một tin (nhảy tới kết quả tìm kiếm) -> hasMore + hasNewer
 */
router.get('/api/channels/:id/messages', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channelId = req.params.id;
  const intParam = (v: unknown) => (v === undefined ? undefined : /^\d{1,10}$/.test(String(v)) ? Number(v) : NaN);
  const limitQ = intParam(req.query.limit);
  const before = intParam(req.query.before);
  const after = intParam(req.query.after);
  if ([limitQ, before, after].some((v) => Number.isNaN(v))) {
    return res.status(400).json({ error: 'limit / before / after phải là số nguyên không âm', code: 'BAD_REQUEST' });
  }
  const limit = Math.min(Math.max(limitQ ?? 30, 1), 100);

  // Dùng chính sách quyền chung (DM: chỉ người tham gia, kể cả ADMIN cũng không được đọc)
  const access = await checkChannelAccess(channelId, req.user!.id, req.user!.role);
  if (!access.channel) return res.status(404).json({ error: 'Kênh không tồn tại', code: 'NOT_FOUND' });
  if (!access.canView) return res.status(403).json({ error: 'Bạn không có quyền xem tin nhắn trong kênh này', code: 'FORBIDDEN' });

  // Tin đã bị 'xoá đoạn chat' phía người dùng này thì không trả về
  const clearedSeq: number = access.membership?.clearedSeq || 0;
  const page = (seq: any, order: 'asc' | 'desc', take: number) =>
    prisma.message.findMany({ where: { channelId, seq }, orderBy: { seq: order }, take, include: MESSAGE_INCLUDE });

  let messages: any[];
  let hasMore = false;
  let hasNewer = false;
  if (typeof req.query.around === 'string') {
    const target = await prisma.message.findUnique({ where: { id: req.query.around }, select: { channelId: true, seq: true } });
    if (!target || target.channelId !== channelId || target.seq <= clearedSeq) {
      return res.status(404).json({ error: 'Không tìm thấy tin nhắn', code: 'NOT_FOUND' });
    }
    const half = Math.max(Math.floor(limit / 2), 1);
    const [older, newer] = await Promise.all([
      page({ gt: clearedSeq, lte: target.seq }, 'desc', half + 1),
      page({ gt: target.seq }, 'asc', half + 1),
    ]);
    hasMore = older.length > half;
    hasNewer = newer.length > half;
    messages = [...older.slice(0, half).reverse(), ...newer.slice(0, half)];
  } else if (after !== undefined) {
    const rows = await page({ gt: Math.max(clearedSeq, after) }, 'asc', limit + 1);
    hasNewer = rows.length > limit;
    hasMore = true; // có mốc 'after' nghĩa là phía trước còn tin đã tải
    messages = rows.slice(0, limit);
  } else {
    const rows = await page(before !== undefined ? { gt: clearedSeq, lt: before } : { gt: clearedSeq }, 'desc', limit + 1);
    hasMore = rows.length > limit;
    messages = rows.slice(0, limit).reverse();
  }

  const members = await prisma.channelMember.findMany({
    where: { channelId },
    select: { userId: true, lastReadSeq: true, lastDeliveredSeq: true },
  });
  const formattedMessages = messages.map((m) => ({
    ...formatMessage(m),
    ackUserIds: members.filter((mb) => mb.lastReadSeq >= m.seq || mb.lastDeliveredSeq >= m.seq).map((mb) => mb.userId),
    readUserIds: members.filter((mb) => mb.lastReadSeq >= m.seq).map((mb) => mb.userId),
  }));

  res.json({ messages: formattedMessages, hasMore, hasNewer });
});

// Endpoint đếm tổng số tin nhắn trong kênh - dùng cho kiểm thử idempotency (Test 10)
router.get('/api/channels/:id/message-count', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channelId = req.params.id;
  const access = await checkChannelAccess(channelId, req.user!.id, req.user!.role);
  if (!access.channel) return res.status(404).json({ error: 'Kênh không tồn tại', code: 'NOT_FOUND' });
  if (!access.canView) return res.status(403).json({ error: 'Không có quyền truy cập kênh này', code: 'FORBIDDEN' });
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
      where: { channelId, pinned: true, deletedAt: null, seq: { gt: access.membership?.clearedSeq || 0 } },
      orderBy: { pinnedAt: 'desc' },
      take: 100, // ghim là danh sách ngắn; chặn trên để payload không phình
      include: MESSAGE_INCLUDE,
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
      readUserIds: members.filter((mb) => mb.lastReadSeq >= m.seq).map((mb) => mb.userId),
    };
  });

  res.json({ messages: formattedPins });
});

// Ghim / Bỏ ghim tin nhắn
router.post('/api/messages/:id/pin', requireAuth, async (req: AuthenticatedRequest, res) => {
  // Không truyền pinned -> đảo trạng thái hiện tại (giữ hành vi cũ của API)
  let pinned = req.body?.pinned;
  if (pinned === undefined) pinned = !(await prisma.message.findUnique({ where: { id: String(req.params.id) }, select: { pinned: true } }))?.pinned;
  const { status, ...r } = await pinMessage(req.user!, req.params.id, !!pinned);
  res.status(status).json(r);
});

router.patch('/api/messages/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { status, ...r } = await editMessage(req.user!, req.params.id, req.body?.content);
  res.status(status).json(r);
});

// Xoá / Thu hồi tin nhắn (cùng chính sách với Socket)
router.delete('/api/messages/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { status, ...r } = await deleteMessage(req.user!, req.params.id);
  res.status(status).json(r);
});

router.post('/api/channels/:id/read', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { status, ...r } = await markRead(req.user!, req.params.id, { seq: req.body?.maxSeq, messageId: req.body?.messageId });
  res.status(status).json(r);
});

export default router;
