import {
  effectiveWayfarerObjects,
  type FurnishingOverrides,
} from "@sidereal/content/wayfarer-furnishings";
/**
 * Planar beam hit test against a prefab ship's compiled structure (authority for handheld lasers).
 *
 * The beam travels horizontally at chest height (`BEAM_HEIGHT_M` above the deck floor top) in the
 * ship-local game frame (x starboard, y fore, metres; aim angle 0 = +y, `atan2(dx, dy)`), and
 * stops at the first of:
 * - interior walls (full and glazed partitions; half walls and open doorways let it pass);
 * - the pressure hull: the deck's exterior walls (inner shell face), sealed exterior hatches and
 *   every volume outline as a backstop;
 * - bow tiles whose sloped roof or keel profile has come down (or up) to the beam height;
 * - interior modules and furniture taller than the beam.
 * Other ships are tested against their volume outlines after transforming the ray into their
 * frame. Pure and deterministic; the client uses the same model to clip its predicted beam.
 */
import {
  G,
  insideOutline,
  insidePolygon,
  placedTilePolygon,
  type Pt,
} from "@sidereal/content/construction-grammar";
import { bowHeights } from "@sidereal/content/bow-profiles";
import {
  deriveInterior,
  prefabOrigin,
  volumeGeometry,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  SHIP_WINDOW_SILL_M,
  WINDOW_SILL_M,
  WINDOW_TOP_M,
} from "./surface-damage";
import { shipGlassLookup, type BreakableGlass } from "./breakable-glass";
import { leftByDoor, prefabShipObjects } from "./prefab-deck-objects";

/** Beam height above the deck floor top (the handheld muzzle at a raised aim). */
export const BEAM_HEIGHT_M = 1.3;
/** Visible inner face of the deck-view exterior shell, inward from the hull outline. */
export const SHELL_INSET_M = 0.25;
const PARTITION_HALF_M = 0.0625;
const TEXEL = 1 / 16;
/** Heights in a beam model count from the bottom of the deck, this far below its floor. */
export const FLOOR_TOP_M = G.deck.floorTopTexels * TEXEL;

/**
 * Convert floor-relative object heights (`[lowM, topM]` above the walkable floor) into the
 * deck-bottom `z` band used by `castPrefabBeam` and `createHitSurface`. Floor-standing objects
 * (`lowM <= 0`) extend to `0` so low grazing rays cannot slip beneath them.
 */
export function beamHeightBand(topM: number, lowM = 0): [number, number] {
  return [lowM > 0 ? FLOOR_TOP_M + lowM : 0, FLOOR_TOP_M + topM];
}

export type BeamHitKind =
  "wall" | "glass" | "hull" | "hatch" | "object" | "ship" | "none";

type P2 = [number, number];
export interface BeamSegment {
  id: string;
  kind: BeamHitKind;
  a: P2;
  b: P2;
  /** Surface half-thickness: the hit point is pulled back to the visible face. */
  halfM: number;
  /** Broken windows still stop low shots on their sill. */
  brokenWindow?: boolean;
  sillM?: number;
  /** Upper edge of the glass band when different from `WINDOW_TOP_M` (e.g. glass door leaves). */
  topM?: number;
  /** Target id reported when hitting the solid sill/header frame outside `[sillM, topM]`. */
  frameId?: string;
}
/** A breakable glass pane tested directly by shots (rails, stairs, lifts, dividers, cases, screens). */
export interface BeamGlass {
  readonly id: string;
  readonly a: readonly [number, number];
  readonly b: readonly [number, number];
  readonly low: number;
  readonly high: number;
  readonly riseM?: number;
  readonly leanDeg?: number;
  /** True for screens and one-sided display cases whose back is opaque housing or wall. */
  readonly oneSided?: boolean;
}
export interface BeamGlassGroup {
  readonly bounds: readonly [number, number, number, number];
  readonly panes: readonly BeamGlass[];
}
/** Asked only for glass that a ray has met. */
export type BrokenGlass = Pick<ReadonlySet<string>, "has">;
export interface CastBeamOptions {
  /** Shattered pane ids (`hits >= 3`) that shots now pass through. */
  brokenGlass?: BrokenGlass;
  /** Skip `glassGroups` and `surfacePanes` (used for camera/guard sight lines through rails/glass). */
  ignoreGlass?: boolean;
}
/** Something that stops a beam between two heights. */
export interface BeamObject {
  id: string;
  polygon: P2[];
  /** From the bottom of the deck, `FLOOR_TOP_M` below the floor. */
  z: [number, number];
  /** Rise per metre from polygon[0] along each axis for a sloping prism. */
  incline?: P2;
  /** What it is, for the sound and the marks of a hit, where the model does not know its id. */
  design?: string;
}
export interface PrefabBeamModel {
  prefabId: string;
  segments: BeamSegment[];
  interiorDoors?: BeamSegment[];
  /** Hull outlines only (what another ship's beam can hit from outside). */
  hull: BeamSegment[];
  /** Bow tiles in ship-local metres, with plan-space profile sampling. */
  bow: { id: string; polygon: P2[]; heights(p: P2): [number, number] }[];
  /** Ship-local footprint and height band (plan metres) of objects that can stop a beam. */
  objects: BeamObject[];
  /** Detailed structures such as stair flights, culled as a unit before testing their parts. */
  groups?: {
    bounds: [number, number, number, number];
    objects: BeamObject[];
  }[];
  /** Spatially grouped freestanding breakable glass panes (rails, stairs, lifts, dividers, screens). */
  glassGroups?: readonly BeamGlassGroup[];
  /** O(1) lookup from a hit wall/hull/object id to glass panes mounted on or recessed in its front face. */
  surfacePanes?: Pick<ReadonlyMap<string, readonly BeamGlass[]>, "get">;
  /** Default shattered pane ids when not overridden per cast. */
  brokenGlass?: BrokenGlass;
  bounds: [number, number, number, number];
}
export interface BeamHit {
  kind: BeamHitKind;
  /** Object id, segment id, bow tile id or other ship id; "" for none. */
  targetId: string;
  normal?: [number, number, number];
  distanceM: number;
  /** Ship-local end point (metres) in the shooter's frame. */
  point: P2;
}

const cache = new WeakMap<ShipPrefabDocumentV1, PrefabBeamModel>();

export function prefabBeamModel(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  furnishings?: FurnishingOverrides,
): PrefabBeamModel {
  const hit = furnishings ? undefined : cache.get(doc);
  if (hit) return hit;
  const [ox, oy] = prefabOrigin(doc);
  const toShip = (p: Pt | readonly number[]): P2 => [
    -(p[1] - oy) + 0,
    p[0] - ox + 0,
  ];
  const interior = deriveInterior(doc, 0, catalog);
  const geoms = doc.volumes.map(volumeGeometry);
  const deck = geoms.find((g) => g.volume.id === interior.volume) ?? null;
  const segments: BeamSegment[] = [];
  const hull: BeamSegment[] = [];
  const inward = (a: Pt, b: Pt): Pt => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n: Pt = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
    const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return deck?.outline &&
      insideOutline(deck.outline, mid[0] + n[0] * 0.05, mid[1] + n[1] * 0.05)
      ? n
      : [-n[0], -n[1]];
  };
  const inset = (a: Pt, b: Pt): [Pt, Pt] => {
    const n = inward(a, b);
    return [
      [a[0] + n[0] * SHELL_INSET_M, a[1] + n[1] * SHELL_INSET_M],
      [b[0] + n[0] * SHELL_INSET_M, b[1] + n[1] * SHELL_INSET_M],
    ];
  };
  interior.exteriorWalls.forEach((w, i) => {
    const [a, b] = inset(w.a, w.b);
    segments.push({
      id: `hull-wall-${i}`,
      kind: w.type === "canopy" ? "glass" : "hull",
      a: toShip(a),
      b: toShip(b),
      halfM: 0,
    });
  });
  interior.exteriorSlopes.forEach((w, i) => {
    const [a, b] = inset(w.a, w.b);
    segments.push({
      id: `hull-slope-${i}`,
      kind: w.glass ? "glass" : "hull",
      a: toShip(a),
      b: toShip(b),
      halfM: 0,
    });
  });
  interior.partitions.forEach((w, i) => {
    if (w.type === "wall.half" || w.type === "open") return;
    segments.push({
      id: `wall-${i}`,
      kind: w.type === "wall.glazed" || w.type === "window" ? "glass" : "wall",
      a: toShip(w.a),
      b: toShip(w.b),
      halfM: PARTITION_HALF_M,
      ...(w.type === "wall.glazed" || w.type === "window"
        ? { sillM: SHIP_WINDOW_SILL_M }
        : {}),
    });
  });
  const interiorDoors: BeamSegment[] = [];
  interior.doors.forEach((d) => {
    if (!d.exterior) {
      if (d.type !== "door.forcefield")
        interiorDoors.push({
          id: d.id,
          kind: "wall",
          a: toShip(d.a),
          b: toShip(d.b),
          halfM: 0.035,
        });
      return;
    }
    const [a, b] = inset(d.a, d.b);
    segments.push({
      id: `hatch-${d.id}`,
      kind: "hatch",
      a: toShip(a),
      b: toShip(b),
      halfM: 0,
    });
  });
  for (const g of geoms) {
    if (!g.outline) continue;
    for (const loop of [g.outline.outer, ...g.outline.holes])
      loop.forEach((p, i) => {
        const q = loop[(i + 1) % loop.length];
        const s: BeamSegment = {
          id: `outline-${g.volume.id}-${i}`,
          kind: "hull",
          a: toShip(p),
          b: toShip(q),
          halfM: 0,
        };
        segments.push(s);
        hull.push({ ...s, kind: "ship" });
      });
  }
  const bow = doc.volumes.flatMap((v) =>
    v.tiles
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => t.bow)
      .map(({ t, i }) => ({
        id: `bow-${v.id}-${i}`,
        polygon: placedTilePolygon(t).map(toShip),
        heights: (p: P2): [number, number] => {
          const plan: Pt = [p[1] + ox, -p[0] + oy];
          const [lo, hi] = bowHeights(t, v.height, plan);
          return [lo * TEXEL, hi * TEXEL];
        },
      })),
  );
  const effective = new Map(
    effectiveWayfarerObjects(furnishings).map((o) => [o.object, o]),
  );
  const objects = prefabShipObjects(doc, catalog, furnishings)
    .filter((o) => o.kind !== "door" && o.view !== "flight")
    .filter((o) => o.attach === "interior" || o.attach === "socket")
    .flatMap((o) => {
      const rect = ([x0, y0, x1, y1]: readonly number[]) => [
          toShip([x0!, y1!]),
          toShip([x0!, y0!]),
          toShip([x1!, y0!]),
          toShip([x1!, y1!]),
        ],
        // A wall that a door opening cut stops a shot only where it still stands.
        left = leftByDoor(doc, o.sourceId),
        whole = effective.get(o.sourceId);
      return (
        left?.map(rect) ?? [
          whole
            ? whole.footprint.map(toShip)
            : rect([o.min[0], o.min[1], o.max[0], o.max[1]]),
        ]
      ).map((polygon) => ({
        id: o.id,
        polygon,
        z: [o.min[2], o.max[2]] as [number, number],
      }));
    });
  const shipGlass = shipGlassLookup(doc, catalog);
  const screenPanes: BeamGlass[] = [];
  const surfacePanes = new Map<string, BeamGlass[]>();
  const addSurface = (key: string, pane: BeamGlass) => {
    const list = surfacePanes.get(key);
    if (list) list.push(pane);
    else surfacePanes.set(key, [pane]);
  };
  let gx0 = Infinity,
    gy0 = Infinity,
    gx1 = -Infinity,
    gy1 = -Infinity;
  for (const p of shipGlass.all) {
    if (p.use === "window") continue;
    const bg: BeamGlass = {
      id: p.id,
      a: p.a,
      b: p.b,
      low: p.low,
      high: p.high,
      ...(p.leanDeg ? { leanDeg: p.leanDeg } : {}),
      oneSided: p.use === "screen" || p.use === "case",
    };
    screenPanes.push(bg);
    const pad = p.leanDeg
      ? Math.max(
          0.25,
          (p.high - p.low) * Math.abs(Math.tan((p.leanDeg * Math.PI) / 180)),
        )
      : 0;
    gx0 = Math.min(gx0, p.a[0] - pad, p.b[0] - pad);
    gy0 = Math.min(gy0, p.a[1] - pad, p.b[1] - pad);
    gx1 = Math.max(gx1, p.a[0] + pad, p.b[0] + pad);
    gy1 = Math.max(gy1, p.a[1] + pad, p.b[1] + pad);
    // Also map to any ship wall/hull segment or furniture object directly behind this pane.
    const mx = (p.a[0] + p.b[0]) / 2,
      my = (p.a[1] + p.b[1]) / 2;
    if (p.use === "screen") {
      for (const seg of segments) {
        const ex = seg.b[0] - seg.a[0],
          ey = seg.b[1] - seg.a[1],
          lenSq = ex * ex + ey * ey;
        const u =
          lenSq > 1e-12
            ? Math.max(
                0,
                Math.min(
                  1,
                  ((mx - seg.a[0]) * ex + (my - seg.a[1]) * ey) / lenSq,
                ),
              )
            : 0;
        const dx = seg.a[0] + u * ex - mx,
          dy = seg.a[1] + u * ey - my;
        if (dx * dx + dy * dy <= 0.45 * 0.45) addSurface(seg.id, bg);
      }
    }
    for (const obj of objects) {
      let ox0 = Infinity,
        oy0 = Infinity,
        ox1 = -Infinity,
        oy1 = -Infinity;
      for (const [px, py] of obj.polygon) {
        if (px < ox0) ox0 = px;
        if (py < oy0) oy0 = py;
        if (px > ox1) ox1 = px;
        if (py > oy1) oy1 = py;
      }
      if (
        mx >= ox0 - 0.25 &&
        mx <= ox1 + 0.25 &&
        my >= oy0 - 0.25 &&
        my <= oy1 + 0.25
      ) {
        addSurface(obj.id, bg);
      }
    }
  }
  const glassGroups: BeamGlassGroup[] | undefined = screenPanes.length
    ? [{ bounds: [gx0, gy0, gx1, gy1], panes: screenPanes }]
    : undefined;
  const pts = segments.flatMap((s) => [s.a, s.b]);
  const model: PrefabBeamModel = {
    prefabId: doc.id,
    segments,
    interiorDoors,
    hull,
    bow,
    objects,
    ...(glassGroups && { glassGroups }),
    ...(surfacePanes.size && { surfacePanes }),
    bounds: [
      Math.min(...pts.map((p) => p[0])),
      Math.min(...pts.map((p) => p[1])),
      Math.max(...pts.map((p) => p[0])),
      Math.max(...pts.map((p) => p[1])),
    ],
  };
  if (!furnishings) cache.set(doc, model);
  return model;
}

/**
 * The same structure with what stands on the deck now: production lines and cargo crates. They
 * come and go, so they are asked for at each use and never kept with the structure.
 */
export function withStanding(
  model: PrefabBeamModel,
  standing: () => readonly BeamObject[] | undefined,
): PrefabBeamModel {
  let last: readonly BeamObject[] | undefined,
    objects = model.objects;
  return {
    ...model,
    get objects() {
      const now = standing();
      if (now !== last) {
        last = now;
        objects = now?.length ? [...model.objects, ...now] : model.objects;
      }
      return objects;
    },
  };
}

/** Ray parameter where o + t d crosses segment ab (t > eps), or undefined. */
function raySegment(o: P2, d: P2, a: P2, b: P2): number | undefined {
  // For every wall and object a shot could meet: no lists.
  const ex = b[0] - a[0],
    ey = b[1] - a[1];
  const den = d[0] * ey - d[1] * ex;
  if (Math.abs(den) < 1e-12) return undefined;
  const wx = a[0] - o[0],
    wy = a[1] - o[1];
  const t = (wx * ey - wy * ex) / den;
  const u = (wx * d[1] - wy * d[0]) / den;
  return t > 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 ? t : undefined;
}

/** Aim angle (0 = +y, atan2(dx, dy)) -> unit direction. */
export const beamDirection = (angle: number): P2 => [
  Math.sin(angle),
  Math.cos(angle),
];

/** Build a spatially bounded BeamGlassGroup from BreakableGlass items (e.g. live machine hatch screens). */
export function beamGlassGroupOf(
  panes: readonly BreakableGlass[],
  oneSided = false,
): BeamGlassGroup | undefined {
  if (!panes.length) return undefined;
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  const list: BeamGlass[] = [];
  for (const p of panes) {
    const pad = p.leanDeg ? (p.high - p.low) * 0.5 : 0;
    x0 = Math.min(x0, p.a[0] - pad, p.b[0] - pad);
    y0 = Math.min(y0, p.a[1] - pad, p.b[1] - pad);
    x1 = Math.max(x1, p.a[0] + pad, p.b[0] + pad);
    y1 = Math.max(y1, p.a[1] + pad, p.b[1] + pad);
    list.push({
      id: p.id,
      a: p.a,
      b: p.b,
      low: p.low,
      high: p.high,
      ...(p.riseM ? { riseM: p.riseM } : {}),
      ...(p.leanDeg ? { leanDeg: p.leanDeg } : {}),
      ...(oneSided ? { oneSided: true } : {}),
    });
  }
  return { bounds: [x0, y0, x1, y1], panes: list };
}

/** Ray-vs-glass pane intersection in deck-floor coordinates (`heightM`, `slope`). */
function hitGlassPane(
  pane: BeamGlass,
  o: P2,
  d: P2,
  heightM: number,
  slope: number,
  maxT: number,
): { t: number; normal: [number, number, number] } | undefined {
  const ex = pane.b[0] - pane.a[0],
    ey = pane.b[1] - pane.a[1],
    width = Math.hypot(ex, ey);
  if (width < 1e-9) return undefined;
  const ux = ex / width,
    uy = ey / width;
  // Front normal lies to the right of a->b: (uy, -ux).
  const fx = uy,
    fy = -ux;
  if (!pane.leanDeg) {
    const dot = d[0] * fx + d[1] * fy;
    if (pane.oneSided && dot >= -1e-9) return undefined;
    const den = d[0] * ey - d[1] * ex;
    if (Math.abs(den) < 1e-12) return undefined;
    const wx = pane.a[0] - o[0],
      wy = pane.a[1] - o[1];
    const t = (wx * ey - wy * ex) / den;
    if (t <= 1e-9 || t >= maxT) return undefined;
    const u = (wx * d[1] - wy * d[0]) / den;
    if (u < -1e-9 || u > 1 + 1e-9) return undefined;
    const h = heightM + t * slope;
    const rise = pane.riseM ? u * pane.riseM : 0;
    if (h < pane.low + rise || h > pane.high + rise) return undefined;
    const sign = dot > 0 ? -1 : 1;
    return { t, normal: [fx * sign, fy * sign, 0] };
  }
  const lean = (pane.leanDeg * Math.PI) / 180,
    cl = Math.cos(lean),
    sl = Math.sin(lean);
  // `low` and `high` are vertical heights over the floor; `a`, `b` are the lower corners leaning back by `leanDeg`.
  const vertH = pane.high - pane.low;
  const physH = cl > 0.05 ? vertH / cl : 0.16;
  if (physH < 1e-9) return undefined;
  const nx = fx * cl,
    ny = fy * cl,
    nz = sl;
  const denom = d[0] * nx + d[1] * ny + slope * nz;
  if (pane.oneSided ? denom >= -1e-9 : Math.abs(denom) < 1e-9) return undefined;
  const halfBack = (physH / 2) * sl;
  const cx = (pane.a[0] + pane.b[0]) / 2 - fx * halfBack,
    cy = (pane.a[1] + pane.b[1]) / 2 - fy * halfBack,
    cz = (pane.low + pane.high) / 2;
  const t = ((cx - o[0]) * nx + (cy - o[1]) * ny + (cz - heightM) * nz) / denom;
  if (t <= 1e-9 || t >= maxT) return undefined;
  const rx = o[0] + d[0] * t - cx,
    ry = o[1] + d[1] * t - cy,
    rz = heightM + slope * t - cz;
  if (Math.abs(rx * ux + ry * uy) > width / 2 + 1e-6) return undefined;
  const up = -rx * fx * sl - ry * fy * sl + rz * cl;
  if (Math.abs(up) > physH / 2 + 1e-6) return undefined;
  const sign = denom > 0 ? -1 : 1;
  return { t, normal: [nx * sign, ny * sign, nz * sign] };
}

/** Way along a free ray to the first whole pane, in lengths of `along`: for a look, not for a shot.
 * It ends at the floor, height 0. */
export function castGlass(
  panes: readonly BeamGlass[],
  [x, y, z]: readonly [number, number, number],
  [dx, dy, dz]: readonly [number, number, number],
  broken?: ReadonlySet<string>,
): number | undefined {
  const flat = Math.hypot(dx, dy);
  if (!panes.length || flat < 1e-6) return undefined;
  const d: P2 = [dx / flat, dy / flat],
    slope = dz / flat,
    end = slope < 0 ? -z / slope : Infinity;
  let first = end;
  for (const pane of panes)
    if (!broken?.has(pane.id))
      first = hitGlassPane(pane, [x, y], d, z, slope, first)?.t ?? first;
  return first < end ? first / flat : undefined;
}

/**
 * First hit of a beam with vertical rise per horizontal metre (default horizontal) from ship-local `origin` along `angle`, within `rangeM`.
 * `heightM` is above the deck floor top (default chest height).
 */
export function castPrefabBeam(
  model: PrefabBeamModel,
  origin: readonly [number, number],
  angle: number,
  rangeM: number,
  heightM = BEAM_HEIGHT_M,
  slope = 0,
  options?: CastBeamOptions,
): BeamHit {
  if (
    ![origin[0], origin[1], angle, rangeM, heightM, slope].every(
      Number.isFinite,
    ) ||
    rangeM <= 0
  )
    throw Error("Invalid beam");
  const o: P2 = [origin[0], origin[1]];
  const d = beamDirection(angle);
  const z = FLOOR_TOP_M + heightM;
  const broken = options?.brokenGlass ?? model.brokenGlass;
  let best: { t: number; kind: BeamHitKind; id: string; halfM: number } = {
    t: rangeM,
    kind: "none",
    id: "",
    halfM: 0,
  };
  let bestSeg: BeamSegment | undefined;
  let normal: BeamHit["normal"];
  const face = (a: P2, b: P2): BeamHit["normal"] => {
    const x = a[1] - b[1],
      y = b[0] - a[0],
      length = Math.hypot(x, y);
    if (!length) return;
    const scale = (x * d[0] + y * d[1] > 0 ? -1 : 1) / length;
    return [x * scale, y * scale, 0];
  };
  for (const s of model.segments) {
    const t = raySegment(o, d, s.a, s.b);
    if (t !== undefined && t < best.t) {
      const height = heightM + t * slope;
      const top = s.topM ?? WINDOW_TOP_M;
      const glass =
        height >= (s.sillM ?? WINDOW_SILL_M) &&
        ((s.sillM === SHIP_WINDOW_SILL_M && s.topM === undefined) ||
          height < top);
      if (
        glass &&
        (s.brokenWindow || (s.kind === "glass" && broken?.has(s.id)))
      )
        continue;
      normal = face(s.a, s.b);
      const kind = s.sillM !== undefined && !glass ? "wall" : s.kind;
      const id = kind === "wall" && s.frameId ? s.frameId : s.id;
      best = { t, kind, id, halfM: s.halfM };
      bestSeg = s;
    }
  }
  const wallT = best.t;
  const groups = model.groups;
  const groupCount = groups?.length ?? 0;
  for (let i = -1; i < groupCount; i++) {
    let objects = model.objects;
    if (i >= 0) {
      const {
        bounds: [x, y, X, Y],
        objects: parts,
      } = groups![i]!;
      const endX = o[0] + d[0] * best.t,
        endY = o[1] + d[1] * best.t;
      if (
        Math.max(o[0], endX) < x ||
        Math.min(o[0], endX) > X ||
        Math.max(o[1], endY) < y ||
        Math.min(o[1], endY) > Y
      )
        continue;
      objects = parts;
    }
    for (const obj of objects) {
      // In the frame of an inclined face the prism is level.
      let start = z,
        rate = slope;
      if (obj.incline) {
        const [x, y] = obj.polygon[0],
          [u, v] = obj.incline;
        start -= (o[0] - x) * u + (o[1] - y) * v;
        rate -= d[0] * u + d[1] * v;
      }
      if (!rate && !(obj.z[0] < start && obj.z[1] > start)) continue;
      if (rate) {
        const t = ((rate < 0 ? obj.z[1] : obj.z[0]) - start) / rate;
        if (
          t > 0 &&
          t < best.t &&
          insidePolygon(obj.polygon, o[0] + d[0] * t, o[1] + d[1] * t)
        ) {
          const up = rate < 0 ? 1 : -1;
          if (obj.incline) {
            const [u, v] = obj.incline,
              scale = up / Math.hypot(u, v, 1);
            normal = [-u * scale, -v * scale, scale];
          } else normal = [0, 0, up];
          best = { t, kind: "object", id: obj.id, halfM: 0 };
          bestSeg = undefined;
        }
      }
      for (let i = 0; i < obj.polygon.length; i++) {
        const t = raySegment(
          o,
          d,
          obj.polygon[i],
          obj.polygon[(i + 1) % obj.polygon.length],
        );
        if (
          t !== undefined &&
          t < best.t &&
          start + t * rate >= obj.z[0] &&
          start + t * rate <= obj.z[1]
        ) {
          normal = face(
            obj.polygon[i],
            obj.polygon[(i + 1) % obj.polygon.length],
          );
          best = { t, kind: "object", id: obj.id, halfM: 0 };
          bestSeg = undefined;
        }
      }
    }
  }
  // Bow profiles: march the ray inside each bow tile until the roof or keel reaches the beam.
  const step = 1 / 64;
  for (const tile of model.bow)
    for (let t = step; t < best.t; t += step) {
      const p: P2 = [o[0] + d[0] * t, o[1] + d[1] * t];
      if (!insidePolygon(tile.polygon, p[0], p[1])) continue;
      const [lo, hi] = tile.heights(p);
      if (z + t * slope >= hi || z + t * slope <= lo) {
        normal = undefined;
        best = { t, kind: "hull", id: tile.id, halfM: 0 };
        bestSeg = undefined;
        break;
      }
    }
  // Freestanding breakable glass panes (rails, stairs, lifts, dividers, booth, standing screens).
  if (!options?.ignoreGlass && model.glassGroups) {
    const gGroups = model.glassGroups;
    for (let gi = 0; gi < gGroups.length; gi++) {
      const {
        bounds: [x, y, X, Y],
        panes,
      } = gGroups[gi]!;
      const endX = o[0] + d[0] * best.t,
        endY = o[1] + d[1] * best.t;
      if (
        Math.max(o[0], endX) < x ||
        Math.min(o[0], endX) > X ||
        Math.max(o[1], endY) < y ||
        Math.min(o[1], endY) > Y
      )
        continue;
      for (let pi = 0; pi < panes.length; pi++) {
        const pane = panes[pi]!;
        const hit = hitGlassPane(pane, o, d, heightM, slope, best.t);
        if (hit && !broken?.has(pane.id)) {
          best = { t: hit.t, kind: "glass", id: pane.id, halfM: 0 };
          bestSeg = undefined;
          normal = hit.normal;
        }
      }
    }
  }
  // Pull the end back to the visible face of a thick partition (not past the origin).
  let t = best.t;
  if (best.halfM > 0 && bestSeg) {
    const e: P2 = [bestSeg.b[0] - bestSeg.a[0], bestSeg.b[1] - bestSeg.a[1]];
    const len = Math.hypot(e[0], e[1]);
    const cos = Math.abs((d[0] * -e[1] + d[1] * e[0]) / len);
    t = Math.max(0, t - Math.min(0.3, best.halfM / Math.max(cos, 0.2)));
  }
  // O(1) check for wall-mounted screens or recessed furniture display cases on the hit target.
  if (
    !options?.ignoreGlass &&
    model.surfacePanes &&
    (best.kind === "wall" || best.kind === "hull" || best.kind === "object")
  ) {
    const mounted = model.surfacePanes.get(best.id);
    if (mounted) {
      let bestPaneT = Infinity;
      let bestPane:
        { id: string; normal: [number, number, number] } | undefined;
      const maxAllowance = best.kind === "object" ? 0.65 : 0.2;
      for (let i = 0; i < mounted.length; i++) {
        const pane = mounted[i]!;
        const hit = hitGlassPane(
          pane,
          o,
          d,
          heightM,
          slope,
          Math.min(
            rangeM,
            best.t + maxAllowance,
            best.kind === "object" ? wallT : Infinity,
          ),
        );
        if (!hit) continue;
        // Must lie near the struck face of this wall or furniture blocker.
        const dot = Math.abs(
          d[0] * hit.normal[0] + d[1] * hit.normal[1] + slope * hit.normal[2],
        );
        const minT =
          best.kind === "object"
            ? best.t - 0.15
            : t - Math.min(0.6, 0.35 / Math.max(dot, 0.15));
        if (hit.t >= minT && hit.t < bestPaneT && !broken?.has(pane.id)) {
          bestPaneT = hit.t;
          bestPane = { id: pane.id, normal: hit.normal };
        }
      }
      if (bestPane) {
        t = bestPaneT;
        best = { t: bestPaneT, kind: "glass", id: bestPane.id, halfM: 0 };
        normal = bestPane.normal;
      }
    }
  }
  const r = (n: number) => Math.round(n * 1e6) / 1e6 + 0;
  return {
    ...(normal && { normal }),
    kind: best.kind,
    targetId: best.id,
    distanceM: r(t),
    point: [r(o[0] + d[0] * t), r(o[1] + d[1] * t)],
  };
}

export interface BeamShipTarget {
  id: string;
  /** World pose of the ship frame: world = pos + R(heading) * local. */
  x: number;
  y: number;
  heading: number;
  model: PrefabBeamModel;
}

/**
 * The shooter's own-ship hit, then any other ship hull the beam reaches first (world frame).
 * Returns the hit in the shooter's ship-local frame.
 */
export function castBeamWithShips(
  own: { model: PrefabBeamModel; x: number; y: number; heading: number },
  origin: readonly [number, number],
  angle: number,
  rangeM: number,
  others: readonly BeamShipTarget[],
  heightM = BEAM_HEIGHT_M,
  slope = 0,
  options?: CastBeamOptions,
): BeamHit {
  const first = castPrefabBeam(
    own.model,
    origin,
    angle,
    rangeM,
    heightM,
    slope,
    options,
  );
  if (first.kind !== "none" || !others.length) return first;
  const c = Math.cos(own.heading);
  const s = Math.sin(own.heading);
  const d = beamDirection(angle);
  const wo: P2 = [
    own.x + c * origin[0] - s * origin[1],
    own.y + s * origin[0] + c * origin[1],
  ];
  const wd: P2 = [c * d[0] - s * d[1], s * d[0] + c * d[1]];
  let best: { t: number; id: string } | undefined;
  for (const ship of others) {
    const [bx0, by0, bx1, by1] = ship.model.bounds;
    const reach = Math.max(
      Math.hypot(bx0, by0),
      Math.hypot(bx0, by1),
      Math.hypot(bx1, by0),
      Math.hypot(bx1, by1),
    );
    if (Math.hypot(ship.x - wo[0], ship.y - wo[1]) > rangeM + reach) continue;
    const kc = Math.cos(-ship.heading);
    const ks = Math.sin(-ship.heading);
    const rel: P2 = [wo[0] - ship.x, wo[1] - ship.y];
    const lo: P2 = [kc * rel[0] - ks * rel[1], ks * rel[0] + kc * rel[1]];
    const ld: P2 = [kc * wd[0] - ks * wd[1], ks * wd[0] + kc * wd[1]];
    for (const seg of ship.model.hull) {
      const t = raySegment(lo, ld, seg.a, seg.b);
      if (t !== undefined && t <= rangeM && (!best || t < best.t))
        best = { t, id: ship.id };
    }
  }
  if (!best) return first;
  const r = (n: number) => Math.round(n * 1e6) / 1e6 + 0;
  return {
    kind: "ship",
    targetId: best.id,
    distanceM: r(best.t),
    point: [r(origin[0] + d[0] * best.t), r(origin[1] + d[1] * best.t)],
  };
}

/**
 * Planar beam against generic walking-collision segments (native construction ships): walls,
 * closed openings and obstacle edges in ship-local metres. Hits report kind "wall".
 */
export function castSegmentBeam(
  segments: readonly {
    id: string;
    a: readonly number[];
    b: readonly number[];
  }[],
  origin: readonly [number, number],
  angle: number,
  rangeM: number,
): BeamHit {
  const o: P2 = [origin[0], origin[1]];
  const d = beamDirection(angle);
  let best = { t: rangeM, id: "" };
  for (const s of segments) {
    const t = raySegment(o, d, [s.a[0], s.a[1]], [s.b[0], s.b[1]]);
    if (t !== undefined && t < best.t) best = { t, id: s.id };
  }
  const r = (n: number) => Math.round(n * 1e6) / 1e6 + 0;
  return {
    kind: best.id ? "wall" : "none",
    targetId: best.id,
    distanceM: r(best.t),
    point: [r(o[0] + d[0] * best.t), r(o[1] + d[1] * best.t)],
  };
}
