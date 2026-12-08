-- Screen C (DEC-049 4, C4b): AI pictures as B-roll where the customer's photos are too few (1 a minute)
ALTER TABLE "Broll" ADD COLUMN "label" TEXT,
ADD COLUMN "prompt" TEXT,
ADD COLUMN "rank" INTEGER,
ADD COLUMN "filePath" TEXT;
