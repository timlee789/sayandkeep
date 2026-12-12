-- Tim 2026-12-12: [지우기] on 내 영상 — an unpaid or canceled story taken off the list (nothing is deleted)
ALTER TABLE "Project" ADD COLUMN "hiddenAt" TIMESTAMP(3);
