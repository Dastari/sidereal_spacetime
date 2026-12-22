/** Calendar days are "YYYY-MM-DD" and times "HH:mm". They carry no time zone, so a day
 * never shifts when it is stored or shown on another machine. */
const DAY = 86_400_000;
export const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
export const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;

/** Days since 1970-01-01, or undefined for text that is not a real day. */
export function dayNumber(iso: string | null | undefined) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const n = at / DAY;
  return isoDay(n) === iso ? n : undefined;
}
export const isoDay = (n: number) =>
  new Date(n * DAY).toISOString().slice(0, 10);
export const dayParts = (n: number) => {
  const d = new Date(n * DAY);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth(),
    day: d.getUTCDate(),
  };
};
/** Monday is 0. */
export const weekday = (n: number) => (((n + 3) % 7) + 7) % 7;
/** The same day of another month, or that month's last day. */
export function addMonths(n: number, by: number) {
  const { year, month, day } = dayParts(n);
  const last = new Date(Date.UTC(year, month + by + 1, 0)).getUTCDate();
  return Date.UTC(year, month + by, Math.min(day, last)) / DAY;
}
/** Six weeks that contain the month, starting on a Monday. */
export function monthStart(year: number, month: number) {
  const first = Date.UTC(year, month, 1) / DAY;
  return first - weekday(first);
}
export const formatDay = (iso: string | null | undefined) => {
  const n = dayNumber(iso);
  if (n === undefined) return "";
  const { year, month, day } = dayParts(n);
  return `${day} ${MONTHS[month].slice(0, 3)} ${year}`;
};

const pad = (n: number) => String(n).padStart(2, "0");
export const timeText = (minutes: number) =>
  `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
export const timeMinutes = (text: string | null | undefined) => {
  const m = /^(\d{2}):(\d{2})$/.exec(text ?? "");
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return;
  return Number(m[1]) * 60 + Number(m[2]);
};
/** Read a time as people type it: 930, 9:30, 21.30, 9pm, noon. */
export function parseTime(text: string): string | undefined {
  const t = text.trim().toLowerCase();
  if (t === "noon" || t === "midday") return "12:00";
  if (t === "midnight") return "00:00";
  const m = /^(\d{1,2})(?:[:.h ]?(\d{2}))?\s*(am|pm|a|p)?$/.exec(t);
  if (!m) return;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (m[3]) {
    if (h < 1 || h > 12) return;
    h = (h % 12) + (m[3].startsWith("p") ? 12 : 0);
  }
  return h > 23 || min > 59 ? undefined : timeText(h * 60 + min);
}

const units = { d: 86400, h: 3600, m: 60, s: 1 } as const;
export type DurationUnit = keyof typeof units;
export const unitSeconds = (u: DurationUnit) => units[u];
/** Whole seconds split over the given units, largest first. */
export function splitDuration(seconds: number, use: readonly DurationUnit[]) {
  let left = Math.max(0, Math.round(seconds));
  return use.map((u) => {
    const n = Math.floor(left / units[u]);
    left -= n * units[u];
    return n;
  });
}
export const formatTimeSpan = (
  seconds: number,
  use: readonly DurationUnit[] = ["d", "h", "m"],
) => {
  const parts = splitDuration(seconds, use);
  return (
    use.flatMap((u, i) => (parts[i] ? [`${parts[i]}${u}`] : [])).join(" ") ||
    `0${use.at(-1)}`
  );
};
