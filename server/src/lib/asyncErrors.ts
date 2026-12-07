/**
 * Express 4 không tự bắt lỗi của handler async: promise bị reject sẽ thành unhandledRejection
 * và Node mặc định THOÁT tiến trình. Bọc Layer.handle_request để chuyển lỗi async sang next(err),
 * nơi error middleware (index.ts) trả 500 chuẩn. (Cùng cách với gói express-async-errors.)
 * Phải import file này TRƯỚC khi khai báo route.
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Layer = require('express/lib/router/layer');

const original = Layer.prototype.handle_request;
Layer.prototype.handle_request = function patched(this: any, req: any, res: any, next: (err?: unknown) => void) {
  const fn = this.handle;
  if (fn.length > 3) return original.call(this, req, res, next); // error handler: giữ nguyên
  try {
    const ret = fn(req, res, next);
    if (ret && typeof ret.catch === 'function') ret.catch(next);
  } catch (err) {
    next(err);
  }
};

export {};
