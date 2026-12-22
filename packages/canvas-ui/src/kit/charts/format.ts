/** Number and time wording shared by axes, tooltips, tables and spoken values. */
export interface ValueFormat {
  /** "%", "MW", "cr". "%" and "°" join the number; others take a space. */
  readonly unit?: string;
  /** Decimals for readouts. Left out, small numbers keep three figures. */
  readonly digits?: number;
  /** Replace the whole number text. The unit is still added. */
  readonly format?: (value: number) => string;
}
export const MISSING = "—";

const group = (text: string) => {
  const [whole, rest] = text.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return rest === undefined ? grouped : `${grouped}.${rest}`;
};
const suffixes = ["", "k", "M", "G", "T"];
/** 12,900 becomes 12.9k. Used on axes and tight labels. */
export function compact(value: number, digits = 1) {
  const size = Math.abs(value);
  if (size < 10_000) return plain(value);
  let i = Math.min(suffixes.length - 1, Math.floor(Math.log10(size) / 3));
  let n = value / 1000 ** i;
  if (Math.abs(Number(n.toFixed(digits))) >= 1000 && i < suffixes.length - 1)
    n = value / 1000 ** ++i;
  return minus(String(Number(n.toFixed(digits)))) + suffixes[i];
}
const minus = (text: string) => text.replace("-", "−");
/** Up to three figures below 1,000, whole numbers with separators above. */
export function plain(value: number, digits?: number) {
  if (digits !== undefined) return minus(group(value.toFixed(digits)));
  const size = Math.abs(value);
  return minus(
    size >= 1000
      ? group(String(Math.round(value)))
      : String(Number(value.toPrecision(3))),
  );
}
const join = (text: string, unit?: string) =>
  !unit ? text : /^[%°]/.test(unit) ? text + unit : `${text} ${unit}`;
export function formatValue(
  value: number | null | undefined,
  f: ValueFormat = {},
) {
  if (value == null || !Number.isFinite(value)) return MISSING;
  return join(f.format ? f.format(value) : plain(value, f.digits), f.unit);
}
/** One tick. A column of ticks shares the decimals its step needs. */
export function formatTick(value: number, step: number, f: ValueFormat = {}) {
  if (f.format) return f.format(value);
  if (Math.abs(value) >= 10_000 || step >= 10_000) return compact(value, 2);
  let digits = 0;
  while (
    digits < 6 &&
    step > 0 &&
    Math.abs(step * 10 ** digits - Math.round(step * 10 ** digits)) > 1e-6
  )
    digits++;
  return step > 0 ? plain(value, digits) : plain(value);
}
export function signed(value: number, f: ValueFormat = {}) {
  const text = formatValue(Math.abs(value), f);
  return (value > 0 ? "+" : value < 0 ? "−" : "") + text;
}
export const share = (part: number, whole: number) =>
  whole > 0 ? formatPercent(part / whole) : MISSING;
export function formatPercent(fraction: number) {
  if (!Number.isFinite(fraction)) return MISSING;
  const p = fraction * 100;
  if (p > 0 && p < 0.1) return "<0.1%";
  return minus(p.toFixed(Math.abs(p) < 10 && p % 1 !== 0 ? 1 : 0)) + "%";
}

const two = (n: number) => String(n).padStart(2, "0");
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const DAY = 86_400_000;
/** Ship time is UTC. Shows seconds, minutes or dates to suit the step. */
export function formatTime(ms: number, step = 1000) {
  const d = new Date(ms);
  if (step >= DAY) return `${d.getUTCDate()} ${months[d.getUTCMonth()]}`;
  const clock = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
  if (step >= 60_000)
    return step >= 3_600_000 && ms % DAY === 0
      ? `${d.getUTCDate()} ${months[d.getUTCMonth()]}`
      : clock;
  const text = `${clock}:${two(d.getUTCSeconds())}`;
  return step < 1000
    ? `${text}.${String(d.getUTCMilliseconds()).padStart(3, "0")}`
    : text;
}
/** Time before `now`: "Now", "−30 s", "−5 m", "−2 h". */
export function formatAge(ms: number, now: number) {
  const age = now - ms;
  if (Math.abs(age) < 0.5) return "Now";
  const sign = age > 0 ? "−" : "+",
    s = Math.abs(age) / 1000;
  const n = (v: number) => String(Number(v.toFixed(v < 10 ? 1 : 0)));
  return (
    sign +
    (s < 120 ? n(s) + " s" : s < 7200 ? n(s / 60) + " m" : n(s / 3600) + " h")
  );
}
/** "4:05" or "1:04:05". Counts up to a whole second so 0:00 means finished. */
export function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds)) return MISSING;
  const s = Math.max(0, Math.ceil(seconds - 1e-6));
  const h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60);
  return (h ? `${h}:${two(m)}` : String(m)) + `:${two(s % 60)}`;
}
