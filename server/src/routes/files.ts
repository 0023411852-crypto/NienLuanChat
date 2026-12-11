/** Tệp đính kèm: danh sách, liên kết, tải lên, tải xuống */
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { ATTACHMENT_DIR, UPLOAD_DIR } from '../config';
import { prisma } from '../db/prisma';
import { checkMagicBytes, isInlineSafe, mimeForExt, upload } from '../lib/uploads';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { checkChannelAccess, PUBLIC_USER_SELECT } from '../services/channels';
import { rateLimit } from '../lib/rateLimit';

const router = Router();

// Danh sách file của kênh (FilesTab)
router.get('/api/channels/:id/files', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channelId = req.params.id;
  const access = await checkChannelAccess(channelId, req.user!.id, req.user!.role);
  if (!access.channel) return res.status(404).json({ error: 'Kênh không tồn tại' });
  if (!access.canView) {
    return res.status(403).json({ error: 'Bạn không có quyền truy cập tệp của kênh này' });
  }

  const kind = req.query.kind as string;
  // Chỉ tệp đã gửi, tin chưa thu hồi và còn trong phần lịch sử người xem thấy (không lộ tệp đang chờ gửi)
  let where: any = {
    channelId,
    message: { is: { deletedAt: null, seq: { gt: access.membership?.clearedSeq ?? 0 } } },
  };

  if (kind === 'image') {
    where.OR = [{ isImage: true }, { mime: { startsWith: 'image/' } }];
  } else if (kind === 'video') {
    where.OR = [
      { mime: { startsWith: 'video/' } },
      { filename: { endsWith: '.mp4' } },
      { filename: { endsWith: '.webm' } },
      { filename: { endsWith: '.mov' } },
      { filename: { endsWith: '.mkv' } },
    ];
  } else if (kind === 'file') {
    where.isImage = false;
    where.NOT = [
      { mime: { startsWith: 'video/' } },
      { filename: { endsWith: '.mp4' } },
      { filename: { endsWith: '.webm' } },
      { filename: { endsWith: '.mov' } },
      { filename: { endsWith: '.mkv' } },
    ];
  } else if (kind === 'pdf') {
    where.mime = { contains: 'pdf' };
  } else if (kind === 'doc') {
    where.mime = { contains: 'word' };
  } else if (kind === 'sheet') {
    where.mime = { contains: 'sheet' };
  } else if (kind === 'slide') {
    where.mime = { contains: 'presentation' };
  } else if (kind === 'archive') {
    where.mime = { contains: 'zip' };
  }

  const files = await prisma.attachment.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 150,
    include: { uploader: true, channel: true },
  });

  res.json({
    files: files.map((f) => ({
      id: f.id,
      filename: f.filename,
      size: f.size,
      mime: f.mime,
      isImage: f.isImage,
      url: `/api/files/${f.id}`,
      createdAt: f.createdAt.toISOString(),
      channelId: f.channelId,
      messageId: f.messageId,
      uploader: {
        id: f.uploader?.id || f.uploaderId,
        name: f.uploader?.name || 'Người dùng',
      },
      channel: {
        id: f.channel?.id || f.channelId,
        name: f.channel?.name || '',
        type: f.channel?.type || 'CLASS',
        courseCode: f.channel?.courseCode || null,
      },
    })),
  });
});

// Danh sách các link đã chia sẻ trong kênh
router.get('/api/channels/:id/links', requireAuth, async (req: AuthenticatedRequest, res) => {
  const channelId = req.params.id;
  const access = await checkChannelAccess(channelId, req.user!.id, req.user!.role);
  if (!access.channel) return res.status(404).json({ error: 'Kênh không tồn tại' });
  if (!access.canView) {
    return res.status(403).json({ error: 'Bạn không có quyền truy cập liên kết của kênh này' });
  }

  const messages = await prisma.message.findMany({
    where: {
      channelId,
      deletedAt: null,
      content: { contains: 'http' },
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: { sender: { select: PUBLIC_USER_SELECT } },
  });

  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const links: {
    id: string;
    url: string;
    title: string;
    messageId: string;
    sender: { id: string; name: string };
    createdAt: string;
  }[] = [];

  for (const m of messages) {
    const matches = m.content.match(urlRegex);
    if (matches) {
      for (const u of matches) {
        let title = u;
        try {
          const parsed = new URL(u);
          title = parsed.hostname + (parsed.pathname.length > 1 ? parsed.pathname : '');
        } catch {}
        links.push({
          id: `${m.id}-${links.length}`,
          url: u,
          title,
          messageId: m.id,
          sender: { id: m.sender.id, name: m.sender.name },
          createdAt: m.createdAt.toISOString(),
        });
      }
    }
  }

  res.json({ links });
});

// Upload tệp vào kênh (kiểm tra membership, allowlist và magic bytes)
/** Kiểm tra quyền gửi TRƯỚC khi multer ghi tệp ra đĩa (không nhận dữ liệu của người không có quyền). */
async function requireCanPost(req: AuthenticatedRequest, res: any, next: () => void) {
  const access = await checkChannelAccess(req.params.id, req.user!.id, req.user!.role);
  if (!access.channel) return res.status(404).json({ error: 'Kênh không tồn tại', code: 'NOT_FOUND' });
  if (!access.canPost) return res.status(403).json({ error: 'Bạn không có quyền tải tệp lên kênh này', code: 'FORBIDDEN' });
  next();
}

router.post('/api/channels/:id/uploads', requireAuth, rateLimit('upload', 30, 60_000), requireCanPost, upload.single('file'), async (req: AuthenticatedRequest, res) => {
  if (!req.file) return res.status(400).json({ error: 'Không có tệp đính kèm' });

  const channelId = req.params.id;
  const access = await checkChannelAccess(channelId, req.user!.id, req.user!.role);
  if (!access.channel) {
    if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    return res.status(404).json({ error: 'Kênh không tồn tại' });
  }
  if (!access.canPost) {
    if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    return res.status(403).json({ error: 'Bạn không có quyền tải tệp lên kênh này' });
  }

  const clientId = typeof req.body.clientId === 'string' && req.body.clientId.trim()
    ? req.body.clientId.trim()
    : null;
  if (clientId) {
    const existing = await prisma.attachment.findFirst({
      where: { uploaderId: req.user!.id, clientId },
    });
    if (existing && existing.channelId !== channelId) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(409).json({ error: 'clientId của tệp đã được dùng ở kênh khác', code: 'CONFLICT' });
    }
    if (existing) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.json({
        attachment: {
          id: existing.id,
          filename: existing.filename,
          mime: existing.mime,
          size: existing.size,
          isImage: existing.isImage,
          url: `/api/files/${existing.id}`,
          channelId: existing.channelId,
          uploaderId: existing.uploaderId,
          createdAt: existing.createdAt.toISOString(),
        },
      });
    }
  }

  const ext = path.extname(req.file.originalname).toLowerCase();
  if (!checkMagicBytes(req.file.path, ext)) {
    if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    return res.status(415).json({ error: 'Nội dung tệp không hợp lệ hoặc giả mạo phần mở rộng' });
  }

  // MIME do server xác định theo đuôi đã kiểm tra, không tin MIME trình duyệt gửi lên
  const mime = mimeForExt(ext);
  const isImage = mime.startsWith('image/');
  const filename = Buffer.from(req.file.originalname, 'latin1').toString('utf8').replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 255);
  let attachment;
  try {
    attachment = await prisma.attachment.create({
      data: {
        clientId,
        filename,
        mime,
        size: req.file.size,
        isImage,
        path: req.file.filename,
        url: '',
        channelId,
        uploaderId: req.user!.id,
      },
    });
  } catch (e) {
    fs.promises.unlink(req.file.path).catch(() => {}); // không để lại tệp mồ côi khi lỗi CSDL
    throw e;
  }

  res.json({
    attachment: {
      id: attachment.id,
      filename: attachment.filename,
      mime: attachment.mime,
      size: attachment.size,
      isImage: attachment.isImage,
      url: `/api/files/${attachment.id}`,
      channelId: attachment.channelId,
      uploaderId: attachment.uploaderId,
      createdAt: attachment.createdAt.toISOString(),
    },
  });
});

// Tải file xuống — yêu cầu xác thực và kiểm tra quyền thành viên kênh
router.get('/api/files/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const att = await prisma.attachment.findUnique({
    where: { id: req.params.id },
    include: { channel: { select: { type: true } }, message: { select: { deletedAt: true } } },
  });
  if (!att) return res.status(404).send('Không tìm thấy tệp');
  if (att.message?.deletedAt) return res.status(404).send('Tệp thuộc tin nhắn đã bị xoá');

  // Tệp chưa gắn vào tin (đang chờ gửi): chỉ người tải lên được xem trước
  if (!att.messageId && att.uploaderId !== req.user!.id) return res.status(404).send('Không tìm thấy tệp');
  // Quyền xem kênh theo chính sách chung (DM: chỉ người tham gia)
  const access = await checkChannelAccess(att.channelId, req.user!.id, req.user!.role);
  if (!access.canView) return res.status(403).send('Bạn không có quyền truy cập tệp này');
  const cleared = access.membership?.clearedSeq ?? 0;
  if (cleared > 0 && att.messageId) {
    const visible = await prisma.message.count({ where: { id: att.messageId, seq: { gt: cleared } } });
    if (!visible && att.uploaderId !== req.user!.id) return res.status(404).send('Không tìm thấy tệp');
  }

  // Tìm trong ATTACHMENT_DIR trước, sau đó fallback sang UPLOAD_DIR
  let filePath = path.join(ATTACHMENT_DIR, att.path);
  if (!fs.existsSync(filePath)) {
    filePath = path.join(UPLOAD_DIR, att.path);
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return res.status(404).send('Tệp đã bị xoá');
  // Tệp cũ có thể lưu MIME do client gửi: chỉ dùng khi thuộc nhóm an toàn, còn lại ép tải xuống
  const safeMime = mimeForExt(path.extname(att.path));
  res.setHeader('Content-Type', safeMime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  if (req.query.download === '1' || !isInlineSafe(safeMime)) {
    res.download(filePath, att.filename);
  } else {
    res.sendFile(filePath);
  }
});

export default router;
