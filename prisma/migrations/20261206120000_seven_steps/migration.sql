-- DEC-045 (2026-12-06): 7-step screen, script-length price, extras at the end, one unpaid story at a time
ALTER TABLE "Project" ADD COLUMN "steps7" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Project" ADD COLUMN "paidSec" INTEGER;
ALTER TABLE "Project" ADD COLUMN "extraCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Project" ADD COLUMN "stoppedAt" TIMESTAMP(3);
