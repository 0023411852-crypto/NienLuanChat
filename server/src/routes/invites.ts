/** Liên kết mời và tham gia kênh (lưu trong bảng invite_links -> không mất khi server khởi động lại) */
import { Router } from 'express';
import crypto from 'crypto';
import { io } from '../core/context';
import { joinChannelRoom } from '../services/sessions';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { checkChannelAccess } from '../services/channels';

const router = Router();

/** Liên kết còn dùng được: chưa thu hồi, chưa hết hạn, chưa hết lượt. */
const usable = (l: { revoked: boolean; expiresAt: Date | null; maxUses: number | null; usedCount: number }) =>
  !l.revoked && (!l.expiresAt || l.expiresAt > new Date()) && (l.maxUses == null || l.usedCount < l.maxUses);

function inviteUrl(req: AuthenticatedRequest, code: string) {
  const host = req.get('host') || 'localhost:5173';
  const origin = req.headers.origin || `${req.protocol}://${host}`;
  return `${origin}/#/join/${code}`;
}

/** Chỉ người quản lý kênh (chủ/phó nhóm, GV của lớp, ADMIN) mới tạo/xem/thu hồi liên kết; không áp dụng cho DM và kênh thông báo. */
async function requireInviteManager(req: AuthenticatedRequest, res: any): Promise<boolean> {
  const access = await checkChannelAccess(req.params.id, req.user!.id, req.user!.role);
  if (!access.channel) { res.status(404).json({ error: 'Kênh không tồn tại', code: 'NOT_FOUND' }); return false; }
  if (!['COMMUNITY', 'CLASS'].includes(access.channel.type)) {
    res.status(400).json({ error: 'Kênh này không dùng liên kết mời', code: 'BAD_REQUEST' }); return false;
  }
  if (!access.canManage) { res.status(403).json({ error: 'Bạn không có quyền quản lý liên kết mời của kênh này', code: 'FORBIDDEN' }); return false; }
  return true;
}

async function currentLink(channelId: string) {
  const links = await prisma.inviteLink.findMany({ where: { channelId, revoked: false }, orderBy: { createdAt: 'desc' } });
  return links.find(usable) ?? null;
}

router.get('/api/admin/channels/:id/invite', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!(await requireInviteManager(req, res))) return;
  const link = await currentLink(req.params.id);
  res.json({ active: !!link, url: link ? inviteUrl(req, link.code) : '' });
});

// Tạo liên kết mới (liên kết cũ của kênh bị thu hồi). Tuỳ chọn: expiresInHours, maxUses
router.post('/api/admin/channels/:id/invite', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!(await requireInviteManager(req, res))) return;
  const channel = (await prisma.channel.findUnique({ where: { id: req.params.id } }))!;
  if (channel.archived) return res.status(400).json({ error: 'Kênh đã lưu trữ', code: 'BAD_REQUEST' });

  const hours = Number(req.body?.expiresInHours);
  const maxUses = Number(req.body?.maxUses);
  const code = crypto.randomBytes(24).toString('base64url'); // 32 ký tự
  await prisma.$transaction([
    prisma.inviteLink.updateMany({ where: { channelId: channel.id, revoked: false }, data: { revoked: true } }),
    prisma.inviteLink.create({
      data: {
        code,
        channelId: channel.id,
        createdBy: req.user!.id,
        expiresAt: Number.isFinite(hours) && hours > 0 ? new Date(Date.now() + hours * 3_600_000) : null,
        maxUses: Number.isInteger(maxUses) && maxUses > 0 ? maxUses : null,
      },
    }),
  ]);
  res.json({ ok: true, url: inviteUrl(req, code) });
});

router.delete('/api/admin/channels/:id/invite', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!(await requireInviteManager(req, res))) return;
  await prisma.inviteLink.updateMany({ where: { channelId: req.params.id, revoked: false }, data: { revoked: true } });
  res.json({ ok: true });
});

router.post('/api/channels/join/:token', requireAuth, async (req: AuthenticatedRequest, res) => {
  const link = await prisma.inviteLink.findUnique({ where: { code: req.params.token } });
  if (!link || !usable(link)) {
    return res.status(404).json({ error: 'Liên kết mời không tồn tại hoặc đã hết hạn' });
  }
  const channelId = link.channelId;
  const userId = req.user!.id;
  const channel = await prisma.channel.findUnique({ where: { id: channelId }, select: { type: true, archived: true } });
  if (!channel || channel.archived || !['COMMUNITY', 'CLASS'].includes(channel.type)) {
    return res.status(404).json({ error: 'Liên kết mời không tồn tại hoặc đã hết hạn' });
  }

  const already = await prisma.channelMember.findUnique({ where: { channelId_userId: { channelId, userId } } });
  if (!already) {
    // Tăng lượt dùng có điều kiện (chống vượt maxUses khi nhiều người bấm cùng lúc)
    const used = await prisma.$executeRaw`
      UPDATE "invite_links" SET "usedCount" = "usedCount" + 1
      WHERE code = ${link.code} AND revoked = false
        AND ("maxUses" IS NULL OR "usedCount" < "maxUses")
        AND ("expiresAt" IS NULL OR "expiresAt" > NOW())`;
    if (!used) return res.status(404).json({ error: 'Liên kết mời không tồn tại hoặc đã hết hạn' });
    await prisma.channelMember.upsert({
      where: { channelId_userId: { channelId, userId } },
      create: { channelId, userId, role: 'MEMBER' },
      update: {},
    });
    joinChannelRoom(userId, channelId);
  }

  io.to(`channel:${channelId}`).emit('channel:changed', { channelId });
  io.to(`user:${userId}`).emit('channel:changed', { channelId });
  res.json({ channel: { id: channelId } });
});

export default router;
