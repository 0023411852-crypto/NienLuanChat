/** Đối tượng dùng chung: Express app, HTTP server và Socket.IO */
import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';

/**
 * Chỉ cho phép trang web từ các origin đã cấu hình (CLIENT_ORIGIN, nhiều giá trị cách nhau bởi dấu phẩy).
 * Yêu cầu không có Origin (cùng origin qua proxy Vite, curl, bộ test Node) vẫn được phép.
 */
export const ALLOWED_ORIGINS = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((o) => o.trim().replace(/\/$/, ''))
  .filter(Boolean);
const corsOrigin = (origin: string | undefined, cb: (err: Error | null, allow?: boolean) => void) =>
  cb(null, !origin || ALLOWED_ORIGINS.includes(origin));

export const app = express();
app.disable('x-powered-by');
export const server = http.createServer(app);
export const io = new Server(server, {
  cors: { origin: corsOrigin, credentials: true },
  transports: ['websocket', 'polling'],
  maxHttpBufferSize: 1e6, // gói Socket.IO tối đa 1 MB (tin nhắn tối đa 10.000 ký tự; tệp đi qua REST)
});

// Chỉ tin X-Forwarded-For khi chạy sau reverse proxy đã cấu hình (TRUST_PROXY=1 hoặc danh sách IP proxy)
if (process.env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);

app.use(cors({ origin: corsOrigin, credentials: true }));
// Header bảo mật cơ bản cho mọi phản hồi (tệp tải xuống còn đặt CSP sandbox riêng)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
});
// JSON/form chỉ chứa dữ liệu nhỏ (tệp tải lên đi qua multer). 2 MB đủ cho nhập CSV tài khoản.
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
