-- Design v4 (DEC-033~037): style choice, one photo, character card, final confirm; face size per scene.
-- Projects that exist now keep the v9 way of making (the customer picks how each scene is shown).
ALTER TABLE "Project" ADD COLUMN "making" TEXT NOT NULL DEFAULT 'v9';
ALTER TABLE "Project" ALTER COLUMN "making" SET DEFAULT 'v4';
ALTER TABLE "Project" ADD COLUMN "look" TEXT,
ADD COLUMN "lookPhotoId" TEXT,
ADD COLUMN "lookWords" TEXT,
ADD COLUMN "character" TEXT,
ADD COLUMN "characterMeta" JSONB,
ADD COLUMN "likenessOkAt" TIMESTAMP(3),
ADD COLUMN "lockedAt" TIMESTAMP(3);

ALTER TABLE "Scene" ADD COLUMN "face" TEXT,
ADD COLUMN "motion" TEXT;
