-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "clipAsk" JSONB,
ADD COLUMN     "clipsGoneAt" TIMESTAMP(3),
ADD COLUMN     "editAt" TIMESTAMP(3),
ADD COLUMN     "editFixes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "editOkAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Clip" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" BIGINT NOT NULL DEFAULT 0,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'uploading',
    "upload" JSONB,
    "durationSec" DOUBLE PRECISION,
    "width" INTEGER,
    "height" INTEGER,
    "rotation" INTEGER,
    "shotAt" TIMESTAMP(3),
    "timeSource" TEXT,
    "place" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "look" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Clip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EditPlan" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "json" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "why" TEXT,
    "draftKey" TEXT,
    "finalKey" TEXT,
    "thumbs" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EditPlan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Clip_projectId_status_idx" ON "Clip"("projectId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "EditPlan_projectId_version_key" ON "EditPlan"("projectId", "version");

-- AddForeignKey
ALTER TABLE "Clip" ADD CONSTRAINT "Clip_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditPlan" ADD CONSTRAINT "EditPlan_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

