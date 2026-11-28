import { PrismaClient } from '../generated/client';

const base = new PrismaClient();

/**
 * seq của tin nhắn được đánh số riêng cho từng kênh (1, 2, 3...).
 * Mỗi lần tạo tin, tăng nguyên tử Channel.lastSeq (UPDATE ... SET lastSeq = lastSeq + 1 khoá dòng kênh,
 * nên hai tin gửi đồng thời vào cùng kênh không bao giờ trùng seq); ràng buộc @@unique([channelId, seq])
 * là lớp bảo vệ cuối cùng. Truyền sẵn seq > 0 thì giữ nguyên.
 */
export const prisma = base.$extends({
  query: {
    message: {
      async create({ args, query }) {
        const data = args.data as { channelId?: string; seq?: number };
        if (!data.seq && data.channelId) {
          const ch = await base.channel.update({
            where: { id: data.channelId },
            data: { lastSeq: { increment: 1 } },
            select: { lastSeq: true },
          });
          data.seq = ch.lastSeq;
        }
        return query(args);
      },
    },
  },
});

export * from '../generated/client';
