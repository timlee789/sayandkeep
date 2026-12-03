-- AlterTable
ALTER TABLE "AiJob" ADD COLUMN     "edit" JSONB;

-- AlterTable
ALTER TABLE "SceneAsset" ADD COLUMN     "check" JSONB,
ADD COLUMN     "editAsk" JSONB,
ADD COLUMN     "editPlan" TEXT,
ADD COLUMN     "editPrompt" TEXT,
ADD COLUMN     "editScope" TEXT,
ADD COLUMN     "mark" JSONB,
ADD COLUMN     "parentAssetId" TEXT;
