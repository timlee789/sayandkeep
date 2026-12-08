-- Screen C (DEC-049): only stories started while TALK_LAYOUT=c use it; stories begun before keep their screens
ALTER TABLE "Project" ADD COLUMN "layoutC" BOOLEAN NOT NULL DEFAULT false;
