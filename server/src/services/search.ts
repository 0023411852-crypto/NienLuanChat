/**
 * Tìm kiếm không phân biệt hoa thường VÀ không phân biệt dấu tiếng Việt
 * ("de cuong" khớp "Đề cương") bằng extension `unaccent` của PostgreSQL.
 * Nếu DB không bật được unaccent thì tự lùi về tìm không phân biệt hoa thường.
 */
import { prisma } from '../db/prisma';
import { removeAccents } from '../lib/text';

type SearchTable = 'Message' | 'Attachment' | 'User' | 'Channel';

let unaccentReady = false;

/** Gọi một lần khi khởi động server. */
export async function ensureUnaccent(): Promise<boolean> {
  try {
    await prisma.$executeRawUnsafe('CREATE EXTENSION IF NOT EXISTS unaccent');
    await prisma.$queryRawUnsafe(`SELECT unaccent('Đề')`);
    unaccentReady = true;
  } catch (e) {
    unaccentReady = false;
    console.warn('⚠️  Không bật được extension unaccent, tìm kiếm sẽ phân biệt dấu:', (e as Error).message);
  }
  return unaccentReady;
}

/**
 * Điều kiện Prisma "cột chứa q": không dấu + không phân biệt hoa thường.
 * `table`/`column` là hằng do code truyền vào (không bao giờ lấy từ người dùng).
 */
export async function containsFilter(table: SearchTable, column: string, q: string): Promise<any> {
  // Tin nhắn: so sánh trên cột contentSearch (đã bỏ dấu lúc lưu) — không cần extension, dùng được index/LIMIT
  if (table === 'Message') {
    const kw = '%' + removeAccents(q).replace(/[\\%_]/g, (c) => '\\' + c) + '%'; // % _ \ là chữ thường, không phải ký tự đại diện
    const rows = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM "Message" WHERE "contentSearch" LIKE ${kw} ORDER BY seq DESC LIMIT 5000`;
    return { id: { in: rows.map((r) => r.id) } };
  }
  if (!unaccentReady) return { [column]: { contains: q, mode: 'insensitive' } };
  const pattern = '%' + q.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
  const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `SELECT id FROM "${table}" WHERE unaccent(lower("${column}")) LIKE unaccent(lower($1)) LIMIT 5000`,
    pattern,
  );
  return { id: { in: rows.map((r) => r.id) } };
}
