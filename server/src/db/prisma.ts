import { PrismaClient } from '../generated/client';
import { removeAccents } from '../lib/text';

const base = new PrismaClient();

/**
 * Cấp số thứ tự kế tiếp của kênh. PHẢI gọi trong cùng transaction với việc lưu tin:
 * UPDATE ... RETURNING khoá dòng kênh đến hết transaction nên hai tin gửi đồng thời không trùng seq;
 * nếu lưu tin lỗi thì transaction rollback, bộ đếm cũng quay lại -> seq liên tục, không nhảy cóc.
 */
export async function nextSeq(
  tx: { $queryRaw: typeof base.$queryRaw },
  channelId: string,
): Promise<number> {
  const rows = await tx.$queryRaw<{ lastSeq: number }[]>`
    UPDATE "Channel" SET "lastSeq" = "lastSeq" + 1
    WHERE id = ${channelId}
    RETURNING "lastSeq"`;
  if (!rows.length) throw new Error('Kênh không tồn tại');
  return rows[0].lastSeq;
}

/**
 * Các nơi tạo tin KHÔNG truyền seq (tin hệ thống, seed) được tự bọc trong 1 transaction cấp seq + lưu tin.
 * Luồng gửi tin chính (socket.ts) tự gọi nextSeq() trong transaction của nó và truyền seq vào.
 * Ràng buộc @@unique([channelId, seq]) là lớp bảo vệ cuối cùng.
 */
export const prisma = base.$extends({
  query: {
    message: {
      async create({ args, query }) {
        const data = args.data as { channelId?: string; seq?: number; content?: string; contentSearch?: string };
        data.contentSearch = removeAccents(data.content ?? '');
        if (data.seq || !data.channelId) return query(args);
        const channelId = data.channelId;
        return base.$transaction(async (tx) => {
          const seq = await nextSeq(tx, channelId);
          return (tx.message as any).create({ ...args, data: { ...data, seq } });
        });
      },
      async update({ args, query }) {
        const data = args.data as { content?: unknown; contentSearch?: string };
        if (typeof data.content === 'string') data.contentSearch = removeAccents(data.content);
        return query(args);
      },
    },
  },
});

/** Điền contentSearch cho các tin cũ chưa có (chạy khi khởi động, chỉ lần đầu có việc để làm). */
export async function backfillContentSearch(): Promise<void> {
  for (;;) {
    const rows = await base.message.findMany({ where: { contentSearch: null }, select: { id: true, content: true }, take: 500 });
    if (!rows.length) return;
    await base.$transaction(
      rows.map((r) => base.message.update({ where: { id: r.id }, data: { contentSearch: removeAccents(r.content) } })),
    );
  }
}

export * from '../generated/client';
