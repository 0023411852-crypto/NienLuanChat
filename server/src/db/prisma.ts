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
    WHERE id = ${channelId} AND "deletedAt" IS NULL
    RETURNING "lastSeq"`;
  if (!rows[0]) throw Object.assign(new Error('Kênh không tồn tại'), { code: 'NOT_FOUND' });
  return rows[0].lastSeq;
}

/** Sinh hook create/update/upsert ghi cột `target` = removeAccents(`source`). */
function searchable(source: string, target: string) {
  const fill = (data: any) => {
    if (data && typeof data[source] === 'string') data[target] = removeAccents(data[source]);
  };
  return {
    async create({ args, query }: any) { fill(args.data); return query(args); },
    async update({ args, query }: any) { fill(args.data); return query(args); },
    async upsert({ args, query }: any) { fill(args.create); fill(args.update); return query(args); },
  };
}

/**
 * Extension CHỈ chuẩn hoá dữ liệu, không mở transaction ẩn:
 * - Tự ghi contentSearch = removeAccents(content) mỗi khi tạo/sửa tin (dùng query(args) để giữ ngữ cảnh transaction).
 * - Bắt buộc tạo tin với seq đã cấp sẵn: dùng createMessage()/nextSeq() trong transaction.
 *   Thiếu seq -> báo lỗi ngay, tránh lặng lẽ cấp seq ngoài transaction.
 */
export const prisma = base.$extends({
  query: {
    message: {
      async create({ args, query }) {
        const data = args.data as { seq?: number; content?: string; contentSearch?: string };
        if (!data.seq) throw new Error('Message.create cần seq: hãy dùng createMessage() hoặc nextSeq(tx, channelId) trong transaction');
        if (typeof data.content === 'string') data.contentSearch = removeAccents(data.content);
        return query(args);
      },
      async update({ args, query }) {
        const data = args.data as { content?: unknown; contentSearch?: string };
        if (typeof data.content === 'string') data.contentSearch = removeAccents(data.content);
        return query(args);
      },
    },
    // Cột tìm kiếm không dấu cho tên người dùng / kênh / tệp: luôn ghi kèm khi tạo hoặc đổi tên
    user: searchable('name', 'nameSearch'),
    // Keep historical rows while excluding removed classes from chat, sync and search.
    channel: {
      ...searchable('name', 'nameSearch'),
      async findUnique({ args, query }) {
        args.where.deletedAt = null;
        return query(args);
      },
      async findMany({ args, query }) {
        args.where = { ...args.where, deletedAt: null };
        return query(args);
      },
      async count({ args, query }) {
        args.where = { ...args.where, deletedAt: null };
        return query(args);
      },
    },
    channelMember: {
      async findMany({ args, query }) {
        args.where = { AND: [args.where ?? {}, { channel: { deletedAt: null } }] };
        return query(args);
      },
      async findUnique({ args, query }) {
        args.where.AND = [args.where.AND ?? {}, { channel: { deletedAt: null } }].flat();
        return query(args);
      },
    },
    attachment: searchable('filename', 'filenameSearch'),
  },
});

export type ExtendedPrisma = typeof prisma;
export type TxClient = Parameters<Parameters<ExtendedPrisma['$transaction']>[0]>[0];

/**
 * Tạo một tin (thường là tin hệ thống / dữ liệu mẫu) trong transaction riêng:
 * cấp seq và tạo tin cùng commit hoặc cùng rollback.
 */
export async function createMessage<A extends { data: { channelId: string; [k: string]: unknown }; include?: any }>(args: A) {
  return prisma.$transaction(async (tx) => {
    const seq = await nextSeq(tx, args.data.channelId);
    return tx.message.create({ ...(args as any), data: { ...args.data, seq } }) as any;
  });
}

export * from '../generated/client';
