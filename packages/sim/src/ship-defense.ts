/** Pure, planar game contacts. All actors and poses come from the caller's
 * admitted system. Ship-local heading is counterclockwise from +Y. */
import { weaponPulseJ } from "@sidereal/content/pulse-power";
import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import {
  arcAllows,
  INSTANT_TRAVERSE,
  type MountArc,
} from "@sidereal/content/ship-mount-tiles";
import {
  prefabOrigin,
  type PrefabMountArc,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  castCircleBeam,
  castEvaHullBeam,
  hullSurfaceAt,
  prefabHull,
  type CircleBeamTarget,
  type EvaShipModel,
  type P2,
  type ShipPose,
  shipToWorld,
  worldToShip,
} from "./eva";
import { barrelHeight, clearsOwnHull } from "./own-hull";
import type { PrefabShipObject } from "./prefab-deck-objects";
import { SPACE_DISCOVERY_RADIUS_METERS } from "./spatial-cells";
/** The pinned Marauder's dorsal ring used a fixed LG frame before the
 * visual turret was animated. Preserve its slot and prefab hash. The new Marauder keeps the gun. */
export function fireControlArc(
  prefabId: string,
  mountId: string,
  arc: MountArc,
  component = "autocannon.lg",
): MountArc {
  return /^rj\.m\.marauder(-plan)?$/.test(prefabId) &&
    mountId === "guns" &&
    component === "autocannon.lg"
    ? { ...arc, kind: "turret", arcDeg: 360, traverseDegPerS: 540 }
    : arc;
}

export const MISSILE_VARIANTS = [
  {
    id: "standard",
    name: "Standard",
    lockMs: 0,
    rangeFactor: 1,
    damageFactor: 1,
  },
  {
    id: "seeker",
    name: "Seeker",
    lockMs: 800,
    rangeFactor: 1,
    damageFactor: 1,
  },
  {
    id: "breaker",
    name: "Breaker",
    lockMs: 1800,
    rangeFactor: 0.7,
    damageFactor: 1.65,
  },
] as const;
export type MissileVariant = (typeof MISSILE_VARIANTS)[number]["id"];

export type Contact = ShipPose & { shipId: string; hull: EvaShipModel };
export function mountOrigin(
  doc: ShipPrefabDocumentV1 | undefined,
  arc: PrefabMountArc,
): P2 {
  if (arc.origin) return arc.origin;
  if (!doc) throw Error("Mount without a place");
  const [ox, oy] = prefabOrigin(doc);
  return [oy - arc.at[1], arc.at[0] - ox];
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export function scanBearing(
  source: ShipPose,
  doc: ShipPrefabDocumentV1 | undefined,
  arc: PrefabMountArc,
  target: { x: number; y: number },
) {
  const [x, y] = shipToWorld(source, mountOrigin(doc, arc));
  const angle = wrap(Math.atan2(x - target.x, target.y - y) - source.heading);
  return Math.hypot(x - target.x, y - target.y) <= arc.rangeM &&
    arcAllows(arc, angle)
    ? angle
    : undefined;
}
// Limited rings must travel through the allowed sector, even when the
// shorter path around the circle would cross the stops.
function traverseDelta(arc: PrefabMountArc, previous: number, bearing: number) {
  const start = wrap(previous - arc.boresightRad),
    end = wrap(bearing - arc.boresightRad);
  return arc.arcDeg >= 360 ? wrap(end - start) : end - start;
}

/** Manual aim is local until a shot. Bound successive accepted bearings by
 * actual elapsed time, without the automatic tracker's per-tick time cap. */
export function canTraverseMount(
  arc: PrefabMountArc,
  previous: number,
  bearing: number,
  seconds: number,
) {
  if (arc.traverseDegPerS === INSTANT_TRAVERSE) return true;
  return (
    Math.abs(traverseDelta(arc, previous, bearing)) <=
    ((arc.traverseDegPerS * Math.PI) / 180) * Math.max(0, seconds) + 1e-9
  );
}

export function turnMount(
  arc: PrefabMountArc,
  previous: number,
  bearing: number,
  seconds: number,
) {
  if (arc.traverseDegPerS === INSTANT_TRAVERSE) return bearing;
  const delta = traverseDelta(arc, previous, bearing);
  const step =
    ((arc.traverseDegPerS * Math.PI) / 180) *
    Math.min(0.25, Math.max(0, seconds));
  return Math.abs(delta) <= step
    ? bearing
    : wrap(previous + Math.sign(delta) * step);
}
type RangedMount = Pick<PrefabMountArc, "rangeM"> & {
  /** Cool Hands (#471): the full damage reaches this many times as far. No gun reaches past sight. */
  readonly reach?: number;
};
export function mountTraceRange(
  arc: RangedMount,
  variant: MissileVariant = "standard",
) {
  const range = Math.min(arc.rangeM, SPACE_DISCOVERY_RADIUS_METERS);
  return range * MISSILE_VARIANTS.find((v) => v.id === variant)!.rangeFactor;
}
export function mountEffectiveRange(
  arc: RangedMount,
  variant: MissileVariant = "standard",
) {
  return (
    mountTraceRange(arc, variant) *
    (variant === "seeker" ? 0.9 : 0.7) *
    (arc.reach ?? 1)
  );
}
/** Multiplier includes payload and a linear fade to 40% at trace limit. */
export function mountDamageFactor(
  arc: RangedMount,
  distanceM: number,
  variant: MissileVariant = "standard",
) {
  const max = mountTraceRange(arc, variant);
  if (!(distanceM >= 0 && distanceM <= max && max > 0)) return 0;
  const effective = mountEffectiveRange(arc, variant);
  const falloff = Math.max(0, distanceM - effective) / (max - effective);
  return (
    (1 - 0.6 * falloff) *
    MISSILE_VARIANTS.find((v) => v.id === variant)!.damageFactor
  );
}
/** The hull of the gun's own ship and its barrels over the datum. */
function ownHullOf(
  doc: ShipPrefabDocumentV1,
  arc: PrefabMountArc,
): NonNullable<PrefabMountArc["own"]> {
  const hull = prefabHull(doc);
  if (arc.heightM !== undefined) return { hull, heightM: arc.heightM };
  const kind =
    doc.mountTiles?.find(({ id }) => id === arc.tile)?.kind ?? "fixed";
  return {
    hull,
    heightM:
      (hullSurfaceAt({ hull }, mountOrigin(doc, arc)) ?? 0) +
      barrelHeight(arc.component, kind),
  };
}
/** The same hull openings, wings and notches as the EVA model. Scenery wins ties. */
export function traceMount(
  source: ShipPose,
  doc: ShipPrefabDocumentV1 | undefined,
  arc: PrefabMountArc,
  heading: number,
  contacts: readonly Contact[],
  scenery: readonly CircleBeamTarget[],
  variant: MissileVariant = "standard",
) {
  const origin = shipToWorld(source, mountOrigin(doc, arc)),
    angle = -(source.heading + heading);
  const range = mountTraceRange(arc, variant);
  const body = castCircleBeam(origin, angle, range, scenery);
  let distanceM = body?.distanceM ?? range;
  let hit: { shipId: string; local: P2 } | undefined;
  for (const c of contacts) {
    const edge = castEvaHullBeam(c.hull, c, origin, angle, distanceM);
    if (edge && edge.distanceM < distanceM) {
      hit = { shipId: c.shipId, local: worldToShip(c, edge.point) };
      distanceM = edge.distanceM;
    }
  }
  // Over its own roofs, but not through what stands higher on its own vessel.
  const own = arc.own ?? (doc && ownHullOf(doc, arc));
  if (
    own &&
    !clearsOwnHull(
      own.hull,
      mountOrigin(doc, arc),
      own.heightM,
      [-Math.sin(heading), Math.cos(heading)],
      distanceM,
    )
  )
    return { distanceM: 0, hit: undefined, ownHull: true };
  return {
    distanceM,
    hit,
    /** The rock or heavenly body that it met before any ship. */
    blockedBy: hit ? undefined : body?.id,
    ownHull: false,
  };
}
/** Resolve the surface contact to the closest surviving component footprint.
 * Prefer exterior fittings on equal distance. Keep interior IDs private. */
/** Metres in the plan from a ship-local point to the box of a placed part, 0 inside it. */
export function partDistanceM(
  doc: ShipPrefabDocumentV1,
  { min, max }: Pick<PrefabShipObject, "min" | "max">,
  point: P2,
) {
  const [ox, oy] = prefabOrigin(doc),
    x = ox + point[1],
    y = oy - point[0];
  return Math.hypot(
    Math.max(min[0] - x, 0, x - max[0]),
    Math.max(min[1] - y, 0, y - max[1]),
  );
}
/** The middle of a placed part, from the middle of the ship: to starboard and ahead. */
export function partPoint(
  doc: ShipPrefabDocumentV1,
  { min, max }: Pick<PrefabShipObject, "min" | "max">,
): [number, number] {
  const [ox, oy] = prefabOrigin(doc);
  return [oy - (min[1] + max[1]) / 2, (min[0] + max[0]) / 2 - ox];
}
export function impactedMount(
  doc: ShipPrefabDocumentV1,
  objects: readonly PrefabShipObject[],
  point: P2,
  disabled: ReadonlySet<string>,
) {
  let best = Infinity,
    id: string | undefined;
  for (const o of objects) {
    if (o.kind !== "component" || disabled.has(o.id)) continue;
    const score =
      partDistanceM(doc, o, point) + (o.attach === "interior" ? 0.001 : 0);
    if (score < best) {
      best = score;
      id = o.id;
    }
  }
  return id;
}

/** One accepted PDC discharge is a short authoritative burst. Every visible
 * tracer is a spent round, and back-to-back bursts keep the same spacing. */
export const PDC_BURST = { rounds: 6, periodMs: 200 } as const;
/** Bound on how early a PDC burst may arrive. The next deadline still runs
 * from the previous one, so jitter never raises the sustained rate. */
export const PDC_GRACE_MS = 60;
/** Legacy rail hold constant kept for source compatibility; active holds use CHARGE_HEARTBEAT_TTL_MS + safe overheat cutout. */
export const RAIL_HOLD_MS = 2000;
/** Server heartbeat lease for an actively held railgun/laser charge. Client refreshes while held; expiry cancels safely without firing. */
export const CHARGE_HEARTBEAT_TTL_MS = 1000;

/** Autocannons with a row of heavy barrels: they fire one after the other, or all at once and
 * then wait as long as that took. This supersedes the paired-round estimate of the catalogue. */
export const HEAVY_AUTOCANNONS: Readonly<
  Record<
    string,
    { barrels: number; periodMs: number; damage: number; heatJ: number }
  >
> = {
  "autocannon.lg": { barrels: 3, periodMs: 750, damage: 240, heatJ: 27000 },
  // First proposal (#1047): 467 damage a second against 320 of the LG.
  "autocannon.xl": { barrels: 4, periodMs: 900, damage: 420, heatJ: 50000 },
};
/** Weapons with no published shot heat use their rated thermal load. */
export function weaponCycle(
  component: ShipComponentDefinition,
  mode?: string,
  nextBarrel = 0,
  coolant = 1,
) {
  const weapon = component.weapon!;
  const heavy = HEAVY_AUTOCANNONS[component.id];
  const salvo = !!heavy && mode === "salvo";
  const count = salvo ? heavy.barrels : 1;
  const pd = component.kind === "point-defense";
  const cooldownMs = pd
    ? PDC_BURST.periodMs
    : heavy
      ? heavy.periodMs * count
      : Math.max(400, Math.ceil(60000 / Math.max(1, weapon.shotsPerMinute)));
  const energyPerShotJ = weaponPulseJ(component);
  const thermalW = component.heat.activeKw * 1000;
  const heatPerShotJ = heavy
    ? heavy.heatJ * count
    : weapon.heatPerShotKj * 1000 || (thermalW * cooldownMs) / 1000;
  const heatCapacityJ = Math.max(thermalW * 8, (heatPerShotJ / count) * 6);
  const coolingW =
    thermalW *
    (component.kind === "laser-cannon" && energyPerShotJ > 0 ? 0.65 : 1) *
    (0.2 + 0.8 * Math.max(0, Math.min(1, coolant)));
  const chargeMs =
    component.kind === "railgun"
      ? component.sizeClass === "LG"
        ? 2400
        : 1500
      : component.kind === "laser-cannon"
        ? component.sizeClass === "LG"
          ? 900
          : component.sizeClass === "MD"
            ? 600
            : 400
        : 0;
  const holdHeatW =
    chargeMs > 0
      ? Math.max(heatPerShotJ / (chargeMs / 1000), heatCapacityJ / 8)
      : 0;
  return {
    mode: heavy ? (salvo ? "salvo" : "rotating") : "single",
    barrelCount: heavy?.barrels ?? 1,
    barrelMask: heavy
      ? salvo
        ? (1 << heavy.barrels) - 1
        : 1 << nextBarrel
      : 0,
    nextBarrel: heavy ? (nextBarrel + count) % heavy.barrels : 0,
    cooldownMs,
    // Part of the cooldown, so charging does not change the sustained rate.
    chargeMs,
    holdHeatW,
    graceMs: pd ? PDC_GRACE_MS : 0,
    // Damage per second is independent of how many rounds share a burst.
    damagePerShot: pd
      ? (weapon.damagePerShot * 0.5 * cooldownMs) / 90
      : heavy
        ? heavy.damage * count
        : weapon.damagePerShot * weapon.projectilesPerShot,
    roundsPerShot: pd ? PDC_BURST.rounds : heavy ? count : weapon.roundsPerShot,
    energyPerShotJ,
    heatPerShotJ,
    heatCapacityJ,
    coolingW,
  };
}

export function remainingWeaponHeat(
  cycle: { heatJ: number; updatedMicros: bigint } | null | undefined,
  now: bigint,
  coolingW: number,
) {
  if (!cycle) return 0;
  return Math.max(
    0,
    cycle.heatJ -
      (coolingW * Math.max(0, Number(now - cycle.updatedMicros))) / 1e6,
  );
}

/** A direct round cuts one track. A proximity shell fuses by the nearest
 * track and throws fragments across the larger authored kill radius. */
export function interceptOrdnance<T extends { x: number; y: number }>(
  origin: P2,
  angle: number,
  limit: number,
  radius: number,
  tracks: readonly T[],
  clear: (track: T) => boolean,
) {
  const dx = -Math.sin(angle),
    dy = Math.cos(angle);
  const fuse = radius > 0 ? radius * 0.5 : 0.85;
  let distanceM = limit;
  let first: T | undefined;
  for (const track of tracks) {
    const x = track.x - origin[0],
      y = track.y - origin[1];
    const along = x * dx + y * dy;
    if (
      along <= 0 ||
      along >= distanceM ||
      Math.abs(x * dy - y * dx) > fuse ||
      !clear(track)
    )
      continue;
    first = track;
    distanceM = along;
  }
  if (!first) return;
  const x = origin[0] + dx * distanceM,
    y = origin[1] + dy * distanceM;
  return {
    distanceM,
    hits:
      radius > 0
        ? tracks.filter(
            (t) => Math.hypot(t.x - x, t.y - y) <= radius && clear(t),
          )
        : [first],
  };
}

/** A deck shot has a depth as well as a bearing. Only the visible footprint
 * under the cursor is a target. Higher hardware on the near side can mask it. */
export function exposedPart(
  doc: ShipPrefabDocumentV1,
  objects: readonly PrefabShipObject[],
  cursor: P2,
  disabled: ReadonlySet<string>,
  from?: P2,
  tolerance = 0,
) {
  const outside = objects.filter(
    (o) =>
      o.kind === "component" &&
      (o.attach === "top" || o.attach === "face") &&
      !disabled.has(o.id),
  );
  let chosen: PrefabShipObject | undefined;
  let best = Infinity;
  for (const part of outside) {
    const gap = partDistanceM(doc, part, cursor);
    if (gap > tolerance) continue;
    const distance = gap || 0;
    if (
      distance < best ||
      (distance === best && part.max[2] > (chosen?.max[2] ?? -Infinity))
    ) {
      chosen = part;
      best = distance;
    }
  }
  if (!chosen || !from) return chosen;
  const [ox, oy] = prefabOrigin(doc),
    start = [ox + from[1], oy - from[0]],
    delta = [cursor[1] - from[1], from[0] - cursor[0]];
  let nearest = 1,
    hit = chosen;
  for (const part of outside) {
    if (part.max[2] <= chosen.max[2]) continue;
    let enter = 0,
      leave = 1;
    for (const axis of [0, 1] as const) {
      const a = part.min[axis] - start[axis]!,
        b = part.max[axis] - start[axis]!,
        d = delta[axis]!;
      if (Math.abs(d) < 1e-9) {
        if (a > 0 || b < 0) leave = -1;
        continue;
      }
      enter = Math.max(enter, Math.min(a / d, b / d));
      leave = Math.min(leave, Math.max(a / d, b / d));
    }
    if (enter <= leave && enter < nearest) {
      nearest = enter;
      hit = part;
    }
  }
  return hit;
}
