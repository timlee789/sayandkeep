-- One part number per title: two taps on "다음 편" cannot make two part 2s. NULLs (part 1, other services) stay unlimited.
CREATE UNIQUE INDEX "Project_keepSeriesId_keepPart_key" ON "Project"("keepSeriesId", "keepPart");
