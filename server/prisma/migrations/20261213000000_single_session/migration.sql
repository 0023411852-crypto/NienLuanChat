-- Mỗi tài khoản chỉ có một phiên đăng nhập: đăng nhập nơi khác thì phiên cũ bị đăng xuất
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "sessionId" TEXT;
