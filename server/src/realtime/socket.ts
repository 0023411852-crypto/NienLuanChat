/** Socket.IO: xác thực handshake, phòng, tin nhắn realtime, đang soạn, presence */
import { Socket } from 'socket.io';
import { io } from '../core/context';
import { nextSeq, prisma } from '../db/prisma';
import { AuthUser, authenticateToken } from '../middleware/auth';
import { checkChannelAccess, formatMessage } from '../services/channels';
import { setDeliveredSeq } from '../state/delivered';
import { onlineUsers } from '../state/presence';
import { deleteMessage, editMessage, MESSAGE_INCLUDE, pinMessage, sendMessage } from '../services/messages';
import { markRead } from '../services/reads';

// ==========================================
// 3. SOCKET.IO REALTIME
// ==========================================

/** Lỗi handshake kèm data.code để client phân biệt (UNAUTHORIZED/LOCKED -> đăng xuất), không lộ chi tiết nội bộ. */
function authError(message: string, code: string) {
  return Object.assign(new Error(message), { data: { code } });
}

// Handshake: xác thực giống REST (CSDL: còn tồn tại, chưa khoá, tokenVersion khớp; role lấy từ CSDL, không tin JWT)
io.use(async (socket: Socket, next) => {
  try {
    const auth = await authenticateToken(socket.handshake.auth?.token);
    if (!auth.ok) return next(authError(auth.error!, auth.code!));
    socket.data.user = auth.user;
    socket.data.exp = auth.exp;
    // Lấy danh sách kênh NGAY trong handshake để vào phòng đồng bộ trước khi client nhận 'connect'
    // -> client tải bù sau 'connect' không thể lỡ tin gửi trong khoảng giữa (không có race join/sync)
    const ms = await prisma.channelMember.findMany({ where: { userId: auth.user!.id }, select: { channelId: true } });
    socket.data.channelIds = ms.map((m) => m.channelId);
    next();
  } catch {
    next(authError('Máy chủ gặp lỗi khi xác thực', 'INTERNAL'));
  }
});

io.on('connection', (socket: Socket) => {
  // Cùng một object với socket.data.user -> refreshSocketUser() đổi role thì các handler thấy ngay
  const user: AuthUser = socket.data.user;

  // Token hết hạn trong lúc đang kết nối -> ngắt, client phải xác thực lại
  if (socket.data.exp) {
    const ms = Math.min(socket.data.exp * 1000 - Date.now(), 2_147_000_000);
    const t = setTimeout(() => socket.disconnect(true), Math.max(ms, 0));
    socket.once('disconnect', () => clearTimeout(t));
  }
  onlineUsers.add(user.id);

  socket.join([`user:${user.id}`, ...((socket.data.channelIds as string[]) || []).map((id) => `channel:${id}`)]);

  // Gia nhập các phòng kênh và xử lý presence trong background để không chặn đăng ký listener
  (async () => {
    try {
      // KHÔNG tự đánh dấu "đã nhận" khi vừa kết nối: client tải bù tin rồi mới báo message:received { channelId, maxSeq }

      io.emit('presence', { userId: user.id, online: true });
    } catch {
      // Bỏ qua lỗi kết nối nền
    }
  })();

  /** Chuyển kết quả service thành ACK; lỗi không lường trước -> INTERNAL, không lộ chi tiết nội bộ. */
  const handle = (event: string, fn: (data: any) => Promise<any>) => {
    socket.on(event, async (data: any, ack?: unknown) => {
      const reply = typeof ack === 'function' ? (ack as (r: unknown) => void) : () => {};
      try {
        const { status: _status, ...res } = await fn(data ?? {});
        reply(res);
      } catch (err) {
        console.error(`${event} lỗi`, err);
        reply({ ok: false, error: 'Máy chủ gặp lỗi, vui lòng thử lại', code: 'INTERNAL' });
      }
    });
  };

  // 1-4. Gửi / thu hồi / sửa / ghim: dùng chung service với REST (services/messages.ts)
  handle('message:send', (d) => sendMessage(user, d));
  handle('message:delete', (d) => deleteMessage(user, d.messageId));
  handle('message:edit', (d) => editMessage(user, d.messageId, d.content));
  handle('message:pin', (d) => pinMessage(user, d.messageId, d.pinned));

  // 5. Xác nhận đã đọc thông báo ("Tôi đã đọc" - Dùng ChannelMember.lastReadSeq)
  handle('message:ack', async (d) => {
    const msg = typeof d.messageId === 'string'
      ? await prisma.message.findUnique({ where: { id: d.messageId }, include: MESSAGE_INCLUDE })
      : null;
    if (!msg) return { status: 404, ok: false, code: 'NOT_FOUND', error: 'Tin nhắn không tồn tại' };
    const r = await markRead(user, msg.channelId, { messageId: msg.id }); // chỉ tiến, không lùi con trỏ
    if (!r.ok) return r;
    const readers = await prisma.channelMember.findMany({ where: { channelId: msg.channelId, lastReadSeq: { gte: msg.seq } }, select: { userId: true } });
    const formatted = { ...formatMessage(msg), ackUserIds: readers.map((x) => x.userId), readUserIds: readers.map((x) => x.userId) };
    io.to(`channel:${msg.channelId}`).emit('message:updated', formatted);
    return { status: 200, ok: true, message: formatted };
  });

  // 5b. Xác nhận đã nhận tin nhắn qua socket (cập nhật 2 dấu tích realtime)
  // Client gửi { channelId, maxSeq } sau khi nhận được tin; lưu vào ChannelMember.lastDeliveredSeq (chỉ tăng)
  socket.on('message:received', async (data: { channelId: string; maxSeq: number }) => {
    try {
      const channelId = data?.channelId;
      const maxSeq = Number(data?.maxSeq);
      if (!channelId || !maxSeq) return;
      const seq = await setDeliveredSeq(channelId, user.id, maxSeq);
      if (seq) io.to(`channel:${channelId}`).emit('message:received', { channelId, userId: user.id, maxSeq: seq });
    } catch {
      /* bỏ qua */
    }
  });

  // 6. Đánh dấu đã đọc kênh (kiểm tra quyền thành viên)
  handle('channel:read', (d) => markRead(user, d.channelId, { seq: d.maxSeq ?? d.seq, messageId: d.messageId }));

  // 7. Đang soạn tin (Typing)
  // 7. Đang soạn tin: chỉ trong kênh mình đang ở phòng (= là thành viên), payload hợp lệ, giới hạn tần suất
  let lastTypingAt = 0;
  socket.on('typing', (data: any) => {
    const channelId = data?.channelId;
    if (typeof channelId !== 'string' || !socket.rooms.has(`channel:${channelId}`)) return;
    const isTyping = data?.isTyping === true;
    const now = Date.now();
    if (isTyping && now - lastTypingAt < 400) return; // tối đa ~2,5 sự kiện/giây
    lastTypingAt = now;
    socket.to(`channel:${channelId}`).emit('typing', { channelId, userId: user.id, name: user.name, isTyping });
  });

  // Rời đi khi đang soạn: tắt trạng thái "đang soạn" ở các kênh
  socket.on('disconnecting', () => {
    for (const room of socket.rooms) {
      if (room.startsWith('channel:')) {
        socket.to(room).emit('typing', { channelId: room.slice(8), userId: user.id, name: user.name, isTyping: false });
      }
    }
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
