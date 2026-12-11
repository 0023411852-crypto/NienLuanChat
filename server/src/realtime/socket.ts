/** Socket.IO: xác thực handshake, phòng, tin nhắn realtime, đang soạn, presence */
import { Socket } from 'socket.io';
import { io } from '../core/context';
import { prisma, nextSeq } from '../db/prisma';
import { consumeMessageRateLimit } from '../lib/rateLimit';
import { AuthUser, isSessionCurrent, verifyToken } from '../middleware/auth';
import { checkChannelAccess, formatMessage } from '../services/channels';
import { getDeliveredSeq, setDeliveredSeq, setDeliveredSeqMany } from '../services/delivery';
import { isBanned, isChatLocked } from '../services/moderation';
import { onlineUsers } from '../state/presence';
import { pushNewMessage } from '../services/push';

// ==========================================
// 3. SOCKET.IO REALTIME
// ==========================================

io.use(async (socket: Socket, next) => {
  const token = socket.handshake.auth.token;
  if (!token) return next(new Error('Chưa xác thực'));
  const user = verifyToken(token);
  if (!user) return next(new Error('Token không hợp lệ'));
  try {
    const row = await prisma.user.findUnique({ where: { id: user.id }, select: { sessionId: true } });
    if (!row || !isSessionCurrent(row.sessionId, user.sid)) {
      const err: any = new Error('Tài khoản đã được đăng nhập ở nơi khác');
      err.data = { code: 'SESSION_REPLACED' };
      return next(err);
    }
  } catch {
    return next(new Error('Không xác thực được phiên'));
  }
  (socket as any).user = user;
  next();
});

io.on('connection', (socket: Socket) => {
  const user: AuthUser = (socket as any).user;
  onlineUsers.add(user.id);

  socket.join(`user:${user.id}`);

  // Gia nhập các phòng kênh và xử lý presence trong background để không chặn đăng ký listener
  (async () => {
    try {
      const memberships = await prisma.channelMember.findMany({
        where: { userId: user.id },
        select: { channelId: true },
      });
      memberships.forEach((m) => socket.join(`channel:${m.channelId}`));

      for (const m of memberships) {
        try {
          const latestMsg = await prisma.message.findFirst({
            where: { channelId: m.channelId },
            orderBy: { seq: 'desc' },
            select: { seq: true },
          });
          if (latestMsg && latestMsg.seq > (await getDeliveredSeq(m.channelId, user.id))) {
            await setDeliveredSeq(m.channelId, user.id, latestMsg.seq);
            io.to(`channel:${m.channelId}`).emit('message:received', {
              channelId: m.channelId,
              userId: user.id,
              maxSeq: latestMsg.seq,
            });
          }
        } catch {
          // Bỏ qua lỗi truy vấn phụ
        }
      }

      io.emit('presence', { userId: user.id, online: true });
    } catch {
      // Bỏ qua lỗi kết nối nền
    }
  })();

  // 1. Gửi tin nhắn
  socket.on('message:send', async (data, ack) => {
    try {
      const { channelId, clientId, content, replyToId, attachmentIds, mentionIds } = data;
      if (!channelId) return ack?.({ ok: false, error: 'Thiếu channelId', code: 'BAD_REQUEST' });

      // Chống gửi trùng lặp theo clientId (Idempotency)
      if (clientId) {
        const existing = await prisma.message.findUnique({
          where: { clientId },
          include: {
            sender: true,
            attachments: true,
            replyTo: { include: { sender: true, attachments: true } },
            mentions: { include: { user: true } },
          },
        });
        if (existing) {
          return ack?.({ ok: true, duplicate: true, message: formatMessage(existing) });
        }
      }

      // Kiểm tra quyền thành viên và vai trò trong kênh tập trung (RBAC)
      const access = await checkChannelAccess(channelId, user.id, user.role);
      if (!access.channel) return ack?.({ ok: false, error: 'Kênh không tồn tại', code: 'NOT_FOUND' });

      if (!access.canPost) {
        let errMsg = 'Bạn không có quyền gửi tin trong kênh này';
        if (access.channel.archived) {
          errMsg = 'Kênh đã được lưu trữ, chỉ có thể đọc';
        } else if (access.channel.type === 'ANNOUNCEMENT' && user.role === 'STUDENT') {
          errMsg = 'Chỉ giảng viên/quản trị viên mới được đăng thông báo';
        } else if (await isBanned(channelId, user.id)) {
          errMsg = 'Bạn đã bị cấm chat trong nhóm này';
        } else if (await isChatLocked(channelId)) {
          errMsg = 'Nhóm đang bật chế độ cấm chat, chỉ quản lý mới được gửi tin';
        }
        return ack?.({ ok: false, error: errMsg, code: 'FORBIDDEN' });
      }
      if (!consumeMessageRateLimit(user.id)) {
        return ack?.({ ok: false, error: 'Bạn đã gửi quá 30 tin trong 1 phút, vui lòng thử lại sau', code: 'RATE_LIMITED' });
      }

      // Kiểm tra tệp đính kèm: tệp phải thuộc đúng kênh này
      if (attachmentIds?.length) {
        const validAttCount = await prisma.attachment.count({
          where: {
            id: { in: attachmentIds },
            channelId,
          },
        });
        if (validAttCount !== attachmentIds.length) {
          return ack?.({ ok: false, error: 'Tệp đính kèm không hợp lệ hoặc không thuộc kênh này', code: 'FORBIDDEN' });
        }
      }

      // Tạo tin nhắn + liên kết file + @mention trong một transaction để đảm bảo toàn vẹn dữ liệu
      const msg = await prisma.$transaction(async (tx) => {
        const seq = await nextSeq(tx, channelId); // cùng transaction với việc lưu tin
        const created = await tx.message.create({
          data: {
            seq,
            clientId,
            channelId,
            senderId: user.id,
            content: content || '',
            replyToId: replyToId || null,
            mentionAll: /(^|\s)@(all|channel)(?=$|[\s.,!?:;)])/i.test(content || '') &&
              (user.role === 'ADMIN' || ['OWNER', 'MODERATOR'].includes(access.membership?.role || '')),
          },
          include: {
            sender: true,
            attachments: true,
            replyTo: { include: { sender: true, attachments: true } },
            mentions: { include: { user: true } },
          },
        });

        // Liên kết attachments nếu có
        if (attachmentIds?.length) {
          await tx.attachment.updateMany({
            where: { id: { in: attachmentIds } },
            data: { messageId: created.id },
          });
        }

        // Tạo mentions nếu có
        if (mentionIds?.length) {
          for (const uid of mentionIds) {
            await tx.mention.create({
              data: { messageId: created.id, userId: uid },
            }).catch(() => {});
          }
        }

        return created;
      });

      // Tự động đánh dấu người gửi đã đọc tin nhắn của chính mình
      await prisma.channelMember.updateMany({
        where: { channelId, userId: user.id, lastReadSeq: { lt: msg.seq } },
        data: {
          lastReadSeq: msg.seq,
          lastReadMessageId: msg.id,
          lastReadAt: new Date(),
        },
      });

      const fullMsg = await prisma.message.findUnique({
        where: { id: msg.id },
        include: {
          sender: true,
          attachments: true,
          replyTo: { include: { sender: true, attachments: true } },
          mentions: { include: { user: true } },
        },
      });

      // Kiểm tra xem trong kênh có thành viên nào đang online (có kết nối internet & socket) không
      const chMembers = await prisma.channelMember.findMany({
        where: { channelId },
        select: { userId: true },
      });
      const onlineRecipients = chMembers
        .map((mb) => mb.userId)
        .filter((uid) => uid !== user.id && onlineUsers.has(uid));

      // Những người đang online nhận được tin nhắn ngay lập tức qua socket -> đánh dấu 2 dấu tích
      await setDeliveredSeqMany(channelId, onlineRecipients, msg.seq);

      const ackUserIds = [user.id, ...onlineRecipients];

      const formatted = {
        ...formatMessage(fullMsg || msg),
        ackUserIds,
      };
      io.to(`channel:${channelId}`).emit('message:new', formatted);
      void pushNewMessage(formatted, access.channel); // Web Push cho người đang offline
      ack?.({ ok: true, message: formatted });
    } catch (err: any) {
      ack?.({ ok: false, error: 'Máy chủ đang gặp lỗi, thử lại sau', code: 'SERVER_ERROR' });
    }
  });

  // 2. Thu hồi / Xoá tin nhắn
  socket.on('message:delete', async ({ messageId }, ack) => {
    try {
      const msg = await prisma.message.findUnique({ where: { id: messageId } });
      if (!msg) return ack?.({ ok: false, error: 'Tin nhắn không tồn tại' });
      if (msg.senderId !== user.id && user.role === 'STUDENT') {
        return ack?.({ ok: false, error: 'Bạn không có quyền xoá tin này' });
      }

      const updated = await prisma.message.update({
        where: { id: messageId },
        data: { deletedAt: new Date() },
        include: {
          sender: true,
          attachments: true,
          replyTo: { include: { sender: true, attachments: true } },
          mentions: { include: { user: true } },
        },
      });

      const formatted = formatMessage(updated);
      io.to(`channel:${msg.channelId}`).emit('message:updated', formatted);
      ack?.({ ok: true, message: formatted });
    } catch (err: any) {
      ack?.({ ok: false, error: err.message });
    }
  });

  // 3. Sửa tin nhắn
  socket.on('message:edit', async ({ messageId, content }, ack) => {
    try {
      const msg = await prisma.message.findUnique({ where: { id: messageId } });
      if (!msg || msg.senderId !== user.id) {
        return ack?.({ ok: false, error: 'Bạn chỉ có thể sửa tin của mình' });
      }

      const updated = await prisma.message.update({
        where: { id: messageId },
        data: { content, editedAt: new Date() },
        include: {
          sender: true,
          attachments: true,
          replyTo: { include: { sender: true, attachments: true } },
          mentions: { include: { user: true } },
        },
      });

      const formatted = formatMessage(updated);
      io.to(`channel:${msg.channelId}`).emit('message:updated', formatted);
      ack?.({ ok: true, message: formatted });
    } catch (err: any) {
      ack?.({ ok: false, error: err.message });
    }
  });

  // 4. Ghim tin nhắn (Kiểm tra quyền ghim của kênh)
  socket.on('message:pin', async ({ messageId, pinned }, ack) => {
    try {
      const msg = await prisma.message.findUnique({ where: { id: messageId } });
      if (!msg) return ack?.({ ok: false, error: 'Tin nhắn không tồn tại' });

      const access = await checkChannelAccess(msg.channelId, user.id, user.role);
      if (!access.canView || !access.canPin) {
        return ack?.({ ok: false, error: 'Bạn không có quyền ghim tin nhắn trong kênh này', code: 'FORBIDDEN' });
      }

      const updated = await prisma.message.update({
        where: { id: messageId },
        data: {
          pinned,
          pinnedAt: pinned ? new Date() : null,
          pinnedById: pinned ? user.id : null,
        },
        include: {
          sender: true,
          attachments: true,
          replyTo: { include: { sender: true, attachments: true } },
          mentions: { include: { user: true } },
        },
      });

      const formatted = formatMessage(updated);
      io.to(`channel:${updated.channelId}`).emit('message:updated', formatted);
      ack?.({ ok: true, message: formatted });
    } catch (err: any) {
      ack?.({ ok: false, error: err.message });
    }
  });

  // 5. Xác nhận đã đọc thông báo ("Tôi đã đọc" - Dùng ChannelMember.lastReadSeq)
  socket.on('message:ack', async ({ messageId }, ack) => {
    try {
      const msg = await prisma.message.findUnique({ where: { id: messageId } });
      if (!msg) return ack?.({ ok: false, error: 'Tin nhắn không tồn tại' });

      const access = await checkChannelAccess(msg.channelId, user.id, user.role);
      if (!access.canView) {
        return ack?.({ ok: false, error: 'Bạn không có quyền trong kênh này', code: 'FORBIDDEN' });
      }

      await prisma.channelMember.updateMany({
        where: { channelId: msg.channelId, userId: user.id },
        data: {
          lastReadSeq: msg.seq,
          lastReadMessageId: msg.id,
          lastReadAt: new Date(),
        },
      });

      const readMembers = await prisma.channelMember.findMany({
        where: { channelId: msg.channelId, lastReadSeq: { gte: msg.seq } },
        select: { userId: true },
      });

      const updated = await prisma.message.findUnique({
        where: { id: messageId },
        include: {
          sender: true,
          attachments: true,
          replyTo: { include: { sender: true, attachments: true } },
          mentions: { include: { user: true } },
        },
      });

      const formatted = {
        ...formatMessage(updated),
        ackUserIds: readMembers.map((r) => r.userId),
      };
      io.to(`channel:${msg.channelId}`).emit('message:updated', formatted);
      ack?.({ ok: true, message: formatted });
    } catch (err: any) {
      ack?.({ ok: false, error: err.message });
    }
  });

  // 5b. Xác nhận đã nhận tin nhắn qua socket (cập nhật 2 dấu tích realtime)
  socket.on('message:received', async ({ channelId, maxSeq }: { channelId: string; maxSeq: number }) => {
    if (!channelId || !maxSeq) return;
    await setDeliveredSeq(channelId, user.id, maxSeq);

    io.to(`channel:${channelId}`).emit('message:received', {
      channelId,
      userId: user.id,
      maxSeq,
    });
  });

  // 6. Đánh dấu đã đọc kênh (kiểm tra quyền thành viên)
  socket.on('channel:read', async (data: any, ack) => {
    try {
      const channelId = data?.channelId;
      const messageId = data?.messageId;
      if (!channelId) return ack?.({ ok: false, error: 'Thiếu channelId', code: 'BAD_REQUEST' });

      const access = await checkChannelAccess(channelId, user.id, user.role);
      if (!access.channel) return ack?.({ ok: false, error: 'Kênh không tồn tại' });
      if (!access.canView) {
        return ack?.({ ok: false, error: 'Bạn không có quyền truy cập kênh này', code: 'FORBIDDEN' });
      }

      let lastSeq = data?.maxSeq || data?.seq || 0;
      if (messageId) {
        const msg = await prisma.message.findUnique({ where: { id: messageId } });
        if (!msg || msg.channelId !== channelId) {
          return ack?.({ ok: false, error: 'Tin nhắn không thuộc kênh được chỉ định', code: 'INVALID_MESSAGE' });
        }
        if (msg.seq) lastSeq = Math.max(lastSeq, msg.seq);
      }

      await prisma.channelMember.updateMany({
        where: { channelId, userId: user.id, lastReadSeq: { lt: lastSeq } },
        data: {
          lastReadMessageId: messageId || null,
          lastReadSeq: lastSeq,
          lastReadAt: new Date(),
        },
      });

      const currentMember = await prisma.channelMember.findUnique({
        where: { channelId_userId: { channelId, userId: user.id } },
      });
      lastSeq = currentMember?.lastReadSeq || 0;
      const effectiveMessageId = currentMember?.lastReadSeq === lastSeq
        ? currentMember.lastReadMessageId
        : null;
      await setDeliveredSeq(channelId, user.id, lastSeq);

      const st = { channelId, messageId: effectiveMessageId || null, seq: lastSeq, userId: user.id, at: new Date().toISOString() };
      io.to(`channel:${channelId}`).emit('channel:read', st);
      io.to(`user:${user.id}`).emit('channel:read', st);
      ack?.({ ok: true, ...st });
    } catch {
      ack?.({ ok: false });
    }
  });

  // 7. Đang soạn tin (Typing)
  socket.on('typing', ({ channelId, isTyping }) => {
    socket.to(`channel:${channelId}`).emit('typing', {
      channelId,
      userId: user.id,
      name: user.name,
      isTyping,
    });
  });

  socket.on('disconnect', async () => {
    // Người dùng có thể còn kết nối khác (tab / thiết bị khác, hoặc kết nối mới sau khi tải lại trang):
    // chỉ coi là ngoại tuyến khi KHÔNG còn socket nào của họ.
    const remaining = await io.in(`user:${user.id}`).fetchSockets();
    if (remaining.length > 0) return;

    onlineUsers.delete(user.id);
    io.emit('presence', { userId: user.id, online: false });

    // Cập nhật thời điểm trực tuyến lần cuối (last seen)
    await prisma.user.update({
      where: { id: user.id },
      data: { lastSeenAt: new Date() },
    }).catch(() => {});

  });
});
