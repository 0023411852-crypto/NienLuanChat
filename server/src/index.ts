/** KhoaChat server: khởi tạo ứng dụng, gắn các router và lắng nghe cổng */
import './lib/asyncErrors'; // phải đứng trước khi khai báo route
import { app, io, server } from './core/context';
import { prisma } from './db/prisma';
import type { NextFunction, Request, Response } from 'express';
import { PORT } from './config';
import { prepareSearch } from './services/search';
import authRoutes from './routes/auth';
import channelsRoutes from './routes/channels';
import messagesRoutes from './routes/messages';
import filesRoutes from './routes/files';
import channelAvatarsRoutes from './routes/channelAvatars';
import contactsRoutes from './routes/contacts';
import syncRoutes from './routes/sync';
import searchRoutes from './routes/search';
import pushRoutes from './routes/push';
import adminRoutes from './routes/admin';
import moderationRoutes from './routes/moderation';
import invitesRoutes from './routes/invites';
import uploadsRoutes from './routes/uploads';
import './realtime/socket';

// Health-check endpoint – dùng bởi scripts/tests/run-tests.ts để xác nhận đúng server KhoaChat
app.get('/api/health', async (req, res) => {
  // ?db=1: kiểm tra sẵn sàng (readiness) — CSDL có trả lời không
  if (req.query.db === '1') {
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      return res.status(503).json({ ok: false, service: 'khoachat', db: false });
    }
  }
  res.json({ ok: true, service: 'khoachat', pid: process.pid });
});

app.use(authRoutes);
app.use(channelsRoutes);
app.use(messagesRoutes);
app.use(filesRoutes);
app.use(channelAvatarsRoutes);
app.use(contactsRoutes);
app.use(syncRoutes);
app.use(searchRoutes);
app.use(pushRoutes);
app.use(adminRoutes);
app.use(moderationRoutes);
app.use(invitesRoutes);
app.use(uploadsRoutes);

// Không khớp route API nào
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Không tìm thấy', code: 'NOT_FOUND' });
});

// Error middleware: lỗi chuẩn hoá, không lộ stack / thông điệp nội bộ ra client
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (res.headersSent) return;
  if (err?.code === 'P2002') return res.status(409).json({error:'Dữ liệu đã tồn tại', code:'CONFLICT'});
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Dữ liệu gửi lên quá lớn', code: 'BAD_REQUEST' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON không hợp lệ', code: 'BAD_REQUEST' });
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Tệp vượt quá dung lượng cho phép', code: 'FILE_TOO_LARGE' });
  if (err?.name === 'MulterError') return res.status(400).json({ error: 'Tệp tải lên không hợp lệ', code: 'BAD_REQUEST' });
  console.error('Lỗi không xử lý được:', err);
  res.status(500).json({ error: 'Máy chủ gặp lỗi, vui lòng thử lại', code: 'INTERNAL' });
});

process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e));

// Tắt êm (Ctrl+C / docker stop): ngừng nhận kết nối, đóng socket, đóng Prisma rồi mới thoát
let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`
${signal}: đang tắt KhoaChat...`);
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  io.close();
  await new Promise<void>((r) => server.close(() => r()));
  await prisma.$disconnect().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

prepareSearch().finally(() => server.listen(PORT, () => {
  console.log(`🚀 KhoaChat Server đang chạy tại cổng http://localhost:${PORT}`);
}));
