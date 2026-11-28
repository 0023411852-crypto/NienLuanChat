/** Liên kết mời và tham gia kênh */
import { Router } from 'express';
import { channelInviteTokens, inviteTokenToChannel } from '../state/invites';
import crypto from 'crypto';
import { io } from '../core/context';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';

const router = Router();

// Liên kết mời & tham gia kênh (Invite / Join)

router.get('/api/admin/channels/:id/invite', requireAuth, async (req: AuthenticatedRequest, res) => {
  const token = channelInviteTokens.get(req.params.id);
  const host = req.get('host') || 'localhost:5173';
  const origin = req.headers.origin || `${req.protocol}://${host}`;
  res.json({
    active: !!token,
    url: token ? `${origin}/#/join/${token}` : '',
  });
});

router.post('/api/admin/channels/:id/invite', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channel = await prisma.channel.findUnique({ where: { id: req.params.id } });
  if (!channel) return res.status(404).json({ error: 'Kênh không tồn tại' });

  const token = crypto.randomBytes(32).toString('base64url');
  const old = channelInviteTokens.get(channel.id);
  if (old) inviteTokenToChannel.delete(old);

  channelInviteTokens.set(channel.id, token);
  inviteTokenToChannel.set(token, channel.id);

  const host = req.get('host') || 'localhost:5173';
  const origin = req.headers.origin || `${req.protocol}://${host}`;
  const url = `${origin}/#/join/${token}`;
  res.json({ ok: true, url });
});

router.delete('/api/admin/channels/:id/invite', requireAuth, async (req: AuthenticatedRequest, res) => {
  const token = channelInviteTokens.get(req.params.id);
  if (token) {
    inviteTokenToChannel.delete(token);
    channelInviteTokens.delete(req.params.id);
  }
  res.json({ ok: true });
});

router.post('/api/channels/join/:token', requireAuth, async (req: AuthenticatedRequest, res) => {
  const token = req.params.token;
  const channelId = inviteTokenToChannel.get(token);
  if (!channelId) {
    return res.status(404).json({ error: 'Liên kết mời không tồn tại hoặc đã hết hạn' });
  }
  const channel = await prisma.channel.findUnique({ where: { id: channelId } });
  if (!channel) {
    return res.status(404).json({ error: 'Kênh không tồn tại' });
  }

  await prisma.channelMember.upsert({
    where: { channelId_userId: { channelId: channel.id, userId: req.user!.id } },
    create: { channelId: channel.id, userId: req.user!.id, role: 'MEMBER' },
    update: {},
  });

  io.to(`channel:${channel.id}`).emit('channel:changed', { channelId: channel.id });
  io.to(`user:${req.user!.id}`).emit('channel:changed', { channelId: channel.id });
  res.json({ channel: { id: channel.id } });
});

export default router;
