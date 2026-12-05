-- DEC-042 (2026-12-05) customer-review changes D1~D8
-- D1: the customer's YouTube link
ALTER TABLE "Project" ADD COLUMN "youtubeUrl" TEXT;
ALTER TABLE "Project" ADD COLUMN "youtubeAt" TIMESTAMP(3);
