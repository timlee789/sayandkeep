-- AlterTable
ALTER TABLE "Account" ADD COLUMN     "credits" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "creditsUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "stories" INTEGER NOT NULL DEFAULT 1;
