/** Định dạng tin nhắn / kênh trả về client và kiểm tra quyền truy cập kênh */
import { prisma } from '../db/prisma';
import { isBanned } from '../state/moderation';

// ==========================================
// FORMATTERS
// ==========================================
/** Chỉ lấy các trường công khai của người dùng (không tải hash mật khẩu / tokenVersion). */
export const PUBLIC_USER_SELECT = { id: true, name: true, avatar: true, role: true } as const;

/** include chuẩn cho tin nhắn: đủ cho formatMessage, không kéo dữ liệu nhạy cảm. */
export const MESSAGE_INCLUDE = {
  sender: { select: PUBLIC_USER_SELECT },
  attachments: true,
  replyTo: { include: { sender: { select: PUBLIC_USER_SELECT }, attachments: { select: { id: true } } } },
  mentions: { include: { user: { select: { id: true, name: true } } } },
} as const;
export function formatMessage(m: any) {
  return {
    id: m.id,
    seq: m.seq,
    clientId: m.clientId,
    channelId: m.channelId,
    senderId: m.senderId,
    sender: {
      id: m.sender?.id || m.senderId,
      name: m.sender?.name || 'Người dùng',
      avatar: m.sender?.avatar || null,
      role: m.sender?.role || 'STUDENT',
    },
    type: m.type,
    content: m.deletedAt ? 'Tin nhắn đã bị thu hồi' : m.content,
    replyToId: m.replyToId,
    replyTo: m.replyTo
      ? {
          id: m.replyTo.id,
          senderId: m.replyTo.senderId,
          senderName: m.replyTo.sender?.name || 'Người dùng',
          content: m.replyTo.deletedAt ? 'Tin nhắn đã bị thu hồi' : m.replyTo.content.slice(0, 200),
          deleted: Boolean(m.replyTo.deletedAt),
          attachmentCount: m.replyTo.deletedAt ? 0 : m.replyTo.attachments?.length || 0,
        }
      : null,
    pinned: m.pinned,
    pinnedAt: m.pinnedAt ? m.pinnedAt.toISOString() : null,
    pinnedById: m.pinnedById,
    createdAt: m.createdAt.toISOString(),
    editedAt: m.editedAt ? m.editedAt.toISOString() : null,
    deletedAt: m.deletedAt ? m.deletedAt.toISOString() : null,
    attachments: (m.deletedAt ? [] : m.attachments || []).map((a: any) => ({
      id: a.id,
      filename: a.filename,
      mime: a.mime,
      size: a.size,
      isImage: a.isImage,
      url: `/api/files/${a.id}`,
      channelId: a.channelId,
      uploaderId: a.uploaderId,
      createdAt: a.createdAt.toISOString(),
    })),
    mentions: (m.deletedAt ? [] : m.mentions || []).map((mt: any) => ({
      id: mt.user?.id || mt.userId,
      name: mt.user?.name || '',
    })),
    mentionAll: !m.deletedAt && Boolean(m.mentionAll),
    ackUserIds: m.ackUserIds || [],
    readUserIds: m.readUserIds || [],
  };
}

export async function getFormattedChannel(channelId: string, userId: string, role: string) {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    include: {
      members: { include: { user: true } },
      messages: {
        orderBy: { seq: 'desc' },
        take: 1,
        include: MESSAGE_INCLUDE,
      },
    },
  });
  if (!channel) return null;

  const m = channel.members.find((mb) => mb.userId === userId);
  let name = channel.name;
  let avatar = channel.avatar;
  if (channel.type === 'DIRECT') {
    const other = channel.members.find((mb) => mb.userId !== userId)?.user;
    if (other) {
      name = other.name;
      avatar = other.avatar;
    }
  }

  // Cờ quyền lấy từ đúng chính sách mà server dùng để kiểm tra (không tự tính lại ở đây)
  const access = await checkChannelAccess(channel.id, userId, role, channel);
  const isMod = access.canModerate;
  const isMuted = access.banned;
  const isChannelLocked = channel.chatLocked;
  const canPost = access.canPost;

  const lastReadSeq = m?.lastReadSeq || 0;
  const [unreadCount, pinnedCount, mentionCount] = await Promise.all([
    prisma.message.count({
      where: {
        channelId: channel.id,
        seq: { gt: lastReadSeq },
        senderId: { not: userId },
        deletedAt: null,
      },
    }),
    prisma.message.count({
      where: {
        channelId: channel.id,
        pinned: true,
        deletedAt: null,
      },
    }),
    prisma.message.count({
      where: {
        channelId: channel.id,
        seq: { gt: lastReadSeq },
        deletedAt: null,
        senderId: { not: userId },
        OR: [{ mentionAll: true }, { mentions: { some: { userId } } }],
      },
    }),
  ]);

  return {
    id: channel.id,
    type: channel.type,
    name,
    description: channel.description,
    courseCode: channel.courseCode,
    semester: channel.semester,
    academicYear: channel.academicYear,
    avatar,
    archived: channel.archived,
    createdAt: channel.createdAt.toISOString(),
    myRole: m?.role || 'MEMBER',
    canPost,
    isMuted,
    isChannelLocked,
    canPin: access.canPin,
    canModerate: isMod,
    canMentionAll: isMod,
    canManage: access.canManage,
    notifyLevel: m?.notifyLevel || 'DEFAULT',
    lastReadMessageId: m?.lastReadMessageId || null,
    lastReadSeq,
    lastReadAt: m?.lastReadAt ? m.lastReadAt.toISOString() : null,
    unreadCount,
    mentionCount,
    pinnedCount,
    clearedSeq: m?.clearedSeq || 0,
    lastMessage: channel.messages[0] && channel.messages[0].seq > (m?.clearedSeq || 0) ? formatMessage(channel.messages[0]) : null,
    members: (channel.members || []).map((mb) => ({
      id: mb.user.id,
      name: mb.user.name,
      avatar: mb.user.avatar,
      role: mb.user.role,
      memberRole: mb.role,
      lastSeenAt: mb.user.lastSeenAt ? mb.user.lastSeenAt.toISOString() : null,
    })),
  };
}

/**
 * Chính sách quyền tập trung cho một Khoa (REST và Socket đều gọi hàm này):
 * - DIRECT: chỉ 2 người tham gia mới xem/gửi; ADMIN KHÔNG được bỏ qua (không đọc tin riêng của người khác).
 * - ANNOUNCEMENT: mọi tài khoản nội bộ xem được; chỉ GV (hoặc quản lý kênh không phải ADMIN) được đăng.
 * - CLASS / COMMUNITY: phải là thành viên; ADMIN được xem/quản trị để phục vụ quản lý kênh.
 * - canManage: ADMIN (trừ DM), OWNER/MODERATOR theo loại kênh, hoặc GV phụ trách lớp.
 * - canModerate: như canManage nhưng không bao gồm ADMIN.
 * - ADMIN chỉ đọc nội dung: không gửi/sửa/thu hồi/ghim, vẫn quản lý tài khoản/kênh.
 * - Kênh archived: chỉ đọc; bị cấm chat / khoá chat: không gửi.
 */
export type ChannelAccess = {
  channel: any | null;
  membership: any | null;
  canView: boolean;
  canPost: boolean;
  canPin: boolean;
  canManage: boolean;
  /** Thu hồi tin của người khác, ghim... trong phạm vi được giao */
  canModerate: boolean;
  /** Đang bị cấm chat trong kênh */
  banned: boolean;
};

/** `preloaded`: kênh đã tải sẵn kèm members (tránh truy vấn lại khi gọi từ getFormattedChannel). */
export async function checkChannelAccess(channelId: string, userId: string, userRole: string, preloaded?: any): Promise<ChannelAccess> {
  const none = { channel: null, membership: null, canView: false, canPost: false, canPin: false, canManage: false, canModerate: false, banned: false };
  if (typeof channelId !== 'string' || !channelId) return none;
  const channel = preloaded ?? await prisma.channel.findUnique({
    where: { id: channelId },
    include: { members: true },
  });
  if (!channel) return none;

  const membership = channel.members.find((m: any) => m.userId === userId) || null;
  const isDirect = channel.type === 'DIRECT';
  const isAnnouncement = channel.type === 'ANNOUNCEMENT';
  const isAdmin = userRole === 'ADMIN' && !isDirect; // ADMIN không có quyền đặc biệt trong DM
  const isOwnerOrMod = membership?.role === 'OWNER' || membership?.role === 'MODERATOR';
  const isClassLecturer = channel.type === 'CLASS' && userRole === 'LECTURER' && membership?.role === 'OWNER';
  const canManage = !isDirect && (isAdmin || (channel.type === 'CLASS' ? isClassLecturer : isOwnerOrMod));
  const canModerate = userRole !== 'ADMIN' && canManage;

  const canView = isDirect ? !!membership : isAnnouncement ? true : !!membership || isAdmin;
  let canPost = canView && (isAnnouncement ? userRole !== 'STUDENT' || isOwnerOrMod : !!membership || isAdmin);
  if (userRole === 'ADMIN') canPost = false; // Admin chỉ đọc nội dung, vẫn quản lý tài khoản/kênh.
  if (channel.archived) canPost = false; // kênh đã lưu trữ: chỉ đọc
  if (canPost && channel.chatLocked && !canModerate) canPost = false;
  const banned = !!membership && (await isBanned(channelId, userId));
  if (banned) canPost = false;

  const canPin = canView && !channel.archived && userRole !== 'ADMIN' && (canModerate || (isDirect && !!membership));
  return { channel, membership, canView, canPost, canPin, canManage, canModerate, banned };
}
