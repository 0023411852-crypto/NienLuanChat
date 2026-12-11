/** Cấu hình upload (multer), allowlist đuôi tệp và kiểm tra chữ ký (magic bytes) */
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import multer from 'multer';
import { ATTACHMENT_DIR, AVATAR_DIR } from '../config';

// Danh sách đuôi tệp cho phép upload ảnh đại diện (chặn .svg để chống stored XSS)
export const ALLOWED_AVATAR_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

// Allowlist đuôi tệp cho phép đính kèm trong kênh
export const ALLOWED_ATTACHMENT_EXTENSIONS = new Set([
  // Ảnh
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp',
  // Tài liệu văn phòng
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.csv', '.rtf', '.md',
  // File nén
  '.zip', '.rar', '.7z', '.tar', '.gz',
  // Âm thanh & Video
  '.mp3', '.wav', '.ogg', '.mp4', '.webm', '.mov', '.mkv',
  // Mã nguồn & dữ liệu
  '.json', '.xml', '.sql', '.py', '.java', '.c', '.cpp', '.cs', '.js', '.ts', '.html', '.css'
]);

// Danh sách các đuôi nguy hại tuyệt đối bị cấm
export const BANNED_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.sh', '.vbs', '.msi', '.dll', '.com', '.scr', '.ps1',
  '.pif', '.application', '.gadget', '.hta', '.cpl', '.msc', '.jar', '.reg', '.svg'
]);

// Cấu hình Multer lưu ảnh đại diện vào uploads/avatars
const avatarStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, AVATAR_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const unique = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
    cb(null, unique);
  },
});

export const avatarUpload = multer({
  storage: avatarStorage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_AVATAR_EXTENSIONS.has(ext)) {
      return cb(new Error('Chỉ chấp nhận ảnh đại diện định dạng JPG, PNG, WebP hoặc GIF (không cho phép SVG)'));
    }
    cb(null, true);
  },
});

// Cấu hình Multer lưu tệp đính kèm vào uploads/attachments
const attachmentStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, ATTACHMENT_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const unique = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
    cb(null, unique);
  },
});

export const upload = multer({
  storage: attachmentStorage,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB theo đúng tài liệu
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (BANNED_EXTENSIONS.has(ext) || !ALLOWED_ATTACHMENT_EXTENSIONS.has(ext)) {
      return cb(new Error('Loại tệp không được hỗ trợ hoặc bị từ chối vì lý do an toàn'));
    }
    cb(null, true);
  },
});

export function checkAvatarMagicBytes(filePath: string, ext: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buffer = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, buffer, 0, 12, 0);
    fs.closeSync(fd);
    if (bytesRead < 4) return false;

    if (['.jpg', '.jpeg'].includes(ext)) {
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    }
    if (ext === '.png') {
      return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    }
    if (ext === '.gif') {
      return buffer.subarray(0, 3).toString() === 'GIF';
    }
    if (ext === '.webp') {
      return buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP';
    }
    return false;
  } catch {
    return false;
  }
}

export function checkMagicBytes(filePath: string, ext: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buffer = Buffer.alloc(32);
    const bytesRead = fs.readSync(fd, buffer, 0, 32, 0);
    fs.closeSync(fd);
    if (bytesRead < 4) return false;

    // Ảnh
    if (['.jpg', '.jpeg'].includes(ext)) {
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    }
    if (ext === '.png') {
      return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    }
    if (ext === '.gif') {
      return buffer.subarray(0, 3).toString() === 'GIF';
    }
    if (ext === '.webp') {
      return buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP';
    }
    if (ext === '.bmp') {
      return buffer[0] === 0x42 && buffer[1] === 0x4d;
    }

    // PDF
    if (ext === '.pdf') {
      return buffer.subarray(0, 4).toString() === '%PDF';
    }

    // ZIP, DOCX, XLSX, PPTX (chữ ký PK..)
    if (['.zip', '.docx', '.xlsx', '.pptx'].includes(ext)) {
      return buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07);
    }

    // RAR
    if (ext === '.rar') {
      return buffer[0] === 0x52 && buffer[1] === 0x61 && buffer[2] === 0x72 && buffer[3] === 0x21;
    }

    // 7z
    if (ext === '.7z') {
      return buffer[0] === 0x37 && buffer[1] === 0x7a && buffer[2] === 0xbc && buffer[3] === 0xaf && buffer[4] === 0x27 && buffer[5] === 0x1c;
    }

    // Video MP4, MOV, WEBM, MKV
    if (['.mp4', '.mov'].includes(ext)) {
      return buffer.subarray(4, 8).toString() === 'ftyp';
    }
    if (['.mkv', '.webm'].includes(ext)) {
      return buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;
    }

    // Âm thanh MP3
    if (ext === '.mp3') {
      return buffer.subarray(0, 3).toString() === 'ID3' || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
    }

    // Tuyệt đối không cho phép file binary giả danh text (kiểm tra không có byte null trong 32 byte đầu)
    if (['.txt', '.csv', '.md', '.json', '.xml', '.sql', '.py', '.java', '.c', '.cpp', '.cs', '.js', '.ts', '.html', '.css'].includes(ext)) {
      for (let i = 0; i < bytesRead; i++) {
        if (buffer[i] === 0x00) return false;
      }
      return true;
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * MIME do SERVER quyết định theo đuôi tệp (đã qua allowlist + magic bytes), không dùng MIME client gửi lên.
 * Tệp không có trong bảng -> application/octet-stream (luôn tải xuống, không hiển thị inline).
 */
const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.rtf': 'application/rtf', '.zip': 'application/zip', '.rar': 'application/vnd.rar', '.7z': 'application/x-7z-compressed',
  '.tar': 'application/x-tar', '.gz': 'application/gzip',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska',
};
export const mimeForExt = (ext: string) => MIME_BY_EXT[ext.toLowerCase()] || 'application/octet-stream';

/** Chỉ các loại này mới được hiển thị inline (ảnh, PDF, âm thanh/video); còn lại luôn tải xuống. */
export const isInlineSafe = (mime: string) =>
  /^image\/(jpeg|png|gif|webp|bmp)$/.test(mime) || mime === 'application/pdf' || /^(audio|video)\//.test(mime);
