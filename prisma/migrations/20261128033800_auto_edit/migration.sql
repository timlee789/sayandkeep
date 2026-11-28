-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "autoVideoPath" TEXT,
ADD COLUMN     "editMode" TEXT NOT NULL DEFAULT 'auto',
ADD COLUMN     "videoComment" TEXT;
