-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "familyHidden" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "keepPdfKey" TEXT,
ADD COLUMN     "keptAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "FamilyLink" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "FamilyLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FamilyLink_code_key" ON "FamilyLink"("code");

-- CreateIndex
CREATE INDEX "FamilyLink_accountId_idx" ON "FamilyLink"("accountId");

-- AddForeignKey
ALTER TABLE "FamilyLink" ADD CONSTRAINT "FamilyLink_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
