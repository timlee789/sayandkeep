ALTER TABLE "Project" ADD COLUMN "voicePick" TEXT;
ALTER TABLE "Project" ADD COLUMN "picturesAt" TIMESTAMP(3);
ALTER TABLE "Project" ADD COLUMN "picturesOkAt" TIMESTAMP(3);
ALTER TABLE "Project" ADD COLUMN "deliveredAt" TIMESTAMP(3);

CREATE TABLE "TextTodo" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'due',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "alertedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    CONSTRAINT "TextTodo_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TextTodo_status_idx" ON "TextTodo"("status");
ALTER TABLE "TextTodo" ADD CONSTRAINT "TextTodo_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
