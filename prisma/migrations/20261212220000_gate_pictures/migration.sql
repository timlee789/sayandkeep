-- Tim 2026-12-12: Tim looks at the scene pictures before the customer sees them (on for every story)
ALTER TABLE "Project" ADD COLUMN "gatePictures" BOOLEAN NOT NULL DEFAULT true;
