-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "keepFromId" TEXT,
ADD COLUMN     "keepPart" INTEGER,
ADD COLUMN     "keepSeriesId" TEXT;

-- CreateIndex
CREATE INDEX "Project_keepSeriesId_idx" ON "Project"("keepSeriesId");

-- CreateIndex
CREATE INDEX "Project_keepFromId_idx" ON "Project"("keepFromId");
