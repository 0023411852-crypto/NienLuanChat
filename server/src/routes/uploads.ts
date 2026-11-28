/** Phục vụ thư mục uploads (chỉ ảnh đại diện công khai) */
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { ATTACHMENT_DIR, AVATAR_DIR, UPLOAD_DIR } from '../config';
import { ALLOWED_AVATAR_EXTENSIONS } from '../lib/uploads';

const router = Router();

// Bảo mật thư mục tải lên: Tuyệt đối KHÔNG phục vụ static tự do /uploads.
// Tách biệt hoàn toàn thư mục uploads/avatars công khai và uploads/attachments riêng tư.
// Mọi tệp đính kèm bắt buộc phải tải qua /api/files/:id có xác thực quyền thành viên kênh.
router.get('/uploads/avatars/:filename', (req, res) => {
  const filename = path.basename(req.params.filename);
  const ext = path.extname(filename).toLowerCase();
  if (!ALLOWED_AVATAR_EXTENSIONS.has(ext)) {
    return res.status(403).send('Chỉ hỗ trợ xem ảnh đại diện định dạng an toàn (JPG, PNG, WebP, GIF)');
  }
  const filePath = path.join(AVATAR_DIR, filename);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return res.status(404).send('Không tìm thấy tệp');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.sendFile(filePath);
});

// Chặn truy cập tệp đính kèm qua đường dẫn /uploads/:filename
// Chỉ phục vụ ảnh đại diện hợp lệ nếu có và tuyệt đối từ chối tệp đính kèm
router.get('/uploads/:filename', (req, res) => {
  const filename = path.basename(req.params.filename);
  const ext = path.extname(filename).toLowerCase();
  if (!ALLOWED_AVATAR_EXTENSIONS.has(ext)) {
    return res.status(403).send('Truy cập tệp đính kèm bắt buộc qua /api/files/:id có xác thực quyền thành viên');
  }

  // Nếu file này nằm trong thư mục attachments, từ chối ngay lập tức
  const attachPath = path.join(ATTACHMENT_DIR, filename);
  if (fs.existsSync(attachPath)) {
    return res.status(403).send('Truy cập tệp đính kèm bắt buộc qua /api/files/:id có xác thực quyền thành viên');
  }

  // Chỉ phục vụ nếu tồn tại trong AVATAR_DIR hoặc thư mục uploads gốc (ảnh avatar cũ)
  let filePath = path.join(AVATAR_DIR, filename);
  if (!fs.existsSync(filePath)) {
    filePath = path.join(UPLOAD_DIR, filename);
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return res.status(404).send('Không tìm thấy tệp');
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.sendFile(filePath);
});

export default router;
