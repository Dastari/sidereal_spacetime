/**
 * What can be typed about a thing on the map of a star system (#876). Every field changes a copy of
 * the map; the room makes a step out of the difference. Far is in km, sizes of worlds in m.
 */
import type { PropertyGroup } from "@sidereal/canvas-ui/kit";
import { CELESTIAL_ASSETS } from "@sidereal/content/celestial-assets";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import {
  MAP_BACKGROUNDS,
  MAP_RESOURCES,
  moveMapBody,
  type MapPoint,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import type { ZoneAnchor } from "@sidereal/content/zones";
import {
  fieldBounds,
  fieldCount,
  fieldVolume,
  MAP_LIMITS,
} from "@sidereal/sim/system-map";
import type { SystemItem } from "@sidereal/sim/system-draft";
import { compileZonePath } from "@sidereal/sim/zone-path";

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

/** The outline of a field or zone in the world. A half-drawn one still shows. */
export function outlineOf(v: Field | Zone): Place[] {
  const at = (p: Place) => ({ x: v.x + p.x, y: v.y + p.y }),
    { width: w, length: l } = v;
  if (v.shape === "ellipsoid")
    return Array.from({ length: 64 }, (_, i) => {
      const a = (i / 64) * Math.PI * 2;
      return at({ x: (Math.cos(a) * w) / 2, y: (Math.sin(a) * l) / 2 });
    });
  if (v.shape === "box") return corners(w, l).map(at);
  try {
    return compileZonePath(v.vertices).map(at);
  } catch {
    return v.vertices.map(at);
  }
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
          value: `${d.fields.reduce((n, f) => n + fieldCount(f), 0)} of ${MAP_LIMITS.asteroids}`,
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
              if ("seed" in look) b.seed = look.seed;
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
          ? []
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

const SHAPES = [
  { value: "ellipsoid", label: "Round" },
  { value: "box", label: "Rectangle" },
  { value: "polygon", label: "Drawn outline" },
];
/** For a field or a zone. `point`: the corner of the outline that is chosen. */
export function areaGroups(
  d: Doc,
  list: "fields" | "zones",
  area: Field | Zone,
  edit: Edit | undefined,
  point?: number,
): PropertyGroup[] {
  const disabled = !edit,
    field = list === "fields" ? (area as Field) : undefined,
    change = (run: (a: Field & Zone) => void) =>
      edit?.((m) => {
        const a = m[list]!.find((a) => a.id === area.id) as Field & Zone;
        if (field) keepCount(a, () => run(a));
        else run(a);
      }),
    straight = (run: (f: Field) => void) =>
      edit?.((m) => run(m.fields.find((f) => f.id === area.id)!)),
    size = (key: "width" | "length" | "depth", label: string) => ({
      ...{ id: key, label, kind: "number" as const, unit: "km", disabled },
      ...{ value: km(area[key]), min: 0.001, max: 100_000, step: 1 },
      onChange: (n: number) => change((a) => void (a[key] = n * 1000)),
    }),
    drawn = area.shape === "polygon",
    bounds = drawn && fieldBounds(area as Field),
    corner = drawn && point !== undefined ? area.vertices[point] : undefined,
    inner = [...d.fields, ...(d.zones ?? [])].filter(
      (z) => z.id !== area.id && z.parentId !== area.id,
    );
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
                value: km(area[key] + corner[key]),
                onChange: (n: number) =>
                  change((a) => {
                    a.vertices[point!]![key] = n * 1000 - area[key];
                  }),
              })),
              {
                ...{ id: "round", label: "Round", kind: "toggle" as const },
                ...{ value: !!(corner.in || corner.out), disabled },
                onChange: (on: boolean) =>
                  change((a) => {
                    if (on) return roundPoint(a, point!);
                    const { x, y } = a.vertices[point!]!;
                    a.vertices[point!] = { x, y };
                  }),
              },
            ],
          },
        ]
      : []),
    {
      id: "area",
      title: field ? "Asteroid field" : "Zone",
      fields: [
        {
          ...{ id: "name", label: "Name", kind: "text", max: 80, disabled },
          value: area.name,
          onChange: (name) => change((a) => void (a.name = name)),
        },
        ...(field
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
    ...(field
      ? [
          {
            id: "resources",
            title: "Chance to hold",
            fields: MAP_RESOURCES.map((resource) => ({
              ...{ id: resource, kind: "number" as const, unit: "%", disabled },
              label: resource[0]!.toUpperCase() + resource.slice(1),
              ...{ min: 0, max: 100, step: 5 },
              value:
                field.resources.find((r) => r.resource === resource)?.chance ??
                0,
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
          ...{ value: area.shape, options: SHAPES },
          onChange: (shape: string) =>
            change((a) => {
              a.shape = shape as Zone["shape"];
              if (a.shape === "polygon" && a.vertices.length < 3)
                a.vertices = corners(a.width, a.length);
            }),
        },
        ...(bounds
          ? [
              {
                ...{ id: "size", label: "Size", kind: "fact" as const },
                value: `${km(bounds.maxX - bounds.minX)} × ${km(bounds.maxY - bounds.minY)} km`,
              },
            ]
          : [size("width", "Width"), size("length", "Length")]),
        size("depth", "Depth"),
        {
          ...{ id: "feather", label: "Soft edge", kind: "number", disabled },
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
  { value: "", label: "No look" },
  ...Object.entries(GATE_LOOKS).map(([id, look]) => ({
    value: id,
    label: look.plan.name,
  })),
];
const deg = (rad: number) =>
  Number((((rad * 180) / Math.PI + 360) % 360).toFixed(1));
const rad = (degrees: number) => (degrees * Math.PI) / 180;

export function gateGroups(
  d: Doc,
  gate: Gate,
  edit: Edit | undefined,
  systems: readonly { id: string; name: string }[] = [],
): PropertyGroup[] {
  const disabled = !edit,
    change = (run: (g: Gate) => void) =>
      edit?.((m) => {
        const found = m.gates?.find((g) => g.id === gate.id);
        if (found) run(found);
      }),
    destOptions = [
      { value: "", label: "Not linked" },
      ...systems
        .filter((s) => s.id !== d.id)
        .map((s) => ({ value: s.id, label: s.name })),
      ...(gate.destinationSystemId &&
      !systems.some((s) => s.id === gate.destinationSystemId)
        ? [{ value: gate.destinationSystemId, label: gate.destinationSystemId }]
        : []),
    ];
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
      ],
    },
    {
      id: "destination",
      title: "Where it leads",
      fields: [
        {
          ...{
            id: "dest-system",
            label: "Destination system",
            kind: "choice",
            disabled,
          },
          value: gate.destinationSystemId ?? "",
          options: destOptions,
          onChange: (id: string) =>
            change((g) => {
              if (id) g.destinationSystemId = id;
              else delete g.destinationSystemId;
            }),
        },
        {
          ...{
            id: "dest-gate",
            label: "Destination gate ID",
            kind: "text",
            max: 100,
            disabled,
          },
          value: gate.destinationGateId ?? "",
          onChange: (id: string) =>
            change((g) => {
              if (id.trim()) g.destinationGateId = id.trim();
              else delete g.destinationGateId;
            }),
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
