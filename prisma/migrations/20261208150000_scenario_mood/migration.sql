-- Screen C (DEC-049, C3): the story's mood background, chosen with the scenario (nullable: older scenarios have none)
ALTER TABLE "Scenario" ADD COLUMN "mood" JSONB;
