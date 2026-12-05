-- DEC-042 (2026-12-05) customer-review changes D1~D8
-- D1: the customer's YouTube link
ALTER TABLE "Project" ADD COLUMN "youtubeUrl" TEXT;
ALTER TABLE "Project" ADD COLUMN "youtubeAt" TIMESTAMP(3);

-- D2: the customer's own voice — scenes cut from the first recording, and 30-second reading blocks
ALTER TABLE "Scene" ADD COLUMN "clipTellingId" TEXT;
ALTER TABLE "Scene" ADD COLUMN "clipStartSec" DOUBLE PRECISION;
ALTER TABLE "Scene" ADD COLUMN "clipEndSec" DOUBLE PRECISION;
ALTER TABLE "SceneAsset" ADD COLUMN "blockNo" INTEGER;
ALTER TABLE "SceneAsset" ADD COLUMN "block" JSONB;
