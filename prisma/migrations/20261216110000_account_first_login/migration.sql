-- AlterTable
ALTER TABLE "Account" ADD COLUMN     "firstLoginAt" TIMESTAMP(3);

-- Those who have been in before: the first time is not known, the last is the nearest there is.
UPDATE "Account" SET "firstLoginAt" = "lastLoginAt";
