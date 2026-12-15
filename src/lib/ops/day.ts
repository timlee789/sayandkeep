/** The operations report counts in Tim's days: calendar days in New York time (Atlanta), not the server's UTC days. */
const ZONE = "America/New_York";
const DATE = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
const TIME = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "2027-01-05" */
export const nyDate = (d: Date) => DATE.format(d);

/** "06:30", so that times compare as text */
export const nyClock = (d: Date) => TIME.format(d);

/** Midnight of that New York day. It is 4 (summer) or 5 (winter) o'clock UTC; the clocks change at 2, never at midnight. */
export function dayStartNY(date: string) {
  const summer = new Date(`${date}T04:00:00Z`);
  return nyDate(summer) === date ? summer : new Date(`${date}T05:00:00Z`);
}

export function previousDay(date: string) {
  const noon = new Date(`${date}T12:00:00Z`);
  noon.setUTCDate(noon.getUTCDate() - 1);
  return noon.toISOString().slice(0, 10);
}
