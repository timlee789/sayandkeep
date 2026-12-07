-- Tim 2026-12-06: 3 대본 녹음 · [내 목소리] — the customer reads the decided script in parts before paying
CREATE TABLE "ScriptRead" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "participantId" TEXT,
    "no" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "audioPath" TEXT NOT NULL,
    "audioMime" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ok',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScriptRead_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ScriptRead_projectId_status_idx" ON "ScriptRead"("projectId", "status");

ALTER TABLE "ScriptRead" ADD CONSTRAINT "ScriptRead_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
