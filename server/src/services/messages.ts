/**
 * Nghiệp vụ tin nhắn dùng chung cho REST và Socket: gửi / sửa / thu hồi / ghim.
 * REST và Socket chỉ chuyển dữ liệu vào đây, mọi kiểm tra quyền và toàn vẹn dữ liệu nằm ở một chỗ.
 */
import { io } from '../core/context';
import { nextSeq, prisma, Prisma } from '../db/prisma';
import { consumeMessageRateLimit } from '../lib/rateLimit';
import type { AuthUser } from '../middleware/auth';
import { checkChannelAccess, formatMessage, MESSAGE_INCLUDE } from './channels';
import { pushNewMessage } from './push';
import { isBanned } from '../state/moderation';

export { MESSAGE_INCLUDE } from './channels';

export const LIMITS = { content: 10_000, attachments: 10, mentions: 50, id: 100 };

export type ErrCode = 'BAD_REQUEST' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'RATE_LIMITED' | 'INTERNAL';
export type Result<T> = { ok: true; status: number } & T | { ok: false; status: number; code: ErrCode; error: string };

const STATUS: Record<ErrCode, number> = { BAD_REQUEST: 400, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409, RATE_LIMITED: 429, INTERNAL: 500 };
export const fail = (code: ErrCode, error: string) => ({ ok: false as const, status: STATUS[code], code, error });

class TxAbort extends Error {
  constructor(public code: ErrCode, message: string) {
    super(message);
  }
}

const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= LIMITS.id;
const idList = (v: unknown, max: number): string[] | null => {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > max || !v.every(isId)) return null;
  return [...new Set(v as string[])];
};

async function findOwnDuplicate(clientId: string) {
  return prisma.message.findUnique({ where: { clientId }, include: MESSAGE_INCLUDE });
}

// ---------------------------------------------------------------- GỬI TIN
export async function sendMessage(user: AuthUser, data: any): Promise<Result<{ message: any; duplicate?: boolean }>> {
  if (user.role === 'ADMIN') return fail('FORBIDDEN', 'Quản trị viên chỉ có quyền xem tin nhắn và thống kê');
  const channelId = data?.channelId;
  const clientId = data?.clientId;
  const content = data?.content ?? '';
  const replyToId = data?.replyToId ?? null;
  if (!isId(channelId) || !isId(clientId)) return fail('BAD_REQUEST', 'Thiếu hoặc sai channelId / clientId');
  if (typeof content !== 'string' || content.length > LIMITS.content) return fail('BAD_REQUEST', `Nội dung tối đa ${LIMITS.content} ký tự`);
  if (replyToId !== null && !isId(replyToId)) return fail('BAD_REQUEST', 'replyToId không hợp lệ');
  const attachmentIds = idList(data?.attachmentIds, LIMITS.attachments);
  if (!attachmentIds) return fail('BAD_REQUEST', `Tối đa ${LIMITS.attachments} tệp mỗi tin`);
  const mentionIds = idList(data?.mentionIds, LIMITS.mentions);
  if (!mentionIds) return fail('BAD_REQUEST', `Tối đa ${LIMITS.mentions} người được nhắc`);

  // 1) Quyền xem kênh TRƯỚC mọi thứ (kể cả trước khi trả bản trùng) -> không lộ tin qua clientId
  const access = await checkChannelAccess(channelId, user.id, user.role);
  if (!access.channel) return fail('NOT_FOUND', 'Kênh không tồn tại');
  if (!access.canView) return fail('FORBIDDEN', 'Bạn không có quyền truy cập kênh này');

  // 2) Idempotency: chỉ trả lại tin cũ khi đúng người gửi + đúng kênh
  const existing = await findOwnDuplicate(clientId);
  if (existing) {
    if (existing.senderId === user.id && existing.channelId === channelId) {
      return { ok: true, status: 200, duplicate: true, message: formatMessage(existing) };
    }
    return fail('CONFLICT', 'clientId đã được sử dụng');
  }

  // 3) Quyền gửi
  if (!access.canPost) {
    let error = 'Bạn không có quyền gửi tin trong kênh này';
    if (access.channel.archived) error = 'Kênh đã được lưu trữ, chỉ có thể đọc';
    else if (access.channel.type === 'ANNOUNCEMENT' && user.role === 'STUDENT') error = 'Chỉ giảng viên/quản trị viên mới được đăng thông báo';
    else if (await isBanned(channelId, user.id)) error = 'Bạn đã bị cấm chat trong nhóm này'; // kiểm tra bằng bảng channel_bans
    else if (access.channel.chatLocked) error = 'Nhóm đang bật chế độ cấm chat, chỉ quản lý mới được gửi tin';
    return fail('FORBIDDEN', error);
  }
  if (!content.trim() && attachmentIds.length === 0) return fail('BAD_REQUEST', 'Tin nhắn trống');
  if (!consumeMessageRateLimit(user.id)) return fail('RATE_LIMITED', 'Bạn đã gửi quá 30 tin trong 1 phút, vui lòng thử lại sau');

  // 4) Reply phải cùng kênh, chưa thu hồi và nằm trong phần lịch sử người gửi còn thấy
  if (replyToId) {
    const cleared = access.membership?.clearedSeq ?? 0;
    const ok = await prisma.message.count({ where: { id: replyToId, channelId, deletedAt: null, seq: { gt: cleared } } });
    if (!ok) return fail('BAD_REQUEST', 'Tin được trả lời không hợp lệ hoặc không thuộc kênh này');
  }

  // 5) Mention chỉ người trong kênh; @all chỉ người quản lý
  if (mentionIds.length) {
    const memberIds = new Set<string>(access.channel.members.map((m: any) => m.userId));
    if (!mentionIds.every((id) => memberIds.has(id))) return fail('BAD_REQUEST', 'Chỉ được nhắc tên thành viên của kênh');
  }
  const mentionAll = /(^|\s)@(all|channel)(?=$|[\s.,!?:;)])/i.test(content) && access.canModerate;

  // 6) Cấp seq + tạo tin + gắn tệp + mention trong MỘT transaction; lỗi ở bất kỳ bước nào -> rollback toàn bộ
  let createdId: string;
  try {
    createdId = await prisma.$transaction(async (tx) => {
      const seq = await nextSeq(tx, channelId);
      const created = await tx.message.create({
        data: { seq, clientId, channelId, senderId: user.id, content, replyToId, mentionAll },
        select: { id: true },
      });
      if (attachmentIds.length) {
        // Tệp phải cùng kênh, do chính người gửi tải lên và CHƯA gắn vào tin nào khác
        const linked = await tx.attachment.updateMany({
          where: { id: { in: attachmentIds }, channelId, uploaderId: user.id, messageId: null },
          data: { messageId: created.id },
        });
        if (linked.count !== attachmentIds.length) throw new TxAbort('BAD_REQUEST', 'Tệp đính kèm không hợp lệ, không phải của bạn hoặc đã được gửi');
      }
      if (mentionIds.length) {
        await tx.mention.createMany({ data: mentionIds.map((userId) => ({ messageId: created.id, userId })) });
      }
      return created.id;
    });
  } catch (e) {
    if (e instanceof TxAbort) return fail(e.code, e.message);
    // Hai lần gửi cùng clientId chạy song song: lần thua đọc lại tin của lần thắng
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && String(e.meta?.target ?? '').includes('clientId')) {
      const dup = await findOwnDuplicate(clientId);
      if (dup && dup.senderId === user.id && dup.channelId === channelId) {
        return { ok: true, status: 200, duplicate: true, message: formatMessage(dup) };
      }
      return fail('CONFLICT', 'clientId đã được sử dụng');
    }
    throw e;
  }

  // 7) Chỉ sau khi commit mới cập nhật đã đọc, phát realtime, đẩy thông báo và ACK
  const full = await prisma.message.findUniqueOrThrow({ where: { id: createdId }, include: MESSAGE_INCLUDE });
  await prisma.channelMember.updateMany({
    where: { channelId, userId: user.id, lastReadSeq: { lt: full.seq } },
    data: { lastReadSeq: full.seq, lastReadMessageId: full.id, lastReadAt: new Date() },
  });
  const formatted = { ...formatMessage(full), ackUserIds: [user.id], readUserIds: [user.id] };
  io.to(`channel:${channelId}`).emit('message:new', formatted);
  void pushNewMessage(formatted, access.channel);
  return { ok: true, status: 200, message: formatted };
}

// ---------------------------------------------------------------- SỬA / THU HỒI / GHIM
async function loadForAction(user: AuthUser, messageId: unknown) {
  if (!isId(messageId)) return { err: fail('BAD_REQUEST', 'messageId không hợp lệ') };
  const msg = await prisma.message.findUnique({ where: { id: messageId } });
  if (!msg) return { err: fail('NOT_FOUND', 'Tin nhắn không tồn tại') };
  const access = await checkChannelAccess(msg.channelId, user.id, user.role);
  if (!access.canView) return { err: fail('NOT_FOUND', 'Tin nhắn không tồn tại') }; // không lộ sự tồn tại
  if ((access.membership?.clearedSeq ?? 0) >= msg.seq) return { err: fail('NOT_FOUND', 'Tin nhắn không tồn tại') };
  return { msg, access };
}

async function emitUpdated(id: string) {
  const updated = await prisma.message.findUniqueOrThrow({ where: { id }, include: MESSAGE_INCLUDE });
  const formatted = formatMessage(updated);
  io.to(`channel:${updated.channelId}`).emit('message:updated', formatted);
  return formatted;
}

export async function editMessage(user: AuthUser, messageId: unknown, content: unknown): Promise<Result<{ message: any }>> {
  if (user.role === 'ADMIN') return fail('FORBIDDEN', 'Quản trị viên không có quyền sửa, thu hồi hoặc ghim tin nhắn');
  const r = await loadForAction(user, messageId);
  if ('err' in r) return r.err!;
  const { msg, access } = r;
  if (typeof content !== 'string' || content.length > LIMITS.content) return fail('BAD_REQUEST', `Nội dung tối đa ${LIMITS.content} ký tự`);
  if (msg.senderId !== user.id) return fail('FORBIDDEN', 'Bạn chỉ có thể sửa tin của mình');
  if (msg.deletedAt) return fail('BAD_REQUEST', 'Tin đã bị thu hồi');
  if (access.channel.archived) return fail('FORBIDDEN', 'Kênh đã được lưu trữ, chỉ có thể đọc');
  if (!access.canPost) return fail('FORBIDDEN', 'Bạn hiện không có quyền gửi/sửa tin trong kênh này');
  if (!content.trim()) {
    const hasFiles = await prisma.attachment.count({ where: { messageId: msg.id } });
    if (!hasFiles) return fail('BAD_REQUEST', 'Tin nhắn trống');
  }
  await prisma.message.update({ where: { id: msg.id }, data: { content, editedAt: new Date() } });
  return { ok: true, status: 200, message: await emitUpdated(msg.id) };
}

export async function deleteMessage(user: AuthUser, messageId: unknown): Promise<Result<{ message: any }>> {
  if (user.role === 'ADMIN') return fail('FORBIDDEN', 'Quản trị viên không có quyền sửa, thu hồi hoặc ghim tin nhắn');
  const r = await loadForAction(user, messageId);
  if ('err' in r) return r.err!;
  const { msg, access } = r;
  const own = msg.senderId === user.id;
  if (!own && !access.canModerate) return fail('FORBIDDEN', 'Bạn không có quyền thu hồi tin này');
  if (access.channel.archived) return fail('FORBIDDEN', 'Kênh đã được lưu trữ, chỉ có thể đọc');
  // Thu hồi chỉ đánh dấu deletedAt; giữ bản ghi, nội dung gốc và tổng số tin.
  if (!msg.deletedAt) {
    await prisma.message.update({ where: { id: msg.id }, data: { deletedAt: new Date(), pinned: false, pinnedAt: null, pinnedById: null } });
  }
  return { ok: true, status: 200, message: await emitUpdated(msg.id) };
}

export async function pinMessage(user: AuthUser, messageId: unknown, pinned: unknown): Promise<Result<{ message: any }>> {
  if (user.role === 'ADMIN') return fail('FORBIDDEN', 'Quản trị viên không có quyền sửa, thu hồi hoặc ghim tin nhắn');
  const r = await loadForAction(user, messageId);
  if ('err' in r) return r.err!;
  const { msg, access } = r;
  if (typeof pinned !== 'boolean') return fail('BAD_REQUEST', 'pinned phải là true/false');
  if (!access.canPin) return fail('FORBIDDEN', 'Bạn không có quyền ghim tin nhắn trong kênh này');
  if (pinned && msg.deletedAt) return fail('BAD_REQUEST', 'Không thể ghim tin đã thu hồi');
  await prisma.message.update({
    where: { id: msg.id },
    data: { pinned, pinnedAt: pinned ? new Date() : null, pinnedById: pinned ? user.id : null },
  });
  return { ok: true, status: 200, message: await emitUpdated(msg.id) };
}
