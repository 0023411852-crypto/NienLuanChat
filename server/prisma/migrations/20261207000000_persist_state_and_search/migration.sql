-- Góp ý của thầy: lưu các trạng thái vào PostgreSQL thay vì bộ nhớ / file JSON,
-- và tìm kiếm không dấu bằng cột content_search (không cần extension unaccent).

-- Tin cuối cùng mà thành viên đã nhận được trong kênh (2 dấu tích)
ALTER TABLE "ChannelMember" ADD COLUMN "lastDeliveredSeq" INTEGER NOT NULL DEFAULT 0;

-- Cấm chat toàn nhóm
ALTER TABLE "Channel" ADD COLUMN "chatLocked" BOOLEAN NOT NULL DEFAULT false;

-- Cấm chat từng thành viên
CREATE TABLE "channel_bans" (
  "channelId" TEXT NOT NULL REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId"    TEXT NOT NULL REFERENCES "User"("id")    ON DELETE CASCADE ON UPDATE CASCADE,
  "until"     TIMESTAMP(3),
  "reason"    TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "channel_bans_pkey" PRIMARY KEY ("channelId", "userId")
);

-- Liên kết mời
CREATE TABLE "invite_links" (
  "code"      TEXT NOT NULL,
  "channelId" TEXT NOT NULL REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdBy" TEXT NOT NULL REFERENCES "User"("id")    ON DELETE CASCADE ON UPDATE CASCADE,
  "expiresAt" TIMESTAMP(3),
  "maxUses"   INTEGER,
  "usedCount" INTEGER NOT NULL DEFAULT 0,
  "revoked"   BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "invite_links_pkey" PRIMARY KEY ("code")
);
CREATE INDEX "invite_links_channelId_idx" ON "invite_links"("channelId");

-- Tìm kiếm không dấu: lưu thêm bản nội dung đã bỏ dấu
ALTER TABLE "Message" ADD COLUMN "contentSearch" TEXT;
