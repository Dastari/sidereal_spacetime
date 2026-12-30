import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  mountDamageFactor,
  mountEffectiveRange,
  mountTraceRange,
  type MissileVariant,
} from "@sidereal/sim/ship-defense";
import { mountBears, type PilotMount } from "./helm-aim";

type Point = { x: number; y: number };
export type RadarContact = Point & { shipId: string; name: string };

// Transform the actual barrel plane into normalized screen coordinates.
// Homogeneous clipping avoids drawing through the horizon on oblique cameras.
export function fireEnvelope(
  m: EnvelopeMount,
  variant: MissileVariant,
  matrix: Matrix,
  cursor: Point | undefined,
) {
  const a = matrix.m,
    h = m.height;
  function project(x: number, y: number) {
    const w = a[3] * x + a[7] * h - a[11] * y + a[15];
    if (w < 0.001) return;
    return {
      x: 0.5 + (0.5 * (a[0] * x + a[4] * h - a[8] * y + a[12])) / w,
      y: 0.5 - (0.5 * (a[1] * x + a[5] * h - a[9] * y + a[13])) / w,
    };
  }
  const origin = project(m.x, m.y);
  if (!origin) return;
  const range = mountTraceRange(m, variant),
    effective = mountEffectiveRange(m, variant);
  const half = (m.arcDeg * Math.PI) / 360;
  const polar = (angle: number, distance: number) =>
    project(m.x - Math.sin(angle) * distance, m.y + Math.cos(angle) * distance);
  const edge = (angle: number) => {
    const far = polar(angle, range);
    if (far) return far;
    let d = range;
    while (d > 0.1) {
      d *= 0.8;
      const p = polar(angle, d);
      if (p) return p;
    }
    return origin;
  };
  const distance = cursor ? Math.hypot(cursor.x - m.x, cursor.y - m.y) : 0;
  const inside = mountBears(m, cursor);
  const pointer = cursor && project(cursor.x, cursor.y);
  const sample = (radius: number) => {
    const n = Math.max(10, Math.ceil(m.arcDeg / 5));
    return Array.from({ length: n + 1 }, (_, i) =>
      polar(m.boresightRad + half * ((2 * i) / n - 1), radius),
    );
  };
  const angle = cursor
    ? Math.atan2(m.x - cursor.x, cursor.y - m.y) - m.boresightRad
    : 0;
  const offset = Math.atan2(Math.sin(angle), Math.cos(angle));
  return {
    component: m.component,
    charge: m.charge,
    // Position in the sampled barrel arc, independent of the camera angle.
    aimFraction:
      cursor && half
        ? Math.max(0, Math.min(1, 0.5 + offset / (2 * half)))
        : undefined,
    origin,
    pointer,
    inside,
    range,
    effective,
    distance,
    arc: m.arcDeg,
    damage: inside ? mountDamageFactor(m, distance, variant) : 0,
    edges:
      half < Math.PI
        ? [edge(m.boresightRad - half), edge(m.boresightRad + half)]
        : [],
    outer: sample(range),
    inner: sample(effective),
  };
}

export type EnvelopeMount = PilotMount & {
  variant?: MissileVariant;
  charge?: number;
};
/** One cone per selected mount. The first mount that bears owns the cursor
 * readout if it can reach the pointer. A pinned mount always leads.
 * `bearing` counts mounts in both arc and range. An all-round mount has no limits to
 * draw: it shows only while it owns the readout. */
export function fireEnvelopes(
  mounts: readonly EnvelopeMount[],
  pinned: boolean,
  matrix: Matrix,
  cursor: (mount: string) => Point | undefined,
) {
  const all = mounts.flatMap((m) => {
    const cone = fireEnvelope(
      m,
      m.variant ?? "standard",
      matrix,
      cursor(m.mount),
    );
    return cone ? [cone] : [];
  });
  // Check each pivot and payload. Keep an in-arc lead for the out-of-range
  // warning if none can reach. Manual aim still follows the bearing alone.
  const inRange = all.filter((f) => f.inside && f.distance <= f.range);
  const main = pinned
    ? all[0]
    : (inRange[0] ?? all.find((f) => f.inside) ?? all[0]);
  return (
    main && {
      ...main,
      others: all.filter((f) => f !== main && f.edges.length > 0),
      bearing: { count: inRange.length, of: all.length },
    }
  );
}

export type LockRefusal = "Out of arc" | "Out of range";
/** Why no selected launcher can lock this ship, by the server's own rule. The
 * server also checks line of sight and sensors, so it may still refuse. */
export function lockRefusal(
  mounts: readonly EnvelopeMount[],
  ship: Point & { heading: number },
  target: Point,
): LockRefusal | undefined {
  const dx = target.x - ship.x,
    dy = target.y - ship.y,
    c = Math.cos(ship.heading),
    s = Math.sin(ship.heading);
  const local = { x: dx * c + dy * s, y: dy * c - dx * s };
  const bearing = mounts.filter(
    (m) => m.variant && m.variant !== "standard" && mountBears(m, local),
  );
  if (!bearing.length) return "Out of arc";
  return bearing.some(
    (m) =>
      Math.hypot(local.x - m.x, local.y - m.y) <= mountTraceRange(m, m.variant),
  )
    ? undefined
    : "Out of range";
}

export function projectContacts(
  contacts: readonly RadarContact[],
  origin: Point,
  transform: Matrix,
  position: (id: string) => Vector3 | undefined,
  refusal?: (contact: RadarContact) => LockRefusal | undefined,
) {
  const out = [];
  for (const contact of contacts) {
    const v =
      position(contact.shipId) ??
      new Vector3(contact.x - origin.x, 0, origin.y - contact.y);
    const a = transform.m;
    if (a[3] * v.x + a[7] * v.y + a[11] * v.z + a[15] <= 0) continue;
    const p = Vector3.TransformCoordinates(v, transform);
    if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1) continue;
    out.push({
      id: contact.shipId,
      name: contact.name,
      x: 0.5 + p.x / 2,
      y: 0.5 - p.y / 2,
      distance: Math.hypot(v.x, v.z),
      refusal: refusal?.(contact),
    });
  }
  return out;
}
