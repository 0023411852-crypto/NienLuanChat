/** Danh bạ, mở tin nhắn riêng, tìm người dùng */
import { Router } from 'express';
import { io } from '../core/context';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { getFormattedChannel } from '../services/channels';
import { createDirectChannel } from '../services/direct';
import { onlineUsers } from '../state/presence';
import { containsFilter } from '../services/search';

const router = Router();

// Tạo tin nhắn riêng
router.post('/api/direct', requireAuth, async (req: AuthenticatedRequest, res) => {
  const targetId = req.body.userId;
  const myId = req.user!.id;
  if (targetId === myId) return res.status(400).json({ error: 'Không thể tự chat với chính mình' });

  let channel = await prisma.channel.findFirst({
    where: {
      type: 'DIRECT',
      AND: [
        { members: { some: { userId: myId } } },
        { members: { some: { userId: targetId } } },
      ],
    },
    include: { members: { include: { user: true } } },
  });

  if (!channel) {
    const targetUser = await prisma.user.findUnique({ where: { id: targetId } });
    channel = await createDirectChannel(myId, targetId, targetUser?.name || 'Tin nhắn riêng');
    // Thông báo realtime cho đối phương
    const targetChannel = await getFormattedChannel(channel.id, targetId, targetUser?.role || 'STUDENT');
    io.to(`user:${targetId}`).emit('channel:upsert', { channel: targetChannel });
    io.in(`user:${targetId}`).socketsJoin(`channel:${channel.id}`);
    io.in(`user:${myId}`).socketsJoin(`channel:${channel.id}`);
  }

  const ch = await getFormattedChannel(channel.id, myId, req.user!.role);
  res.json({ channel: ch });
});

// Danh bạ thành viên Khoa & Lớp
router.get('/api/friends', requireAuth, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const users = await prisma.user.findMany({
    where: { id: { not: userId }, locked: false },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, email: true, avatar: true, role: true, studentCode: true, lastSeenAt: true },
  });

  const friends = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    avatar: u.avatar,
    role: u.role,
    studentCode: u.studentCode,
    online: onlineUsers.has(u.id),
    lastSeenAt: u.lastSeenAt ? u.lastSeenAt.toISOString() : null,
  }));

  res.json({
    friends,
    incomingRequests: [],
    outgoingRequests: [],
  });
});

router.post('/api/friends/request', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { targetUserId } = req.body;
  const myId = req.user!.id;
  if (!targetUserId || targetUserId === myId) {
    return res.status(400).json({ error: 'Yêu cầu không hợp lệ' });
  }

  let channel = await prisma.channel.findFirst({
    where: {
      type: 'DIRECT',
      AND: [
        { members: { some: { userId: myId } } },
        { members: { some: { userId: targetUserId } } },
      ],
    },
  });

  if (!channel) {
    const targetUser = await prisma.user.findUnique({ where: { id: targetUserId } });
    channel = await createDirectChannel(myId, targetUserId, targetUser?.name || 'Tin nhắn riêng');
    const targetChannel = await getFormattedChannel(channel.id, targetUserId, targetUser?.role || 'STUDENT');
    io.to(`user:${targetUserId}`).emit('channel:upsert', { channel: targetChannel });
    io.in(`user:${targetUserId}`).socketsJoin(`channel:${channel.id}`);
    io.in(`user:${myId}`).socketsJoin(`channel:${channel.id}`);
  }

  const ch = await getFormattedChannel(channel.id, myId, req.user!.role);
  io.to(`user:${myId}`).emit('channel:upsert', { channel: ch });

  res.json({ ok: true, status: 'friend', channelId: channel.id });
});

router.post('/api/friends/accept', requireAuth, async (req: AuthenticatedRequest, res) => {
  const fromId = req.body.fromUserId || req.body.targetUserId;
  const myId = req.user!.id;
  if (!fromId) return res.status(400).json({ error: 'Yêu cầu không hợp lệ' });

  let channel = await prisma.channel.findFirst({
    where: {
      type: 'DIRECT',
      AND: [
        { members: { some: { userId: myId } } },
        { members: { some: { userId: fromId } } },
      ],
    },
  });

  if (!channel) {
    const targetUser = await prisma.user.findUnique({ where: { id: fromId } });
    channel = await createDirectChannel(myId, fromId, targetUser?.name || 'Tin nhắn riêng');
    const targetChannel = await getFormattedChannel(channel.id, fromId, targetUser?.role || 'STUDENT');
    io.to(`user:${fromId}`).emit('channel:upsert', { channel: targetChannel });
    io.in(`user:${fromId}`).socketsJoin(`channel:${channel.id}`);
    io.in(`user:${myId}`).socketsJoin(`channel:${channel.id}`);
  }

  const ch = await getFormattedChannel(channel.id, myId, req.user!.role);
  res.json({ ok: true, channel: ch });
});

router.post('/api/friends/decline', requireAuth, async (_req, res) => {
  res.json({ ok: true });
});

router.delete('/api/friends/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const myId = req.user!.id;
  const targetId = req.params.id;
  if (!targetId || targetId === myId) return res.status(400).json({ error: 'Yêu cầu không hợp lệ' });

  res.json({ ok: true });
});

router.get('/api/users/search', requireAuth, async (req: AuthenticatedRequest, res) => {
  const myId = req.user!.id;
  const q = (req.query.q as string || '').trim().toLowerCase();
  if (!q) return res.json({ users: [] });

  const users = await prisma.user.findMany({
    where: {
      id: { not: myId },
      OR: [
        await containsFilter('User', 'name', q),
        { email: { contains: q, mode: 'insensitive' } },
        { studentCode: { contains: q, mode: 'insensitive' } },
      ],
    },
    take: 20,
  });

  res.json({
    users: users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      avatar: u.avatar,
      role: u.role,
      studentCode: u.studentCode,
      online: onlineUsers.has(u.id),
      friendStatus: 'friend',
    })),
  });
});

router.get('/api/users', requireAuth, async (_req, res) => {
  const users = await prisma.user.findMany({
    select: { id: true, name: true, email: true, avatar: true, role: true, studentCode: true },
    take: 100,
  });
  res.json({ users });
});

export default router;
