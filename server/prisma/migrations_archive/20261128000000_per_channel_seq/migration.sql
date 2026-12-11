-- seq đánh số riêng từng kênh + mentionAll + chống trùng kênh 1-1 (dmKey)

ALTER TABLE "Channel" ADD COLUMN "lastSeq" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Channel" ADD COLUMN "dmKey" TEXT;
ALTER TABLE "Message" ADD COLUMN "mentionAll" BOOLEAN NOT NULL DEFAULT false;

-- 1) Đổi lastReadSeq (đang theo seq toàn cục) sang seq mới của kênh
WITH ranked AS (
  SELECT "channelId", seq AS old_seq,
         ROW_NUMBER() OVER (PARTITION BY "channelId" ORDER BY seq) AS new_seq
  FROM "Message"
)
UPDATE "ChannelMember" cm
SET "lastReadSeq" = COALESCE((
  SELECT MAX(r.new_seq) FROM ranked r
  WHERE r."channelId" = cm."channelId" AND r.old_seq <= cm."lastReadSeq"
), 0);

-- 2) Đánh số lại tin nhắn theo từng kênh
DROP INDEX IF EXISTS "Message_channelId_seq_idx";
ALTER TABLE "Message" ALTER COLUMN "seq" DROP DEFAULT;
DROP SEQUENCE IF EXISTS "Message_seq_seq";
WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY "channelId" ORDER BY seq) AS new_seq
  FROM "Message"
)
UPDATE "Message" m SET seq = r.new_seq FROM ranked r WHERE m.id = r.id;

UPDATE "Channel" c
SET "lastSeq" = COALESCE((SELECT MAX(seq) FROM "Message" m WHERE m."channelId" = c.id), 0);

CREATE UNIQUE INDEX "Message_channelId_seq_key" ON "Message"("channelId", "seq");

-- 3) dmKey cho kênh DIRECT có đúng 2 thành viên (nếu trùng cặp, chỉ kênh cũ nhất được gán khoá)
WITH pairs AS (
  SELECT c.id, c."createdAt",
         MIN(cm."userId") AS u1, MAX(cm."userId") AS u2
  FROM "Channel" c JOIN "ChannelMember" cm ON cm."channelId" = c.id
  WHERE c.type = 'DIRECT'
  GROUP BY c.id, c."createdAt"
  HAVING COUNT(*) = 2
), firsts AS (
  SELECT id, u1, u2,
         ROW_NUMBER() OVER (PARTITION BY u1, u2 ORDER BY "createdAt") AS rn
  FROM pairs
)
UPDATE "Channel" c SET "dmKey" = f.u1 || ':' || f.u2 FROM firsts f WHERE c.id = f.id AND f.rn = 1;

CREATE UNIQUE INDEX "Channel_dmKey_key" ON "Channel"("dmKey");
