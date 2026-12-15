-- AlterTable
ALTER TABLE "Account" ADD COLUMN     "isTest" BOOLEAN NOT NULL DEFAULT false;

-- Tim 2026-12-15 (DEC-058): everyone who signed up before the beta is a test account; those who come later are customers.
UPDATE "Account" SET "isTest" = true;
