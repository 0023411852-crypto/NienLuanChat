-- Không sửa hoặc xóa dữ liệu cũ. Nếu dữ liệu vi phạm, toàn bộ migration rollback.
BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE INDEX "ChannelMember_lastReadMessageId_idx" ON "ChannelMember"("lastReadMessageId");
ALTER TABLE "ChannelMember" ADD CONSTRAINT "ChannelMember_lastReadMessageId_fkey"
  FOREIGN KEY ("lastReadMessageId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "User" ADD CONSTRAINT "User_tokenVersion_nonnegative" CHECK ("tokenVersion" >= 0);
ALTER TABLE "Channel" ADD CONSTRAINT "Channel_lastSeq_nonnegative" CHECK ("lastSeq" >= 0);
ALTER TABLE "ChannelMember" ADD CONSTRAINT "ChannelMember_lastReadSeq_nonnegative" CHECK ("lastReadSeq" >= 0);
ALTER TABLE "ChannelMember" ADD CONSTRAINT "ChannelMember_lastDeliveredSeq_nonnegative" CHECK ("lastDeliveredSeq" >= 0);
ALTER TABLE "ChannelMember" ADD CONSTRAINT "ChannelMember_clearedSeq_nonnegative" CHECK ("clearedSeq" >= 0);
ALTER TABLE "Message" ADD CONSTRAINT "Message_seq_nonnegative" CHECK ("seq" >= 0);
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_size_nonnegative" CHECK ("size" >= 0);
ALTER TABLE "invite_links" ADD CONSTRAINT "invite_links_maxUses_nonnegative" CHECK ("maxUses" >= 0);
ALTER TABLE "invite_links" ADD CONSTRAINT "invite_links_usedCount_nonnegative" CHECK ("usedCount" >= 0);

COMMIT;
