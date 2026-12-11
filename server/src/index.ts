/** KhoaChat server: khởi tạo ứng dụng, gắn các router và lắng nghe cổng */
import { app, server } from './core/context';
import { PORT } from './config';
import { ensureUnaccent } from './services/search';
import { backfillContentSearch } from './db/prisma';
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
app.get('/api/health', (_req, res) => {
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

ensureUnaccent().then(() => backfillContentSearch()).catch((e) => console.error('backfill', e)).finally(() => server.listen(PORT, () => {
  console.log(`🚀 KhoaChat Server đang chạy tại cổng http://localhost:${PORT}`);
}));
