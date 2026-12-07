/**
 * Trạng thái "đã nhận" (2 dấu tích) lưu trong PostgreSQL: ChannelMember.lastDeliveredSeq.
 * Client báo { channelId, seq } sau khi THỰC SỰ nhận được tin; server chỉ cho số này tăng, không giảm.
 * Trả về giá trị mới nếu có tăng, null nếu không đổi (hoặc không phải thành viên).
 */
import { prisma } from '../db/prisma';

export async function setDeliveredSeq(channelId: string, userId: string, seq: number): Promise<number | null> {
  if (!channelId || !userId || !Number.isInteger(seq) || seq <= 0) return null;
  const rows = await prisma.$queryRaw<{ lastDeliveredSeq: number }[]>`
    UPDATE "ChannelMember"
    SET "lastDeliveredSeq" = GREATEST("lastDeliveredSeq", LEAST(${seq}, (SELECT "lastSeq" FROM "Channel" WHERE id = ${channelId})))
    WHERE "channelId" = ${channelId} AND "userId" = ${userId}
      AND "lastDeliveredSeq" < LEAST(${seq}, (SELECT "lastSeq" FROM "Channel" WHERE id = ${channelId}))
    RETURNING "lastDeliveredSeq"`;
  return rows[0]?.lastDeliveredSeq ?? null;
}
