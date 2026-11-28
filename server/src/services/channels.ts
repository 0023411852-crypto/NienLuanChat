/** Định dạng tin nhắn / kênh trả về client và kiểm tra quyền truy cập kênh */
import { prisma } from '../db/prisma';
import { channelChatLocked, mutedMembers } from '../state/moderation';

// ==========================================
// FORMATTERS
// ==========================================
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
          attachmentCount: m.replyTo.attachments?.length || 0,
        }
      : null,
    pinned: m.pinned,
    pinnedAt: m.pinnedAt ? m.pinnedAt.toISOString() : null,
    pinnedById: m.pinnedById,
    createdAt: m.createdAt.toISOString(),
    editedAt: m.editedAt ? m.editedAt.toISOString() : null,
    deletedAt: m.deletedAt ? m.deletedAt.toISOString() : null,
    attachments: (m.attachments || []).map((a: any) => ({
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
    mentions: (m.mentions || []).map((mt: any) => ({
      id: mt.user?.id || mt.userId,
      name: mt.user?.name || '',
    })),
    mentionAll: Boolean(m.mentionAll),
    ackUserIds: m.ackUserIds || [],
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
        include: { sender: true, attachments: true, replyTo: { include: { sender: true, attachments: true } }, mentions: { include: { user: true } } },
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

  const isOwner = m?.role === 'OWNER';
  const isMod = m?.role === 'MODERATOR' || isOwner || role === 'ADMIN';
  const isMuted = mutedMembers.has(`${channel.id}:${userId}`);
  const isChannelLocked = channelChatLocked.has(channel.id);

  let canPost = channel.type !== 'ANNOUNCEMENT' || role !== 'STUDENT';
  if (channel.archived) {
    canPost = false; // kênh đã lưu trữ: chỉ đọc
  } else if (isMuted) {
    canPost = false;
  } else if (isChannelLocked && !isMod) {
    canPost = false;
  }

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
    avatar,
    archived: channel.archived,
    myRole: m?.role || 'MEMBER',
    canPost,
    isMuted,
    isChannelLocked,
    canPin: Boolean(
      isMod ||
      (channel.type === 'DIRECT' && !!m) ||
      (channel.type === 'CLASS' && role === 'LECTURER' && !!m)
    ),
    canModerate: isMod,
    canMentionAll: isMod,
    canManage: isMod,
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
 * Kiểm tra tập trung quyền truy cập kênh (RBAC & Membership):
 * - canView: Có quyền đọc danh sách, tin nhắn, tệp, ghim của kênh
 * - canPost: Có quyền gửi tin nhắn, tải tệp lên kênh
 * - canPin: Có quyền ghim/bỏ ghim tin nhắn
 * - canManage: Có quyền quản lý kênh (chủ sở hữu hoặc moderator/admin)
 */
export async function checkChannelAccess(channelId: string, userId: string, userRole: string): Promise<{
  channel: any | null;
  membership: any | null;
  canView: boolean;
  canPost: boolean;
  canPin: boolean;
  canManage: boolean;
}> {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    include: { members: true },
  });
  if (!channel) {
    return { channel: null, membership: null, canView: false, canPost: false, canPin: false, canManage: false };
  }

  const membership = channel.members.find((m: any) => m.userId === userId) || null;
  const isAdmin = userRole === 'ADMIN';
  const isOwner = membership?.role === 'OWNER';
  const isMod = membership?.role === 'MODERATOR' || isOwner || isAdmin;
  const isDirect = channel.type === 'DIRECT';
  const isAnnouncement = channel.type === 'ANNOUNCEMENT';

  const canView = isAdmin || isAnnouncement || !!membership;
  let canPost = canView && (isAnnouncement ? userRole !== 'STUDENT' : (isAdmin || !!membership));
  if (channel.archived) canPost = false; // kênh đã lưu trữ: chỉ đọc
  if (mutedMembers.has(`${channelId}:${userId}`)) canPost = false;
  if (channelChatLocked.has(channelId) && !isMod) canPost = false;

  const canPin =
    canView &&
    (
      isAdmin ||
      (isDirect && !!membership) ||
      isMod ||
      (channel.type === 'CLASS' && userRole === 'LECTURER' && !!membership)
    );
  const canManage = isMod;

  return { channel, membership, canView, canPost, canPin, canManage };
}
