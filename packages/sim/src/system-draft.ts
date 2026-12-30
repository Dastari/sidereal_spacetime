/**
 * Work on the map of a star system in developer mode (#876). A step says what a thing on the map is
 * like from now on, so taking it back is the same step with what it was before. Pure; the server runs
 * it on every step, and the client to show a step at once.
 */
import {
  newSystemMap,
  systemCenter,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import { celestialAsset } from "@sidereal/content/celestial-assets";
import { gateLook } from "@sidereal/content/jump-gates";
import { readAreaAmbience } from "./area-rules";
import { fieldCount, MAP_LIMITS, validateSystemMap } from "./system-map";

export const SYSTEM_LISTS = [
  "bodies",
  "fields",
  "zones",
  "gates",
  "depots",
] as const;
export type SystemList = (typeof SYSTEM_LISTS)[number];
export type SystemItem<L extends SystemList = SystemList> = NonNullable<
  SystemMapDocument[L]
>[number];
/** What belongs to the system itself. */
export type SystemSettings = Partial<
  Pick<
    SystemMapDocument,
    | "name"
    | "law"
    | "radius"
    | "backgroundId"
    | "ambience"
    | "color"
    | "primaryStarId"
    | "center"
  >
>;
export type SystemCommand =
  /** A new thing, or how one that is there is from now on. */
  | {
      [L in SystemList]: {
        readonly do: "put";
        readonly list: L;
        readonly item: SystemItem<L>;
        /** Its place in the list again, when it is brought back. */
        readonly at?: number;
      };
    }[SystemList]
  | { readonly do: "take"; readonly list: SystemList; readonly id: string }
  | { readonly do: "set"; readonly to: SystemSettings };

const COMMANDS_MOST = 100;
/** Maps are plain data. The server has no `structuredClone`. */
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
type Fields = Readonly<Record<string, unknown>>;
const refuse = (why: string): never => {
  throw new Error(why);
};
const fields = (v: unknown): Fields =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Fields)
    : refuse("Invalid change");
/** Only what a map knows. A field that is empty is left out, so equal maps are equal text. */
const pick = (v: unknown, keys: readonly string[]) => {
  const from = fields(v);
  return Object.fromEntries(
    keys.flatMap((k) => (from[k] === undefined ? [] : [[k, from[k]]])),
  );
};
const SETTINGS = [
  ...["name", "radius", "backgroundId", "ambience", "color", "primaryStarId"],
  ...["center", "law"],
];
const PLACE = ["x", "y", "height"] as const,
  VOLUME = [
    ...["id", "name", "parentId", "color", "backgroundId", "feather"],
    ...[
      "ambience",
      "priority",
      "shape",
      ...PLACE,
      "width",
      "length",
      "depth",
      "vertices",
    ],
  ],
  KEYS: Readonly<Record<SystemList, readonly string[]>> = {
    bodies: [
      ...["id", "name", "kind", "parentId", "appearance", "seed", "radius"],
      ...["star", ...PLACE],
    ],
    fields: [
      ...VOLUME,
      ...["density", "seed", "minRadius", "maxRadius", "resources"],
      ...[
        "procedural",
        "anchorBodyId",
        "innerRadius",
        "outerRadius",
        "arcStartRad",
        "arcSweepRad",
        "rotationRad",
        "beltWidth",
        "edgeFalloff",
        "sizeDistribution",
        "strokes",
        "materials",
        "finds",
        "dangerLevel",
        "policeLevel",
        "respawnSeconds",
      ],
    ],
    zones: VOLUME,
    gates: [
      ...["id", "name", "x", "y", "heading", "look"],
      ...["destinationSystemId", "destinationGateId"],
    ],
    depots: ["id", "name", "x", "y", "radiusM"],
  };
function readName(v: unknown) {
  if (typeof v !== "string" || /[\u0000-\u001f\u007f<>]/.test(v))
    refuse("Invalid name");
  return v;
}
function readItem(list: SystemList, v: unknown) {
  const item = pick(v, KEYS[list]) as Record<string, unknown>;
  readName(item.name);
  if (item.ambience !== undefined)
    item.ambience = readAreaAmbience(item.ambience);
  if (item.star !== undefined) {
    const star = pick(item.star, [
      ...["temperatureK", "ageGyr", "colour"],
      ...["radiationM", "radiationPerS", "intensityPct", "rimPct"],
    ]);
    if (Object.keys(star).length) item.star = star;
    else delete item.star;
  }
  if (item.vertices !== undefined)
    item.vertices = Array.isArray(item.vertices)
      ? item.vertices.map((at: unknown) => {
          const point = pick(at, ["x", "y", "in", "out", "mode"]);
          for (const side of ["in", "out"])
            if (point[side] !== undefined)
              point[side] = pick(point[side], ["x", "y"]);
          return point;
        })
      : refuse("Invalid change");
  if (item.resources !== undefined)
    item.resources = Array.isArray(item.resources)
      ? item.resources.map((r: unknown) => pick(r, ["resource", "chance"]))
      : refuse("Invalid change");
  if (item.strokes !== undefined)
    item.strokes = Array.isArray(item.strokes)
      ? item.strokes.map((s: unknown) =>
          pick(s, ["x", "y", "radius", "weight", "op"]),
        )
      : refuse("Invalid change");
  if (item.materials !== undefined)
    item.materials = Array.isArray(item.materials)
      ? item.materials.map((m: unknown) => {
          const entry = pick(m, ["materialId", "chancePct", "richness"]);
          if (entry.richness !== undefined)
            entry.richness = pick(entry.richness, ["small", "medium", "large"]);
          return entry;
        })
      : refuse("Invalid change");
  if (item.finds !== undefined)
    item.finds = Array.isArray(item.finds)
      ? item.finds.map((f: unknown) =>
          pick(f, ["kind", "rarity", "chancePct", "minLevel", "maxLevel"]),
        )
      : refuse("Invalid change");
  return item as unknown as SystemItem;
}
const listOf = (v: unknown) =>
  SYSTEM_LISTS.find((l) => l === v) ?? refuse("Invalid change");
/** The commands, with nothing in them that was not asked for. Throws what is wrong. */
export function readSystemCommands(v: unknown): SystemCommand[] {
  if (!Array.isArray(v) || !v.length || v.length > COMMANDS_MOST)
    return refuse(`A step has 1 to ${COMMANDS_MOST} changes`);
  return v.map((one: unknown): SystemCommand => {
    const c = fields(one);
    if (c.do === "put") {
      const list = listOf(c.list);
      return {
        ...{ do: "put", list, item: readItem(list, c.item) },
        ...(Number.isInteger(c.at) ? { at: c.at } : {}),
      } as SystemCommand;
    }
    if (c.do === "take" && typeof c.id === "string")
      return { do: "take", list: listOf(c.list), id: c.id };
    if (c.do !== "set") return refuse("Unknown change");
    const to = pick(c.to, SETTINGS) as SystemSettings;
    if (to.name !== undefined) readName(to.name);
    if (to.ambience) to.ambience = readAreaAmbience(to.ambience);
    if (to.center) to.center = pick(to.center, PLACE) as never;
    return { do: "set", to };
  });
}

/** Everything in a map that a step can hold, and nothing else. */
export function plainSystemMap(document: SystemMapDocument): SystemMapDocument {
  const lists = Object.fromEntries(
    SYSTEM_LISTS.flatMap((list) =>
      document[list]
        ? [[list, document[list].map((item) => readItem(list, item))]]
        : [],
    ),
  );
  return {
    ...pick(document, [
      ...["version", "id", "name", "color", "center", "primaryStarId"],
      ...["feather", "radius", "backgroundId", "ambience", "law"],
    ]),
    ...lists,
  } as unknown as SystemMapDocument;
}
/** What the checks of a map do not look at, because old maps may have it. */
function checkLook(
  { name, kind, appearance, seed }: SystemItem<"bodies">,
  was?: SystemItem<"bodies">,
) {
  if (was && was.kind !== kind)
    refuse(`${name} is a ${was.kind} and stays one`);
  if (was?.appearance === appearance && was?.seed === seed) return;
  const asset = appearance ? celestialAsset(appearance) : undefined;
  if (!asset) refuse(`${name} needs a look that the game has`);
  else if ((kind === "star") !== (asset.kind === "star"))
    refuse(`${name} is a ${kind} and cannot look like ${asset.label}`);
  else if (asset.seed !== undefined && seed !== asset.seed)
    refuse(`The look of ${name} has a fixed number`);
}
/** Does a step. Throws what is wrong with it; nothing has happened then. `again`: this step was
 * allowed before and is only taken back or brought again. */
export function editSystemMap(
  before: SystemMapDocument,
  commands: readonly SystemCommand[],
  again = false,
): { document: SystemMapDocument; undo: SystemCommand[] } {
  const document = copy(before),
    undo: SystemCommand[] = [];
  for (const c of commands) {
    if (c.do === "set") {
      const was: Record<string, unknown> = {},
        to = document as unknown as Record<string, unknown>;
      for (const [key, value] of Object.entries(c.to)) {
        was[key] = to[key] ?? null;
        if (value === null) delete to[key];
        else to[key] = value;
      }
      undo.unshift({ do: "set", to: was as SystemSettings });
      continue;
    }
    const list = (document[c.list] ??= []) as SystemItem[],
      id = c.do === "put" ? c.item.id : c.id,
      at = list.findIndex((item) => item.id === id),
      old = list[at];
    if (c.do === "take") {
      if (!old) refuse("That is not on the map any more");
      list.splice(at, 1);
      // Zones that nobody made are no list at all, as in the maps before.
      if (!list.length && !before[c.list]) delete document[c.list];
    } else {
      if (c.list === "bodies" && !again)
        checkLook(c.item, old as SystemItem<"bodies"> | undefined);
      if (old) list[at] = copy(c.item);
      else list.splice(c.at ?? list.length, 0, copy(c.item));
    }
    undo.unshift(
      (old
        ? { do: "put", list: c.list, item: old, at }
        : { do: "take", list: c.list, id }) as SystemCommand,
    );
  }
  const ids = new Set(document.bodies.map((b) => b.id));
  for (const { name, parentId } of document.bodies)
    if (parentId && !ids.has(parentId)) {
      const parent = before.bodies.find((b) => b.id === parentId);
      refuse(
        parent
          ? `${name} goes round ${parent.name}. Remove it first, or give it another centre`
          : `${name} goes round something that is not on the map`,
      );
    }
  validateSystemMap(document);
  return { document, undo };
}

/** The step that makes the second map out of the first: for tools that change a copy. */
export function systemCommands(
  before: SystemMapDocument,
  after: SystemMapDocument,
): SystemCommand[] {
  const out: SystemCommand[] = [],
    was = before as unknown as Record<string, unknown>,
    is = after as unknown as Record<string, unknown>,
    to = Object.fromEntries(
      SETTINGS.flatMap((key) =>
        same(was[key], is[key]) ? [] : [[key, is[key] ?? null]],
      ),
    );
  if (Object.keys(to).length) out.push({ do: "set", to });
  for (const list of SYSTEM_LISTS) {
    const old = new Map((before[list] ?? []).map((i) => [i.id, i]));
    for (const item of after[list] ?? []) {
      if (!same(old.get(item.id), item))
        out.push({ do: "put", list, item } as SystemCommand);
      old.delete(item.id);
    }
    for (const id of old.keys()) out.push({ do: "take", list, id });
  }
  return out;
}

// ------------------------------------------------------------------ words

const far = (m: number) =>
  m < 1000
    ? `${Math.round(m * 10) / 10} m`
    : `${(m / 1000).toLocaleString("en-GB", { maximumFractionDigits: m < 1e5 ? 1 : 0 })} km`;
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
const KIND: Readonly<Record<SystemList, (item: SystemItem) => string>> = {
  bodies: (item) => (item as SystemItem<"bodies">).kind,
  fields: () => "asteroid field",
  zones: () => "zone",
  gates: () => "jump gate",
  depots: () => "service depot",
};
function difference(
  list: SystemList,
  was: SystemItem,
  is: SystemItem,
): string[] {
  const words: string[] = [],
    a = was as unknown as Record<string, unknown>,
    b = is as unknown as Record<string, unknown>,
    m = Math.hypot(is.x - was.x, is.y - was.y),
    say = (key: string, text: string) => {
      if (!same(a[key], b[key])) words.push(text);
    };
  if (m > 0) words.push(`moves ${far(m)}`);
  say("name", `is called ${is.name}`);
  if (list === "bodies")
    say("radius", `has a radius of ${far(b.radius as number)}`);
  say(
    "appearance",
    `looks like ${celestialAsset(String(b.appearance))?.label ?? "another one"}`,
  );
  if (list === "bodies") say("star", "burns another way");
  if (
    (list === "fields" || list === "zones") &&
    ["shape", "width", "length", "vertices"].some((k) => !same(a[k], b[k]))
  )
    words.push("gets another shape");
  if (list === "gates") {
    say("heading", "turns");
    if (!same(a.look, b.look))
      words.push(
        `looks like ${gateLook(String(b.look ?? ""))?.label ?? "another gate"}`,
      );
    if (
      !same(a.destinationSystemId, b.destinationSystemId) ||
      !same(a.destinationGateId, b.destinationGateId)
    )
      words.push("leads somewhere else");
  }
  if (list === "depots") say("radiusM", `reaches ${far(b.radiusM as number)}`);
  if (list === "fields") {
    // Fields made cell by cell are said by the area, the older ones by the volume.
    if (a.procedural && b.procedural)
      say(
        "density",
        `has ${b.density} rocks per square km instead of ${a.density}`,
      );
    else {
      const [from, to] = [was, is].map((f) =>
        fieldCount(f as SystemItem<"fields">),
      );
      if (from !== to) words.push(`has ${to} asteroids instead of ${from}`);
    }
    say("resources", "holds other resources");
  }
  say("backgroundId", "has another sky");
  say("ambience", "has other fog, light or sound");
  say("parentId", "belongs to something else");
  // Whatever is not worth words of its own still has to show.
  return words.length || same(was, is) ? words : ["changes a little"];
}
/** What is different on the second map, a line for each thing. */
export function systemDifference(
  was: SystemMapDocument,
  is: SystemMapDocument,
): string[] {
  const lines: string[] = [],
    own = (d: SystemMapDocument) => [
      ...[d.name, d.color, d.feather, d.primaryStarId],
      systemCenter(d),
    ];
  if (was.name !== is.name) lines.push(`The system is called ${is.name}`);
  // A map from before says nothing about it, and changes nothing.
  if (is.law && is.law !== was.law)
    lines.push(
      is.law === "watch"
        ? "The Common Watch keeps order in the system"
        : "The system is wild and has no police",
    );
  if (was.radius !== is.radius)
    lines.push(`The system reaches out to ${far(is.radius)}`);
  if (was.backgroundId !== is.backgroundId)
    lines.push("The system has another sky");
  if (!same(was.ambience, is.ambience))
    lines.push("The system has other fog, light or sound");
  for (const list of SYSTEM_LISTS) {
    const before = new Map(
        (was[list] ?? []).map((item) => [item.id, item as SystemItem]),
      ),
      after = (is[list] ?? []) as readonly SystemItem[];
    for (const item of after) {
      const old = before.get(item.id);
      before.delete(item.id);
      if (!old) {
        lines.push(`New ${KIND[list](item)}: ${item.name}`);
        continue;
      }
      const words = difference(list, old, item);
      if (words.length)
        lines.push(
          `${old.name} ${words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]}`,
        );
    }
    for (const item of before.values())
      lines.push(`${item.name} (${KIND[list](item)}) is gone`);
  }
  if (!lines.length && !same(own(was), own(is)))
    lines.push("The edge of the system changes");
  return lines;
}
/** A step in a few words, for the list of steps and the undo button. */
export function systemStepWords(
  before: SystemMapDocument,
  after: SystemMapDocument,
): string {
  const lines = systemDifference(before, after);
  return lines.length > 1
    ? `${lines[0]} and ${lines.length - 1} more`
    : (lines[0] ?? "Nothing changes");
}

/** The name a new star system begins with. Nothing goes live with it. */
export const UNNAMED_SYSTEM = "New system";
type Extent = Pick<SystemMapDocument, "center" | "radius">;
const NEW_SYSTEM = {
    ...{ radius: 40_000_000, feather: 1_000_000, height: -160 },
    /** Empty space that stays between two systems. */
    gap: 100_000_000,
  },
  FIRST_STAR = { appearance: "yellow-main-sequence-r013", seed: 3901 };
/** Two systems share one space, so that ways between them have a length. */
export const systemsOverlap = (a: Extent, b: Extent, gap = 0) =>
  Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y) <
  a.radius + b.radius + gap;
/** A star system with one star, in a free place as near to the first of the others as it goes. */
export function newStarSystem(
  id: string,
  starId: string,
  others: readonly Extent[],
): SystemMapDocument {
  const { radius, feather, height, gap } = NEW_SYSTEM,
    from = others[0]?.center ?? { x: 0, y: 0 },
    most = MAP_LIMITS.coordinate - radius;
  for (let ring = others.length ? 1 : 0; ring < 40; ring++)
    for (let i = 0; i < Math.max(1, ring * 8); i++) {
      const angle = (i / Math.max(1, ring * 8)) * 2 * Math.PI,
        far = ring * 50_000_000,
        center = {
          x: Math.round(from.x + Math.cos(angle) * far),
          y: Math.round(from.y + Math.sin(angle) * far),
          height,
        };
      if (Math.abs(center.x) > most || Math.abs(center.y) > most) continue;
      if (others.some((o) => systemsOverlap({ center, radius }, o, gap)))
        continue;
      const star = {
        ...{ id: starId, name: "New star", kind: "star", parentId: null },
        ...{ ...center, radius: 72, ...FIRST_STAR },
      };
      return {
        ...newSystemMap(id, [star]),
        ...{ name: UNNAMED_SYSTEM, center, radius, feather },
      };
    }
  return refuse("There is no room for another star system");
}
/** What a system is before it is in the world, and after it is gone. */
export const emptySystem = (map: SystemMapDocument): SystemMapDocument => ({
  ...{ version: 1, id: map.id, name: map.name },
  ...{ center: map.center, radius: map.radius, feather: map.feather },
  ...{ backgroundId: map.backgroundId, bodies: [], fields: [] },
  // Said out loud, or the gates would stay.
  gates: [],
});
