import { PrismaClient } from '../generated/client';

const base = new PrismaClient();

/** Bỏ dấu tiếng Việt + chữ thường. Dùng chung cho lúc lưu (content_search) và lúc tìm. */
export function removeAccents(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

/** Client hoặc transaction client (có $queryRaw). */
type Tx = { $queryRaw: PrismaClient['$queryRaw'] };

/**
 * Cấp seq kế tiếp cho kênh. PHẢI gọi trong cùng transaction với lệnh tạo tin:
 * UPDATE khoá dòng kênh đến hết transaction -> hai tin gửi đồng thời không trùng seq,
 * và nếu transaction lỗi thì bộ đếm cũng được hoàn tác -> seq liên tục, không nhảy cóc.
 */
export async function nextSeq(tx: Tx, channelId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ lastSeq: number }[]>`
    UPDATE "Channel" SET "lastSeq" = "lastSeq" + 1
    WHERE id = ${channelId}
    RETURNING "lastSeq"`;
  if (!rows[0]) throw Object.assign(new Error('Kênh không tồn tại'), { code: 'NOT_FOUND' });
  return rows[0].lastSeq;
}

/**
 * - Tự ghi contentSearch = removeAccents(content) mỗi khi tạo/sửa tin.
 * - Tạo tin mà chưa có seq: cấp seq và tạo tin trong CÙNG MỘT transaction.
 *   (Code nằm sẵn trong transaction khác thì tự gọi nextSeq(tx, ...) rồi truyền seq vào.)
 */
export const prisma = base.$extends({
  query: {
    message: {
      async create({ args }) {
        const data = args.data as { channelId?: string; seq?: number; content?: string; contentSearch?: string };
        if (typeof data.content === 'string') data.contentSearch = removeAccents(data.content);
        if (data.seq || !data.channelId) return base.message.create(args as any);
        return base.$transaction(async (tx) => {
          data.seq = await nextSeq(tx, data.channelId!);
          return tx.message.create(args as any);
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

export * from '../generated/client';
