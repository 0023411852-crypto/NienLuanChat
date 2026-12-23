import crypto from 'crypto';
/** Quản trị: thống kê, người dùng, kênh, thành viên */
import { Router } from 'express';
import { io } from '../core/context';
import { prisma } from '../db/prisma';
import { isValidEmail, normalizeEmail } from '../config';
import { joinChannelRoom, leaveChannelRoom, refreshSocketUser, revokeSessions } from '../services/sessions';
import { checkChannelAccess } from '../services/channels';
import { AuthenticatedRequest, hashPassword, requireAuth } from '../middleware/auth';
import { getFormattedChannel } from '../services/channels';
import { bannedUserIds } from '../state/moderation';
import { onlineUsers } from '../state/presence';
import { containsFilter } from '../services/search';

const router = Router();

/** Không bao giờ trả hash mật khẩu / tokenVersion ra ngoài. */
function publicUser<T extends { password?: unknown; tokenVersion?: unknown }>(u: T) {
  const { password: _p, tokenVersion: _t, ...rest } = u;
  return rest;
}

// Admin endpoints - Thống kê hệ thống
router.get('/api/admin/stats', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (req.user!.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Chỉ quản trị viên mới có quyền xem thống kê' });
  }

  try {
    const [
      usersByRole,
      lockedUsers,
      channelsByType,
      archivedChannels,
      messagesCount,
      filesCount,
      filesSizeAgg,
      pushSubscriptionsCount,
    ] = await Promise.all([
      prisma.user.groupBy({ by: ['role'], _count: { id: true } }),
      prisma.user.count({ where: { locked: true } }),
      prisma.channel.groupBy({ where: { deletedAt: null }, by: ['type'], _count: { id: true } }),
      prisma.channel.count({ where: { archived: true } }),
      prisma.message.count(),
      prisma.attachment.count(),
      prisma.attachment.aggregate({ _sum: { size: true } }),
      prisma.pushSubscription.count(),
    ]);

    const users: Record<string, number> = {};
    usersByRole.forEach((u) => {
      users[u.role] = u._count.id;
    });

    const channels: Record<string, number> = {};
    channelsByType.forEach((c) => {
      channels[c.type] = c._count.id;
    });

    // Tin nhắn hôm nay
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const messagesToday = await prisma.message.count({
      where: { createdAt: { gte: todayStart } },
    });

    // Tin nhắn 7 ngày gần đây
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    const recentMessages = await prisma.message.findMany({
      where: { createdAt: { gte: sevenDaysAgo } },
      select: { createdAt: true, channelId: true },
    });

    // Khoá ngày theo GIỜ ĐỊA PHƯƠNG (toISOString dùng UTC nên lệch 1 ngày ở UTC+7)
    const localDay = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const dayMap: Record<string, number> = {};
    for (let i = 0; i < 7; i++) {
      const d = new Date(sevenDaysAgo);
      d.setDate(d.getDate() + i);
      const dayStr = localDay(d);
      dayMap[dayStr] = 0;
    }
    recentMessages.forEach((m) => {
      const dayStr = localDay(m.createdAt);
      if (dayMap[dayStr] !== undefined) dayMap[dayStr]++;
    });
    const messagesPerDay = Object.entries(dayMap).map(([day, count]) => ({ day, count }));

    // Kênh sôi nổi nhất 7 ngày
    const channelCounts: Record<string, number> = {};
    recentMessages.forEach((m) => {
      channelCounts[m.channelId] = (channelCounts[m.channelId] || 0) + 1;
    });
    const sortedChannels = Object.entries(channelCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    const topChannelDetails = await prisma.channel.findMany({
      where: { id: { in: sortedChannels.map(([cid]) => cid) } },
      select: { id: true, name: true, courseCode: true, type: true },
    });
    const topChannels = sortedChannels.map(([cid, n]) => {
      const ch = topChannelDetails.find((c) => c.id === cid);
      return {
        id: cid,
        name: ch?.name || 'Kênh',
        courseCode: ch?.courseCode || null,
        type: ch?.type || 'CLASS',
        n,
      };
    });

    res.json({
      users,
      lockedUsers,
      channels,
      archivedChannels,
      messages: messagesCount,
      messagesToday,
      files: filesCount,
      filesSize: filesSizeAgg._sum.size || 0,
      online: onlineUsers.size,
      pushSubscriptions: pushSubscriptionsCount,
      messagesPerDay,
      topChannels,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Lỗi lấy dữ liệu thống kê' });
  }
});

/** Chuỗi rỗng / toàn khoảng trắng -> null (để cột unique chỉ ràng buộc khi có giá trị) */
function cleanStr(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

router.get('/api/admin/overview', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (req.user!.role !== 'ADMIN') return res.sendStatus(403);
  const [usersCount, channelsCount, messagesCount] = await Promise.all([
    prisma.user.count(),
    prisma.channel.count(),
    prisma.message.count(),
  ]);
  res.json({
    usersCount,
    channelsCount,
    messagesCount,
    onlineCount: onlineUsers.size,
  });
});

router.get('/api/admin/users', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (req.user!.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Chỉ quản trị viên mới có quyền xem danh sách tài khoản' });
  }

  const q = ((req.query.q as string) || '').trim();
  const role = req.query.role as any;
  const locked = req.query.locked === 'true' ? true : req.query.locked === 'false' ? false : undefined;
  const adminClass = ((req.query.adminClass as string) || '').trim();
  const cohort = ((req.query.cohort as string) || '').trim();
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const pageSize = Math.max(1, Math.min(100, parseInt(req.query.pageSize as string, 10) || 15));

  const where: any = {};
  if (role) where.role = role;
  if (adminClass) where.adminClass = { equals: adminClass, mode: 'insensitive' };
  if (cohort) where.cohort = { equals: cohort, mode: 'insensitive' };
  if (locked !== undefined) where.locked = locked;
  if (q) {
    where.OR = [
      await containsFilter('User', 'name', q),
      { email: { contains: q, mode: 'insensitive' } },
      { studentCode: { contains: q, mode: 'insensitive' } },
    ];
  }

  const [total, userList] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        _count: {
          select: { messages: true, memberships: true },
        },
      },
    }),
  ]);

  const users = userList.map((u) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    studentCode: u.studentCode,
    adminClass: u.adminClass,
    cohort: u.cohort,
    avatar: u.avatar,
    locked: u.locked,
    lastSeenAt: u.lastSeenAt ? u.lastSeenAt.toISOString() : null,
    createdAt: u.createdAt.toISOString(),
    online: onlineUsers.has(u.id),
    _count: u._count,
  }));

  res.json({ users, total, pageSize });
});

router.post('/api/admin/users', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (req.user!.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Chỉ quản trị viên mới có quyền tạo người dùng' });
  }
  const { name, role, password } = req.body;
  const studentCode = cleanStr(req.body?.studentCode)?.toUpperCase() ?? null;
  const adminClass = cleanStr(req.body?.adminClass);
  const cohort = cleanStr(req.body?.cohort);
  const email = normalizeEmail(req.body?.email);
  if (!isValidEmail(email) || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Email hoặc tên không hợp lệ', code: 'BAD_REQUEST' });
  }
  if (role !== undefined && !['STUDENT', 'LECTURER', 'ADMIN'].includes(role)) {
    return res.status(400).json({ error: 'Vai trò không hợp lệ', code: 'BAD_REQUEST' });
  }
  if (await prisma.user.findUnique({ where: { email } })) {
    return res.status(400).json({ error: 'Email này đã được sử dụng', code: 'BAD_REQUEST' });
  }
  if (studentCode && (await prisma.user.findFirst({ where: { studentCode: { equals: studentCode, mode: 'insensitive' } } }))) {
    return res.status(409).json({ error: `MSSV ${studentCode} đã tồn tại`, code: 'DUPLICATE_STUDENT_CODE' });
  }
  const pw = password || 'KhoaChat@123';
  const user = await prisma.user.create({
    data: {
      name: name.trim(),
      email,
      role: role || 'STUDENT',
      studentCode,
      adminClass,
      cohort,
      password: await hashPassword(pw),
    },
  });
  res.json({ user: publicUser(user), password: pw });
});

router.post('/api/admin/users/:id/reset-password', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (req.user!.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Chỉ quản trị viên mới có quyền đặt lại mật khẩu' });
  }

  const newPassword = `Khoa@${crypto.randomBytes(6).toString('base64url')}`; // ngẫu nhiên an toàn (không dùng Math.random)

  await prisma.user.update({
    where: { id: req.params.id },
    data: { password: await hashPassword(newPassword) },
  });
  await revokeSessions(req.params.id, 'Mật khẩu đã được đặt lại'); // phiên cũ hết hiệu lực

  res.json({ password: newPassword });
});

router.patch('/api/admin/users/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (req.user!.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Chỉ quản trị viên mới có quyền chỉnh sửa tài khoản' });
  }
  const { name, email, role, locked } = req.body;
  const studentCode = req.body.studentCode !== undefined ? (cleanStr(req.body.studentCode)?.toUpperCase() ?? null) : undefined;
  const adminClass = req.body.adminClass !== undefined ? cleanStr(req.body.adminClass) : undefined;
  const cohort = req.body.cohort !== undefined ? cleanStr(req.body.cohort) : undefined;
  if (role !== undefined && !['STUDENT', 'LECTURER', 'ADMIN'].includes(role)) {
    return res.status(400).json({ error: 'Vai trò không hợp lệ', code: 'BAD_REQUEST' });
  }
  if (studentCode) {
    const dup = await prisma.user.findFirst({ where: { studentCode: { equals: studentCode, mode: 'insensitive' } } });
    if (dup && dup.id !== req.params.id) {
      return res.status(409).json({ error: `MSSV ${studentCode} đã tồn tại`, code: 'DUPLICATE_STUDENT_CODE' });
    }
  }
  const user = await prisma.user.update({
    where: { id: req.params.id },
    data: {
      name: name !== undefined ? name : undefined,
      email: email !== undefined ? email : undefined,
      role: role !== undefined ? role : undefined,
      studentCode,
      adminClass,
      cohort,
      locked: locked !== undefined ? locked : undefined,
    },
  });
  if (locked) {
    await revokeSessions(user.id, 'Tài khoản đã bị khoá'); // ngắt mọi socket + JWT cũ không dùng lại được
  } else if (role !== undefined || name !== undefined || email !== undefined) {
    await refreshSocketUser(user.id); // socket đang mở dùng vai trò mới ngay
  }
  res.json({ user: publicUser(user) });
});

router.post('/api/admin/users/import', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (req.user!.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Chỉ quản trị viên mới có quyền nhập tài khoản' });
  }
  const { csv, defaultPassword, channelId } = req.body;
  if (!csv) return res.status(400).json({ error: 'Nội dung CSV rỗng' });

  const lines = (csv as string).split('\n').map((l) => l.trim()).filter(Boolean);
  let created = 0;
  let addedToChannel = 0;
  const skipped: any[] = [];
  const pw = defaultPassword || 'SinhVien@123';

  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(/[,;]/).map((p) => p.trim());
    if (i === 0 && parts[0].toLowerCase() === 'email') continue; // header
    const [rawEmail, name, rawCode, rawClass, rawCohort] = parts;
    const email = normalizeEmail(rawEmail);
    const studentCode = cleanStr(rawCode)?.toUpperCase() ?? null;
    if (!isValidEmail(email) || !name) {
      skipped.push({ line: i + 1, email: email || 'unknown', reason: 'Thiếu email hoặc tên' });
      continue;
    }
    try {
      let u = await prisma.user.findUnique({ where: { email } });
      if (u && (!channelId || (studentCode && studentCode !== u.studentCode?.trim().toUpperCase()))) {
        skipped.push({ line: i+1, email, reason: 'Email đã tồn tại hoặc MSSV không khớp' });
        continue;
      }
      if (!u) {
        if (studentCode && (await prisma.user.findFirst({ where: { studentCode: { equals: studentCode, mode: 'insensitive' } } }))) {
          skipped.push({ line: i + 1, email, reason: `MSSV ${studentCode} đã tồn tại` });
          continue;
        }
        u = await prisma.user.create({
          data: {
            email,
            name,
            studentCode,
            adminClass: cleanStr(rawClass),
            cohort: cleanStr(rawCohort),
            role: 'STUDENT',
            password: await hashPassword(pw),
          },
        });
        created++;
      }
      if (channelId) {
        await prisma.channelMember.upsert({
          where: { channelId_userId: { channelId, userId: u.id } },
          create: { channelId, userId: u.id, role: 'MEMBER' },
          update: {},
        });
        joinChannelRoom(u.id, channelId);
        addedToChannel++;
      }
    } catch (e: any) {
      skipped.push({ line: i + 1, email, reason: e.message });
    }
  }

  res.json({ created, skipped, addedToChannel });
});

router.get('/api/admin/channels', requireAuth, async (req: AuthenticatedRequest, res) => {
  const type = req.query.type as string | undefined;
  const archived = req.query.archived === 'true' ? true : req.query.archived === 'false' ? false : undefined;
  const q = ((req.query.q as string) || '').trim();

  if (req.user!.role === 'STUDENT' || type === 'DIRECT') return res.sendStatus(403);
  let where: any = { type: { not: 'DIRECT' } };
  if (type) where.type = type;
  if (archived !== undefined) where.archived = archived;
  if (q) {
    where.OR = [
      await containsFilter('Channel', 'name', q),
      { courseCode: { contains: q, mode: 'insensitive' } },
    ];
  }
  const semester = ((req.query.semester as string) || '').trim();
  const academicYear = ((req.query.academicYear as string) || '').trim();
  if (semester) where.semester = semester;
  if (academicYear) where.academicYear = academicYear;

  // Nếu người gọi là LECTURER, chỉ hiện các kênh họ quản lý hoặc làm thành viên
  if (req.user!.role === 'LECTURER') {
    where.AND = [{ OR: [
      { type: 'CLASS', members: { some: { userId: req.user!.id, role: 'OWNER' } } },
      { type: { not: 'CLASS' }, members: { some: { userId: req.user!.id, role: { in: ['OWNER', 'MODERATOR'] } } } }
    ] }];
  }

  const rawChannels = await prisma.channel.findMany({
    where,
    include: {
      members: { include: { user: true } },
      _count: { select: { messages: true, members: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  const channels = rawChannels.map((c) => ({
    id: c.id,
    type: c.type,
    name: c.name,
    courseCode: c.courseCode,
    semester: c.semester,
    academicYear: c.academicYear,
    description: c.description,
    archived: c.archived,
    createdAt: c.createdAt.toISOString(),
    memberCount: c._count.members,
    messageCount: c._count.messages,
    managers: c.members
      .filter((m) => c.type === 'CLASS' ? m.user.role === 'LECTURER' && m.role === 'OWNER' : m.role === 'OWNER' || m.role === 'MODERATOR')
      .map((m) => ({ id: m.user.id, name: m.user.name, role: m.role })),
  }));

  res.json({ channels });
});

router.post('/api/admin/channels', requireAuth, async (req: AuthenticatedRequest, res) => {
  // Chỉ quản trị viên được tạo kênh lớp/thông báo (kênh cộng đồng do người dùng tự tạo qua /api/channels/community)
  if (req.user!.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Chỉ quản trị viên mới có quyền tạo kênh', code: 'FORBIDDEN' });
  }
  const { type, name, courseCode, description, ownerIds, addAllUsers } = req.body;
  if (!['CLASS','ANNOUNCEMENT'].includes(type ?? 'CLASS')) return res.sendStatus(400);
  if (ownerIds !== undefined) {
    if (!Array.isArray(ownerIds) || ownerIds.some(id => typeof id !== 'string') ||
        await prisma.user.count({where:{id:{in:ownerIds},role:'LECTURER',locked:false}}) !== ownerIds.length)
      return res.status(400).json({error:'Chọn giảng viên phụ trách hợp lệ'});
  }
  const semester = req.body.semester ? String(req.body.semester).trim() : null;
  const academicYear = req.body.academicYear ? String(req.body.academicYear).trim() : null;
  const channel = await prisma.channel.create({
    data: {
      type: type || 'CLASS',
      name,
      courseCode: courseCode || null,
      semester,
      academicYear,
      description: description || null,
      members: {
        create: (ownerIds ?? []).map((userId: string) => ({ userId, role: 'OWNER' })),
      },
    },
  });

  if (addAllUsers) {
    const allUsers = await prisma.user.findMany({
      where: { locked: false, role: { in: ['LECTURER', 'STUDENT'] } },
      select: { id: true },
    });
    for (const u of allUsers) {
      await prisma.channelMember.upsert({
        where: { channelId_userId: { channelId: channel.id, userId: u.id } },
        create: { channelId: channel.id, userId: u.id, role: 'MEMBER' },
        update: {},
      });
      joinChannelRoom(u.id, channel.id);
    }
  }

  const ch = await getFormattedChannel(channel.id, req.user!.id, req.user!.role);
  res.json({ channel: ch });
});

router.patch('/api/admin/channels/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { name, description, courseCode, archived } = req.body;
  const semester = req.body.semester !== undefined ? (req.body.semester ? String(req.body.semester).trim() : null) : undefined;
  const academicYear = req.body.academicYear !== undefined ? (req.body.academicYear ? String(req.body.academicYear).trim() : null) : undefined;
  // Quản lý kênh (admin, chủ/quản lý kênh, giảng viên của lớp) mới được sửa; mã học phần và lưu trữ chỉ dành cho admin
  const access = await checkChannelAccess(req.params.id, req.user!.id, req.user!.role);
  if (!access.channel) return res.status(404).json({ error: 'Kênh không tồn tại' });
  if (!access.canManage || (access.channel.type !== 'COMMUNITY' && req.user!.role !== 'ADMIN')) return res.status(403).json({ error: 'Bạn không có quyền chỉnh sửa kênh này', code: 'FORBIDDEN' });
  if ((courseCode !== undefined || archived !== undefined || semester !== undefined || academicYear !== undefined) && req.user!.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Chỉ quản trị viên mới được đổi mã học phần hoặc lưu trữ kênh', code: 'FORBIDDEN' });
  }
  const updated = await prisma.channel.update({
    where: { id: req.params.id },
    data: {
      name: name !== undefined ? name : undefined,
      description: description !== undefined ? description : undefined,
      courseCode: courseCode !== undefined ? courseCode : undefined,
      semester,
      academicYear,
      archived: archived !== undefined ? archived : undefined,
    },
  });
  io.to(`channel:${updated.id}`).emit('channel:changed', { channelId: updated.id });
  const ch = await getFormattedChannel(updated.id, req.user!.id, req.user!.role);
  res.json({ channel: ch });
});

router.delete('/api/admin/channels/:id/class', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (req.user!.role !== 'ADMIN') return res.sendStatus(403);
  const id = req.params.id;
  const result = await prisma.channel.updateMany({
    where: { id, type: 'CLASS', deletedAt: null },
    data: { deletedAt: new Date(), archived: true },
  });
  if (!result.count) return res.status(404).json({ error: 'Không tìm thấy nhóm học phần' });

  const room = `channel:${id}`;
  io.to(room).emit('channel:removed', { channelId: id });
  io.in(room).socketsLeave(room);
  res.json({ ok: true });
});

router.delete('/api/admin/channels/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channel = await prisma.channel.findUnique({
    where: { id: req.params.id },
    include: { members: true },
  });
  if (!channel) return res.status(404).json({ error: 'Kênh không tồn tại' });

  const myMembership = channel.members.find((m) => m.userId === req.user!.id);
  if (channel.type === 'DIRECT') return res.sendStatus(403);
  const canDelete = req.user!.role === 'ADMIN' || myMembership?.role === 'OWNER';
  if (!canDelete) {
    return res.status(403).json({ error: 'Chỉ chủ nhóm hoặc quản trị viên mới có quyền giải tán nhóm' });
  }

  // Kênh thông báo khoa & kênh lớp học phần chỉ ADMIN mới được xoá
  if ((channel.type === 'ANNOUNCEMENT' || channel.type === 'CLASS') && req.user!.role !== 'ADMIN') {
    return res.status(403).json({
      error: `Kênh ${channel.type === 'ANNOUNCEMENT' ? 'thông báo khoa' : 'lớp học phần'} chỉ có quản trị viên hệ thống mới được phép giải tán`,
    });
  }

  // Giữ kênh, thành viên, tin nhắn và tệp để không làm giảm số liệu lịch sử.
  await prisma.channel.update({ where: { id: channel.id }, data: { archived: true } });
  io.to(`channel:${channel.id}`).emit('channel:changed', { channelId: channel.id });
  const formatted = await getFormattedChannel(channel.id, req.user!.id, req.user!.role);
  res.json({ ok: true, archived: true, channel: formatted });
});

// Tra cứu người dùng cho việc gán quản lý / tạo kênh
router.get('/api/users/lookup', requireAuth, async (req: AuthenticatedRequest, res) => {
  const q = ((req.query.q as string) || '').trim();
  const role = req.query.role as any;
  let where: any = { locked: false };
  if (role) where.role = role;
  if (q) {
    where.OR = [
      await containsFilter('User', 'name', q),
      { email: { contains: q, mode: 'insensitive' } },
      { studentCode: { contains: q, mode: 'insensitive' } },
    ];
  }
  const users = await prisma.user.findMany({
    where,
    select: { id: true, name: true, email: true, role: true, studentCode: true, avatar: true },
    take: 30,
    orderBy: { name: 'asc' },
  });
  res.json({ users });
});

// Quản lý thành viên kênh (Dùng cho cả Admin và Chủ/Quản lý kênh trong thanh bên)
router.get('/api/admin/channels/:id/members', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channel = await prisma.channel.findUnique({
    where: { id: req.params.id },
    include: {
      members: {
        include: { user: true },
        orderBy: { user: { name: 'asc' } },
      },
    },
  });
  if (!channel) return res.status(404).json({ error: 'Kênh không tồn tại' });

  const myMembership = channel.members.find((m) => m.userId === req.user!.id);
  // GV chỉ quản lý lớp học phần mình là thành viên (được giao), không phải mọi kênh
  const canManage = (await checkChannelAccess(channel.id, req.user!.id, req.user!.role)).canManage;
  if (!canManage) {
    return res.status(403).json({ error: 'Bạn không có quyền xem hoặc quản lý thành viên kênh này' });
  }

  const banned = await bannedUserIds(channel.id);
  const members = channel.members.map((m) => ({
    id: m.user.id,
    name: m.user.name,
    email: m.user.email,
    role: m.user.role,
    studentCode: m.user.studentCode,
    avatar: m.user.avatar,
    locked: m.user.locked,
    memberRole: m.role,
    isMuted: banned.has(m.user.id),
  }));

  res.json({
    channel: {
      id: channel.id,
      name: channel.name,
      courseCode: channel.courseCode,
      type: channel.type,
      createdById: null,
      isChannelLocked: channel.chatLocked,
      canManage,
    },
    members,
  });
});

router.post('/api/admin/channels/:id/members', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channel = await prisma.channel.findUnique({
    where: { id: req.params.id },
    include: { members: true },
  });
  if (!channel) return res.status(404).json({ error: 'Kênh không tồn tại' });

  const myMembership = channel.members.find((m) => m.userId === req.user!.id);
  // GV chỉ quản lý lớp học phần mình là thành viên (được giao), không phải mọi kênh
  const canManage = (await checkChannelAccess(channel.id, req.user!.id, req.user!.role)).canManage;
  if (!canManage) {
    return res.status(403).json({ error: 'Bạn không có quyền thêm thành viên' });
  }

  const { userIds = [], identifiers = [] } = req.body;
  let added = 0;
  let alreadyMember = 0;
  let skippedAdmins = 0;
  const notFound: string[] = [];

  const currentMemberSet = new Set(channel.members.map((m) => m.userId));

  if (Array.isArray(userIds)) {
    for (const uid of userIds) {
      if (currentMemberSet.has(uid)) {
        alreadyMember++;
        continue;
      }
      const u = await prisma.user.findUnique({ where: { id: uid } });
      if (u?.role === 'ADMIN') {
        skippedAdmins++;
        continue;
      }
      if (!u) {
        notFound.push(uid);
        continue;
      }
      await prisma.channelMember.create({
        data: { channelId: channel.id, userId: uid, role: 'MEMBER' },
      });
      currentMemberSet.add(uid);
      joinChannelRoom(uid, channel.id);
      added++;
      io.to(`user:${uid}`).emit('channel:changed', { channelId: channel.id });
    }
  }

  if (Array.isArray(identifiers)) {
    for (const ident of identifiers) {
      const trimmed = String(ident).trim();
      if (!trimmed) continue;
      const u = await prisma.user.findFirst({
        where: {
          OR: [
            { email: { equals: trimmed, mode: 'insensitive' } },
            { studentCode: { equals: trimmed, mode: 'insensitive' } },
          ],
        },
      });
      if (u?.role === 'ADMIN') {
        skippedAdmins++;
        continue;
      }
      if (!u) {
        notFound.push(trimmed);
        continue;
      }
      if (currentMemberSet.has(u.id)) {
        alreadyMember++;
        continue;
      }
      await prisma.channelMember.create({
        data: { channelId: channel.id, userId: u.id, role: 'MEMBER' },
      });
      currentMemberSet.add(u.id);
      joinChannelRoom(u.id, channel.id);
      added++;
      io.to(`user:${u.id}`).emit('channel:changed', { channelId: channel.id });
    }
  }

  io.to(`channel:${channel.id}`).emit('channel:changed', { channelId: channel.id });

  res.json({ added, alreadyMember, notFound, skippedAdmins });
});

router.patch('/api/admin/channels/:id/members/:userId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channel = await prisma.channel.findUnique({
    where: { id: req.params.id },
    include: { members: true },
  });
  if (!channel) return res.status(404).json({ error: 'Kênh không tồn tại' });

  const myMembership = channel.members.find((m) => m.userId === req.user!.id);
  const canManage = channel.type !== 'DIRECT' && (req.user!.role === 'ADMIN' || (channel.type === 'COMMUNITY' && myMembership?.role === 'OWNER')); // DM: không thêm/bớt/đổi vai trò
  if (!canManage) {
    return res.status(403).json({ error: 'Bạn không có quyền đổi vai trò thành viên' });
  }

  const { role } = req.body;
  if (!role || !['OWNER', 'MODERATOR', 'MEMBER'].includes(role)) {
    return res.status(400).json({ error: 'Vai trò không hợp lệ' });
  }

  if (channel.type === 'CLASS' && role !== 'MEMBER' &&
      (role !== 'OWNER' || !await prisma.user.findFirst({where:{id:req.params.userId,role:'LECTURER',locked:false}})))
    return res.status(400).json({error:'Chỉ phân công giảng viên phụ trách lớp'});
  await prisma.channelMember.update({
    where: {
      channelId_userId: {
        channelId: req.params.id,
        userId: req.params.userId,
      },
    },
    data: { role },
  });

  io.to(`channel:${req.params.id}`).emit('channel:changed', { channelId: req.params.id });
  io.to(`user:${req.params.userId}`).emit('channel:changed', { channelId: req.params.id });
  res.json({ ok: true });
});

router.delete('/api/admin/channels/:id/members/:userId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channel = await prisma.channel.findUnique({
    where: { id: req.params.id },
    include: { members: true },
  });
  if (!channel) return res.status(404).json({ error: 'Kênh không tồn tại' });

  const myMembership = channel.members.find((m) => m.userId === req.user!.id);
  const canManage = channel.type !== 'DIRECT' && (req.user!.role === 'ADMIN' || (channel.type === 'CLASS' ? req.user!.role === 'LECTURER' && myMembership?.role === 'OWNER' : myMembership?.role === 'OWNER' || myMembership?.role === 'MODERATOR')); // DM: không thêm/bớt/đổi vai trò
  if (!canManage) {
    return res.status(403).json({ error: 'Bạn không có quyền xoá thành viên khỏi kênh này' });
  }

  if (channel.type === 'CLASS' && req.user!.role !== 'ADMIN' &&
      !await prisma.user.findFirst({where:{id:req.params.userId,role:'STUDENT'}})) return res.sendStatus(403);
  await prisma.channelMember.deleteMany({
    where: {
      channelId: req.params.id,
      userId: req.params.userId,
    },
  });
  leaveChannelRoom(req.params.userId, req.params.id); // ngừng nhận tin ở mọi tab của người bị xoá

  io.to(`channel:${req.params.id}`).emit('channel:changed', { channelId: req.params.id });
  io.to(`user:${req.params.userId}`).emit('channel:removed', { channelId: req.params.id });
  res.json({ ok: true });
});

export default router;
