/**
 * Cấm chat thành viên (bảng channel_bans) và cấm chat toàn nhóm (Channel.chatLocked),
 * lưu trong PostgreSQL -> vẫn còn hiệu lực sau khi server khởi động lại.
 */
import { prisma } from '../db/prisma';

/** Điều kiện "lệnh cấm còn hiệu lực": vô thời hạn hoặc chưa hết hạn. */
export const activeBanWhere = () => ({ OR: [{ until: null }, { until: { gt: new Date() } }] });

export async function isBanned(channelId: string, userId: string): Promise<boolean> {
  const ban = await prisma.channelBan.findFirst({ where: { channelId, userId, ...activeBanWhere() }, select: { userId: true } });
  return !!ban;
}

/** Danh sách userId đang bị cấm chat trong kênh. */
export async function bannedUserIds(channelId: string): Promise<Set<string>> {
  const rows = await prisma.channelBan.findMany({ where: { channelId, ...activeBanWhere() }, select: { userId: true } });
  return new Set(rows.map((r) => r.userId));
}

export async function banUser(channelId: string, userId: string, until: Date | null = null, reason: string | null = null) {
  await prisma.channelBan.upsert({
    where: { channelId_userId: { channelId, userId } },
    create: { channelId, userId, until, reason },
    update: { until, reason },
  });
}

export async function unbanUser(channelId: string, userId: string) {
  await prisma.channelBan.deleteMany({ where: { channelId, userId } });
}
