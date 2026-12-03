/**
 * Where this code runs (사이트 올리기 계획 v1, 방법 A).
 * - On Vercel: customer screens, Claude calls. No Work drive, no relay to the RTX 5090, no ffmpeg.
 *   Mac-only work is written to the DB and the Mac worker (scripts/worker.ts) does it.
 * - On the Mac (development, or the worker): everything runs here.
 */
export const onVercel = () => process.env.VERCEL === "1";
