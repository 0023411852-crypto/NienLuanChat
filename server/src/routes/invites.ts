/** Liên kết mời và tham gia kênh — lưu trong PostgreSQL (bảng InviteLink), còn hiệu lực sau khi restart server */
import { Router } from 'express';
import crypto from 'crypto';
import { io } from '../core/context';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';

const router = Router();

const originOf = (req: AuthenticatedRequest) =>
  req.headers.origin || `${req.protocol}://${req.get('host') || 'localhost:5173'}`;

/** Chỉ quản trị viên hoặc chủ/điều hành viên của kênh mới quản lý liên kết mời. */
async function canManageInvite(req: AuthenticatedRequest, channelId: string) {
  if (req.user!.role === 'ADMIN') return true;
  const m = await prisma.channelMember.findUnique({ where: { channelId_userId: { channelId, userId: req.user!.id } } });
  return m?.role === 'OWNER' || m?.role === 'MODERATOR';
}

const usable = (l: { revoked: boolean; expiresAt: Date | null; maxUses: number | null; usedCount: number }) =>
  !l.revoked && (!l.expiresAt || l.expiresAt.getTime() > Date.now()) && (l.maxUses === null || l.usedCount < l.maxUses);

router.get('/api/admin/channels/:id/invite', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!(await canManageInvite(req, req.params.id))) return res.status(403).json({ error: 'Bạn không có quyền quản lý liên kết mời' });
  const links = await prisma.inviteLink.findMany({ where: { channelId: req.params.id }, orderBy: { createdAt: 'desc' } });
  const link = links.find(usable);
  res.json({
    active: !!link,
    url: link ? `${originOf(req)}/#/join/${link.code}` : '',
    expiresAt: link?.expiresAt ?? null,
    maxUses: link?.maxUses ?? null,
    usedCount: link?.usedCount ?? 0,
  });
});

router.post('/api/admin/channels/:id/invite', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channel = await prisma.channel.findUnique({ where: { id: req.params.id } });
  if (!channel) return res.status(404).json({ error: 'Kênh không tồn tại' });
  if (!(await canManageInvite(req, channel.id))) return res.status(403).json({ error: 'Bạn không có quyền quản lý liên kết mời' });

  const hours = Number(req.body?.expiresInHours);
  const maxUses = Number(req.body?.maxUses);
  const code = crypto.randomBytes(24).toString('base64url'); // 32 ký tự
  await prisma.$transaction([
    prisma.inviteLink.updateMany({ where: { channelId: channel.id, revoked: false }, data: { revoked: true } }), // chỉ 1 link hoạt động
    prisma.inviteLink.create({
      data: {
        code,
        channelId: channel.id,
        createdById: req.user!.id,
        expiresAt: hours > 0 ? new Date(Date.now() + hours * 3600_000) : null,
        maxUses: maxUses > 0 ? Math.floor(maxUses) : null,
      },
    }),
  ]);
  res.json({ ok: true, url: `${originOf(req)}/#/join/${code}` });
});

router.delete('/api/admin/channels/:id/invite', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!(await canManageInvite(req, req.params.id))) return res.status(403).json({ error: 'Bạn không có quyền quản lý liên kết mời' });
  await prisma.inviteLink.updateMany({ where: { channelId: req.params.id, revoked: false }, data: { revoked: true } });
  res.json({ ok: true });
});

router.post('/api/channels/join/:token', requireAuth, async (req: AuthenticatedRequest, res) => {
  const link = await prisma.inviteLink.findUnique({ where: { code: req.params.token } });
  if (!link || !usable(link)) {
    return res.status(404).json({ error: 'Liên kết mời không tồn tại hoặc đã hết hạn' });
  }
  const channel = await prisma.channel.findUnique({ where: { id: link.channelId } });
  if (!channel) return res.status(404).json({ error: 'Kênh không tồn tại' });

  const already = await prisma.channelMember.findUnique({
    where: { channelId_userId: { channelId: channel.id, userId: req.user!.id } },
  });
  if (!already) {
    // Tăng used_count có điều kiện (nguyên tử) để không vượt max_uses khi nhiều người bấm cùng lúc
    const ok = await prisma.$executeRaw`
      UPDATE "InviteLink" SET "usedCount" = "usedCount" + 1
      WHERE code = ${link.code} AND revoked = false
        AND ("expiresAt" IS NULL OR "expiresAt" > NOW())
        AND ("maxUses" IS NULL OR "usedCount" < "maxUses")`;
    if (!ok) return res.status(404).json({ error: 'Liên kết mời đã hết lượt hoặc hết hạn' });
    await prisma.channelMember.create({ data: { channelId: channel.id, userId: req.user!.id, role: 'MEMBER' } });
  }

  io.to(`channel:${channel.id}`).emit('channel:changed', { channelId: channel.id });
  io.to(`user:${req.user!.id}`).emit('channel:changed', { channelId: channel.id });
  res.json({ channel: { id: channel.id } });
});

export default router;
