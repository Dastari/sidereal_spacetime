/**
 * Readable names, units and pages for whatever the server stores (#876). It works from the names
 * of tables and columns, so a new table shows up in the inspector without a change here.
 */

/** Things the tool can select. */
export const DEVELOPER_KINDS = [
  "ship",
  "station",
  "person",
  "item",
  "body",
  "rock",
  "system",
] as const;
export type DeveloperKind = (typeof DEVELOPER_KINDS)[number];
export const isDeveloperKind = (v: unknown): v is DeveloperKind =>
  (DEVELOPER_KINDS as readonly unknown[]).includes(v);

/** `shipPowerDevice`, `ship_power_device` → "Ship power device". */
export function readableName(name: string): string {
  const words = name
    .replace(/[_\-.]+/g, " ")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim()
    .split(/\s+/);
  return words
    .map((w, i) => {
      const lower = w.toLowerCase();
      if (KEPT[lower]) return KEPT[lower];
      return i ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}
const KEPT: Readonly<Record<string, string>> = {
  id: "ID",
  x: "X",
  y: "Y",
  z: "Z",
  hp: "HP",
  eva: "EVA",
  npc: "NPC",
  ifcs: "IFCS",
  rcs: "RCS",
  sha256: "SHA-256",
};

type Unit =
  | { readonly kind: "unit"; readonly unit: string; readonly times?: number }
  | { readonly kind: "moment"; readonly perSecond: number }
  | { readonly kind: "angle"; readonly unit: string };
/** Longest endings first: `Mps` before `S`. */
const ENDINGS: readonly (readonly [string, Unit])[] = [
  ["Micros", { kind: "moment", perSecond: 1e6 }],
  ["Fraction", { kind: "unit", unit: "%", times: 100 }],
  ["Percent", { kind: "unit", unit: "%" }],
  ["Meters", { kind: "unit", unit: "m" }],
  ["Seconds", { kind: "unit", unit: "s" }],
  ["Litres", { kind: "unit", unit: "l" }],
  ["Mps", { kind: "unit", unit: "m/s" }],
  ["Deg", { kind: "unit", unit: "°" }],
  ["Rad", { kind: "angle", unit: "°" }],
  ["Kpa", { kind: "unit", unit: "kPa" }],
  ["Kwh", { kind: "unit", unit: "kWh" }],
  ["Kg", { kind: "unit", unit: "kg" }],
  ["Kw", { kind: "unit", unit: "kW" }],
  ["Kj", { kind: "unit", unit: "kJ" }],
  ["Hz", { kind: "unit", unit: "Hz" }],
  ["Pa", { kind: "unit", unit: "Pa" }],
  ["Ms", { kind: "unit", unit: "ms" }],
  ["Hp", { kind: "unit", unit: "HP" }],
  ["M", { kind: "unit", unit: "m" }],
  ["W", { kind: "unit", unit: "W" }],
  ["J", { kind: "unit", unit: "J" }],
  ["N", { kind: "unit", unit: "N" }],
  ["K", { kind: "unit", unit: "K" }],
  ["L", { kind: "unit", unit: "l" }],
  ["S", { kind: "unit", unit: "s" }],
];
/** Columns whose name does not say the unit. */
const PLAIN: Readonly<Record<string, Unit>> = {
  x: { kind: "unit", unit: "m" },
  y: { kind: "unit", unit: "m" },
  z: { kind: "unit", unit: "m" },
  localX: { kind: "unit", unit: "m" },
  localY: { kind: "unit", unit: "m" },
  radius: { kind: "unit", unit: "m" },
  height: { kind: "unit", unit: "m" },
  elevation: { kind: "unit", unit: "m" },
  ceiling: { kind: "unit", unit: "m" },
  vx: { kind: "unit", unit: "m/s" },
  vy: { kind: "unit", unit: "m/s" },
  heading: { kind: "angle", unit: "°" },
  yaw: { kind: "angle", unit: "°" },
  omega: { kind: "angle", unit: "°/s" },
};
/** The amount a name ends on has no capital: `thrustN` has one, `ammunition` has not. */
const endingOf = (column: string) =>
  ENDINGS.find(
    ([end]) =>
      column.length > end.length &&
      column.endsWith(end) &&
      /[a-z\d]/.test(column.charAt(column.length - end.length - 1)),
  );

export interface ReadableValue {
  readonly text: string;
  readonly unit?: string;
}
const COLUMN_NAMES: Readonly<Record<string, string>> = {
  vx: "Speed X",
  vy: "Speed Y",
  omega: "Turning",
  owner: "Account",
  localX: "X aboard",
  localY: "Y aboard",
};
export function readableColumn(column: string): string {
  if (COLUMN_NAMES[column]) return COLUMN_NAMES[column];
  const end = endingOf(column),
    bare = end ? column.slice(0, -end[0].length) : column;
  return readableName(bare.replace(/Json$/, "") || column);
}

const trim = (n: number) => {
  const size = Math.abs(n),
    digits = size >= 1000 ? 0 : size >= 100 ? 1 : size >= 1 ? 2 : 4;
  // A space every three figures, the way the game writes large numbers.
  return Number(n.toFixed(digits))
    .toString()
    .replace(/^(-?\d{5,})/, (whole) => whole.replace(/\B(?=(\d{3})+$)/g, " "));
};
const FOREVER = 18446744073709551615n;
const DAY = 86_400;
function span(seconds: number) {
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  if (seconds < 60) return `${trim(seconds)} s`;
  if (seconds < 3600)
    return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
  if (seconds < 2 * DAY)
    return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
  return `${Math.floor(seconds / DAY)} days`;
}
const LONGEST_SPAN_S = 40 * 365 * DAY;
/** A moment on the server's clock, as people say it. */
export function readableMoment(at: bigint, nowMicros: bigint): string {
  if (at === 0n) return "never";
  if (at >= FOREVER - 1n) return "no end";
  const seconds = Number(at - nowMicros) / 1e6;
  // Names in `Micros` are also used for lengths of time.
  if (Math.abs(seconds) > LONGEST_SPAN_S) return span(Number(at) / 1e6);
  return seconds > 0 ? `in ${span(seconds)}` : `${span(-seconds)} ago`;
}

const tagged = (v: unknown, tag: string) =>
  v && typeof v === "object" && tag in v
    ? String((v as Record<string, unknown>)[tag])
    : undefined;
/** Whole numbers wider than a double arrive as text with a mark. */
export const wholeNumber = (v: unknown): bigint | undefined => {
  const text = tagged(v, "$bigint");
  return text !== undefined && /^-?\d+$/.test(text) ? BigInt(text) : undefined;
};

/** One stored value. `nowMicros` is the server's clock when it was read. */
export function readableValue(
  column: string,
  value: unknown,
  nowMicros: bigint,
): ReadableValue {
  if (value === null || value === undefined) return { text: "none" };
  if (typeof value === "boolean") return { text: value ? "yes" : "no" };
  if (value === "") return { text: "none" };
  const account = tagged(value, "$identity");
  if (account !== undefined) return { text: account.slice(0, 12) + "…" };
  const long = tagged(value, "$long");
  if (long !== undefined)
    return {
      text: `${trim(Number((value as { $length?: number }).$length))} characters`,
    };
  const unit = PLAIN[column] ?? endingOf(column)?.[1];
  const whole = wholeNumber(value);
  if (
    unit?.kind === "moment" &&
    (whole !== undefined || typeof value === "number")
  )
    return {
      text: readableMoment(
        whole ?? BigInt(Math.round(value as number)),
        nowMicros,
      ),
    };
  if (whole !== undefined)
    return whole >= FOREVER - 1n
      ? { text: "no end" }
      : { text: trim(Number(whole)), unit: unitText(unit) };
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { text: "not a number" };
    if (unit?.kind === "angle")
      return { text: trim((value * 180) / Math.PI), unit: unit.unit };
    const times = unit?.kind === "unit" ? (unit.times ?? 1) : 1;
    return { text: trim(value * times), unit: unitText(unit) };
  }
  if (typeof value === "string") return { text: value };
  const inner = tagged(value, "tag");
  if (inner !== undefined) return { text: readableName(inner) };
  return { text: JSON.stringify(value) };
}
const unitText = (unit: Unit | undefined) =>
  unit && unit.kind !== "moment" ? unit.unit : undefined;

export const DEVELOPER_PAGES = [
  ["main", "Main"],
  ["motion", "Movement"],
  ["condition", "Condition"],
  ["power", "Power"],
  ["weapons", "Weapons"],
  ["build", "Build"],
  ["cargo", "Cargo"],
  ["people", "People"],
  ["work", "Work"],
  ["law", "Standing"],
  ["log", "Records"],
] as const;
export type DeveloperPage = (typeof DEVELOPER_PAGES)[number][0];
/** The first page with a word that starts one of the table's words. Records come first, because
 * they carry every other word too. */
const PAGE_WORDS: readonly (readonly [DeveloperPage, string])[] = [
  [
    "log",
    "receipt|audit|event|lifecycle|operation|archive|trace|migration|edit",
  ],
  ["law", "law|scan pass|contraband|stance|substance|faction"],
  [
    "weapons",
    "weapon|mount|missile|ammo|rail|ordnance|combat|defen|attacker|armoury",
  ],
  [
    "condition",
    "damage|vitals|shield|repair|atmosphere|pressure|disruption|vent|effect|medkit|suit|gravity",
  ],
  [
    "work",
    "factory|shop|freight|job|conveyor|commerce|progress|skill|talent|wallet|currency|drone|arena|crate|cargo release|beam job",
  ],
  [
    "power",
    "power|charge|running|propellant|fuel|tanks|reserve|switch|systems|burner|actuator|jets|engines|afterburner",
  ],
  ["cargo", "inventory|cargo|container|storage|salvage|item|rack|tractor"],
  [
    "motion",
    "motion|place|cell|transit|docking|berth|zone|hatch|tether|outlook|sight|contacts|body|flight|pilot|gate",
  ],
  [
    "people",
    "character|visit|passenger|couch|watch|crew|admission|tester|input|location|seat|session|interaction|traversal|stair",
  ],
  [
    "build",
    "construction|deck|door|airlock|furnish|logic|service|route|lift|room|camera|lane|instance|notice",
  ],
];
const PAGES_BY_WORD = PAGE_WORDS.map(
  ([page, words]) => [page, new RegExp(`\\b(?:${words})`)] as const,
);
export function developerPageOf(table: string): DeveloperPage {
  const words = readableName(table).toLowerCase();
  return PAGES_BY_WORD.find(([, starts]) => starts.test(words))?.[0] ?? "main";
}

/** Columns that only the server's own bookkeeping needs. They come after the others. */
export const isBookkeeping = (column: string) =>
  /^(?:id|key|owner|micros|tick|workspaceId|accountId)$|(?:Id|Key|Ref|Hash|Sha256|Revision|Sequence|Tick)$|^(?:revision|sequence)$|^cell[XY]$/.test(
    column,
  );

/** One line of the short summary at the top. */
export interface GlanceLine {
  readonly label: string;
  readonly table: string;
  readonly column: string;
  /** "of" a largest value, or the second part of a speed. */
  readonly of?: string;
  readonly speed?: string;
  /** The number of rows instead of a value. */
  readonly count?: boolean;
}
const line = (
  label: string,
  table: string,
  column: string,
  more: Partial<GlanceLine> = {},
): GlanceLine => ({ label, table, column, ...more });
const moving = (table: string) => [
  line("X", table, "x"),
  line("Y", table, "y"),
  line("Speed", table, "vx", { speed: "vy" }),
  line("Heading", table, "heading"),
];
/** What people ask first about a thing. A line whose table has no row is left out. */
export const DEVELOPER_GLANCE: Readonly<
  Record<DeveloperKind, readonly GlanceLine[]>
> = {
  ship: [
    line("Name", "ship", "name"),
    line("Design", "shipSystemsState", "prefabId"),
    ...moving("shipWorldMotion"),
    line("Mass", "constructionFlightCompiled", "massKg"),
    line("Propellant", "shipFuelShown", "remainingL", { of: "capacityL" }),
    line("Power made", "shipRunning", "generationW"),
    line("Power used", "shipRunning", "demandW"),
    line("Too little power", "shipPowerLevel", "brownout"),
    line("Flight", "constructionFlightCompiled", "status"),
    line("People aboard", "character", "id", { count: true }),
  ],
  station: [
    line("Name", "stationPlanHost", "name"),
    line("Faction", "stationPlanHost", "factionId"),
    line("Plan", "stationPlanHost", "planId"),
    line("Who sees it", "stationPlanHost", "stage"),
    line("X", "stationPlanHost", "x"),
    line("Y", "stationPlanHost", "y"),
    line("Heading", "stationPlanHost", "heading"),
    line("People here", "stationVisit", "characterId", { count: true }),
  ],
  person: [
    line("Name", "character", "name"),
    line("Playing now", "character", "connected"),
    line("Health", "characterVitals", "health", { of: "maxHealth" }),
    line("State", "characterVitals", "state"),
    line("Credits", "characterWallet", "credits"),
    line("Experience", "characterProgress", "experience"),
    line("X aboard", "character", "localX"),
    line("Y aboard", "character", "localY"),
    line("Things carried", "inventoryItem", "id", { count: true }),
  ],
  item: [
    line("Item", "inventoryItem", "definitionId"),
    line("Amount", "inventoryItem", "quantity"),
    line("Worn as", "inventoryItem", "equipmentSlot"),
  ],
  body: [
    line("Kind", "systemBody", "kind"),
    line("Look", "systemBody", "appearance"),
    line("Radius", "systemBody", "radius"),
    line("Mass", "systemBody", "massKg"),
    ...moving("bodyWorldMotion"),
  ],
  rock: [
    line("Radius", "fieldAsteroid", "radius"),
    line("X", "fieldAsteroid", "x"),
    line("Y", "fieldAsteroid", "y"),
    line("Holds", "fieldAsteroid", "resourcesJson"),
  ],
  system: [],
};
