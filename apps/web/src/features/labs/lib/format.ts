/**
 * Dates, times and sizes as the lab screens show them. Times are India time (the portal's colleges), in the
 * reference's style: "5:00 PM", "Sat 13 Dec", "29 Nov".
 */
const TZ = "Asia/Kolkata";
const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const weekdayDate = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: TZ });
const dayMonth = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: TZ });
const weekdayLong = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: TZ });
const ymd = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: TZ });

const ms = (t: string | number | Date) => (t instanceof Date ? t.getTime() : typeof t === "string" ? Date.parse(t) : t);
/** Whole days between the India-time calendar dates of `t` and `now` (0 = same day, 1 = tomorrow, -1 = yesterday). */
export function dayDiff(t: string | number | Date, now: number = Date.now()): number {
  const a = Date.parse(ymd.format(ms(t)));
  const b = Date.parse(ymd.format(now));
  return Math.round((a - b) / 86_400_000);
}

export const fmtTime = (t: string | number | Date) => time.format(ms(t));
export const fmtDayMonth = (t: string | number | Date) => dayMonth.format(ms(t));
export const fmtWeekday = (t: string | number | Date) => weekdayLong.format(ms(t));

/** "today", "tomorrow", "yesterday" or "Sat 13 Dec". */
export function fmtDay(t: string | number | Date, now: number = Date.now()): string {
  const d = dayDiff(t, now);
  return d === 0 ? "today" : d === 1 ? "tomorrow" : d === -1 ? "yesterday" : weekdayDate.format(ms(t));
}

/** "today, 5:00 PM" or "Sat 13 Dec, 10:00 AM". */
export const fmtDayTime = (t: string | number | Date, now: number = Date.now()) => `${fmtDay(t, now)}, ${fmtTime(t)}`;

/** "today", "yesterday" or "3 days ago". */
export function fmtAgoDays(t: string | number | Date, now: number = Date.now()): string {
  const d = -dayDiff(t, now);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
}

/** "0.4 / 2 GB" from megabytes. */
export function fmtGbPair(usedMb: number, limitMb: number): string {
  const gb = (mb: number) => (Math.round((mb / 1024) * 10) / 10).toString();
  return `${gb(usedMb)} / ${gb(limitMb)} GB`;
}

/** "1,234" */
export const fmtInt = (n: number) => n.toLocaleString("en-IN");

const weekdayShort = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: TZ });
export const fmtWeekdayShort = (t: string | number | Date) => weekdayShort.format(ms(t));

/** "10 AM" on the hour, else "10:30 AM" (the Lab board's compact style). */
export const fmtHour = (t: string | number | Date) => fmtTime(t).replace(":00 ", " ");

/** "10 min ago", "1 h ago", "yesterday", "3 days ago". */
export function fmtAgo(t: string | number | Date, now: number = Date.now()): string {
  const min = Math.max(0, Math.round((now - ms(t)) / 60_000));
  if (min < 60) return `${min} min ago`;
  if (dayDiff(t, now) === 0) return `${Math.floor(min / 60)} h ago`;
  return fmtAgoDays(t, now);
}

/** An assessment window: "Today 10 AM – 5 PM", "Sat 13 Dec, 10 AM – 1 PM", or "29 Nov" once it has closed. */
export function fmtWindow(opens: string, closes: string, now: number = Date.now()): string {
  if (ms(closes) < now) return fmtDayMonth(dayDiff(closes, now) === 0 ? opens : closes);
  const oneDay = dayDiff(opens, ms(closes)) === 0;
  const d = dayDiff(opens, now);
  const day = d === 0 ? "Today" : weekdayDate.format(ms(opens));
  const sep = d === 0 ? " " : ", ";
  return oneDay
    ? `${day}${sep}${fmtHour(opens)} – ${fmtHour(closes)}`
    : `${day}${sep}${fmtHour(opens)} – ${weekdayDate.format(ms(closes))}, ${fmtHour(closes)}`;
}

/** A notebook cell's run time: "0.4 s", "38 s", "1 min 12 s". */
export function fmtRunTime(ms: number): string {
  if (ms < 10_000) return `${(Math.max(0, ms) / 1000).toFixed(1)} s`;
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}
