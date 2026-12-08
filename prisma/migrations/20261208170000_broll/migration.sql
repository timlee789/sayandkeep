-- Screen C (DEC-049, C4): photo (and later AI picture) B-roll placed on sentences of the talking video
CREATE TABLE "Broll" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "scenarioId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "showingId" TEXT,
    "sceneId" TEXT,
    "sentence" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'placed',
    "by" TEXT NOT NULL,
    "why" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Broll_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Broll_projectId_idx" ON "Broll"("projectId");

ALTER TABLE "Broll" ADD CONSTRAINT "Broll_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
