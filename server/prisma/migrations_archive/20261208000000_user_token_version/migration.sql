-- Thu hồi phiên: JWT mang tokenVersion, server so với giá trị trong CSDL
ALTER TABLE "User" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;
