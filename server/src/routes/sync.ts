/** Tải bù tin nhắn bị lỡ theo con trỏ từng kênh */
import { Router } from 'express';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { formatMessage, getFormattedChannel } from '../services/channels';
import { onlineUsers } from '../state/presence';

const router = Router();

router.get('/api/sync', requireAuth, async (req: AuthenticatedRequest, res) => {
  // seq đánh số riêng từng kênh -> client gửi con trỏ theo kênh: ?cursors={"<channelId>":<seq>,...}
  let cursors: Record<string, number> = {};
  try {
    const parsed = JSON.parse((req.query.cursors as string) || '{}');
    if (parsed && typeof parsed === 'object') cursors = parsed;
  } catch {
    return res.status(400).json({ error: 'cursors không hợp lệ' });
  }
  const userId = req.user!.id;
  const myChannels = await prisma.channelMember.findMany({
    where: { userId },
    select: { channelId: true },
  });
  const chIds = myChannels.map((c) => c.channelId);
  // Chỉ tải bù các kênh client đã có con trỏ; kênh mới sẽ được tải khi mở kênh
  const synced = chIds.filter((cid) => Number.isFinite(Number(cursors[cid])));

  const [missed, channels] = await Promise.all([
    synced.length
      ? prisma.message.findMany({
          where: { OR: synced.map((cid) => ({ channelId: cid, seq: { gt: Number(cursors[cid]) } })) },
          orderBy: [{ channelId: 'asc' }, { seq: 'asc' }],
          include: {
            sender: true,
            attachments: true,
            replyTo: { include: { sender: true, attachments: true } },
            mentions: { include: { user: true } },
          },
        })
      : Promise.resolve([]),
    Promise.all(chIds.map((cid) => getFormattedChannel(cid, userId, req.user!.role))),
  ]);

  res.json({
    messages: missed.map(formatMessage),
    channels: channels.filter(Boolean),
    online: Array.from(onlineUsers),
    hasMore: false,
  });
});

export default router;
