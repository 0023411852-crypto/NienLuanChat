/** Trạng thái "đã nhận" (2 dấu tích): ChannelMember.lastDeliveredSeq trong PostgreSQL, chỉ tăng không giảm. */
import { prisma } from '../db/prisma';

export async function getDeliveredSeq(channelId: string, userId: string): Promise<number> {
  const m = await prisma.channelMember.findUnique({
    where: { channelId_userId: { channelId, userId } },
    select: { lastDeliveredSeq: true },
  });
  return m?.lastDeliveredSeq ?? 0;
}

export async function setDeliveredSeq(channelId: string, userId: string, seq: number): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "ChannelMember"
    SET "lastDeliveredSeq" = GREATEST("lastDeliveredSeq", LEAST(${seq}, (SELECT "lastSeq" FROM "Channel" WHERE id = ${channelId})))
    WHERE "channelId" = ${channelId} AND "userId" = ${userId}`;
}

/** Cập nhật nhiều người nhận cùng lúc cho một tin. */
export async function setDeliveredSeqMany(channelId: string, userIds: string[], seq: number): Promise<void> {
  if (!userIds.length) return;
  await prisma.$executeRaw`
    UPDATE "ChannelMember"
    SET "lastDeliveredSeq" = GREATEST("lastDeliveredSeq", LEAST(${seq}, (SELECT "lastSeq" FROM "Channel" WHERE id = ${channelId})))
    WHERE "channelId" = ${channelId} AND "userId" = ANY(${userIds})`;
}
