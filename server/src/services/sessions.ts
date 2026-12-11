/** Thu hồi phiên đăng nhập và đồng bộ quyền cho các kết nối Socket đang mở. */
import { io } from '../core/context';
import { prisma } from '../db/prisma';

/**
 * Thu hồi MỌI phiên của người dùng (khoá tài khoản, đặt lại mật khẩu):
 * tăng tokenVersion -> JWT cũ bị từ chối ở cả REST và Socket, rồi ngắt mọi socket đang mở.
 */
export async function revokeSessions(userId: string, reason: string) {
  await prisma.user.update({ where: { id: userId }, data: { tokenVersion: { increment: 1 } } });
  io.to(`user:${userId}`).emit('session:revoked', { reason });
  io.in(`user:${userId}`).disconnectSockets(true);
}

/** Đổi vai trò/tên: cập nhật thông tin người dùng trên các socket đang mở (không bắt đăng nhập lại). */
export async function refreshSocketUser(userId: string) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, name: true, email: true, avatar: true } });
  if (!u) return;
  for (const s of await io.in(`user:${userId}`).fetchSockets()) {
    if (s.data?.user) Object.assign(s.data.user, u);
  }
}

/**
 * Đồng bộ phòng Socket.IO của MỌI tab/thiết bị khi thành viên được thêm / bị xoá khỏi kênh.
 * Bị xoá: rời phòng ngay (không nhận tin mới nữa) và được báo channel:removed để dọn giao diện / cache.
 */
export function joinChannelRoom(userId: string, channelId: string) {
  io.in(`user:${userId}`).socketsJoin(`channel:${channelId}`);
}

export function leaveChannelRoom(userId: string, channelId: string) {
  io.in(`user:${userId}`).socketsLeave(`channel:${channelId}`);
  io.to(`user:${userId}`).emit('channel:removed', { channelId });
}
