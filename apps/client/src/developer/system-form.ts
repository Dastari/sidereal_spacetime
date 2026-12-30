/**
 * What can be typed about a thing on the map of a star system (#876). Every field changes a copy of
 * the map; the room makes a step out of the difference. Far is in km, sizes of worlds in m.
 */
import type { PropertyGroup } from "@sidereal/canvas-ui/kit";
import type { SystemPreviewDot } from "@sidereal/canvas-ui/developer";
import {
  DEFAULT_FIELD_RESPAWN_SECONDS,
  FIELD_BRUSH_OPS,
  FIELD_FIND_KINDS,
  FIELD_RAW_MATERIALS,
  FIELD_SIZE_DISTRIBUTIONS,
  isProceduralField,
  isProceduralFieldShape,
  PROCEDURAL_FIELD_SHAPES,
  type FieldBrushOp,
  type FieldFindKind,
  type FieldRawMaterialId,
  type FieldSizeDistribution,
} from "@sidereal/content/asteroid-fields";
import { CELESTIAL_ASSETS } from "@sidereal/content/celestial-assets";
import {
  ITEM_LEVELS,
  ITEM_QUALITIES,
  type ItemQuality,
} from "@sidereal/content/item-rolls";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { gatePlaceProblems } from "@sidereal/sim/gate-place";
import type { SystemLaw } from "@sidereal/content/star-systems";
import {
  MAP_BACKGROUNDS,
  MAP_RESOURCES,
  moveMapBody,
  type MapPoint,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import {
  STAR_LIMITS,
  starKind,
  starRadiation,
  type StarTraits,
} from "@sidereal/content/stars";
import type { ZoneAnchor } from "@sidereal/content/zones";
import {
  estimateFieldStats,
  FIELD_LIMITS,
  fieldOrigin,
  fieldValidationError,
  sampleFieldPreviewRocks,
} from "@sidereal/sim/asteroid-fields";
import {
  fieldBounds,
  fieldCount,
  fieldVolume,
  MAP_LIMITS,
} from "@sidereal/sim/system-map";
import type { SystemItem } from "@sidereal/sim/system-draft";
import { compileZonePath, setZoneHandle } from "@sidereal/sim/zone-path";

export type Doc = SystemMapDocument;
export type Body = SystemItem<"bodies">;
export type Field = SystemItem<"fields">;
export type Zone = SystemItem<"zones">;
export type Gate = SystemItem<"gates">;
export type Depot = SystemItem<"depots">;
type Place = { readonly x: number; readonly y: number };
type Fields = PropertyGroup["fields"];
/** Changes a copy of the map. */
export type Edit = (run: (map: Doc) => void) => void;

/** A world floats so far under the plane that ships fly in. */
const UNDER_M = 49;
export const lying = (radius: number) => -UNDER_M - radius;
const km = (m: number) => Number((m / 1000).toFixed(3));
const metres = (value: number) => Number(value.toFixed(2));
const bearing = (from: Place, to: Place) =>
  Number(
    (
      ((Math.atan2(to.x - from.x, to.y - from.y) * 180) / Math.PI + 360) %
      360
    ).toFixed(2),
  );

const TWO_PI = Math.PI * 2;
const MATERIAL_LABELS: Readonly<Record<FieldRawMaterialId, string>> = {
  "iron-ore": "Iron ore",
  "nickel-ore": "Nickel ore",
  "copper-ore": "Copper ore",
  silica: "Silica",
  "carbonaceous-rock": "Carbonaceous rock",
  "water-ice": "Water ice",
  "phase-quartz": "Phase quartz",
  "titanium-ore": "Titanium ore",
  uraninite: "Uraninite",
  "raw-scrap": "Raw scrap",
};
const MATERIAL_DOT_COLORS: Readonly<Record<string, string>> = {
  "iron-ore": "#e8804a",
  "nickel-ore": "#9db4c8",
  "copper-ore": "#d4a660",
  silica: "#dbe4ee",
  "carbonaceous-rock": "#8b929e",
  "water-ice": "#6fd6ff",
  "phase-quartz": "#b58cf5",
  "titanium-ore": "#c3cbe8",
  uraninite: "#8be072",
  "raw-scrap": "#c99768",
};
const FIND_LABELS: Readonly<Record<FieldFindKind, string>> = {
  "loot-crate": "Loot crate",
  wreck: "Wreck",
  scrap: "Scrap",
};
const DISTRIBUTION_LABELS: Readonly<Record<FieldSizeDistribution, string>> = {
  uniform: "Uniform",
  "small-heavy": "Small-heavy",
  "large-heavy": "Large-heavy",
  bell: "Bell curve",
};
const BRUSH_LABELS: Readonly<Record<FieldBrushOp, string>> = {
  add: "Add",
  erase: "Erase",
  density: "Density",
};
const QUALITY_LABELS: Readonly<Record<ItemQuality, string>> = {
  common: "Common",
  uncommon: "Uncommon",
  rare: "Rare",
  epic: "Epic",
  legendary: "Legendary",
};
const PROCEDURAL_SHAPE_LABELS: Readonly<Record<string, string>> = {
  ring: "Ring / Arc",
  disc: "Disc",
  ellipse: "Ellipse",
  belt: "Belt",
  blob: "Painted blob",
};

export interface FieldBrushConfig {
  readonly op: FieldBrushOp;
  readonly radiusM: number;
  readonly weight: number;
  readonly active: boolean;
  readonly setOp: (op: FieldBrushOp) => void;
  readonly setRadiusM: (radiusM: number) => void;
  readonly setWeight: (weight: number) => void;
  readonly setActive: (active: boolean) => void;
}

function circlePoints(cx: number, cy: number, radius: number, n = 64): Place[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * TWO_PI;
    return { x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius };
  });
}

function convexHull(points: readonly Place[]): Place[] {
  if (points.length <= 3) return [...points];
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Place, a: Place, b: Place) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Place[] = [];
  for (const p of sorted) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0
    )
      lower.pop();
    lower.push(p);
  }
  const upper: Place[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!;
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0
    )
      upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function beltOutline(
  origin: Place,
  vertices: readonly Place[],
  halfW: number,
): Place[] {
  if (vertices.length < 2)
    return circlePoints(origin.x, origin.y, Math.max(halfW, 50), 24);
  const left: Place[] = [];
  const right: Place[] = [];
  for (let i = 0; i < vertices.length; i++) {
    const p = vertices[i]!;
    const prev = vertices[Math.max(0, i - 1)]!;
    const next = vertices[Math.min(vertices.length - 1, i + 1)]!;
    let dx = next.x - prev.x;
    let dy = next.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) {
      dx = 1;
      dy = 0;
    } else {
      dx /= len;
      dy /= len;
    }
    const nx = -dy * halfW;
    const ny = dx * halfW;
    left.push({ x: origin.x + p.x + nx, y: origin.y + p.y + ny });
    right.push({ x: origin.x + p.x - nx, y: origin.y + p.y - ny });
  }
  return [...left, ...right.reverse()];
}

/** The outline of a field or zone in the world. A half-drawn one still shows. */
export function outlineOf(v: Field | Zone, bodies?: readonly Body[]): Place[] {
  const origin = "seed" in v ? fieldOrigin(v, bodies) : v;
  const at = (p: Place) => ({ x: origin.x + p.x, y: origin.y + p.y }),
    { width: w, length: l } = v;
  if (v.shape === "disc") {
    const r = Math.max(10, (v as Field).outerRadius ?? Math.max(w, l) / 2);
    return circlePoints(origin.x, origin.y, r, 64);
  }
  if (v.shape === "ring") {
    const f = v as Field;
    const inner = Math.max(0, f.innerRadius ?? 0);
    const outer = Math.max(inner + 10, f.outerRadius ?? Math.max(w, l) / 2);
    const start = f.arcStartRad ?? 0;
    const sweep = Math.min(TWO_PI, Math.max(0.05, f.arcSweepRad ?? TWO_PI));
    if (sweep >= TWO_PI - 1e-4)
      return circlePoints(origin.x, origin.y, outer, 64);
    const steps = Math.max(12, Math.round((sweep / TWO_PI) * 64));
    const outerArc: Place[] = [];
    const innerArc: Place[] = [];
    for (let i = 0; i <= steps; i++) {
      const a = start + (i / steps) * sweep;
      outerArc.push({
        x: origin.x + Math.cos(a) * outer,
        y: origin.y + Math.sin(a) * outer,
      });
      if (inner > 0) {
        innerArc.push({
          x: origin.x + Math.cos(a) * inner,
          y: origin.y + Math.sin(a) * inner,
        });
      }
    }
    return inner > 0
      ? [...outerArc, ...innerArc.reverse()]
      : [origin, ...outerArc];
  }
  if (v.shape === "ellipse") {
    const rot = (v as Field).rotationRad ?? 0;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    return Array.from({ length: 64 }, (_, i) => {
      const a = (i / 64) * TWO_PI;
      const lx = (Math.cos(a) * w) / 2;
      const ly = (Math.sin(a) * l) / 2;
      return at({ x: lx * c - ly * s, y: lx * s + ly * c });
    });
  }
  if (v.shape === "belt") {
    const f = v as Field;
    const halfW = Math.max(5, (f.beltWidth ?? Math.max(w, 100)) / 2);
    return beltOutline(origin, f.vertices, halfW);
  }
  if (v.shape === "blob") {
    const strokes = ((v as Field).strokes ?? []).filter((s) => s.op === "add");
    if (!strokes.length) return circlePoints(origin.x, origin.y, 120, 24);
    const pts: Place[] = [];
    for (const st of strokes) {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TWO_PI;
        pts.push({
          x: origin.x + st.x + Math.cos(a) * st.radius,
          y: origin.y + st.y + Math.sin(a) * st.radius,
        });
      }
    }
    return convexHull(pts);
  }
  if (v.shape === "ellipsoid")
    return Array.from({ length: 64 }, (_, i) => {
      const a = (i / 64) * TWO_PI;
      return at({ x: (Math.cos(a) * w) / 2, y: (Math.sin(a) * l) / 2 });
    });
  if (v.shape === "box") return corners(w, l).map(at);
  try {
    return compileZonePath(v.vertices).map(at);
  } catch {
    return v.vertices.map(at);
  }
}

/** Optional inner cutout loops (for full ring fields). */
export function holesOf(v: Field | Zone, bodies?: readonly Body[]): Place[][] {
  if (v.shape !== "ring") return [];
  const f = v as Field;
  const inner = f.innerRadius ?? 0;
  const sweep = f.arcSweepRad ?? TWO_PI;
  if (inner <= 0 || sweep < TWO_PI - 1e-4) return [];
  const origin = fieldOrigin(f, bodies);
  return [circlePoints(origin.x, origin.y, inner, 48)];
}

/** Sample deterministic preview dots for procedural fields on the map. */
export function previewDotsOf(
  doc: Doc,
  selectedFieldId?: string,
): SystemPreviewDot[] {
  const out: SystemPreviewDot[] = [];
  for (const field of doc.fields) {
    if (!isProceduralField(field)) continue;
    const cap = field.id === selectedFieldId ? 320 : 80;
    for (const rock of sampleFieldPreviewRocks(field, doc.bodies, cap)) {
      out.push({
        x: rock.x,
        y: rock.y,
        radius: rock.radius,
        color:
          (rock.primaryMaterialId &&
            MATERIAL_DOT_COLORS[rock.primaryMaterialId]) ??
          "#6c7a8e",
        find: rock.hasFind,
      });
    }
  }
  return out;
}
export const corners = (w: number, l: number): ZoneAnchor[] => [
  { x: -w / 2, y: -l / 2 },
  { x: w / 2, y: -l / 2 },
  { x: w / 2, y: l / 2 },
  { x: -w / 2, y: l / 2 },
];
/** An asteroid field keeps its number of asteroids when its shape changes. */
export function keepCount(f: Field, change: () => void) {
  const n = fieldCount(f);
  change();
  setCount(f, n);
}
export function setCount(f: Field, n: number) {
  const volume = fieldVolume(f) / 1e9;
  if (volume > 0) f.density = n / volume;
}
/** A point becomes round: the outline runs through it without a corner. */
export function roundPoint(v: { vertices: ZoneAnchor[] }, i: number) {
  const { vertices: all } = v,
    n = all.length,
    a = all[(i + n - 1) % n]!,
    b = all[(i + 1) % n]!,
    along = { x: (b.x - a.x) / 6, y: (b.y - a.y) / 6 };
  all[i] = {
    ...{ x: all[i]!.x, y: all[i]!.y, mode: "aligned" },
    in: { x: -along.x, y: -along.y },
    out: along,
  };
}
const COLORS = [
  ["#6ca6cb", "Blue"],
  ["#4fd1c5", "Teal"],
  ["#7fd07a", "Green"],
  ["#d4a660", "Gold"],
  ["#e8804a", "Orange"],
  ["#d95757", "Red"],
  ["#a987e0", "Violet"],
  ["#aab4c0", "Grey"],
] as const;
const SKIES = MAP_BACKGROUNDS.map(({ id, name }) => ({
  value: id,
  label: name,
}));
/** What the star chart says about the system (#3145). It changes no rule of the police yet. */
const LAWS = [
  { value: "watch", label: "Common Watch" },
  { value: "wild", label: "Nobody, no police" },
];
/** Colours of its own for a star. They are strong ones, as the sky is dark. */
const STAR_COLOURS = [
  ["#ff2a12", "Red"],
  ["#ff7a14", "Orange"],
  ["#ffb01f", "Gold"],
  ["#4fd06a", "Green"],
  ["#2fb8c8", "Turquoise"],
  ["#2f6dff", "Blue"],
  ["#8a4dff", "Violet"],
] as const;
/** What a star has besides a look and a size (#1716). What is not set is that of its kind. */
function starFields(
  body: Body,
  disabled: boolean,
  change: (to: (b: Body) => void) => void,
): Fields {
  const own = starKind(body.appearance);
  if (!own) return [];
  const set = (to: StarTraits) =>
      change((b) => {
        const star = { ...b.star, ...to };
        if (!star.colour) delete star.colour;
        b.star = star;
      }),
    { temperatureK, ageGyr, radiationM, radiationPerS } = STAR_LIMITS,
    harm = starRadiation(body.appearance, { ...body.star, intensityPct: 100 }),
    colour = body.star?.colour ?? "";
  return [
    {
      ...{ id: "temperature", label: "Temperature", kind: "number", disabled },
      ...{ value: body.star?.temperatureK ?? own.temperatureK, unit: "K" },
      ...{ ...temperatureK, step: 100 },
      onChange: (n: number) => set({ temperatureK: Math.round(n) }),
    },
    {
      ...{ id: "age", label: "Age", kind: "number", disabled },
      ...{ value: body.star?.ageGyr ?? own.ageGyr, unit: "bn years" },
      ...{ ...ageGyr, step: 0.1 },
      onChange: (n: number) => set({ ageGyr: n }),
    },
    {
      ...{ id: "colour", label: "Colour", kind: "choice", disabled },
      value: colour,
      options: [
        { value: "", label: "Of its temperature" },
        ...(colour && !STAR_COLOURS.some(([c]) => c === colour)
          ? [{ value: colour, label: colour }]
          : []),
        ...STAR_COLOURS.map(([value, label]) => ({ value, label })),
      ],
      onChange: (to: string) => set({ colour: to }),
    },
    {
      ...{ id: "radiation", label: "Radiation reaches", kind: "number" },
      ...{ value: (harm?.reachM ?? 0) / 1000, unit: "km", step: 0.5, disabled },
      ...{ min: radiationM.min / 1000, max: radiationM.max / 1000 },
      onChange: (n: number) => set({ radiationM: Math.round(n * 1000) }),
    },
    {
      ...{
        id: "radiation-intensity",
        label: "Radiation intensity",
        kind: "number",
        disabled,
      },
      ...{ value: body.star?.intensityPct ?? 100, unit: "%", step: 5 },
      ...STAR_LIMITS.intensityPct,
      onChange: (n: number) => set({ intensityPct: n }),
    },
    {
      ...{ id: "radiation-rim", label: "Soft edge", kind: "number", disabled },
      ...{ value: body.star?.rimPct ?? 5, unit: "% of reach", step: 1 },
      ...STAR_LIMITS.rimPct,
      onChange: (n: number) => set({ rimPct: n }),
    },
    {
      ...{ id: "radiation-strength", label: "Wear at 100%", kind: "number" },
      ...{ value: harm?.perS ?? 0, unit: "HP a second", step: 5, disabled },
      ...radiationPerS,
      onChange: (n: number) => set({ radiationPerS: n }),
    },
  ];
}
const colorOptions = (now: string | undefined) => [
  ...(now && COLORS.some(([c]) => c === now)
    ? []
    : [{ value: now ?? "", label: now ?? "Its own" }]),
  ...COLORS.map(([value, label]) => ({ value, label })),
];

export function systemGroups(d: Doc, edit: Edit | undefined): PropertyGroup[] {
  const disabled = !edit;
  return [
    {
      id: "system",
      title: "The star system",
      fields: [
        {
          ...{ id: "name", disabled },
          ...{ kind: "text", label: "Name", value: d.name, max: 80 },
          onChange: (name: string) => edit?.((m) => void (m.name = name)),
        },
        {
          ...{ id: "radius", disabled },
          ...{ kind: "number", label: "Reaches out to", unit: "km" },
          ...{ value: km(d.radius), min: 1, max: 100_000, step: 100 },
          onChange: (n: number) => edit?.((m) => void (m.radius = n * 1000)),
        },
        {
          ...{ id: "sky", disabled },
          ...{ kind: "choice", label: "Sky", options: SKIES },
          value: d.backgroundId,
          onChange: (id) => edit?.((m) => void (m.backgroundId = id)),
        },
        {
          ...{ id: "law", disabled },
          ...{ kind: "choice", label: "Who keeps order", options: LAWS },
          value: d.law ?? "wild",
          onChange: (id: string) =>
            edit?.((m) => void (m.law = id as SystemLaw)),
        },
        {
          ...{ id: "color", disabled },
          ...{ kind: "choice", label: "Colour on the map" },
          ...{ value: d.color ?? "", options: colorOptions(d.color) },
          onChange: (color: string) =>
            edit?.((m) => {
              if (color) m.color = color;
            }),
        },
      ],
    },
    {
      id: "has",
      title: "What is in it",
      fields: [
        {
          ...{ id: "bodies", kind: "fact", label: "Star, planets and moons" },
          value: `${d.bodies.length} of ${MAP_LIMITS.bodies}`,
        },
        {
          ...{ id: "fields", kind: "fact", label: "Asteroid fields" },
          value: `${d.fields.length} of ${MAP_LIMITS.fields}`,
        },
        {
          ...{ id: "rocks", kind: "fact", label: "Asteroids" },
          value: `${d.fields.reduce((n, f) => n + fieldCount(f, d.bodies), 0)}`,
        },
        {
          ...{ id: "gates", kind: "fact", label: "Jump gates" },
          value: `${d.gates?.length ?? 0} of ${MAP_LIMITS.gates}`,
        },
        {
          ...{ id: "depots", kind: "fact", label: "Service depots" },
          value: `${d.depots?.length ?? 0} of ${MAP_LIMITS.depots}`,
        },
      ],
    },
  ];
}

const placeFields = (
  p: MapPoint,
  disabled: boolean,
  put: (to: Partial<MapPoint>) => void,
): Fields => [
  ...(["x", "y"] as const).map((key) => ({
    ...{ id: key, label: key.toUpperCase(), kind: "number" as const, disabled },
    ...{ value: km(p[key]), unit: "km", step: 1 },
    onChange: (n: number) => put({ [key]: n * 1000 }),
  })),
  {
    ...{ id: "height", label: "Height", kind: "number", disabled },
    ...{ value: metres(p.height), unit: "m", step: 1 },
    onChange: (height: number) => put({ height }),
  },
];

/** What a world may go round: nothing that goes round itself. */
function centres(d: Doc, body: Body) {
  const inner = new Set([body.id]);
  for (let n = -1; n !== inner.size;) {
    n = inner.size;
    for (const b of d.bodies)
      if (b.parentId && inner.has(b.parentId)) inner.add(b.id);
  }
  return d.bodies.filter(
    (b) => !inner.has(b.id) && !(body.kind === "moon" && b.kind === "star"),
  );
}
export function bodyGroups(
  d: Doc,
  body: Body,
  edit: Edit | undefined,
): PropertyGroup[] {
  const disabled = !edit,
    parent = d.bodies.find((b) => b.id === body.parentId),
    change = (run: (b: Body) => void) =>
      edit?.((m) => run(m.bodies.find((b) => b.id === body.id)!)),
    put = (to: Partial<MapPoint>) =>
      edit?.((m) =>
        moveMapBody(m, body.id, {
          ...{ x: body.x, y: body.y, height: body.height },
          ...to,
        }),
      ),
    round = (distance: number, degrees: number) => {
      const a = (degrees * Math.PI) / 180;
      put({
        x: parent!.x + Math.sin(a) * distance,
        y: parent!.y + Math.cos(a) * distance,
      });
    },
    far = parent && Math.hypot(body.x - parent.x, body.y - parent.y),
    way = parent && bearing(parent, body),
    star = body.kind === "star",
    looks = CELESTIAL_ASSETS.filter((a) => (a.kind === "star") === star),
    round_ = centres(d, body);
  return [
    {
      id: "body",
      title: star ? "The star" : body.kind === "moon" ? "Moon" : "Planet",
      fields: [
        {
          ...{ id: "name", label: "Name", kind: "text", max: 80, disabled },
          value: body.name,
          onChange: (name) => change((b) => void (b.name = name)),
        },
        {
          ...{ id: "look", label: "Look", kind: "choice", disabled },
          value: body.appearance ?? "",
          options: [
            ...(looks.some((a) => a.id === body.appearance)
              ? []
              : [{ value: body.appearance ?? "", label: "An older look" }]),
            ...looks.map((a) => ({ value: a.id, label: a.label })),
          ],
          onChange: (id: string) =>
            change((b) => {
              const look = looks.find((a) => a.id === id);
              if (!look) return;
              b.appearance = id;
              if (look.seed !== undefined) b.seed = look.seed;
              // Another kind is as warm and as old as most of its kind.
              delete b.star;
            }),
        },
        {
          ...{ id: "radius", label: "Radius", kind: "number", disabled },
          ...{ value: metres(body.radius), min: 1, max: 1e7, step: 1 },
          unit: "m",
          // The top stays as far below the ships as it was.
          onChange: (radius: number) =>
            change((b) => {
              b.height += b.radius - radius;
              b.radius = radius;
            }),
        },
        ...(star
          ? starFields(body, disabled, change)
          : [
              {
                ...{ id: "seed", label: "Pattern", kind: "number" as const },
                ...{ value: body.seed ?? 0, min: 0, max: 2147483647 },
                disabled,
                onChange: (n: number) =>
                  change((b) => void (b.seed = Math.round(n))),
              },
            ]),
      ],
    },
    {
      id: "orbit",
      title: "Where it is",
      fields: [
        ...(star
          ? []
          : [
              {
                ...{ id: "round", label: "Goes round", disabled },
                kind: "choice" as const,
                value: body.parentId ?? "",
                options: [
                  { value: "", label: "Nothing" },
                  ...round_.map((b) => ({ value: b.id, label: b.name })),
                ],
                onChange: (id: string) =>
                  change((b) => void (b.parentId = id || null)),
              },
            ]),
        ...(parent
          ? [
              {
                ...{ id: "far", label: "Distance", kind: "number" as const },
                ...{ value: km(far!), min: 0, unit: "km", step: 1, disabled },
                onChange: (n: number) => round(n * 1000, way!),
              },
              {
                ...{ id: "way", label: "Bearing", kind: "number" as const },
                ...{ value: way!, min: 0, max: 360, unit: "°", disabled },
                onChange: (n: number) => round(far!, n),
              },
            ]
          : []),
        ...placeFields(body, disabled, put),
      ],
    },
  ];
}

const LEGACY_SHAPES = [
  { value: "ellipsoid", label: "Round" },
  { value: "box", label: "Rectangle" },
  { value: "polygon", label: "Drawn outline" },
];
const FIELD_SHAPE_OPTIONS = [
  ...PROCEDURAL_FIELD_SHAPES.map((s) => ({
    value: s,
    label: PROCEDURAL_SHAPE_LABELS[s] ?? s,
  })),
  ...LEGACY_SHAPES,
];
const SIZE_DIST_OPTIONS = FIELD_SIZE_DISTRIBUTIONS.map((d) => ({
  value: d,
  label: DISTRIBUTION_LABELS[d],
}));
const QUALITY_OPTIONS = ITEM_QUALITIES.map((q) => ({
  value: q,
  label: QUALITY_LABELS[q],
}));
const BRUSH_OPTIONS = FIELD_BRUSH_OPS.map((op) => ({
  value: op,
  label: BRUSH_LABELS[op],
}));

/** Initialise valid defaults when switching an asteroid field to a procedural shape. */
export function prepareProceduralShape(f: Field, shape: Field["shape"]) {
  f.shape = shape;
  if (!isProceduralFieldShape(shape)) return;
  f.procedural = true;
  if (f.density > FIELD_LIMITS.maxDensityPerKm2)
    f.density = Math.min(FIELD_LIMITS.maxDensityPerKm2, 30);
  if (f.edgeFalloff === undefined) f.edgeFalloff = 0.25;
  if (!f.sizeDistribution) f.sizeDistribution = "small-heavy";
  if (f.respawnSeconds === undefined)
    f.respawnSeconds = DEFAULT_FIELD_RESPAWN_SECONDS;
  if (!f.materials?.length) {
    f.materials = [
      {
        materialId: "iron-ore",
        chancePct: 60,
        richness: { small: 8, medium: 14, large: 24 },
      },
    ];
  }
  const baseR = Math.max(
    200,
    Math.round(f.outerRadius ?? Math.max(f.width, f.length) / 2),
  );
  if (shape === "disc") {
    f.outerRadius = Math.max(10, baseR);
  } else if (shape === "ring") {
    const outer = Math.max(200, baseR);
    const inner = Math.min(
      outer - 50,
      Math.max(0, f.innerRadius ?? Math.round(outer * 0.45)),
    );
    f.innerRadius = inner;
    f.outerRadius = Math.max(inner + 10, outer);
    if (f.arcStartRad === undefined) f.arcStartRad = 0;
    if (f.arcSweepRad === undefined) f.arcSweepRad = TWO_PI;
  } else if (shape === "ellipse") {
    f.width = Math.max(50, f.width);
    f.length = Math.max(50, f.length);
    if (f.rotationRad === undefined) f.rotationRad = 0;
  } else if (shape === "belt") {
    f.beltWidth = Math.max(50, f.beltWidth ?? Math.min(baseR * 0.6, 1200));
    if (f.vertices.length < 2) {
      f.vertices = [
        { x: -baseR, y: -Math.round(baseR * 0.25) },
        { x: 0, y: Math.round(baseR * 0.25) },
        { x: baseR, y: -Math.round(baseR * 0.25) },
      ];
    }
  } else if (shape === "blob") {
    if (!f.strokes?.some((s) => s.op === "add")) {
      f.strokes = [
        {
          x: 0,
          y: 0,
          radius: Math.max(100, Math.min(baseR * 0.5, 1500)),
          weight: 0.9,
          op: "add",
        },
      ];
    }
  }
}

const statsCache = new WeakMap<
  Field,
  { bodies: readonly Body[]; stats: ReturnType<typeof estimateFieldStats> }
>();
function cachedFieldStats(field: Field, bodies: readonly Body[]) {
  const hit = statsCache.get(field);
  if (hit && hit.bodies === bodies) return hit.stats;
  const stats = estimateFieldStats(field, bodies);
  statsCache.set(field, { bodies, stats });
  return stats;
}

/** For a field or a zone. `point`: the corner/path vertex that is chosen. */
export function areaGroups(
  d: Doc,
  list: "fields" | "zones",
  area: Field | Zone,
  edit: Edit | undefined,
  point?: number,
  brush?: FieldBrushConfig,
): PropertyGroup[] {
  const disabled = !edit,
    field = list === "fields" ? (area as Field) : undefined,
    procedural = Boolean(field && isProceduralField(field)),
    change = (run: (a: Field & Zone) => void) =>
      edit?.((m) => {
        const a = m[list]!.find((a) => a.id === area.id) as Field & Zone;
        if (field && !isProceduralField(a)) keepCount(a, () => run(a));
        else run(a);
      }),
    straight = (run: (f: Field) => void) =>
      edit?.((m) => run(m.fields.find((f) => f.id === area.id)!)),
    size = (key: "width" | "length" | "depth", label: string) => ({
      ...{ id: key, label, kind: "number" as const, unit: "km", disabled },
      ...{ value: km(area[key]), min: 0.001, max: 100_000, step: 1 },
      onChange: (n: number) => change((a) => void (a[key] = n * 1000)),
    }),
    drawn = area.shape === "polygon" || area.shape === "belt",
    bounds = drawn && fieldBounds(area as Field, d.bodies),
    corner = drawn && point !== undefined ? area.vertices[point] : undefined,
    origin = field ? fieldOrigin(field, d.bodies) : area,
    inner = [...d.fields, ...(d.zones ?? [])].filter(
      (z) => z.id !== area.id && z.parentId !== area.id,
    );

  const validationError =
    field && procedural ? fieldValidationError(field, d) : undefined;
  const stats =
    field && procedural ? cachedFieldStats(field, d.bodies) : undefined;

  const proceduralShapeFields = (f: Field): Fields => {
    const out: PropertyGroup["fields"][number][] = [];
    if (f.shape === "ring") {
      const innerR = f.innerRadius ?? 0;
      const outerR = f.outerRadius ?? Math.max(f.width, f.length) / 2;
      const startDeg = Number(
        (((((f.arcStartRad ?? 0) * 180) / Math.PI) % 360) + 360) % 360,
      );
      const sweepDeg = Math.round(((f.arcSweepRad ?? TWO_PI) * 180) / Math.PI);
      out.push(
        {
          id: "anchor",
          label: "Orbit body",
          kind: "choice",
          disabled,
          value: f.anchorBodyId ?? "",
          options: [
            { value: "", label: "Free in space" },
            ...d.bodies.map((b) => ({ value: b.id, label: b.name })),
          ],
          onChange: (bodyId: string) =>
            straight((cur) => {
              if (bodyId) {
                cur.anchorBodyId = bodyId;
                cur.x = 0;
                cur.y = 0;
              } else {
                const o = fieldOrigin(cur, d.bodies);
                delete cur.anchorBodyId;
                cur.x = o.x;
                cur.y = o.y;
              }
            }),
        },
        {
          id: "innerRadius",
          label: "Inner radius",
          kind: "number",
          unit: "km",
          disabled,
          value: km(innerR),
          min: 0,
          max: km(d.radius),
          step: 0.5,
          onChange: (n: number) =>
            straight((cur) => {
              const nextInner = Math.max(0, n * 1000);
              cur.innerRadius = nextInner;
              cur.outerRadius = Math.max(
                nextInner + 10,
                cur.outerRadius ?? outerR,
              );
            }),
        },
        {
          id: "outerRadius",
          label: "Outer radius",
          kind: "number",
          unit: "km",
          disabled,
          value: km(outerR),
          min: 0.01,
          max: km(d.radius),
          step: 0.5,
          onChange: (n: number) =>
            straight((cur) => {
              const nextOuter = Math.max(10, n * 1000);
              cur.outerRadius = nextOuter;
              if ((cur.innerRadius ?? 0) > nextOuter - 10)
                cur.innerRadius = Math.max(0, nextOuter - 10);
            }),
        },
        {
          id: "arcStart",
          label: "Arc start",
          kind: "slider",
          disabled,
          value: Math.round(startDeg),
          min: 0,
          max: 360,
          step: 5,
          unit: "°",
          onChange: (n: number) =>
            straight((cur) => void (cur.arcStartRad = (n * Math.PI) / 180)),
        },
        {
          id: "arcSweep",
          label: "Arc sweep",
          kind: "slider",
          disabled,
          value: Math.max(10, Math.min(360, sweepDeg)),
          min: 10,
          max: 360,
          step: 5,
          unit: "°",
          format: (v: number) => (v >= 360 ? "Full ring" : `${Math.round(v)}°`),
          onChange: (n: number) =>
            straight(
              (cur) =>
                void (cur.arcSweepRad =
                  n >= 360 ? TWO_PI : Math.max(0.05, (n * Math.PI) / 180)),
            ),
        },
      );
    } else if (f.shape === "disc") {
      out.push({
        id: "outerRadius",
        label: "Radius",
        kind: "number",
        unit: "km",
        disabled,
        value: km(f.outerRadius ?? Math.max(f.width, f.length) / 2),
        min: 0.01,
        max: km(d.radius),
        step: 0.5,
        onChange: (n: number) =>
          straight((cur) => void (cur.outerRadius = Math.max(10, n * 1000))),
      });
    } else if (f.shape === "ellipse") {
      const rotDeg = Math.round(
        (((((f.rotationRad ?? 0) * 180) / Math.PI) % 360) + 360) % 360,
      );
      out.push(size("width", "Width"), size("length", "Length"), {
        id: "rotation",
        label: "Angle",
        kind: "slider",
        disabled,
        value: rotDeg,
        min: 0,
        max: 360,
        step: 5,
        unit: "°",
        onChange: (n: number) =>
          straight((cur) => void (cur.rotationRad = (n * Math.PI) / 180)),
      });
    } else if (f.shape === "belt") {
      out.push(
        {
          id: "beltWidth",
          label: "Belt width",
          kind: "number",
          unit: "km",
          disabled,
          value: km(f.beltWidth ?? f.width),
          min: 0.01,
          max: 10_000,
          step: 0.25,
          onChange: (n: number) =>
            straight((cur) => void (cur.beltWidth = Math.max(10, n * 1000))),
        },
        {
          id: "beltPoints",
          label: "Path points",
          kind: "fact",
          value: `${f.vertices.length} of ${FIELD_LIMITS.maxBeltVertices}`,
        },
      );
    } else if (f.shape === "blob") {
      if (brush) {
        out.push(
          {
            id: "brushActive",
            label: "Paint on map",
            kind: "toggle",
            disabled,
            value: brush.active,
            onChange: (on: boolean) => brush.setActive(on),
          },
          {
            id: "brushOp",
            label: "Brush mode",
            kind: "choice",
            disabled,
            value: brush.op,
            options: BRUSH_OPTIONS,
            onChange: (op: string) => brush.setOp(op as FieldBrushOp),
          },
          {
            id: "brushRadius",
            label: "Brush radius",
            kind: "slider",
            disabled,
            value: km(brush.radiusM),
            min: 0.05,
            max: Math.min(20, Math.max(2, km(d.radius * 0.25))),
            step: 0.05,
            unit: "km",
            onChange: (n: number) => brush.setRadiusM(Math.max(5, n * 1000)),
          },
          {
            id: "brushWeight",
            label: brush.op === "density" ? "Density factor" : "Brush strength",
            kind: "slider",
            disabled,
            value: brush.weight,
            min: brush.op === "density" ? 0.1 : 0.1,
            max: brush.op === "density" ? 2 : 1,
            step: 0.1,
            format: (v: number) =>
              brush.op === "density"
                ? `${v.toFixed(1)}×`
                : `${Math.round(v * 100)}%`,
            onChange: (n: number) => brush.setWeight(n),
          },
        );
      }
      out.push({
        id: "strokes",
        label: "Brush strokes",
        kind: "fact",
        value: `${f.strokes?.length ?? 0} of ${FIELD_LIMITS.maxStrokes}`,
      });
    }
    out.push(size("depth", "Thickness"));
    return out;
  };

  return [
    ...(corner
      ? [
          {
            id: "point",
            title: `Point ${point! + 1} of ${area.vertices.length}`,
            fields: [
              ...(["x", "y"] as const).map((key) => ({
                ...{ id: key, label: key.toUpperCase(), unit: "km", disabled },
                ...{ kind: "number" as const, step: 1 },
                value: km(origin[key] + corner[key]),
                onChange: (n: number) =>
                  change((a) => {
                    a.vertices[point!]![key] = n * 1000 - origin[key];
                  }),
              })),
              ...(area.shape === "polygon"
                ? [
                    {
                      ...{
                        id: "round",
                        label: "Round",
                        kind: "toggle" as const,
                      },
                      ...{ value: !!(corner.in || corner.out), disabled },
                      onChange: (on: boolean) =>
                        change((a) => {
                          if (on) return roundPoint(a, point!);
                          const { x, y } = a.vertices[point!]!;
                          a.vertices[point!] = { x, y };
                        }),
                    },
                    ...(corner.in && corner.out
                      ? [
                          {
                            ...{ id: "even", label: "Bends together" },
                            ...{ kind: "toggle" as const, disabled },
                            value: (corner.mode ?? "corner") !== "corner",
                            onChange: (on: boolean) =>
                              change((a) => {
                                const v = a.vertices[point!]!;
                                v.mode = on ? "aligned" : "corner";
                                // The bend after the point gives the direction.
                                if (on && v.out) setZoneHandle(v, "out", v.out);
                              }),
                          },
                        ]
                      : []),
                  ]
                : []),
            ],
          },
        ]
      : []),
    {
      id: "area",
      title: field ? "Asteroid field" : "Zone",
      fields: [
        ...(validationError
          ? [
              {
                id: "validation",
                label: "Server check",
                kind: "fact" as const,
                value: validationError,
                tone: "danger" as const,
              },
            ]
          : []),
        {
          ...{ id: "name", label: "Name", kind: "text", max: 80, disabled },
          value: area.name,
          onChange: (name) => change((a) => void (a.name = name)),
        },
        ...(field && procedural
          ? [
              {
                id: "density",
                label: "Density",
                kind: "slider" as const,
                disabled,
                value: Number(field.density.toFixed(1)),
                min: 0,
                max: FIELD_LIMITS.maxDensityPerKm2,
                step: 1,
                unit: "/km²",
                onChange: (n: number) => straight((f) => void (f.density = n)),
              },
              {
                id: "edgeFalloff",
                label: "Soft edge",
                kind: "slider" as const,
                disabled,
                value: Math.round((field.edgeFalloff ?? 0.25) * 100),
                min: 0,
                max: 100,
                step: 5,
                unit: "%",
                onChange: (n: number) =>
                  straight((f) => void (f.edgeFalloff = n / 100)),
              },
              {
                id: "minRadius",
                label: "Smallest rock",
                kind: "slider" as const,
                disabled,
                value: metres(field.minRadius),
                min: 0.5,
                max: 60,
                step: 0.5,
                unit: "m",
                onChange: (n: number) =>
                  straight((f) => {
                    f.minRadius = n;
                    f.maxRadius = Math.max(n, f.maxRadius);
                  }),
              },
              {
                id: "maxRadius",
                label: "Largest rock",
                kind: "slider" as const,
                disabled,
                value: metres(field.maxRadius),
                min: 1,
                max: 100,
                step: 0.5,
                unit: "m",
                onChange: (n: number) =>
                  straight((f) => {
                    f.maxRadius = n;
                    f.minRadius = Math.min(n, f.minRadius);
                  }),
              },
              {
                id: "sizeDistribution",
                label: "Size mix",
                kind: "choice" as const,
                disabled,
                value: field.sizeDistribution ?? "uniform",
                options: SIZE_DIST_OPTIONS,
                onChange: (v: string) =>
                  straight(
                    (f) =>
                      void (f.sizeDistribution = v as FieldSizeDistribution),
                  ),
              },
              {
                id: "seed",
                label: "Pattern seed",
                kind: "number" as const,
                min: 0,
                max: 4294967295,
                disabled,
                value: field.seed,
                onChange: (n: number) =>
                  straight((f) => void (f.seed = Math.round(n))),
              },
              {
                id: "respawnDays",
                label: "Respawn cycle",
                kind: "number" as const,
                unit: "days",
                min: 0.1,
                max: FIELD_LIMITS.maxRespawnSeconds / 86_400,
                step: 0.5,
                disabled,
                value: Number(
                  (
                    (field.respawnSeconds ?? DEFAULT_FIELD_RESPAWN_SECONDS) /
                    86_400
                  ).toFixed(2),
                ),
                onChange: (days: number) =>
                  straight(
                    (f) =>
                      void (f.respawnSeconds = Math.max(
                        FIELD_LIMITS.minRespawnSeconds,
                        Math.min(
                          FIELD_LIMITS.maxRespawnSeconds,
                          Math.round(days * 86_400),
                        ),
                      )),
                  ),
              },
              {
                id: "dangerLevel",
                label: "Danger level",
                kind: "slider" as const,
                disabled,
                value: field.dangerLevel ?? 0,
                min: 0,
                max: 100,
                step: 5,
                onChange: (n: number) =>
                  straight((f) => void (f.dangerLevel = n)),
              },
              {
                id: "policeLevel",
                label: "Police level",
                kind: "slider" as const,
                disabled,
                value: field.policeLevel ?? 0,
                min: 0,
                max: 100,
                step: 5,
                onChange: (n: number) =>
                  straight((f) => void (f.policeLevel = n)),
              },
            ]
          : field
            ? [
                {
                  ...{ id: "count", label: "Asteroids", disabled },
                  ...{ kind: "number" as const, step: 10 },
                  ...{ value: fieldCount(field), min: 0 },
                  max: MAP_LIMITS.perField,
                  onChange: (n: number) =>
                    straight((f) => setCount(f, Math.round(n))),
                },
                ...(["minRadius", "maxRadius"] as const).map((key) => ({
                  ...{ id: key, kind: "number" as const, unit: "m", disabled },
                  label:
                    key === "minRadius" ? "Smallest radius" : "Largest radius",
                  ...{ value: metres(field[key]), min: 0.1, max: 1000 },
                  onChange: (n: number) =>
                    straight((f) => {
                      f[key] = n;
                      // One never passes the other.
                      if (key === "minRadius")
                        f.maxRadius = Math.max(n, f.maxRadius);
                      else f.minRadius = Math.min(n, f.minRadius);
                    }),
                })),
                {
                  ...{ id: "seed", label: "Pattern", disabled },
                  ...{ kind: "number" as const, min: 0, max: 4294967295 },
                  value: field.seed,
                  onChange: (n: number) =>
                    straight((f) => void (f.seed = Math.round(n))),
                },
              ]
            : []),
      ],
    },
    ...(field && procedural && stats
      ? [
          {
            id: "preview",
            title: "Live preview",
            fields: [
              {
                id: "est-rocks",
                label: "Estimated rocks",
                kind: "fact" as const,
                value: `~${stats.estimatedRocks.toLocaleString()}`,
              },
              {
                id: "est-area",
                label: "Footprint",
                kind: "fact" as const,
                value: `${stats.areaKm2} km²`,
              },
              ...Object.entries(stats.expectedUnitsPerCycle)
                .filter(([, units]) => units > 0)
                .map(([matId, units]) => ({
                  id: `yield-${matId}`,
                  label: MATERIAL_LABELS[matId as FieldRawMaterialId] ?? matId,
                  kind: "fact" as const,
                  value: `~${units.toLocaleString()} kg / ${Number((stats.respawnSeconds / 86_400).toFixed(1))} d`,
                })),
              ...FIELD_FIND_KINDS.filter(
                (k) => (stats.expectedFindsPerCycle[k] ?? 0) > 0,
              ).map((kind) => ({
                id: `find-est-${kind}`,
                label: FIND_LABELS[kind],
                kind: "fact" as const,
                value: `~${stats.expectedFindsPerCycle[kind].toLocaleString()} / ${Number((stats.respawnSeconds / 86_400).toFixed(1))} d`,
              })),
            ],
          },
        ]
      : []),
    ...(field && procedural
      ? [
          {
            id: "materials",
            title: "Materials (%)",
            fields: FIELD_RAW_MATERIALS.flatMap((materialId) => {
              const entry = field.materials?.find(
                (m) => m.materialId === materialId,
              );
              const chance = entry?.chancePct ?? 0;
              const rows: PropertyGroup["fields"][number][] = [
                {
                  id: `mat-${materialId}`,
                  label: MATERIAL_LABELS[materialId],
                  kind: "slider",
                  disabled,
                  value: chance,
                  min: 0,
                  max: 100,
                  step: 5,
                  unit: "%",
                  onChange: (nextPct: number) =>
                    straight((f) => {
                      const list = (f.materials ??= []);
                      const idx = list.findIndex(
                        (m) => m.materialId === materialId,
                      );
                      if (nextPct <= 0) {
                        if (idx >= 0) list.splice(idx, 1);
                      } else if (idx >= 0) {
                        list[idx]!.chancePct = nextPct;
                      } else {
                        list.push({
                          materialId,
                          chancePct: nextPct,
                          richness: { small: 8, medium: 14, large: 24 },
                        });
                      }
                    }),
                },
              ];
              if (entry && chance > 0) {
                rows.push({
                  id: `mat-${materialId}-rich`,
                  label: `${MATERIAL_LABELS[materialId]} yield`,
                  kind: "number",
                  unit: "kg",
                  disabled,
                  value: entry.richness.medium,
                  min: 1,
                  max: FIELD_LIMITS.maxRichnessUnits,
                  step: 2,
                  description: `S ${entry.richness.small} / M ${entry.richness.medium} / L ${entry.richness.large} kg`,
                  onChange: (med: number) =>
                    straight((f) => {
                      const hit = f.materials?.find(
                        (m) => m.materialId === materialId,
                      );
                      if (!hit) return;
                      const m = Math.max(
                        1,
                        Math.min(
                          FIELD_LIMITS.maxRichnessUnits,
                          Math.round(med),
                        ),
                      );
                      hit.richness = {
                        small: Math.max(1, Math.round(m * 0.55)),
                        medium: m,
                        large: Math.min(
                          FIELD_LIMITS.maxRichnessUnits,
                          Math.max(m, Math.round(m * 1.7)),
                        ),
                      };
                    }),
                });
              }
              return rows;
            }),
          },
          {
            id: "finds",
            title: "Finds (%)",
            fields: FIELD_FIND_KINDS.flatMap((kind) => {
              const entry = field.finds?.find((e) => e.kind === kind);
              const chance = entry?.chancePct ?? 0;
              const rows: PropertyGroup["fields"][number][] = [
                {
                  id: `find-${kind}`,
                  label: FIND_LABELS[kind],
                  kind: "slider",
                  disabled,
                  value: chance,
                  min: 0,
                  max: 100,
                  step: 1,
                  unit: "%",
                  onChange: (nextPct: number) =>
                    straight((f) => {
                      const list = (f.finds ??= []);
                      const idx = list.findIndex((e) => e.kind === kind);
                      if (nextPct <= 0) {
                        if (idx >= 0) list.splice(idx, 1);
                      } else if (idx >= 0) {
                        list[idx]!.chancePct = nextPct;
                      } else {
                        list.push({
                          kind,
                          chancePct: nextPct,
                          rarity: kind === "scrap" ? "common" : "uncommon",
                          minLevel: 1,
                          maxLevel: 6,
                        });
                      }
                    }),
                },
              ];
              if (entry && chance > 0) {
                rows.push(
                  {
                    id: `find-${kind}-rarity`,
                    label: `${FIND_LABELS[kind]} rarity`,
                    kind: "choice",
                    disabled,
                    value: entry.rarity,
                    options: QUALITY_OPTIONS,
                    onChange: (rarity: string) =>
                      straight((f) => {
                        const hit = f.finds?.find((e) => e.kind === kind);
                        if (hit) hit.rarity = rarity as ItemQuality;
                      }),
                  },
                  {
                    id: `find-${kind}-min`,
                    label: `${FIND_LABELS[kind]} min lvl`,
                    kind: "number",
                    disabled,
                    value: entry.minLevel ?? 1,
                    min: 1,
                    max: ITEM_LEVELS.max,
                    step: 1,
                    onChange: (n: number) =>
                      straight((f) => {
                        const hit = f.finds?.find((e) => e.kind === kind);
                        if (!hit) return;
                        const minL = Math.max(
                          1,
                          Math.min(ITEM_LEVELS.max, Math.round(n)),
                        );
                        hit.minLevel = minL;
                        hit.maxLevel = Math.max(minL, hit.maxLevel ?? minL);
                      }),
                  },
                  {
                    id: `find-${kind}-max`,
                    label: `${FIND_LABELS[kind]} max lvl`,
                    kind: "number",
                    disabled,
                    value: entry.maxLevel ?? entry.minLevel ?? 1,
                    min: 1,
                    max: ITEM_LEVELS.max,
                    step: 1,
                    onChange: (n: number) =>
                      straight((f) => {
                        const hit = f.finds?.find((e) => e.kind === kind);
                        if (!hit) return;
                        const maxL = Math.max(
                          1,
                          Math.min(ITEM_LEVELS.max, Math.round(n)),
                        );
                        hit.maxLevel = maxL;
                        hit.minLevel = Math.min(maxL, hit.minLevel ?? 1);
                      }),
                  },
                );
              }
              return rows;
            }),
          },
        ]
      : field
        ? [
            {
              id: "resources",
              title: "Chance to hold",
              fields: MAP_RESOURCES.map((resource) => ({
                ...{
                  id: resource,
                  kind: "number" as const,
                  unit: "%",
                  disabled,
                },
                label: resource[0]!.toUpperCase() + resource.slice(1),
                ...{ min: 0, max: 100, step: 5 },
                value:
                  field.resources.find((r) => r.resource === resource)
                    ?.chance ?? 0,
                onChange: (chance: number) =>
                  straight((f) => {
                    const at = f.resources.findIndex(
                      (r) => r.resource === resource,
                    );
                    if (at < 0) f.resources.push({ resource, chance });
                    else if (chance) f.resources[at] = { resource, chance };
                    else f.resources.splice(at, 1);
                  }),
              })),
            },
          ]
        : []),
    {
      id: "shape",
      title: "Shape",
      fields: [
        {
          ...{ id: "shape", label: "Shape", kind: "choice", disabled },
          value: area.shape,
          options: field ? FIELD_SHAPE_OPTIONS : LEGACY_SHAPES,
          onChange: (shape: string) =>
            field
              ? straight((f) => {
                  if (isProceduralFieldShape(shape)) {
                    prepareProceduralShape(f, shape);
                  } else {
                    delete f.procedural;
                    delete f.materials;
                    delete f.finds;
                    delete f.strokes;
                    delete f.anchorBodyId;
                    f.shape = shape as Zone["shape"];
                    if (f.shape === "polygon" && f.vertices.length < 3)
                      f.vertices = corners(f.width, f.length);
                    setCount(f, Math.min(MAP_LIMITS.perField, 250));
                  }
                })
              : change((a) => {
                  a.shape = shape as Zone["shape"];
                  if (a.shape === "polygon" && a.vertices.length < 3)
                    a.vertices = corners(a.width, a.length);
                }),
        },
        ...(field && procedural
          ? proceduralShapeFields(field)
          : [
              ...(bounds
                ? [
                    {
                      ...{ id: "size", label: "Size", kind: "fact" as const },
                      value: `${km(bounds.maxX - bounds.minX)} × ${km(bounds.maxY - bounds.minY)} km`,
                    },
                  ]
                : [size("width", "Width"), size("length", "Length")]),
              size("depth", "Depth"),
            ]),
        {
          ...{
            id: "feather",
            label: "Soft edge",
            kind: "number" as const,
            disabled,
          },
          ...{ value: km(area.feather ?? 0), min: 0, unit: "km" },
          onChange: (n: number) =>
            change((a) => {
              if (n) a.feather = n * 1000;
              else delete a.feather;
            }),
        },
      ],
    },
    {
      id: "place",
      title: "Where it is",
      fields: placeFields(area, disabled, (to) =>
        change((a) => void Object.assign(a, to)),
      ),
    },
    {
      id: "more",
      title: "On the map and in the sky",
      fields: [
        {
          ...{ id: "color", label: "Colour", kind: "choice", disabled },
          value: area.color ?? "",
          options: colorOptions(area.color),
          onChange: (color: string) =>
            change((a) => {
              if (color) a.color = color;
            }),
        },
        {
          ...{ id: "sky", label: "Sky inside", kind: "choice", disabled },
          value: area.backgroundId ?? "",
          options: [{ value: "", label: "As around it" }, ...SKIES],
          onChange: (id: string) =>
            change((a) => {
              if (id) a.backgroundId = id;
              else delete a.backgroundId;
            }),
        },
        // Only what changes the sky or the light can be in each other's way.
        ...(area.backgroundId || area.ambience
          ? [
              {
                ...{ id: "priority", label: "Rank where two overlap" },
                ...{ kind: "number" as const, disabled, min: -100, max: 100 },
                value: area.priority ?? 0,
                onChange: (n: number) =>
                  change((a) => {
                    const rank = Math.round(n);
                    if (rank) a.priority = rank;
                    else delete a.priority;
                  }),
              },
            ]
          : []),
        {
          ...{ id: "parent", label: "Belongs to", kind: "choice", disabled },
          value: area.parentId ?? "",
          options: [
            { value: "", label: d.name },
            ...inner.map((z) => ({ value: z.id, label: z.name })),
          ],
          onChange: (id: string) =>
            change((a) => {
              if (id) a.parentId = id;
              else delete a.parentId;
            }),
        },
        {
          ...{ id: "priority", label: "Goes before", kind: "number", disabled },
          ...{ value: area.priority ?? 0, min: -100, max: 100 },
          description: "Where two overlap, the higher number counts",
          onChange: (n: number) =>
            change((a) => void (a.priority = Math.round(n))),
        },
      ],
    },
  ];
}

const GATE_LOOK_OPTIONS = [
  ...Object.entries(GATE_LOOKS).map(([id, look]) => ({
    value: id,
    label: look.label,
  })),
];
const deg = (rad: number) =>
  Number((((rad * 180) / Math.PI + 360) % 360).toFixed(1));
const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** Which way a ship with this heading flies: 0 is north, and it grows to the west. */
const compass = (heading: number) =>
  ["north", "north-west", "west", "south-west"]
    .concat(["south", "south-east", "east", "north-east"])
    .at(Math.round((heading / Math.PI) * 4) % 8)!;

type GateSystem = {
  id: string;
  name: string;
  gates?: readonly { id: string; name: string }[];
};
/** Connects a gate of this map, or lets it go. The server does the same with gates of other systems. */
export function leadGate(
  m: Doc,
  id: string,
  to: string,
  other?: { systemId: string },
) {
  const gates = m.gates ?? [],
    lead = (g: Gate | undefined, gateId: string, systemId: string) => {
      if (!g) return;
      delete g.destinationSystemId;
      delete g.destinationGateId;
      if (!gateId) return;
      g.destinationSystemId = systemId;
      g.destinationGateId = gateId;
    };
  for (const g of gates)
    if (
      g.id === id ||
      g.destinationGateId === id ||
      g.destinationGateId === (to || id)
    )
      lead(g, "", "");
  if (!to || !other) return;
  lead(
    gates.find((g) => g.id === id),
    to,
    other.systemId,
  );
  lead(
    gates.find((g) => g.id === to),
    id,
    m.id,
  );
}

export function gateGroups(
  d: Doc,
  gate: Gate,
  edit: Edit | undefined,
  systems: readonly GateSystem[] = [],
): PropertyGroup[] {
  const disabled = !edit,
    change = (run: (g: Gate) => void) =>
      edit?.((m) => {
        const found = m.gates?.find((g) => g.id === gate.id);
        if (found) run(found);
      }),
    here = (d.gates ?? []).filter(({ id }) => id !== gate.id),
    others = [
      ...here.map(({ id, name }) => ({ id, systemId: d.id, label: name })),
      ...systems.flatMap((s) =>
        s.id === d.id
          ? []
          : (s.gates ?? []).map(({ id, name }) => ({
              ...{ id, systemId: s.id, label: `${name} (${s.name})` },
            })),
      ),
    ],
    leads = gate.destinationGateId ?? "",
    // Only what everybody can see on this map; the server also knows ships and stations.
    [problem] = gatePlaceProblems(gate, { worlds: d.bodies, gates: here }),
    [near, need] = problem?.split(". ") ?? [];
  return [
    {
      id: "gate",
      title: "Jump gate",
      fields: [
        {
          ...{ id: "name", label: "Name", kind: "text", max: 80, disabled },
          value: gate.name,
          onChange: (name: string) => change((g) => void (g.name = name)),
        },
        {
          ...{ id: "look", label: "Look", kind: "choice", disabled },
          value: gate.look ?? "",
          options: GATE_LOOK_OPTIONS,
          onChange: (look: string) =>
            change((g) => {
              if (look) g.look = look;
              else delete g.look;
            }),
        },
      ],
    },
    {
      id: "place",
      title: "Where it stands",
      fields: [
        ...(["x", "y"] as const).map((key) => ({
          ...{
            id: key,
            label: key.toUpperCase(),
            kind: "number" as const,
            disabled,
          },
          ...{ value: km(gate[key]), unit: "km", step: 1 },
          onChange: (n: number) => change((g) => void (g[key] = n * 1000)),
        })),
        {
          ...{
            id: "heading",
            label: "Facing",
            kind: "number",
            unit: "°",
            disabled,
          },
          ...{ value: deg(gate.heading), min: 0, max: 360, step: 5 },
          onChange: (n: number) => change((g) => void (g.heading = rad(n))),
        },
        {
          ...{ id: "front", label: "Ships go in", kind: "fact" },
          value: `Flying ${compass(gate.heading)}`,
        },
        {
          ...{ id: "out", label: "Ships come out", kind: "fact" },
          value: `Flying ${compass(gate.heading + Math.PI)}`,
        },
        {
          ...{ id: "room", label: "Room round it", kind: "fact" },
          value: need ?? near ?? "Enough",
          description: need && near,
        },
      ],
    },
    {
      id: "destination",
      title: "Where it leads",
      fields: [
        {
          ...{ id: "leads", label: "Other gate", kind: "choice", disabled },
          value: leads,
          options: [
            { value: "", label: "Nowhere" },
            ...others.map(({ id, label }) => ({ value: id, label })),
            ...(leads && !others.some(({ id }) => id === leads)
              ? [{ value: leads, label: "A gate that is not there" }]
              : []),
          ],
          onChange: (to: string) =>
            edit?.((m) =>
              leadGate(
                m,
                gate.id,
                to,
                others.find(({ id }) => id === to),
              ),
            ),
        },
        {
          ...{ id: "both-ways", label: "The way back", kind: "fact" },
          value: leads
            ? "The other gate leads here"
            : "Nobody leaves or arrives",
        },
      ],
    },
  ];
}

export function depotGroups(
  _d: Doc,
  depot: Depot,
  edit: Edit | undefined,
): PropertyGroup[] {
  const disabled = !edit,
    change = (run: (dp: Depot) => void) =>
      edit?.((m) => {
        const found = m.depots?.find((dp) => dp.id === depot.id);
        if (found) run(found);
      });
  return [
    {
      id: "depot",
      title: "Service depot",
      fields: [
        {
          ...{ id: "name", label: "Name", kind: "text", max: 80, disabled },
          value: depot.name,
          onChange: (name: string) => change((dp) => void (dp.name = name)),
        },
        {
          ...{
            id: "radius",
            label: "Reach",
            kind: "number",
            unit: "m",
            disabled,
          },
          ...{ value: metres(depot.radiusM), min: 10, max: 100_000, step: 10 },
          onChange: (n: number) => change((dp) => void (dp.radiusM = n)),
        },
      ],
    },
    {
      id: "place",
      title: "Where it is",
      fields: (["x", "y"] as const).map((key) => ({
        ...{
          id: key,
          label: key.toUpperCase(),
          kind: "number" as const,
          disabled,
        },
        ...{ value: km(depot[key]), unit: "km", step: 1 },
        onChange: (n: number) => change((dp) => void (dp[key] = n * 1000)),
      })),
    },
  ];
}
