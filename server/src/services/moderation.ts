/** Cấm chat thành viên + khoá chat cả nhóm — lưu trong PostgreSQL (bảng ChannelBan, cột Channel.chatLocked). */
import { prisma } from '../db/prisma';

type BanRow = { until: Date | null };
const active = (b: BanRow | null | undefined) => !!b && (!b.until || b.until.getTime() > Date.now());

export async function isBanned(channelId: string, userId: string): Promise<boolean> {
  const ban = await prisma.channelBan.findUnique({ where: { channelId_userId: { channelId, userId } } });
  return active(ban);
}

/** Tập userId đang bị cấm trong kênh (dùng cho danh sách thành viên / push). */
export async function bannedUserIds(channelId: string): Promise<Set<string>> {
  const rows = await prisma.channelBan.findMany({ where: { channelId } });
  return new Set(rows.filter(active).map((r) => r.userId));
}

export async function setBan(channelId: string, userId: string, banned: boolean, reason?: string, until?: Date | null) {
  if (!banned) {
    await prisma.channelBan.deleteMany({ where: { channelId, userId } });
    return;
  }
  await prisma.channelBan.upsert({
    where: { channelId_userId: { channelId, userId } },
    create: { channelId, userId, reason: reason ?? null, until: until ?? null },
    update: { reason: reason ?? null, until: until ?? null },
  });
}

export async function isChatLocked(channelId: string): Promise<boolean> {
  const ch = await prisma.channel.findUnique({ where: { id: channelId }, select: { chatLocked: true } });
  return !!ch?.chatLocked;
}

export async function setChatLocked(channelId: string, locked: boolean) {
  await prisma.channel.update({ where: { id: channelId }, data: { chatLocked: locked } });
}
