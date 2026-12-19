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
  if (typeof targetId !== 'string' || !await prisma.user.findFirst({where:{id:targetId, locked:false},select:{id:true}})) return res.status(404).json({error:'Không tìm thấy người dùng'});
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

// Danh bạ thành viên Khoa & Lớp: tìm kiếm + lọc vai trò + phân trang phía máy chủ
router.get('/api/contacts', requireAuth, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const q = ((req.query.q as string) || '').trim();
  const role = ['STUDENT', 'LECTURER', 'ADMIN'].includes(req.query.role as string) ? (req.query.role as 'STUDENT' | 'LECTURER' | 'ADMIN') : undefined;
  const adminClass = ((req.query.adminClass as string) || '').trim();
  const cohort = ((req.query.cohort as string) || '').trim();
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const pageSize = Math.max(1, Math.min(100, parseInt(req.query.pageSize as string, 10) || 50));

  const channelId = ((req.query.channelId as string) || '').trim();
  const base: any = { id: { not: userId }, locked: false };
  if (req.query.online === 'true') base.id.in = [...onlineUsers.keys()];
  if (channelId) {
    // Thành viên cùng lớp học phần / kênh: chỉ người đang ở trong kênh đó (hoặc quản trị viên) mới xem được
    const mine = await prisma.channelMember.findUnique({ where: { channelId_userId: { channelId, userId } } });
    if (!mine && req.user!.role !== 'ADMIN') return res.status(403).json({ error: 'Bạn không ở trong kênh này', code: 'FORBIDDEN' });
    base.memberships = { some: { channelId } };
  }
  if (adminClass) base.adminClass = { equals: adminClass, mode: 'insensitive' };
  if (cohort) base.cohort = { equals: cohort, mode: 'insensitive' };
  const where: any = { ...base };
  if (role) where.role = role;
  if (q) {
    where.OR = [
      await containsFilter('User', 'name', q),
      { email: { contains: q, mode: 'insensitive' } },
      { studentCode: { contains: q, mode: 'insensitive' } },
    ];
  }

  const [total, users, grouped] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: [{ nameSearch: req.query.sort === 'ZA' ? 'desc' : 'asc' }, { name: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: { id: true, name: true, email: true, avatar: true, role: true, studentCode: true, adminClass: true, cohort: true, lastSeenAt: true },
    }),
    prisma.user.groupBy({ by: ['role'], where: base, _count: { _all: true } }),
  ]);

  const counts: Record<string, number> = { ALL: 0, STUDENT: 0, LECTURER: 0, ADMIN: 0 };
  for (const g of grouped) { counts[g.role] = g._count._all; counts.ALL += g._count._all; }

  const contacts = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    avatar: u.avatar,
    role: u.role,
    studentCode: u.studentCode,
    adminClass: u.adminClass,
    cohort: u.cohort,
    online: onlineUsers.has(u.id),
    lastSeenAt: u.lastSeenAt ? u.lastSeenAt.toISOString() : null,
  }));

  res.json({ contacts, total, page, pageSize, hasMore: page * pageSize < total, counts });
});

router.get('/api/users/search', requireAuth, async (req: AuthenticatedRequest, res) => {
  const myId = req.user!.id;
  const q = (req.query.q as string || '').trim().toLowerCase();
  if (!q) return res.json({ users: [] });

  const users = await prisma.user.findMany({
    where: {
      id: { not: myId },
      locked: false,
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
    })),
  });
});

router.get('/api/users', requireAuth, async (req: AuthenticatedRequest, res) => {
  const users = await prisma.user.findMany({
    where: {locked:false, id:{not:req.user!.id}},
    select: { id: true, name: true, email: true, avatar: true, role: true, studentCode: true },
    take: 100,
  });
  res.json({ users });
});

export default router;
