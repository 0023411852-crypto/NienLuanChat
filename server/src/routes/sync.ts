/** Tải bù tin nhắn bị lỡ theo con trỏ từng kênh (có phân trang thật). */
import { Router } from 'express';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { formatMessage, getFormattedChannel } from '../services/channels';
import { MESSAGE_INCLUDE } from '../services/messages';
import { onlineUsers } from '../state/presence';

const router = Router();
const DEFAULT_PER_CHANNEL = 100; // mặc định số tin mỗi kênh trong một lần gọi (?limit=1..200)
const MAX_CURSORS = 500;
const MAX_QUERY_LEN = 40_000;

/**
 * GET /api/sync?cursors={"<channelId>":<seq>,...}&channels=1
 * - Chỉ trả tin trong kênh mình là thành viên, sau clearedSeq ('xoá đoạn chat' phía mình).
 * - Mỗi kênh tối đa PER_CHANNEL tin, theo seq tăng dần -> client lặp lại với cursors mới đến khi hasMore=false.
 *   Mỗi kênh đều được trả phần của mình nên không kênh nào bị "bỏ đói".
 * - cursors trả về: seq lớn nhất ĐÃ GỬI cho từng kênh (client chỉ nâng con trỏ tới đây, không nhảy qua khoảng trống).
 * - channels=1: kèm danh sách kênh (chỉ cần ở trang đầu).
 */
router.get('/api/sync', requireAuth, async (req: AuthenticatedRequest, res) => {
  const raw = (req.query.cursors as string) || '{}';
  if (typeof raw !== 'string' || raw.length > MAX_QUERY_LEN) return res.status(400).json({ error: 'cursors quá lớn', code: 'BAD_REQUEST' });
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return res.status(400).json({ error: 'cursors không hợp lệ', code: 'BAD_REQUEST' });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return res.status(400).json({ error: 'cursors phải là object', code: 'BAD_REQUEST' });
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length > MAX_CURSORS) return res.status(400).json({ error: 'Quá nhiều kênh', code: 'BAD_REQUEST' });
  const cursors = new Map<string, number>();
  for (const [cid, v] of entries) {
    if (!Number.isInteger(v) || (v as number) < 0) return res.status(400).json({ error: `Con trỏ của kênh ${cid} không hợp lệ`, code: 'BAD_REQUEST' });
    cursors.set(cid, v as number);
  }

  const limitQ = Number(req.query.limit ?? DEFAULT_PER_CHANNEL);
  const PER_CHANNEL = Number.isInteger(limitQ) ? Math.min(Math.max(limitQ, 1), 200) : DEFAULT_PER_CHANNEL;

  const userId = req.user!.id;
  const memberships = await prisma.channelMember.findMany({ where: { userId }, select: { channelId: true, clearedSeq: true } });
  // Chỉ tải bù kênh client đã có con trỏ; kênh mới sẽ tải lịch sử khi mở
  const synced = memberships.filter((m) => cursors.has(m.channelId));

  const pages = await Promise.all(
    synced.map((m) =>
      prisma.message.findMany({
        where: { channelId: m.channelId, seq: { gt: Math.max(cursors.get(m.channelId)!, m.clearedSeq) } },
        orderBy: { seq: 'asc' },
        take: PER_CHANNEL + 1,
        include: MESSAGE_INCLUDE,
      }),
    ),
  );

  const messages: any[] = [];
  const nextCursors: Record<string, number> = {};
  const more: string[] = [];
  synced.forEach((m, i) => {
    const page = pages[i];
    if (page.length > PER_CHANNEL) more.push(m.channelId);
    const kept = page.slice(0, PER_CHANNEL);
    messages.push(...kept.map(formatMessage));
    nextCursors[m.channelId] = kept.length ? kept[kept.length - 1].seq : cursors.get(m.channelId)!;
  });

  const withChannels = req.query.channels !== '0';
  const channels = withChannels
    ? (await Promise.all(memberships.map((m) => getFormattedChannel(m.channelId, userId, req.user!.role)))).filter(Boolean)
    : undefined;

  res.json({
    messages,
    cursors: nextCursors,
    hasMore: more.length > 0,
    moreChannels: more,
    channels,
    online: Array.from(onlineUsers),
  });
});

export default router;
