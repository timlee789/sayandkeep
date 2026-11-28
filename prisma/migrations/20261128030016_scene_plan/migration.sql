-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "aiRefConsent" BOOLEAN,
ADD COLUMN     "aiStyle" TEXT NOT NULL DEFAULT '부드러운 그림체, 따뜻하고 차분한 색',
ADD COLUMN     "narrationVoice" TEXT,
ADD COLUMN     "paidAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Scene" ADD COLUMN     "aiPrompt" TEXT,
ADD COLUMN     "choice" TEXT,
ADD COLUMN     "choiceShowingIds" JSONB,
ADD COLUMN     "depictsPerson" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "personNote" TEXT,
ADD COLUMN     "shotGuide" TEXT;
