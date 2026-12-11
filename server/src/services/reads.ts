/**
 * Con trỏ "đã đọc" (ChannelMember.lastReadSeq) dùng chung cho REST, Socket channel:read và message:ack.
 * - Chỉ tăng, không bao giờ lùi (UPDATE ... WHERE lastReadSeq < newSeq: nguyên tử, 2 tab cùng gửi không ghi đè nhau).
 * - Không vượt quá Channel.lastSeq (client không thể đặt mốc tuỳ ý).
 * - lastReadMessageId luôn là id của tin có đúng seq đó (lấy từ CSDL, không tin client).
 * - Đã đọc thì chắc chắn đã nhận -> đồng bộ lastDeliveredSeq.
 */
import { io } from '../core/context';
import { prisma } from '../db/prisma';
import type { AuthUser } from '../middleware/auth';
import { checkChannelAccess } from './channels';
import { fail, type Result } from './messages';
import { setDeliveredSeq } from '../state/delivered';

const MAX_SEQ = 2_147_483_647;

export async function markRead(
  user: AuthUser,
  channelId: unknown,
  input: { seq?: unknown; messageId?: unknown },
): Promise<Result<{ channelId: string; messageId: string | null; seq: number; userId: string; at: string }>> {
  if (typeof channelId !== 'string' || !channelId) return fail('BAD_REQUEST', 'Thiếu channelId');
  const access = await checkChannelAccess(channelId, user.id, user.role);
  if (!access.channel) return fail('NOT_FOUND', 'Kênh không tồn tại');
  if (!access.canView) return fail('FORBIDDEN', 'Bạn không có quyền truy cập kênh này');
  if (!access.membership) return fail('FORBIDDEN', 'Bạn chưa là thành viên kênh này'); // không có dòng để lưu con trỏ

  let seq = 0;
  if (input.seq !== undefined && input.seq !== null) {
    if (!Number.isInteger(input.seq) || (input.seq as number) < 0 || (input.seq as number) > MAX_SEQ) return fail('BAD_REQUEST', 'seq không hợp lệ');
    seq = input.seq as number;
  }
  if (input.messageId) {
    if (typeof input.messageId !== 'string') return fail('BAD_REQUEST', 'messageId không hợp lệ');
    const msg = await prisma.message.findUnique({ where: { id: input.messageId }, select: { channelId: true, seq: true } });
    if (!msg || msg.channelId !== channelId) return { ...fail('BAD_REQUEST', 'Tin nhắn không thuộc kênh được chỉ định'), code: 'INVALID_MESSAGE' as any };
    seq = Math.max(seq, msg.seq);
  }
  seq = Math.min(seq, access.channel.lastSeq);

  if (seq > 0) {
    const atSeq = await prisma.message.findUnique({ where: { channelId_seq: { channelId, seq } }, select: { id: true } });
    await prisma.channelMember.updateMany({
      where: { channelId, userId: user.id, lastReadSeq: { lt: seq } },
      data: { lastReadSeq: seq, lastReadMessageId: atSeq?.id ?? null, lastReadAt: new Date() },
    });
  }
  // Trả về giá trị THỰC TẾ trong CSDL (có thể lớn hơn seq vừa gửi nếu tab khác đã đọc xa hơn)
  const m = await prisma.channelMember.findUniqueOrThrow({
    where: { channelId_userId: { channelId, userId: user.id } },
    select: { lastReadSeq: true, lastReadMessageId: true, lastReadAt: true },
  });
  if (m.lastReadSeq > 0) await setDeliveredSeq(channelId, user.id, m.lastReadSeq);
  const st = {
    channelId,
    messageId: m.lastReadMessageId,
    seq: m.lastReadSeq,
    userId: user.id,
    at: (m.lastReadAt ?? new Date()).toISOString(),
  };
  if (seq > 0) {
    io.to(`channel:${channelId}`).emit('channel:read', st);
    io.to(`user:${user.id}`).emit('channel:read', st); // các tab/thiết bị khác của chính mình
  }
  return { ok: true, status: 200, ...st };
}
