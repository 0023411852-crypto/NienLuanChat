-- MSSV duy nhất (NULL được phép nhiều lần), thêm lớp hành chính và khóa
DROP INDEX IF EXISTS "User_studentCode_idx";
CREATE UNIQUE INDEX "User_studentCode_key" ON "User"("studentCode");
ALTER TABLE "User" ADD COLUMN "adminClass" TEXT;
ALTER TABLE "User" ADD COLUMN "cohort" TEXT;
CREATE INDEX "User_adminClass_idx" ON "User"("adminClass");
CREATE INDEX "User_cohort_idx" ON "User"("cohort");
