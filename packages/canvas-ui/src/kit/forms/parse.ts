/** Read values the way people type them, and write them one way. No drawing. */

export type Parsed<T> = { readonly value: T } | { readonly error: string };
export const isValue = <T>(p: Parsed<T>): p is { readonly value: T } =>
  "value" in p;

/** 14250.5 becomes "14,250.5". Trailing zeros are dropped unless `fixed`. */
export function formatNumber(value: number, decimals = 0, fixed = false) {
  if (!Number.isFinite(value)) return "";
  const text = Math.abs(value).toFixed(decimals);
  const [whole, part = ""] = text.split(".");
  const kept = fixed ? part : part.replace(/0+$/, "");
  const digits = whole.replace(/\B(?=(\d{3})+$)/g, ",") + (kept && "." + kept);
  return (value < 0 && /[1-9]/.test(digits) ? "-" : "") + digits;
}
/** Accepts grouping by comma, space or underscore, and a typographic minus. */
export function parseNumber(text: string): Parsed<number> {
  const clean = text.replace(/[\s,_\u2009\u202f]/g, "").replace(/^\u2212/, "-");
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(clean)
    ? { value: Number(clean) }
    : { error: "Enter a number" };
}
/** Round to a step without leaving binary noise such as 0.30000000000000004. */
export const tidy = (value: number, decimals = 6) =>
  Number(value.toFixed(decimals));

export interface Unit {
  readonly unit: string;
  /** Size of one unit in the stored base unit. */
  readonly size: number;
  readonly names?: readonly string[];
}
/** Stored in kilograms. */
export const massUnits: readonly Unit[] = [
  { unit: "kg", size: 1, names: ["kilogram", "kilograms", "kgs"] },
  { unit: "t", size: 1000, names: ["tonne", "tonnes", "ton", "tons"] },
  { unit: "kt", size: 1e6, names: ["kilotonne", "kilotonnes"] },
];
/** Stored in cubic metres. */
export const volumeUnits: readonly Unit[] = [
  { unit: "L", size: 0.001, names: ["l", "litre", "litres", "liter"] },
  { unit: "m³", size: 1, names: ["m3", "cbm", "cubic metres"] },
];
/** Stored in metres. */
export const distanceUnits: readonly Unit[] = [
  { unit: "m", size: 1, names: ["metre", "metres", "meter", "meters"] },
  { unit: "km", size: 1000, names: ["kilometre", "kilometres", "klick"] },
  { unit: "Mm", size: 1e6, names: ["megametre", "megametres"] },
];

/** "1.5 t" is 1500 with mass units. A bare number uses `fallback`. */
export function parseQuantity(
  text: string,
  units: readonly Unit[],
  fallback = units[0].unit,
): Parsed<number> {
  const m = /^\s*([+\-\u2212]?[\d.,_\s]*\d\.?)\s*([^\d\s.,].*?)?\s*$/u.exec(
    text,
  );
  const number = m && parseNumber(m[1]);
  if (!m || !number || !isValue(number))
    return { error: `Enter an amount such as 1.5 ${units.at(-1)!.unit}` };
  const name = m[2] || fallback;
  // "Mm" and "mm" differ only by case, so an exact match wins.
  const unit =
    units.find((u) => u.unit === name || u.names?.includes(name)) ??
    units.find(
      (u) =>
        u.unit.toLowerCase() === name.toLowerCase() ||
        u.names?.some((n) => n.toLowerCase() === name.toLowerCase()),
    );
  return unit
    ? { value: tidy(number.value * unit.size, 9) }
    : { error: `Use ${units.map((u) => u.unit).join(", ")}` };
}
/** Written in the largest unit that keeps the exact value within three decimals. */
export function formatQuantity(value: number, units: readonly Unit[]) {
  if (!Number.isFinite(value)) return "";
  let best = units[0];
  for (const unit of units) {
    const scaled = value / unit.size;
    if (Math.abs(scaled) >= 1 && Math.abs(tidy(scaled, 3) - scaled) < 1e-9)
      best = unit;
  }
  return `${formatNumber(value / best.size, 3)} ${best.unit}`;
}

const durationSizes = { d: 86400, h: 3600, m: 60, s: 1 } as const;
export type DurationUnit = keyof typeof durationSizes;
/** Seconds from "1h 30m", "1:30", "90" (minutes), "1.5 hours" or "2 days". */
export function parseDuration(
  text: string,
  fallback: DurationUnit = "m",
): Parsed<number> {
  const error = { error: "Enter a time such as 1h 30m or 1:30" };
  const clean = text.trim().toLowerCase();
  const clock = /^(\d+):([0-5]?\d)(?::([0-5]?\d))?$/.exec(clean);
  if (clock)
    return {
      value:
        Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3] ?? 0),
    };
  if (/^\d+(\.\d+)?$/.test(clean))
    return { value: Math.round(Number(clean) * durationSizes[fallback]) };
  let total = 0;
  const rest = clean.replace(
    /(\d+(?:\.\d+)?)\s*(days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])/g,
    (_, n: string, unit: string) => {
      total += Number(n) * durationSizes[unit[0] as DurationUnit];
      return "";
    },
  );
  return !clean || /[^\s,]/.test(rest) ? error : { value: Math.round(total) };
}
export function formatDurationField(seconds: number) {
  if (!Number.isFinite(seconds)) return "";
  let rest = Math.max(0, Math.round(seconds));
  const parts: string[] = [];
  for (const [unit, size] of Object.entries(durationSizes)) {
    const n = Math.floor(rest / size);
    if (n) parts.push(n + unit);
    rest -= n * size;
  }
  return parts.join(" ") || "0s";
}

/** Minutes after midnight, from "930", "9:30", "21.30", "9:30 pm" or "noon". */
export function parseTimeField(text: string): Parsed<number> {
  const error = { error: "Enter a time such as 21:30" };
  const clean = text.trim().toLowerCase().replace(/\./g, ":");
  if (clean === "noon" || clean === "midday") return { value: 720 };
  if (clean === "midnight") return { value: 0 };
  const m =
    /^(\d{1,2})(?:[:h ]?([0-5]\d))?\s*([ap])?(?::?m:?)?$/.exec(clean) ??
    /^(\d)([0-5]\d)$/.exec(clean);
  if (!m) return error;
  let hour = Number(m[1]);
  if (m[3]) {
    if (hour < 1 || hour > 12) return error;
    hour = (hour % 12) + (m[3] === "p" ? 12 : 0);
  }
  return hour > 23 ? error : { value: hour * 60 + Number(m[2] ?? 0) };
}
export function formatTimeField(minutes: number) {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Whole credits. "12k" and "1.5m" are common in trade. */
export function parseCredits(text: string): Parsed<number> {
  const m = /^(.*?)\s*(k|m|b)?\s*(?:cr|credits?)?$/i.exec(text.trim());
  const number = m && parseNumber(m[1]);
  if (!m || !number || !isValue(number))
    return { error: "Enter an amount such as 12,500 or 12.5k" };
  const size = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] ?? "").toLowerCase()] ?? 1;
  return { value: Math.round(number.value * size) };
}

/** Degrees in [0, 360). */
export const wrapHeading = (degrees: number) =>
  tidy(((degrees % 360) + 360) % 360, 3) % 360;
export function parseHeading(text: string): Parsed<number> {
  const number = parseNumber(text.replace(/°|deg(rees)?/gi, ""));
  return isValue(number)
    ? { value: wrapHeading(number.value) }
    : { error: "Enter a heading in degrees" };
}
/** World metres from "1240, -88", "X 1.2 km Y -300" or "(1240; -88)". */
export function parsePosition(
  text: string,
  fallback = "m",
): Parsed<{ x: number; y: number }> {
  const error = { error: "Enter X and Y, such as 1240, -88" };
  const clean = text.trim().replace(/^[([]|[)\]]$/g, "");
  const n = "[+\\-\u2212]?\\d[\\d_]*(?:,\\d{3}(?!\\d))*(?:\\.\\d+)?";
  const m = new RegExp(
    `^(?:x\\s*[:=]?\\s*)?(${n})\\s*(km|mm|m)?\\s*[,;/\\s]\\s*(?:y\\s*[:=]?\\s*)?(${n})\\s*(km|mm|m)?$`,
    "i",
  ).exec(clean);
  if (!m) return error;
  // A unit written once, after the pair, covers both numbers.
  const unit = m[2] ?? m[4] ?? fallback;
  const x = parseQuantity(`${m[1]} ${unit}`, distanceUnits);
  const y = parseQuantity(`${m[3]} ${m[4] ?? unit}`, distanceUnits);
  return isValue(x) && isValue(y)
    ? { value: { x: x.value, y: y.value } }
    : error;
}

const hostLabel = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/i;
/** A host name or IPv4 address, taken from a pasted link when needed. */
export function parseHost(text: string): Parsed<string> {
  const host = text
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .toLowerCase();
  const labels = host.split(".");
  if (/^[\d.]+$/.test(host))
    return labels.length === 4 &&
      labels.every((l) => /^\d{1,3}$/.test(l) && Number(l) < 256)
      ? { value: labels.map(Number).join(".") }
      : { error: "Enter four numbers from 0 to 255" };
  return host && host.length <= 253 && labels.every((l) => hostLabel.test(l))
    ? { value: host }
    : { error: "Enter a host such as relay.sidereal.example" };
}
export function parsePort(text: string): Parsed<number> {
  const port = Number(text.trim());
  return /^\s*\d+\s*$/.test(text) && port >= 1 && port <= 65535
    ? { value: port }
    : { error: "Enter a port from 1 to 65535" };
}
/** "relay.example:4433" split into its parts. The port is optional. */
export function parseHostPort(
  text: string,
): Parsed<{ host: string; port?: number }> {
  const host = parseHost(text);
  if (!isValue(host)) return host;
  const m = /:(\d+)(?=[/?#]|$)/.exec(text.trim());
  if (!m) return { value: { host: host.value } };
  const port = parsePort(m[1]);
  return isValue(port)
    ? { value: { host: host.value, port: port.value } }
    : port;
}
/** A web link. A missing scheme becomes https. Scripts and data are refused. */
export function parseUrl(text: string): Parsed<string> {
  const error = { error: "Enter an address such as https://example.com" };
  const clean = text.trim();
  if (!clean || /\s/.test(clean)) return error;
  const scheme = /^([a-z][a-z0-9+.-]*):(?!\d)/i.exec(clean)?.[1].toLowerCase();
  if (scheme && scheme !== "https" && scheme !== "http")
    return { error: "Start the address with https://" };
  try {
    const url = new URL(scheme ? clean : `https://${clean}`);
    if (!isValue(parseHost(url.hostname)) || !url.hostname.includes("."))
      return error;
    return {
      value:
        url.pathname === "/" ? url.href.replace(/\/(?=$|\?|#)/, "") : url.href,
    };
  } catch {
    return error;
  }
}
export function parseEmail(text: string): Parsed<string> {
  const clean = text.trim().replace(/^mailto:/i, "");
  const m = /^([^\s@<>(),;:"]+)@([^\s@]+)$/.exec(clean);
  const domain = m && parseHost(m[2]);
  return m &&
    !/^\.|\.$|\.\./.test(m[1]) &&
    domain &&
    isValue(domain) &&
    /\.[a-z][a-z0-9-]+$/.test(domain.value)
    ? { value: `${m[1]}@${domain.value}` }
    : { error: "Enter an email such as name@example.com" };
}
const mailDomains = [
  "gmail.com",
  "outlook.com",
  "hotmail.com",
  "icloud.com",
  "yahoo.com",
  "proton.me",
];
/** One slip away from a common provider, for example "gmial.com". */
export function suggestEmail(text: string) {
  const parsed = parseEmail(text);
  if (!isValue(parsed)) return;
  const [name, domain] = parsed.value.split("@");
  if (mailDomains.includes(domain)) return;
  const close = mailDomains.find((known) => oneSlip(domain, known));
  return close && `${name}@${close}`;
}
function oneSlip(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const swapped = a[i] === b[i + 1] && a[i + 1] === b[i];
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    a.slice(i) === b.slice(i + 1) ||
    a.slice(i + 1) === b.slice(i) ||
    (swapped && a.slice(i + 2) === b.slice(i + 2))
  );
}
/** Digits with an optional leading +. Grouping is cosmetic, not per country. */
export function parsePhone(text: string): Parsed<string> {
  const clean = text.trim().replace(/^00/, "+");
  const digits = clean.replace(/\D/g, "");
  return /^\+?[\d\s().-]+$/.test(clean) &&
    digits.length >= 6 &&
    digits.length <= 15
    ? { value: (clean.startsWith("+") ? "+" : "") + digits }
    : { error: "Enter a phone number with its area or country code" };
}
export function formatPhone(value: string) {
  const plus = value.startsWith("+");
  const digits = value.replace(/\D/g, "");
  if (plus)
    return `+${digits.slice(0, 2)} ${digits.slice(2).replace(/(\d{3})(?=\d{2})/g, "$1 ")}`.trim();
  return digits.length === 10
    ? digits.replace(/(\d{4})(\d{3})(\d{3})/, "$1 $2 $3")
    : digits.replace(/(\d{4})(?=\d{2})/g, "$1 ");
}

/** Apply a pattern: A letter, 9 digit, * either. Other characters are fixed.
 * Characters that do not fit are dropped. */
export function applyPattern(text: string, pattern: string) {
  let out = "",
    pending = "";
  const source = Array.from(text.toUpperCase()).filter((c) =>
    /[A-Z0-9]/.test(c),
  );
  let i = 0;
  for (const slot of pattern) {
    const test = slot === "A" ? /[A-Z]/ : slot === "9" ? /\d/ : /[A-Z0-9]/;
    if (!"A9*".includes(slot)) {
      pending += slot;
      continue;
    }
    while (i < source.length && !test.test(source[i])) i++;
    if (i >= source.length) break;
    out += pending + source[i++];
    pending = "";
  }
  return out;
}

/** Find a one-time code inside whatever was copied. */
export function parseCode(text: string, length: number, letters = false) {
  const clean = letters ? text.toUpperCase() : text;
  const kind = letters ? "[A-Z0-9]" : "\\d";
  const run = new RegExp(`(?<![A-Z0-9])${kind}{${length}}(?![A-Z0-9])`, "i");
  return (
    run.exec(clean)?.[0] ?? clean.replace(letters ? /[^A-Z0-9]/g : /\D/g, "")
  ).slice(0, length);
}

export type PasswordStrength = 0 | 1 | 2 | 3 | 4;
export const strengthNames = ["Too short", "Weak", "Fair", "Good", "Strong"];
/** A quick guide while typing. The identity service enforces the real policy. */
export function passwordStrength(text: string): PasswordStrength {
  if (text.length < 8) return 0;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) =>
    r.test(text),
  ).length;
  const varied = new Set(text.toLowerCase()).size;
  const words = text.split(/[\s_-]+/).filter((w) => w.length > 3).length;
  let score = 1 + (text.length >= 12 ? 1 : 0) + (text.length >= 16 ? 1 : 0);
  if (classes >= 3 || words >= 4) score++;
  if (varied < 6 || /^(.{1,4})\1+$/.test(text)) score = 1;
  return Math.min(4, score) as PasswordStrength;
}

/** Tags split on commas, semicolons, tabs and line breaks. */
export const splitTags = (text: string) =>
  text
    .split(/[,;\n\r\t]+/)
    .map((t) => t.trim())
    .filter(Boolean);

const keyNames: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Space: "Space",
  Escape: "Esc",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  ShiftLeft: "Shift",
  ShiftRight: "Right Shift",
  ControlLeft: "Ctrl",
  ControlRight: "Right Ctrl",
  AltLeft: "Alt",
  AltRight: "Right Alt",
  MouseLeft: "Left mouse",
  MouseRight: "Right mouse",
  MouseMiddle: "Middle mouse",
  WheelUp: "Wheel up",
  WheelDown: "Wheel down",
  Pad0: "A",
  Pad1: "B",
  Pad2: "X",
  Pad3: "Y",
  Pad4: "LB",
  Pad5: "RB",
  Pad6: "LT",
  Pad7: "RT",
  Pad8: "View",
  Pad9: "Menu",
  Pad10: "Left stick",
  Pad11: "Right stick",
  Pad12: "D-pad up",
  Pad13: "D-pad down",
  Pad14: "D-pad left",
  Pad15: "D-pad right",
};
/** "Ctrl+KeyK" becomes ["Ctrl", "K"], one entry per drawn key. */
export const bindingKeys = (binding: string) =>
  binding
    .split("+")
    .filter(Boolean)
    .map(
      (code) =>
        keyNames[code] ??
        code
          .replace(/^(Key|Digit)/, "")
          .replace(/^Numpad(.+)$/, "Num $1")
          .replace(/([a-z])([A-Z])/g, "$1 $2"),
    );
