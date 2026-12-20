-- Remove only the obsolete invitation feature; retain all channel memberships and messages.
BEGIN;
SET LOCAL lock_timeout = '10s';
DROP TABLE "invite_links";
COMMIT;
