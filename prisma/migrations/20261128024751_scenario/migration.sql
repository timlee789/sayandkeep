-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "gateScenario" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "targetSec" INTEGER NOT NULL DEFAULT 180;

-- CreateTable
CREATE TABLE "Scenario" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "draftId" TEXT NOT NULL,
    "targetSec" INTEGER NOT NULL,
    "createdBy" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "checks" JSONB NOT NULL,
    "timNote" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Scenario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Scene" (
    "id" TEXT NOT NULL,
    "scenarioId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "durationSec" INTEGER NOT NULL,
    "narration" TEXT NOT NULL DEFAULT '',
    "sound" TEXT NOT NULL,
    "originalTellingId" TEXT,
    "originalQuote" TEXT,
    "visual" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "showingIds" JSONB NOT NULL,
    "paragraphIds" JSONB NOT NULL,
    "changed" BOOLEAN NOT NULL DEFAULT false,
    "editedByTim" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Scene_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScenarioComment" (
    "id" TEXT NOT NULL,
    "scenarioId" TEXT NOT NULL,
    "sceneId" TEXT,
    "text" TEXT NOT NULL,
    "kind" TEXT,
    "status" TEXT NOT NULL DEFAULT 'new',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScenarioComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Scenario_projectId_version_key" ON "Scenario"("projectId", "version");

-- AddForeignKey
ALTER TABLE "Scenario" ADD CONSTRAINT "Scenario_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Scene" ADD CONSTRAINT "Scene_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "Scenario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScenarioComment" ADD CONSTRAINT "ScenarioComment_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "Scenario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
