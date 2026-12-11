-- Chuyển trạng thái đã nhận / cấm chat / khoá chat / liên kết mời từ bộ nhớ + file JSON sang PostgreSQL
ALTER TABLE "ChannelMember" ADD COLUMN IF NOT EXISTS "lastDeliveredSeq" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "chatLocked" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "ChannelBan" (
  "channelId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "until" TIMESTAMP(3),
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ChannelBan_pkey" PRIMARY KEY ("channelId","userId"),
  CONSTRAINT "ChannelBan_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ChannelBan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "InviteLink" (
  "code" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3),
  "maxUses" INTEGER,
  "usedCount" INTEGER NOT NULL DEFAULT 0,
  "revoked" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "InviteLink_pkey" PRIMARY KEY ("code"),
  CONSTRAINT "InviteLink_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "InviteLink_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "InviteLink_channelId_idx" ON "InviteLink"("channelId");
ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "contentSearch" TEXT;
