/**
 * Tìm kiếm không phân biệt hoa thường VÀ không phân biệt dấu tiếng Việt ("de cuong" khớp "Đề cương").
 * Không dùng extension unaccent: tin nhắn lưu thêm cột contentSearch = removeAccents(content)
 * (ghi tự động trong db/prisma.ts), khi tìm thì bỏ dấu từ khoá rồi so LIKE trên cột này.
 */
import { prisma, removeAccents } from '../db/prisma';

type SearchTable = 'Message' | 'Attachment' | 'User' | 'Channel';


/**
 * Gọi một lần khi khởi động: điền cột tìm kiếm cho dữ liệu cũ chưa có (tạo trước khi thêm cột).
 * Đi qua update() của prisma đã mở rộng để dùng đúng một hàm removeAccents.
 */
export async function prepareSearch(): Promise<void> {
  const jobs: [string, string, string][] = [
    ['message', 'content', 'contentSearch'],
    ['user', 'name', 'nameSearch'],
    ['channel', 'name', 'nameSearch'],
    ['attachment', 'filename', 'filenameSearch'],
  ];
  for (const [model, source, target] of jobs) {
    const d = (prisma as any)[model];
    try {
      for (;;) {
        const rows = await d.findMany({ where: { [target]: null }, select: { id: true, [source]: true }, take: 500 });
        if (!rows.length) break;
        await prisma.$transaction(rows.map((r: any) => d.update({ where: { id: r.id }, data: { [source]: r[source] } })));
      }
    } catch (e) {
      console.warn(`⚠️  Không điền được ${model}.${target}:`, (e as Error).message);
    }
  }
}

const SEARCH_COLUMN: Record<SearchTable, Record<string, string>> = {
  Message: { content: 'contentSearch' },
  User: { name: 'nameSearch' },
  Channel: { name: 'nameSearch' },
  Attachment: { filename: 'filenameSearch' },
};

/**
 * Điều kiện Prisma "cột chứa q" (không dấu, không phân biệt hoa thường): so LIKE trên cột đã chuẩn hoá
 * ngay trong CSDL (có tự thoát % _ \). Không còn tải cả bảng vào Node để lọc.
 */
export async function containsFilter(table: SearchTable, column: string, q: string): Promise<any> {
  const keyword = removeAccents(q.trim());
  if (!keyword) return {};
  const col = SEARCH_COLUMN[table]?.[column];
  if (!col) throw new Error(`Không hỗ trợ tìm không dấu trên ${table}.${column}`);
  // Prisma `contains` KHÔNG tự thoát ký tự đại diện LIKE: phải thoát \ % _ để "%" chỉ khớp chữ "%".
  const escaped = keyword.replace(/[\\%_]/g, '\\$&');
  return { [col]: { contains: escaped } };
}
