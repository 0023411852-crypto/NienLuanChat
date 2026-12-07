/**
 * Tìm kiếm không phân biệt hoa thường VÀ không phân biệt dấu tiếng Việt ("de cuong" khớp "Đề cương").
 * Không dùng extension unaccent: tin nhắn lưu thêm cột contentSearch = removeAccents(content)
 * (ghi tự động trong db/prisma.ts), khi tìm thì bỏ dấu từ khoá rồi so LIKE trên cột này.
 */
import { prisma, removeAccents } from '../db/prisma';

type SearchTable = 'Message' | 'Attachment' | 'User' | 'Channel';


/** Gọi một lần khi khởi động: điền contentSearch cho tin cũ chưa có (dữ liệu tạo trước khi thêm cột). */
export async function prepareSearch(): Promise<void> {
  try {
    for (;;) {
      const rows = await prisma.message.findMany({ where: { contentSearch: null }, select: { id: true, content: true }, take: 500 });
      if (!rows.length) break;
      await prisma.$transaction(rows.map((r) => prisma.message.update({ where: { id: r.id }, data: { content: r.content } })));
    }
  } catch (e) {
    console.warn('⚠️  Không điền được contentSearch:', (e as Error).message);
  }
}

/**
 * Điều kiện Prisma "cột chứa q" (không dấu, không phân biệt hoa thường).
 * - Message.content: so LIKE trên cột contentSearch trong CSDL.
 * - Tên người dùng / kênh / tệp (bảng nhỏ): bỏ dấu và so khớp ngay trong Node.
 */
export async function containsFilter(table: SearchTable, column: string, q: string): Promise<any> {
  const keyword = removeAccents(q.trim());
  if (!keyword) return {};
  if (table === 'Message' && column === 'content') {
    return { contentSearch: { contains: keyword } }; // Prisma tự thoát % _ và sinh LIKE '%...%'
  }
  const delegate = (prisma as any)[table.charAt(0).toLowerCase() + table.slice(1)];
  const rows: Record<string, string>[] = await delegate.findMany({ select: { id: true, [column]: true } });
  const ids = rows.filter((r) => removeAccents(String(r[column] ?? '')).includes(keyword)).map((r) => r.id);
  return { id: { in: ids } };
}
