/**
 * EVA milestone 2, the same-plane model (owner decision 2026-09-29, wiki `Systems/EVA` and
 * `Decisions/2026-09-29 Same-Plane EVA and Airlock Logic`): pure rules for characters outside a ship.
 *
 * A spacewalker is on the SAME PLANE as ships. There is no layer above the hull and no teleporting
 * airlock cycle: a character walks out through an OPEN exterior door (a continuous hand-off at the
 * doorway from the deck frame to the outside) and floats back in the same way. Hulls are solid from
 * both sides; exterior doors (actuated by ship logic) are the only openings.
 *
 * Frames (AGENTS.md: planar, f64 metres):
 * - ship-local game frame: x starboard, y fore; `world = (x, y) + R(heading) * local`,
 *   `R = [[c, -s], [s, c]]`; heading 0 points the bow at world +Y. Deck positions
 *   (`character.localX/Y`) use the same frame, so the doorway hand-off keeps the point.
 * - body heading uses the ship convention: counter-clockwise radians, forward = (-sin h, cos h).
 * - `local` phase: inside a ship's proximity bubble the body is simulated in that ship's frame and
 *   rides with it (turning is presentation only: no centrifugal or Coriolis terms, still planar).
 * - `free` phase: world frame. A body drops here when it jetpacks clear of the bubble or the ship
 *   out-accelerates the suit (`EVA.accelLimit`, the milestone-1 rule).
 *
 * Nothing here reads or writes state; the world adapter (`packages/world/src/eva.ts`) owns rows.
 */
import {
  insideOutline,
  NORMAL_VECTOR,
  type Outline,
  type Pt,
} from "@sidereal/content/construction-grammar";
import {
  deriveInterior,
  placeMount,
  prefabOrigin,
  volumeGeometry,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabById } from "@sidereal/content/prefabs";
import { isMaglockBoots } from "@sidereal/content/crew-wardrobe";
import { prefabComponentDefinition } from "./prefab-deck-objects";
import {
  sweepSegment,
  type DeckColliderSegment,
} from "./construction-collision";
import type { MassProperties } from "./ifcs";
import {
  EVA_SUIT,
  evaSuitTick,
  integrateSpin,
  type EvaSuitAllocation,
  type EvaSuitIntent,
} from "./eva-suit";

export type P2 = [number, number];

/** Provisional lab values (not approved balance). */
export const EVA = {
  /** Jetpack thrust acceleration (m/s^2). Unlimited: no fuel (owner, 2026-09-29). */
  thrust: 5,
  /** Speed relative to the reference velocity that full thrust settles at (m/s). */
  speedCap: 6,
  /** Hard limit on the combined thrust + stabiliser acceleration (m/s^2); a ship accelerating
   * harder than this at the body's point out-accelerates the suit and drops it into world space. */
  accelLimit: 8,
  /** Yaw rate while turning the body toward the thrust direction (rad/s). */
  turnRate: 3.5,
  /** Legacy input: strafe and reverse thrust fraction (free phase, throttle/turn keys). */
  strafe: 0.6,
  /** Proximity bubble: a body within this distance beyond a ship's bounding radius is captured
   * into that ship's frame (when slow enough relative to it). */
  bubbleM: 30,
  /** A captured body is released beyond this distance (hysteresis against flicker). */
  releaseM: 40,
  /** Capture only below this speed relative to the ship's point velocity (m/s). */
  captureRelSpeed: 7,
  /** The stabiliser of a free body references the nearest ship within this gap (m). */
  captureM: 60,
  /** Body disc radius for hull collision, doorways and beams (m), as on deck. */
  bodyRadiusM: 0.3,
  /** Contact below this approach speed pushes the body away without damage (m/s). */
  impactSafeSpeed: 5,
  /** Damage per m/s of approach speed above the safe speed (hp). */
  impactDamagePerMs: 12,
  /** Half width of an exterior doorway's clear lane (m): leaves slide into 0.35 m jambs. */
  doorwayHalfM: 0.65,
  /** The jamb beside that lane (m). The deck ends behind it: feet reach it, a body outside does not. */
  doorwayJambM: 0.35,
  /** A walker at most this deep inside the hull line and pushing out steps outside (m). */
  exitDepthM: 0.33,
  /** A spacewalker at least this deep inside the hull line in an open doorway steps aboard (m). */
  entryDepthM: 0.45,
  /** How deep into an open doorway a spacewalker's body may float (m). */
  doorwayDepthM: 1,
  /** How far the armour beside a door may stand out: so far before it the way in is free too (m). */
  doorwayBeforeM: 1.2,
  /** A walker must push outward at least this much (unit input · outward normal) to step out. */
  exitPush: 0.3,
  /** Without input, a body slower than this relative to the hull is held at rest (m/s). */
  restSpeed: 0.02,
  /** Presentation: body height above the deck datum while floating outside (m). */
  floatElevationM: 0.35,
  /** Emergency return is offered beyond this distance from the own ship (m). */
  strandedM: 1500,
  /** Rescue beacon duration before an emergency return (µs). */
  emergencyReturnMicros: 15_000_000n,
  /** Shared-world coordinate bound (m). */
  positionLimit: 1_000_000_000,
  /** World tick length (s) and integrator sub-steps per tick (like ships). */
  tickSeconds: 0.05,
  subSteps: 3,
} as const;

export interface ShipPose {
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  omega: number;
}

const zero = (n: number) => n + 0;

export function rotate(v: readonly [number, number], angle: number): P2 {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return [zero(c * v[0] - s * v[1]), zero(s * v[0] + c * v[1])];
}
export function shipToWorld(pose: ShipPose, local: readonly [number, number]) {
  const r = rotate(local, pose.heading);
  return [pose.x + r[0], pose.y + r[1]] as P2;
}
export function worldToShip(pose: ShipPose, world: readonly [number, number]) {
  return rotate([world[0] - pose.x, world[1] - pose.y], -pose.heading);
}
/** Rigid-body velocity of the ship at a world point: v + ω × r. */
export function pointVelocity(
  pose: ShipPose,
  world: readonly [number, number],
): P2 {
  const rx = world[0] - pose.x,
    ry = world[1] - pose.y;
  return [pose.vx - pose.omega * ry, pose.vy + pose.omega * rx];
}
export const forwardOf = (heading: number): P2 => [
  zero(-Math.sin(heading)),
  zero(Math.cos(heading)),
];
export const rightOf = (heading: number): P2 => [
  zero(Math.cos(heading)),
  zero(Math.sin(heading)),
];
/** Heading whose forward vector points along `dir`. */
export const headingOf = (dir: readonly [number, number]) =>
  zero(Math.atan2(-dir[0], dir[1]));
export function wrapAngle(a: number) {
  let r = a % (2 * Math.PI);
  if (r > Math.PI) r -= 2 * Math.PI;
  if (r <= -Math.PI) r += 2 * Math.PI;
  return zero(r);
}

// ------------------------------------------------------------------ ship model

/** An exterior door (edge mount): the only way through a hull. */
export interface EvaEntry {
  /** Placed mount id (`<mountId>` of the edge mount) = the door id ship logic actuates. */
  id: string;
  componentId: string;
  /** Catalogue `access.kind === "airlock"` (else a cargo door). */
  airlock: boolean;
  /** Centre of the opening on the hull line (ship-local game frame). */
  hatch: P2;
  /** Outward unit normal and unit direction along the opening. */
  normal: P2;
  along: P2;
  /** Deck point just inside and space point just outside the opening (hints for clients). */
  inside: P2;
  outside: P2;
  room: string | null;
  /** Exact code-owned native clear lane; absent preserves legacy prefab clearance. */
  clearHalfM?: number;
}
/** Legacy name (milestone 1): every exterior entry. */
export type EvaAirlock = EvaEntry;
export interface EvaHullPart {
  id: string;
  /** Outer loop and holes in the ship-local game frame. */
  outline: { outer: P2[]; holes: P2[][] };
  /** Roof top above the ship datum (m). */
  roofM: number;
}
export interface EvaShipModel {
  /** Exterior doors (entry points), id order. */
  entries: EvaEntry[];
  /** Milestone-1 alias of `entries` (render doors match hatches by id). */
  airlocks: EvaEntry[];
  hull: EvaHullPart[];
  /** Largest distance of any hull vertex from the ship origin (m). */
  radiusM: number;
  /** Engines behind the hull. They are no part of its outline. */
  engines?: EvaEngine[];
  /** Corners of everything else that stands on the sides of the hull, such as guns. */
  outside?: P2[];
  /** A small hull, such as a shuttle or a fighter: it stands lower, on short struts and stairs. */
  small?: true;
}
export interface EvaEngine {
  /** Middle of the face on the hull; from there it reaches aft (m). */
  at: P2;
  /** Height of that middle over the deck (m). */
  upM: number;
  lengthM: number;
  halfWidthM: number;
  halfHeightM: number;
}

/** Access stats for a component id; the default reads the pinned ship-component catalogue. */
export type EvaAccessLookup = (
  componentId: string,
) => { kind: string; cycleS: number } | null | undefined;

const cache = new WeakMap<ShipPrefabDocumentV1, EvaShipModel>();
const hulls = new WeakMap<ShipPrefabDocumentV1, EvaHullPart[]>();

/** Every volume outline of a prefab ship (deck hull, pods, wings, plates) and its roof. */
export function prefabHull(doc: ShipPrefabDocumentV1): EvaHullPart[] {
  let hull = hulls.get(doc);
  if (hull) return hull;
  const [ox, oy] = prefabOrigin(doc),
    toShip = (p: readonly number[]): P2 => [
      zero(-(p[1] - oy)),
      zero(p[0] - ox),
    ];
  hull = doc.volumes.map(volumeGeometry).flatMap((g) =>
    g.outline
      ? [
          {
            id: g.volume.id,
            outline: {
              outer: g.outline.outer.map(toShip),
              holes: g.outline.holes.map((h) => h.map(toShip)),
            },
            roofM: g.z[1] / 16,
          },
        ]
      : [],
  );
  hulls.set(doc, hull);
  return hull;
}

/**
 * EVA geometry of a prefab ship, derived from grammar data only (deterministic):
 * - entries: every exterior door (`edge` mount), airlocks and cargo doors;
 * - the hull: every volume outline (deck hull, pods, wings, plates), solid from both sides.
 */
/** Widest hull that is small (m); `structure/from-ship.ts` draws by the same measure. */
const SMALL_BEAM_M = 4;
export function prefabEvaModel(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  access: EvaAccessLookup = (id) =>
    prefabComponentDefinition(id, catalog.revision)?.access,
): EvaShipModel {
  const hit = cache.get(doc);
  if (hit) return hit;
  const [ox, oy] = prefabOrigin(doc);
  const toShip = (p: readonly number[]): P2 => [
    zero(-(p[1] - oy)),
    zero(p[0] - ox),
  ];
  const toShipDir = (v: readonly number[]): P2 => [zero(-v[1]), zero(v[0])];
  const interior = deriveInterior(doc, 0, catalog);
  const entries: EvaEntry[] = [];
  for (const mount of doc.mounts) {
    if (mount.attach !== "edge" || !mount.normal) continue;
    const door = interior.doors.find((d) => d.id === mount.id && d.exterior);
    if (!door) continue;
    const a = toShip(door.a),
      b = toShip(door.b);
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (span < 0.5) continue;
    const hatch: P2 = [zero((a[0] + b[0]) / 2), zero((a[1] + b[1]) / 2)];
    const normal = toShipDir(NORMAL_VECTOR[mount.normal]);
    entries.push({
      id: mount.id,
      componentId: mount.component,
      airlock: access(mount.component)?.kind === "airlock",
      hatch,
      normal,
      along: [zero((b[0] - a[0]) / span), zero((b[1] - a[1]) / span)],
      inside: [
        zero(hatch[0] - normal[0] * EVA.entryDepthM),
        zero(hatch[1] - normal[1] * EVA.entryDepthM),
      ],
      outside: [zero(hatch[0] + normal[0] * 1), zero(hatch[1] + normal[1] * 1)],
      room: door.rooms[0] ?? door.rooms[1],
      ...(door.clearWidthM === undefined
        ? {}
        : { clearHalfM: door.clearWidthM / 2 }),
    });
  }
  entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const hull = prefabHull(doc);
  // As it is drawn: a hull that a player has changed keeps the struts of its plan.
  const beam = (
      prefabHull(prefabById(doc.id) ?? doc).find(
        ({ id }) => id === interior.volume,
      ) ?? hull[0]
    )?.outline.outer.map((p) => p[0]),
    small = !!beam && Math.max(...beam) - Math.min(...beam) <= SMALL_BEAM_M;
  const radiusM = Math.max(
    0,
    ...hull.flatMap(({ outline }) =>
      outline.outer.map((p) => Math.hypot(p[0], p[1])),
    ),
  );
  const geoms = doc.volumes.map(volumeGeometry),
    engines = doc.mounts.flatMap((mount): EvaEngine[] => {
      const spec = catalog.get(mount.component);
      if (
        mount.attach !== "face" ||
        mount.normal !== "aft" ||
        spec?.category !== "propulsion"
      )
        return [];
      const box = prefabComponentDefinition(mount.component, catalog.revision)
        ?.mount.envelopeM;
      if (!box) return [];
      const { anchor, anchorZ } = placeMount(mount, spec, geoms, doc),
        [[x0, y0, z0], [x1, , z1]] = box;
      return [
        {
          at: toShip(anchor),
          upM: anchorZ / 16,
          lengthM: -y0,
          halfWidthM: (x1 - x0) / 2,
          halfHeightM: (z1 - z0) / 2,
        },
      ];
    });
  const outside = doc.mounts.flatMap((mount): P2[] => {
    const spec = catalog.get(mount.component),
      box =
        mount.attach === "face" && mount.normal
          ? prefabComponentDefinition(mount.component, catalog.revision)?.mount
              .envelopeM
          : undefined;
    if (!spec || !box) return [];
    const [x, y] = toShip(placeMount(mount, spec, geoms, doc).anchor),
      [nx, ny] = toShipDir(NORMAL_VECTOR[mount.normal!]),
      [[x0, y0], [x1, y1, z1]] = box,
      half = Math.max(-x0, x1),
      // Parts for a roof stand upright on the side of the hull: their height reaches out.
      reach = Math.max(-y0, y1, z1);
    return [-half, half].map((side): P2 => [
      x + nx * reach - ny * side,
      y + ny * reach + nx * side,
    ]);
  });
  const model = {
    ...{ entries, airlocks: entries, hull, radiusM, engines, outside },
    ...(small && { small }),
  };
  cache.set(doc, model);
  return model;
}

const asOutline = (o: EvaHullPart["outline"]): Outline => ({
  outer: o.outer as Pt[],
  holes: o.holes as Pt[][],
});

/** Roof height of the highest hull part under a ship-local point, or undefined off the hull. */
export function hullSurfaceAt(
  model: Pick<EvaShipModel, "hull">,
  local: readonly [number, number],
): number | undefined {
  let top: number | undefined;
  for (const part of model.hull)
    if (insideOutline(asOutline(part.outline), local[0], local[1]))
      top = top === undefined ? part.roofM : Math.max(top, part.roofM);
  return top;
}

function closestOnSegment(p: readonly number[], a: P2, b: P2): P2 {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2
    ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2))
    : 0;
  return [a[0] + dx * t, a[1] + dy * t];
}

/** Distance from a ship-local point to the nearest hull edge (any loop of any part). */
export function hullEdgeDistance(
  model: Pick<EvaShipModel, "hull">,
  local: readonly [number, number],
): { distance: number; point: P2 } | undefined {
  let best: { distance: number; point: P2 } | undefined;
  for (const part of model.hull)
    for (const loop of [part.outline.outer, ...part.outline.holes])
      for (let i = 0; i < loop.length; i++) {
        const q = closestOnSegment(local, loop[i], loop[(i + 1) % loop.length]);
        const d = Math.hypot(q[0] - local[0], q[1] - local[1]);
        if (!best || d < best.distance) best = { distance: d, point: q };
      }
  return best;
}

// ------------------------------------------------------------------ doorways and collision

/** Along-span offset and inward depth (positive inside the hull line) of a point at a doorway. */
export function doorwayCoords(entry: EvaEntry, p: readonly [number, number]) {
  const rx = p[0] - entry.hatch[0],
    ry = p[1] - entry.hatch[1];
  return {
    along: rx * entry.along[0] + ry * entry.along[1],
    depth: -(rx * entry.normal[0] + ry * entry.normal[1]),
  };
}

/** Ids of the exterior doors a body may pass (open, and entry allowed for it). */
export type OpenEntries = ReadonlySet<string>;

/** The hull is solid here (inside an outline and not in the lane of an open doorway). */
export function evaSolidAt(
  model: EvaShipModel,
  p: readonly [number, number],
  open: OpenEntries,
): boolean {
  if (hullSurfaceAt(model, p) === undefined) return false;
  for (const e of model.entries) {
    if (!open.has(e.id)) continue;
    const c = doorwayCoords(e, p);
    if (
      Math.abs(c.along) <= (e.clearHalfM ?? EVA.doorwayHalfM) &&
      c.depth >= -EVA.doorwayBeforeM &&
      c.depth <= EVA.doorwayDepthM
    )
      return false;
  }
  return true;
}

// Keep the edges beside the immutable model. Only the few within reach
// of the moving disc need a closest-point or time-of-impact calculation.
const boundaries = new WeakMap<EvaShipModel, DeckColliderSegment[]>();
function edgesOf(model: EvaShipModel) {
  let edges = boundaries.get(model);
  if (!edges) {
    edges = [];
    for (const { id, outline } of model.hull)
      for (const loop of [outline.outer, ...outline.holes])
        for (let i = 0; i < loop.length; i++)
          edges.push({
            id,
            a: loop[i],
            b: loop[(i + 1) % loop.length],
            halfWidthM: 0,
          });
    boundaries.set(model, edges);
  }
  return edges;
}

function beyond(
  { a, b }: DeckColliderSegment,
  left: number,
  right: number,
  bottom: number,
  top: number,
) {
  return (
    (a[0] < left && b[0] < left) ||
    (a[0] > right && b[0] > right) ||
    (a[1] < bottom && b[1] < bottom) ||
    (a[1] > top && b[1] > top)
  );
}

/** Test the path, not just its end. The body can inherit much more than
 * hold speed, and the closest side after a crossing can be the far side. */
export function firstContact(
  model: EvaShipModel,
  from: P2,
  to: P2,
  open: OpenEntries,
  radius: number,
) {
  const delta: P2 = [to[0] - from[0], to[1] - from[1]];
  if (!delta[0] && !delta[1]) return;
  const left = Math.min(from[0], to[0]) - radius,
    right = Math.max(from[0], to[0]) + radius,
    bottom = Math.min(from[1], to[1]) - radius,
    top = Math.max(from[1], to[1]) + radius;
  let first: ReturnType<typeof sweepSegment>;
  for (const edge of edgesOf(model)) {
    if (beyond(edge, left, right, bottom, top)) continue;
    const hit = sweepSegment(from, delta, edge, radius);
    if (!hit || (first && hit.time >= first.time)) continue;
    if (open.size) {
      const centre: P2 = [
        from[0] + delta[0] * hit.time,
        from[1] + delta[1] * hit.time,
      ];
      const at = closestOnSegment(centre, edge.a, edge.b);
      if (
        model.entries.some((e) => {
          if (!open.has(e.id)) return false;
          const { along, depth } = doorwayCoords(e, at);
          return (
            Math.abs(along) <= (e.clearHalfM ?? EVA.doorwayHalfM) &&
            depth >= -EVA.doorwayBeforeM &&
            depth <= EVA.doorwayDepthM
          );
        })
      )
        continue;
    }
    first = hit;
  }
  // A hull may have appeared around a body. Sweeping from inside would
  // catch the interior face during escape. Recover with the ordinary push.
  if (!first || evaBodyBlocked(model, from, open, radius)) return;
  const { time, normal } = first;
  const point: P2 = [
    from[0] + delta[0] * time + normal[0] * 1e-6,
    from[1] + delta[1] * time + normal[1] * 1e-6,
  ];
  return { point, normal };
}

const RING = Array.from({ length: 12 }, (_, k) => [
  Math.cos((k * Math.PI) / 6),
  Math.sin((k * Math.PI) / 6),
]);
/** Exact disc against closed outlines. At an open lane sample the cutaway too. */
export function evaBodyBlocked(
  model: EvaShipModel,
  p: readonly [number, number],
  open: OpenEntries,
  radius: number = EVA.bodyRadiusM,
): boolean {
  if (evaSolidAt(model, p, open)) return true;
  if (!open.size) {
    const [x, y] = p;
    for (const edge of edgesOf(model)) {
      if (beyond(edge, x - radius, x + radius, y - radius, y + radius))
        continue;
      const [qx, qy] = closestOnSegment(p, edge.a, edge.b);
      if ((qx - x) ** 2 + (qy - y) ** 2 < radius ** 2 - 1e-10) return true;
    }
    return false;
  }
  for (const [cx, cy] of RING)
    if (evaSolidAt(model, [p[0] + cx * radius, p[1] + cy * radius], open))
      return true;
  return false;
}

/** A model of nothing but solid outlines, without rooms or doors. */
export const evaSolids = (
  parts: readonly { id: string; outer: P2[] }[],
): EvaShipModel => ({
  entries: [],
  airlocks: [],
  engines: [],
  hull: parts.map(({ id, outer }) => ({
    id,
    outline: { outer, holes: [] },
    roofM: 10,
  })),
  radiusM: Math.max(
    0,
    ...parts.flatMap(({ outer }) => outer.map(([x, y]) => Math.hypot(x, y))),
  ),
});

/**
 * Push a body out of solid hull to the nearest free point beyond the nearest hull edge. Returns
 * the free point and the unit push direction (the contact normal), or undefined if it is free.
 */
export function evaPushOut(
  model: EvaShipModel,
  p: readonly [number, number],
  open: OpenEntries,
  radius: number = EVA.bodyRadiusM,
): { point: P2; normal: P2 } | undefined {
  if (!evaBodyBlocked(model, p, open, radius)) return;
  const edge = hullEdgeDistance(model, p);
  let dir: P2 = edge
    ? [edge.point[0] - p[0], edge.point[1] - p[1]]
    : [p[0], p[1]];
  const inside = hullSurfaceAt(model, p) !== undefined;
  let len = Math.hypot(dir[0], dir[1]);
  if (len < 1e-9) dir = [p[0] || 1, p[1]];
  len = Math.hypot(dir[0], dir[1]) || 1;
  // Outside but touching: move straight away from the nearest edge.
  dir = inside ? [dir[0] / len, dir[1] / len] : [-dir[0] / len, -dir[1] / len];
  const start = inside ? (edge?.distance ?? 0) : 0;
  for (let step = start + 0.02; step <= start + radius + 4; step += 0.02) {
    const q: P2 = [zero(p[0] + dir[0] * step), zero(p[1] + dir[1] * step)];
    if (!evaBodyBlocked(model, q, open, radius))
      return { point: q, normal: dir };
  }
  // Pathological geometry: search outward from the ship centre.
  const out = Math.hypot(p[0], p[1]) || 1;
  const radial: P2 = [p[0] / out, p[1] / out];
  const q: P2 = [
    zero(radial[0] * (model.radiusM + radius + 0.5)),
    zero(radial[1] * (model.radiusM + radius + 0.5)),
  ];
  return { point: q, normal: radial };
}

export interface EvaMoveResult {
  point: P2;
  /** Velocity components removed by contact (ship-local frame), per axis. */
  removed: P2;
}
/**
 * The edge of an open doorway leads a body in that floats at it: whoever is over the opening and
 * moves inward slides sideways into the lane, however slanted they come.
 */
function slideIntoDoorway(
  model: EvaShipModel,
  p: readonly [number, number],
  delta: readonly [number, number],
  v: readonly [number, number],
  open: OpenEntries,
  radius: number,
): EvaMoveResult | undefined {
  const length = Math.hypot(delta[0], delta[1]);
  for (const e of model.entries) {
    if (!open.has(e.id)) continue;
    const { normal, along } = e,
      half = e.clearHalfM ?? EVA.doorwayHalfM,
      inward = -(delta[0] * normal[0] + delta[1] * normal[1]),
      at = doorwayCoords(e, p);
    if (
      inward < EVA.exitPush * length ||
      Math.abs(at.along) > half ||
      at.depth < -EVA.doorwayBeforeM ||
      at.depth > EVA.doorwayDepthM
    )
      continue;
    const lane = half - radius - 0.01,
      want = at.along + delta[0] * along[0] + delta[1] * along[1],
      side = Math.max(
        -length,
        Math.min(length, Math.max(-lane, Math.min(lane, want)) - at.along),
      );
    for (const deeper of [inward, 0]) {
      if (!deeper && Math.abs(side) < 1e-6) continue;
      const point: P2 = [
        p[0] + along[0] * side - normal[0] * deeper,
        p[1] + along[1] * side - normal[1] * deeper,
      ];
      if (evaBodyBlocked(model, point, open, radius)) continue;
      const across = v[0] * along[0] + v[1] * along[1];
      return { point, removed: [across * along[0], across * along[1]] };
    }
  }
  return;
}
/** Along a slanted side or over the edge of a plate: the move, put back beside the hull. */
function glide(
  model: EvaShipModel,
  p: readonly [number, number],
  delta: readonly [number, number],
  v: readonly [number, number],
  open: OpenEntries,
  radius: number,
): EvaMoveResult | undefined {
  let point: P2 = [p[0] + delta[0], p[1] + delta[1]],
    left: P2 = [v[0], v[1]];
  // The wall first, then the plate in the corner, then both once more.
  for (let turn = 0; turn < 4; turn++) {
    const edge = hullEdgeDistance(model, point);
    if (
      !edge ||
      edge.distance < 1e-6 ||
      hullSurfaceAt(model, point) !== undefined
    )
      return;
    const nx = (point[0] - edge.point[0]) / edge.distance,
      ny = (point[1] - edge.point[1]) / edge.distance,
      beside = radius + 0.002;
    if (edge.distance < beside)
      point = [edge.point[0] + nx * beside, edge.point[1] + ny * beside];
    const speed = Math.min(0, left[0] * nx + left[1] * ny);
    left = [left[0] - speed * nx, left[1] - speed * ny];
    if (!evaBodyBlocked(model, point, open, radius))
      return { point, removed: [v[0] - left[0], v[1] - left[1]] };
  }
  return;
}
/**
 * Move a body by `delta` against the hull (ship-local frame): full move, else into an open doorway,
 * else slide along one axis or along the side it touches, whichever leads farther, else stay. `v` is
 * the body velocity relative to the hull; what contact takes of it is reported as removed (the impact).
 */
export function evaMove(
  model: EvaShipModel,
  p: readonly [number, number],
  delta: readonly [number, number],
  v: readonly [number, number],
  open: OpenEntries,
  radius: number = EVA.bodyRadiusM,
): EvaMoveResult {
  const full: P2 = [p[0] + delta[0], p[1] + delta[1]];
  if (delta[0] ** 2 + delta[1] ** 2 >= radius ** 2) {
    const hit = firstContact(model, [p[0], p[1]], full, open, radius);
    if (hit) {
      const [nx, ny] = hit.normal,
        into = Math.min(0, v[0] * nx + v[1] * ny);
      return { point: hit.point, removed: [nx * into, ny * into] };
    }
  }
  if (!evaBodyBlocked(model, full, open, radius))
    return { point: full, removed: [0, 0] };
  const into = slideIntoDoorway(model, p, delta, v, open, radius);
  if (into) return into;
  let best: EvaMoveResult = { point: [p[0], p[1]], removed: [v[0], v[1]] },
    most = 0;
  const take = (move: EvaMoveResult | undefined, atLeast: number) => {
    if (!move) return;
    const gained =
      (move.point[0] - p[0]) * delta[0] + (move.point[1] - p[1]) * delta[1];
    if (gained > atLeast) [best, most] = [move, gained];
  };
  const xOnly: P2 = [p[0] + delta[0], p[1]];
  const yOnly: P2 = [p[0], p[1] + delta[1]];
  if (delta[0] !== 0 && !evaBodyBlocked(model, xOnly, open, radius))
    take({ point: xOnly, removed: [0, v[1]] }, 0);
  if (delta[1] !== 0 && !evaBodyBlocked(model, yOnly, open, radius))
    take({ point: yOnly, removed: [v[0], 0] }, most);
  const length = delta[0] ** 2 + delta[1] ** 2;
  if (most < length * 0.9)
    take(glide(model, p, delta, v, open, radius), most + length * 0.01);
  return best;
}

/** Damage for an approach speed (m/s): none up to the safe speed, then linear. */
export function evaImpactDamage(speed: number): number {
  if (!Number.isFinite(speed) || speed <= EVA.impactSafeSpeed) return 0;
  return Math.round((speed - EVA.impactSafeSpeed) * EVA.impactDamagePerMs);
}

/**
 * Deck → outside: the exterior door a walker steps out through, or none. The walker must stand in
 * an OPEN door, at the hull line (within `EVA.exitDepthM` of it), pushing outward. Whoever comes at a
 * slant ends at the jamb and goes out too: `inDoorwayLane` puts them beside it.
 */
export function evaExitThrough(
  model: EvaShipModel,
  p: readonly [number, number],
  walk: readonly [number, number],
  open: OpenEntries,
): EvaEntry | undefined {
  const len = Math.hypot(walk[0], walk[1]);
  if (len < 1e-9) return;
  for (const e of model.entries) {
    if (!open.has(e.id)) continue;
    const c = doorwayCoords(e, p);
    const push = (walk[0] * e.normal[0] + walk[1] * e.normal[1]) / len;
    if (
      Math.abs(c.along) <=
        (e.clearHalfM ?? EVA.doorwayHalfM + EVA.doorwayJambM) -
          EVA.bodyRadiusM +
          1e-6 &&
      c.depth >= -0.05 &&
      c.depth <= EVA.exitDepthM &&
      push >= EVA.exitPush
    )
      return e;
  }
  return;
}

/** The same point, moved along the door as far as a body needs to be clear of its sides. */
export function inDoorwayLane(entry: EvaEntry, p: readonly [number, number]) {
  const { along } = doorwayCoords(entry, p),
    // A hair further in there is room for sure.
    lane = (entry.clearHalfM ?? EVA.doorwayHalfM) - EVA.bodyRadiusM - 0.01,
    side = Math.max(-lane, Math.min(lane, along)) - along;
  return [p[0] + entry.along[0] * side, p[1] + entry.along[1] * side] as const;
}

/** Outside → deck: the open exterior door a spacewalker at `p` has floated in through, or none. */
export function evaEntryThrough(
  model: EvaShipModel,
  p: readonly [number, number],
  open: OpenEntries,
): EvaEntry | undefined {
  for (const e of model.entries) {
    if (!open.has(e.id)) continue;
    const c = doorwayCoords(e, p);
    if (
      Math.abs(c.along) <=
        (e.clearHalfM === undefined
          ? EVA.doorwayHalfM
          : e.clearHalfM - EVA.bodyRadiusM) &&
      c.depth >= EVA.entryDepthM &&
      c.depth <= EVA.doorwayDepthM + EVA.bodyRadiusM
    )
      return e;
  }
  return;
}

// ------------------------------------------------------------------ jetpack (rigid body + suit IFCS)

/** A body in the world frame (free phase). */
export interface EvaFreeState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  /** Angular velocity (rad/s, counter-clockwise). */
  omega: number;
}
/** A body in a ship's frame: position, velocity relative to the hull, heading relative to the ship. */
export type EvaLocalState = EvaFreeState;
export type { EvaSuitIntent };

/** Hold mode with nothing commanded: settle exactly (no creeping drift or spin). */
function settle(
  s: EvaFreeState,
  intent: EvaSuitIntent,
  ref: readonly [number, number],
): EvaFreeState {
  if (intent.mode !== "hold") return s;
  let { vx, vy, omega, heading } = s;
  const idle = Math.hypot(intent.dx, intent.dy) < 1e-9;
  if (idle && Math.hypot(vx - ref[0], vy - ref[1]) < EVA_SUIT.restSpeed) {
    vx = ref[0];
    vy = ref[1];
  }
  if (intent.facing === null) {
    if (Math.abs(omega) < EVA_SUIT.restAngularSpeed) omega = 0;
  } else if (
    Math.abs(omega) < EVA_SUIT.restAngularSpeed &&
    Math.abs(wrapAngle(intent.facing - heading)) < EVA_SUIT.restHeadingError
  ) {
    omega = 0;
    heading = wrapAngle(intent.facing);
  }
  return { ...s, vx: zero(vx), vy: zero(vy), omega: zero(omega), heading };
}

export interface EvaStep {
  state: EvaFreeState;
  /** Largest approach speed removed by hull contact this tick (m/s); ship frame only. */
  impactSpeed: number;
  /** Nozzle allocation this tick (presentation and tests). */
  allocation: EvaSuitAllocation;
}

/**
 * One world tick of free (world-frame) flight: the suit IFCS references `vRef` (the captured
 * ship's point velocity, ramped from `vRefPrevious` with its rate fed forward); momentum carries the
 * body otherwise. Deterministic; positions stay within the shared-world bound. Hull contact is
 * resolved by the caller (`evaWorldContact`).
 */
export function stepEvaFree(
  state: EvaFreeState,
  intent: EvaSuitIntent,
  mass: MassProperties,
  vRef: readonly [number, number] = [0, 0],
  dt: number = EVA.tickSeconds,
  vRefPrevious: readonly [number, number] = vRef,
  availability = 1,
): EvaStep {
  let aRef: P2 = [
    (vRef[0] - vRefPrevious[0]) / dt,
    (vRef[1] - vRefPrevious[1]) / dt,
  ];
  const al = Math.hypot(aRef[0], aRef[1]);
  if (!Number.isFinite(al)) aRef = [0, 0];
  else if (al > EVA.accelLimit)
    aRef = [(aRef[0] * EVA.accelLimit) / al, (aRef[1] * EVA.accelLimit) / al];
  const tick = evaSuitTick(
    state,
    intent,
    mass,
    { v: vRef, a: aRef },
    availability,
  );
  const h = EVA.subSteps;
  const step = dt / h;
  let { x, y, vx, vy } = state;
  for (let i = 0; i < h; i++) {
    vx += tick.linear[0] * step;
    vy += tick.linear[1] * step;
    x += vx * step;
    y += vy * step;
  }
  const spin = integrateSpin(state.heading, state.omega, tick.angular, dt, h);
  const limit = EVA.positionLimit;
  if (Math.abs(x) > limit || Math.abs(y) > limit) {
    x = Math.max(-limit, Math.min(limit, x));
    y = Math.max(-limit, Math.min(limit, y));
    vx = 0;
    vy = 0;
  }
  const nextState = {
    x: zero(x),
    y: zero(y),
    vx: zero(vx),
    vy: zero(vy),
    ...spin,
  };
  return {
    state: availability > 0 ? settle(nextState, intent, vRef) : nextState,
    impactSpeed: 0,
    allocation: tick.allocation,
  };
}

/**
 * One world tick in a ship's frame: the suit IFCS works relative to the hull (hold mode rides
 * along at rest), and the hull is solid except the lanes of `open` doorways. Contact removes the
 * approaching velocity component and reports its speed (impact leeway: `evaImpactDamage`).
 * Contact never changes the angular velocity (frictionless hull).
 */
export function stepEvaLocal(
  model: EvaShipModel,
  state: EvaLocalState,
  intent: EvaSuitIntent,
  open: OpenEntries,
  mass: MassProperties,
  dt: number = EVA.tickSeconds,
  availability = 1,
): EvaStep {
  const h = EVA.subSteps;
  const step = dt / h;
  let p: P2 = [state.x, state.y];
  let v: P2 = [state.vx, state.vy];
  let impactSpeed = 0;
  // A body that starts inside solid hull (a legacy roof position, a ship grown around it) is
  // pushed out first, without damage.
  const out = evaPushOut(model, p, open);
  if (out) {
    p = out.point;
    const into = v[0] * out.normal[0] + v[1] * out.normal[1];
    if (into < 0)
      v = [v[0] - into * out.normal[0], v[1] - into * out.normal[1]];
  }
  const tick = evaSuitTick(
    { ...state, x: p[0], y: p[1], vx: v[0], vy: v[1] },
    intent,
    mass,
    undefined,
    availability,
  );
  for (let i = 0; i < h; i++) {
    v = [v[0] + tick.linear[0] * step, v[1] + tick.linear[1] * step];
    const moved = evaMove(model, p, [v[0] * step, v[1] * step], v, open);
    const hit = Math.hypot(moved.removed[0], moved.removed[1]);
    if (hit > impactSpeed) impactSpeed = hit;
    v = [v[0] - moved.removed[0], v[1] - moved.removed[1]];
    p = moved.point;
  }
  const spin = integrateSpin(state.heading, state.omega, tick.angular, dt, h);
  const nextState = {
    x: zero(p[0]),
    y: zero(p[1]),
    vx: zero(v[0]),
    vy: zero(v[1]),
    ...spin,
  };
  return {
    state: availability > 0 ? settle(nextState, intent, [0, 0]) : nextState,
    impactSpeed,
    allocation: tick.allocation,
  };
}

// ------------------------------------------------------------------ frames

/**
 * World pose/velocity of a ship-local body. The ship's frame carries the body with the ship's
 * CENTRE velocity: a turning ship's rotation is presentation only (no centripetal or Coriolis
 * terms, owner brief 2026-09-29), so the world velocity is the ship velocity plus the body's
 * velocity relative to the hull, rotated into the world. `refVx/refVy` is that ship velocity.
 */
export function localToWorld(pose: ShipPose, s: EvaLocalState) {
  const [x, y] = shipToWorld(pose, [s.x, s.y]);
  const rv = rotate([s.vx, s.vy], pose.heading);
  return {
    x,
    y,
    vx: zero(pose.vx + rv[0]),
    vy: zero(pose.vy + rv[1]),
    heading: wrapAngle(pose.heading + s.heading),
    omega: s.omega,
    refVx: pose.vx,
    refVy: pose.vy,
  };
}
/** Ship-local state of a world body (velocity relative to the hull point under it). */
export function worldToLocal(pose: ShipPose, s: EvaFreeState): EvaLocalState {
  const [x, y] = worldToShip(pose, [s.x, s.y]);
  const pv = pointVelocity(pose, [s.x, s.y]);
  const rv = rotate([s.vx - pv[0], s.vy - pv[1]], -pose.heading);
  // The body's own spin carries over unchanged (ship rotation is presentation only).
  return {
    x,
    y,
    vx: rv[0],
    vy: rv[1],
    heading: wrapAngle(s.heading - pose.heading),
    omega: s.omega,
  };
}

export interface EvaReferenceCandidate {
  id: string;
  pose: ShipPose;
  radiusM: number;
}
/** A station near the body: it is at rest, and `gapM` is the distance to its walls. */
export interface EvaStation {
  id: string;
  gapM: number;
}
const shipGap = (ship: EvaReferenceCandidate, body: { x: number; y: number }) =>
  Math.hypot(body.x - ship.pose.x, body.y - ship.pose.y) - ship.radiusM;
/** Nearer than the ship, `gapM` away. At a ship's hull (3 m) the ship always counts: its hatch and
 * the button there work for people in its frame. */
const stationNearer = (
  station: EvaStation | undefined,
  gapM: number,
): station is EvaStation => !!station && Math.max(station.gapM, 3) < gapM;
/** Beside a station a slow body stays at rest with it, unless a ship is nearer (`gapM`): a ship
 * that passes or casts off must not take along a person who waits at a hatch. */
const heldByStation = (
  station: EvaStation | undefined,
  body: { vx: number; vy: number },
  gapM: number,
) =>
  stationNearer(station, gapM) &&
  station.gapM <= EVA.bubbleM &&
  Math.hypot(body.vx, body.vy) <= EVA.captureRelSpeed;

/** What the free stabiliser holds still against: the nearest ship by distance beyond its bounding
 * radius, or a station that is nearer, within `EVA.captureM`; ties break by id. */
export function evaReference(
  ships: readonly EvaReferenceCandidate[],
  at: readonly [number, number],
  station?: EvaStation,
): { id: string; velocity: P2 } | undefined {
  let best: { gap: number; ship: EvaReferenceCandidate } | undefined;
  for (const ship of ships) {
    const gap = shipGap(ship, { x: at[0], y: at[1] });
    if (gap > EVA.captureM) continue;
    if (!best || gap < best.gap || (gap === best.gap && ship.id < best.ship.id))
      best = { gap, ship };
  }
  if (
    stationNearer(station, best?.gap ?? Infinity) &&
    station.gapM <= EVA.captureM
  )
    return { id: station.id, velocity: [0, 0] };
  return best
    ? { id: best.ship.id, velocity: pointVelocity(best.ship.pose, at) }
    : undefined;
}

/**
 * The ship whose frame captures a free body: within `EVA.bubbleM` beyond its bounding radius and
 * moving slower than `EVA.captureRelSpeed` relative to its point velocity; nearest, ties by id.
 * None while a nearer station holds the body.
 */
export function evaCaptureShip(
  ships: readonly EvaReferenceCandidate[],
  body: EvaFreeState,
  station?: EvaStation,
): string | undefined {
  let best: { gap: number; id: string } | undefined;
  for (const ship of ships) {
    const gap = shipGap(ship, body);
    if (gap > EVA.bubbleM) continue;
    const pv = pointVelocity(ship.pose, [body.x, body.y]);
    if (Math.hypot(body.vx - pv[0], body.vy - pv[1]) > EVA.captureRelSpeed)
      continue;
    if (!best || gap < best.gap || (gap === best.gap && ship.id < best.id))
      best = { gap, id: ship.id };
  }
  return best && !heldByStation(station, body, best.gap) ? best.id : undefined;
}

/** Overlapping bubbles retain the current frame until another capturable hull is
 * at least half a metre nearer. This changes the motion reference, never access. */
export function evaRecaptureShip(
  ships: readonly EvaReferenceCandidate[],
  body: EvaFreeState,
  currentShipId: string,
): string | undefined {
  const nearest = evaCaptureShip(ships, body);
  if (!nearest || nearest === currentShipId) return;
  const current = ships.find((ship) => ship.id === currentShipId);
  const target = ships.find((ship) => ship.id === nearest)!;
  return !current || shipGap(target, body) + 0.5 < shipGap(current, body)
    ? nearest
    : undefined;
}

/** A body in this ship's frame stays behind at a station that is at least half a metre nearer. */
export const evaStaysAtStation = (
  ship: EvaReferenceCandidate,
  body: EvaFreeState,
  station: EvaStation | undefined,
) => heldByStation(station, body, shipGap(ship, body) - 0.5);

/**
 * Why a ship-local body leaves the ship's frame this tick, if it does: beyond the release radius,
 * or the ship's linear acceleration (its velocity change since last tick, `shipVPrevious`) exceeds
 * what the suit can follow (`EVA.accelLimit`). Rotation never releases a body (presentation only).
 */
export function evaReleaseReason(
  pose: ShipPose,
  radiusM: number,
  local: readonly [number, number],
  shipVPrevious: readonly [number, number] | undefined,
  dt: number = EVA.tickSeconds,
): "far" | "outpaced" | undefined {
  if (Math.hypot(local[0], local[1]) - radiusM > EVA.releaseM) return "far";
  if (!shipVPrevious) return;
  const a =
    Math.hypot(pose.vx - shipVPrevious[0], pose.vy - shipVPrevious[1]) / dt;
  return a > EVA.accelLimit ? "outpaced" : undefined;
}

/**
 * A world-frame body against one ship's hull: if the body overlaps the hull (the ship moved into
 * it, or it flew into the ship), push it out along the contact normal, remove its approaching
 * velocity relative to the hull point, and report that approach speed.
 */
export function evaWorldContact(
  model: EvaShipModel,
  pose: ShipPose,
  body: EvaFreeState,
  open: OpenEntries,
  previous?: Pick<EvaFreeState, "x" | "y">,
): { body: EvaFreeState; impactSpeed: number } | undefined {
  const local = worldToShip(pose, [body.x, body.y]);
  // The world has already moved the ships. Express the start at the
  // preceding pose so the sweep also catches a hull moving across a suit.
  const start =
    previous &&
    worldToShip(
      {
        ...pose,
        x: pose.x - pose.vx * EVA.tickSeconds,
        y: pose.y - pose.vy * EVA.tickSeconds,
        heading: pose.heading - pose.omega * EVA.tickSeconds,
      },
      [previous.x, previous.y],
    );
  const out =
    (start && firstContact(model, start, local, open, EVA.bodyRadiusM)) ??
    evaPushOut(model, local, open);
  if (!out) return;
  const [x, y] = shipToWorld(pose, out.point);
  const n = rotate(out.normal, pose.heading);
  const pv = pointVelocity(pose, [x, y]);
  const rel: P2 = [body.vx - pv[0], body.vy - pv[1]];
  const into = rel[0] * n[0] + rel[1] * n[1];
  const impactSpeed = into < 0 ? -into : 0;
  return {
    body: {
      ...body,
      x,
      y,
      vx: zero(into < 0 ? body.vx - into * n[0] : body.vx),
      vy: zero(into < 0 ? body.vy - into * n[1] : body.vy),
    },
    impactSpeed,
  };
}

// ------------------------------------------------------------------ EVA combat raycasts

const round6 = (n: number) => Math.round(n * 1e6) / 1e6 + 0;

function raySegmentHit(o: P2, d: P2, a: P2, b: P2): number | undefined {
  const e0 = b[0] - a[0],
    e1 = b[1] - a[1];
  const den = d[0] * e1 - d[1] * e0;
  if (Math.abs(den) < 1e-12) return undefined;
  const w0 = a[0] - o[0],
    w1 = a[1] - o[1];
  const t = (w0 * e1 - w1 * e0) / den;
  const u = (w0 * d[1] - w1 * d[0]) / den;
  return t > 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 ? t : undefined;
}

function inOpenDoorwaySpan(
  model: EvaShipModel,
  p: readonly [number, number],
  open: OpenEntries,
): boolean {
  if (!open.size) return false;
  for (const e of model.entries) {
    if (!open.has(e.id)) continue;
    const c = doorwayCoords(e, p);
    if (
      Math.abs(c.along) <= (e.clearHalfM ?? EVA.doorwayHalfM) + 1e-6 &&
      Math.abs(c.depth) <= 0.1
    )
      return true;
  }
  return false;
}

export interface EvaBeamObstacleHit {
  distanceM: number;
  point: P2;
}

/**
 * Planar raycast in the world frame against one ship's hull outlines (outer + holes), skipping
 * hits inside the clear span of an OPEN exterior doorway. Aim angle 0 = +y, `atan2(dx, dy)`.
 */
export function castEvaHullBeam(
  model: EvaShipModel,
  pose: Pick<ShipPose, "x" | "y" | "heading">,
  origin: readonly [number, number],
  angle: number,
  rangeM: number,
  open: OpenEntries = new Set(),
): EvaBeamObstacleHit | undefined {
  if (
    ![origin[0], origin[1], pose.x, pose.y, pose.heading, angle, rangeM].every(
      Number.isFinite,
    ) ||
    !(rangeM > 0)
  )
    return undefined;
  const wo: P2 = [origin[0], origin[1]];
  if (Math.hypot(pose.x - wo[0], pose.y - wo[1]) > rangeM + model.radiusM + 1)
    return undefined;
  const wd: P2 = [Math.sin(angle), Math.cos(angle)];
  const lo = rotate([wo[0] - pose.x, wo[1] - pose.y], -pose.heading);
  const ld = rotate(wd, -pose.heading);
  let best: number | undefined;
  for (const part of model.hull)
    for (const loop of [part.outline.outer, ...part.outline.holes])
      for (let i = 0; i < loop.length; i++) {
        const t = raySegmentHit(lo, ld, loop[i], loop[(i + 1) % loop.length]);
        if (t === undefined || t > rangeM || (best !== undefined && t >= best))
          continue;
        const localHit: P2 = [lo[0] + ld[0] * t, lo[1] + ld[1] * t];
        if (inOpenDoorwaySpan(model, localHit, open)) continue;
        best = t;
      }
  if (best === undefined) return undefined;
  return {
    distanceM: round6(best),
    point: [round6(wo[0] + wd[0] * best), round6(wo[1] + wd[1] * best)],
  };
}

export interface CircleBeamTarget {
  id: string;
  x: number;
  y: number;
  radius: number;
}

/**
 * First circular obstacle (asteroid or celestial body) reached by a planar ray along `angle`
 * (0 = +y) within `maxDistanceM`. Circles containing the origin are skipped.
 */
export function castCircleBeam(
  origin: readonly [number, number],
  angle: number,
  maxDistanceM: number,
  circles: readonly CircleBeamTarget[],
): { id: string; distanceM: number; point: P2 } | undefined {
  if (
    ![origin[0], origin[1], angle, maxDistanceM].every(Number.isFinite) ||
    !(maxDistanceM > 0)
  )
    return undefined;
  const d: P2 = [Math.sin(angle), Math.cos(angle)];
  let best: { id: string; t: number } | undefined;
  for (const circle of circles) {
    if (
      ![circle.x, circle.y, circle.radius].every(Number.isFinite) ||
      !(circle.radius > 0)
    )
      continue;
    const ox = origin[0] - circle.x;
    const oy = origin[1] - circle.y;
    const c = ox * ox + oy * oy - circle.radius * circle.radius;
    if (c <= 0) continue;
    const b = ox * d[0] + oy * d[1];
    const disc = b * b - c;
    if (disc < 0) continue;
    const t = -b - Math.sqrt(disc);
    if (t < 0 || t > maxDistanceM) continue;
    if (!best || t < best.t || (t === best.t && circle.id < best.id))
      best = { id: circle.id, t };
  }
  if (!best) return undefined;
  return {
    id: best.id,
    distanceM: round6(best.t),
    point: [
      round6(origin[0] + d[0] * best.t),
      round6(origin[1] + d[1] * best.t),
    ],
  };
}

// ------------------------------------------------------------------ maglock boots

/**
 * Maglock boots (owner 2026-09-29): a property of space-suit boots only, and they work only
 * inside ships for now. Aboard with suit boots in zero gravity the wearer stays planted on the
 * deck (walks with the `Maglock_*` clips); outside there is no maglock (the jetpack moves you)
 * and the roof is unreachable.
 */
export function maglockBootsActive(input: {
  aboard: boolean;
  /** Equipped boots (wardrobe or inventory definition id), if any. */
  boots: string | null | undefined;
  /** Interior gravity of the ship at the wearer. */
  gravity: boolean;
  /** Whether the wearer has maglock boots enabled (defaults to true). */
  enabled?: boolean;
}): boolean {
  return (
    input.aboard &&
    !input.gravity &&
    (input.enabled ?? true) &&
    isMaglockBoots(input.boots)
  );
}
/** Whether the wearer's boots are space-suit mag boots at all (inventory/HUD). */
export const hasMaglockBoots = (boots: string | null | undefined) =>
  isMaglockBoots(boots);
