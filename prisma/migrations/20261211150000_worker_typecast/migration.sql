-- v4 성우 narration: the worker says whether it has the Typecast key
ALTER TABLE "WorkerBeat" ADD COLUMN "typecastOk" BOOLEAN NOT NULL DEFAULT false;
