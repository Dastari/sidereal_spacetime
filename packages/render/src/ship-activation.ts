import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  prefabOrigin,
  prefabMountArcs,
  type ShipPrefabDocumentV1,
  type PrefabComponentCatalog,
} from "@sidereal/content/ship-prefab";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";

import {
  createCombatBatch,
  Shape,
  type CombatBatch,
} from "./ship-activation-batch";

export type MountEvent = {
  key: string;
  shipId: string;
  mountId: string;
  sequence: bigint;
  activatedMicros: bigint;
  /** Ship XY, zero fore, positive toward port. Absent on legacy events. */
  localHeading?: number;
  distanceM?: number;
  hit?: boolean;
  componentId?: string;
};
type Target = {
  root: TransformNode;
  doc: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
  activeMounts?(
    ids: ReadonlySet<string>,
    headings: ReadonlyMap<string, number>,
  ): void;
};
export type MountFrame = {
  /** World XY at the render origin. */
  x: number;
  y: number;
  aim?: ReadonlyMap<string, number>;
  pixelsPerM?: number;
};
type Origin = {
  x: number;
  y: number;
  z: number;
  rest: number;
  tip: number;
  component: string;
  id: string;
};

const BURST_SPACING_MS = 35;
const BURST_STREAKS = 11;
const MAX_BURSTS = 48;
const FLASH_MS = 135;
const AMBER = 0xff8019;
const CYAN = 0x22ceff;

function mountOrigins(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const [ox, oy] = prefabOrigin(doc);
  const arcs = new Map(
    prefabMountArcs(doc, catalog).map((arc) => [arc.mount, arc]),
  );
  const origins = new Map<string, Origin>();
  for (const obj of prefabShipObjects(doc, catalog)) {
    if (obj.attach !== "top" || !obj.componentId) continue;
    const arc = arcs.get(obj.sourceId);
    // The asymmetric envelope is offset from the authored yaw pivot.
    const [fore, port] = arc?.at ?? [
      (obj.min[0] + obj.max[0]) * 0.5,
      (obj.min[1] + obj.max[1]) * 0.5,
    ];
    const rest = arc?.boresightRad ?? 0;
    const tip =
      Math.abs(Math.cos(rest)) > 0.5
        ? Math.max(obj.max[0] - fore, fore - obj.min[0])
        : Math.max(obj.max[1] - port, port - obj.min[1]);
    origins.set(obj.sourceId, {
      x: oy - port,
      y: obj.min[2] + (obj.max[2] - obj.min[2]) * 0.62,
      z: ox - fore,
      rest,
      tip,
      component: obj.componentId,
      id: obj.id,
    });
  }
  return { catalog, origins };
}

function pattern(id: string) {
  if (/missile|torpedo/.test(id)) return "missile";
  if (/laser|beam/.test(id)) return "beam";
  if (/railgun|plasma/.test(id)) return "bolt";
  return "burst";
}
type Pulse = { x: number; z: number; dx: number; dz: number; length: number };
type Burst = {
  event: MountEvent;
  origin: Origin;
  root: TransformNode | undefined;
  type: ReturnType<typeof pattern>;
  start: number;
  hit: boolean;
  travel: number;
  release: number;
  tip: number;
  launched: number;
  pulses: Pulse[];
  endX: number;
  endZ: number;
};
function rig() {
  return { active: new Set<string>(), headings: new Map<string, number>() };
}
function impact(
  batch: CombatBatch,
  x: number,
  y: number,
  z: number,
  radius: number,
  colour: number,
  t: number,
) {
  const intensity = 1 - t;
  batch.flash(x, y, z, radius * (1.2 + 0.55 * t), colour, 1.7 * intensity);
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4 + t * 0.28,
      dx = Math.sin(a),
      dz = Math.cos(a);
    const span = radius * (0.6 + (i % 3) * 0.28);
    batch.strip(
      Shape.Tracer,
      x + dx * t * span,
      y,
      z + dz * t * span,
      dx,
      dz,
      span * (0.35 + t) * intensity,
      0.085 * radius,
      colour,
      intensity,
    );
  }
}

function flight(
  batch: CombatBatch,
  burst: Burst,
  p: Pulse,
  frame: MountFrame,
  t: number,
  scale: number,
) {
  const { dx, dz, length } = p,
    x = p.x - frame.x,
    z = p.z + frame.y,
    y = burst.origin.y;
  if (burst.type === "beam") {
    batch.strip(
      Shape.Beam,
      x,
      y,
      z,
      dx,
      dz,
      length,
      0.43 * scale,
      CYAN,
      1.35 * (1 - t * t),
    );
    batch.strip(
      Shape.Beam,
      x,
      y,
      z,
      dx,
      dz,
      length,
      0.98 * scale,
      0x0368ff,
      0.25 * (1 - t),
    );
    return;
  }
  if (burst.type === "missile") {
    const body = Math.min(length, 0.9 * scale);
    const travelled = (length - body) * t * (0.28 + 0.72 * t);
    const bx = x + dx * travelled,
      bz = z + dz * travelled;
    const trail = Math.min(travelled, 12 * scale);
    batch.strip(
      Shape.Trail,
      bx - dx * trail,
      y,
      bz - dz * trail,
      dx,
      dz,
      trail,
      0.52 * scale,
      0x679ceb,
      0.6,
    );
    batch.flash(bx, y, bz, 0.54 * scale, AMBER, 1.35);
    batch.strip(Shape.Missile, bx, y, bz, dx, dz, body, 0.25 * scale, 0xff7244);
    return;
  }
  const bolt = burst.type === "bolt";
  const size = Math.min(
    length,
    Math.max(0.55, Math.min(length * 0.15, (bolt ? 8 : 4.5) * scale)),
  );
  const tail = (length - size) * t;
  batch.strip(
    Shape.Tracer,
    x + dx * tail,
    y,
    z + dz * tail,
    dx,
    dz,
    size,
    (bolt ? 0.28 : 0.155) * scale,
    bolt ? 0x66aeff : 0xffa135,
    1.7,
  );
}

interface BurstFrame {
  frame: MountFrame;
  own?: string;
  scale: number;
  reduced: boolean;
  local: ReturnType<typeof rig>;
  remotes: Map<string, ReturnType<typeof rig>>;
}

function drawBurst(
  batch: CombatBatch,
  b: Burst,
  root: TransformNode,
  elapsed: number,
  pass: BurstFrame,
) {
  const { frame, own, scale, reduced, local, remotes } = pass;
  const { event, origin, hit } = b;
  const yaw = root.rotation.y,
    c = Math.cos(yaw),
    s = Math.sin(yaw);
  const x = frame.x + root.position.x + c * origin.x + s * origin.z;
  const z = -frame.y + root.position.z - s * origin.x + c * origin.z;
  const y = origin.y;
  // The endpoint stays in space when the camera rebases or the ship
  // turns. New streaks start at the live muzzle; older ones coast.
  const range = Math.hypot(b.endX - x, b.endZ - z);
  // Local tracking is already slew-limited by the helm. A delayed
  // acknowledgement must never rewind the player's turret to an old
  // angle. Keep its accepted endpoint independent of cursor movement.
  const aim = event.shipId === own ? frame.aim?.get(origin.id) : undefined;
  const tracking = aim !== undefined && Number.isFinite(aim);
  const bearing = tracking
    ? yaw + aim
    : range
      ? Math.atan2(x - b.endX, z - b.endZ)
      : yaw + (event.localHeading ?? origin.rest);
  const tip = Math.min(range, b.tip);
  const mx = x - Math.sin(bearing) * tip,
    mz = z - Math.cos(bearing) * tip;
  const colour = b.type === "beam" ? CYAN : AMBER;
  if (reduced) {
    batch.flash(mx - frame.x, y, mz + frame.y, 0.42 * scale, colour, 0.7);
    if (hit)
      batch.flash(
        b.endX - frame.x,
        y,
        b.endZ + frame.y,
        0.6 * scale,
        colour,
        0.8,
      );
    return;
  }
  const held = b.type === "beam" ? b.travel : b.release + 65;
  if (elapsed < held) {
    let controls = local;
    if (event.shipId !== own) {
      controls = remotes.get(event.shipId) ?? rig();
      remotes.set(event.shipId, controls);
    }
    if (!controls.active.has(origin.id)) {
      controls.active.add(origin.id);
      if (!tracking)
        controls.headings.set(origin.id, bearing - yaw - origin.rest);
    }
    const intensity =
      b.type === "beam"
        ? 1 - elapsed / b.travel
        : 0.42 + 0.58 * (1 - (elapsed % BURST_SPACING_MS) / BURST_SPACING_MS);
    batch.flash(
      mx - frame.x,
      y,
      mz + frame.y,
      0.84 * scale,
      colour,
      intensity * 1.5,
    );
  }
  const count = 1 + Math.floor(Math.min(elapsed, b.release) / BURST_SPACING_MS);
  for (let k = 0; k < count; k++) {
    const age = elapsed - k * BURST_SPACING_MS;
    if (k >= b.launched || b.type === "beam") {
      const p = (b.pulses[k] ??= { x: 0, z: 0, dx: 0, dz: 0, length: 0 });
      p.x = mx;
      p.z = mz;
      p.length = Math.hypot(b.endX - mx, b.endZ - mz);
      p.dx = p.length ? (b.endX - mx) / p.length : 0;
      p.dz = p.length ? (b.endZ - mz) / p.length : 0;
      b.launched = k + 1;
    }
    if (age < b.travel)
      flight(batch, b, b.pulses[k], frame, age / b.travel, scale);
  }
  if (hit) {
    const since = elapsed - (b.type === "beam" ? 0 : b.travel);
    if (since >= 0) {
      const t =
        b.type === "beam"
          ? elapsed / b.travel
          : since < b.release
            ? (since % (BURST_SPACING_MS * 3)) / FLASH_MS
            : (since - b.release) / FLASH_MS;
      impact(
        batch,
        b.endX - frame.x,
        y,
        b.endZ + frame.y,
        (b.type === "missile" ? 2.4 : 1.05) * scale,
        colour,
        t,
      );
    }
  }
}

// One authoritative event can present a whole burst. Cosmetic streaks never
// submit commands, consume ammo, choose a hit or extend the accepted range.
export function createMountEffects(scene: Scene) {
  const seen = new Map<string, bigint>();
  const local = rig();
  const remotes = new Map<string, ReturnType<typeof rig>>();
  const origins = new WeakMap<
    ShipPrefabDocumentV1,
    ReturnType<typeof mountOrigins>
  >();
  const pass: BurstFrame = {
    frame: { x: 0, y: 0 },
    scale: 1,
    reduced: false,
    local,
    remotes,
  };
  const pool: Burst[] = [];
  const idle: Burst[] = [];
  let previousOwn: string | undefined,
    initialized = false;
  let batch: CombatBatch | undefined;
  function layout(target: Target) {
    const { doc, catalog } = target;
    let entry = origins.get(doc);
    if (entry?.catalog !== catalog) {
      entry = mountOrigins(doc, catalog);
      origins.set(doc, entry);
    }
    return entry.origins;
  }
  return {
    active: local.active,
    headings: local.headings,
    update(
      events: readonly MountEvent[],
      own: string | undefined,
      resolve: (id: string) => Target | undefined,
      now: number,
      reduced: boolean,
      wallMs = Date.now(),
      frame: MountFrame = { x: 0, y: 0 },
    ) {
      local.active.clear();
      if (own !== previousOwn || reduced) {
        local.headings.clear();
        previousOwn = own;
      }
      for (const remote of remotes.values()) remote.active.clear();
      if (own && frame.aim?.size) {
        const self = resolve(own);
        if (self) {
          batch ??= createCombatBatch(scene);
          for (const obj of layout(self).values()) {
            const aim = frame.aim.get(obj.id);
            if (aim !== undefined && Number.isFinite(aim))
              local.headings.set(obj.id, aim - obj.rest);
          }
        }
      }
      pass.frame = frame;
      pass.own = own;
      pass.reduced = reduced;
      pass.scale = Math.min(5, Math.max(1, 22 / (frame.pixelsPerM || 22)));
      for (const event of events) {
        if ((seen.get(event.key) ?? -1n) >= event.sequence) continue;
        seen.set(event.key, event.sequence);
        if (
          !initialized ||
          Math.abs(wallMs - Number(event.activatedMicros) / 1000) > 1500
        )
          continue;
        const target = resolve(event.shipId);
        const origin = target && layout(target).get(event.mountId);
        if (!target || !origin) continue;
        const heading = event.localHeading ?? origin.rest;
        const range = event.distanceM ?? 18.65;
        if (!Number.isFinite(heading) || !Number.isFinite(range) || range < 0)
          continue;
        // Reserve room for the local player even during a dense encounter.
        if (
          pool.length >= (event.shipId === own ? MAX_BURSTS : MAX_BURSTS - 12)
        )
          continue;
        const root = target.root,
          yaw = root.rotation.y,
          c = Math.cos(yaw),
          s = Math.sin(yaw);
        const type = pattern(event.componentId ?? origin.component);
        const b = idle.pop() ?? ({ pulses: [] as Pulse[] } as Burst);
        b.event = event;
        b.origin = origin;
        b.root = root;
        b.type = type;
        b.start = now;
        b.hit = event.hit === true && event.distanceM !== undefined;
        b.launched = 0;
        b.release =
          type === "burst" ? (BURST_STREAKS - 1) * BURST_SPACING_MS : 0;
        b.travel =
          type === "beam"
            ? 220
            : type === "missile"
              ? Math.min(2150, 360 + range * 4)
              : Math.min(1600, 125 + range * 1.45);
        b.tip = Math.min(origin.tip, range);
        b.endX =
          frame.x +
          root.position.x +
          c * origin.x +
          s * origin.z -
          Math.sin(yaw + heading) * range;
        b.endZ =
          -frame.y +
          root.position.z -
          s * origin.x +
          c * origin.z -
          Math.cos(yaw + heading) * range;
        pool.push(b);
        batch ??= createCombatBatch(scene);
      }
      initialized = true;
      if (seen.size > events.length)
        for (const key of seen.keys())
          if (!events.some((e) => e.key === key)) seen.delete(key);
      for (let i = pool.length - 1; i >= 0; i--) {
        const b = pool[i],
          { event, root } = b;
        const elapsed = Math.max(0, now - b.start);
        const target = resolve(event.shipId);
        const arrival = b.release + b.travel;
        const lifetime = reduced
          ? 160
          : arrival + (b.hit && b.type !== "beam" ? FLASH_MS : 0);
        if (
          !target ||
          target.root !== root ||
          root.isDisposed() ||
          elapsed >= lifetime
        ) {
          // Keep pulse storage, never a retired ship scene graph.
          b.root = undefined;
          idle.push(b);
          pool.splice(i, 1);
          continue;
        }
        drawBurst(batch!, b, root, elapsed, pass);
      }
      for (const [id, remote] of remotes) {
        resolve(id)?.activeMounts?.(remote.active, remote.headings);
        if (!remote.active.size) remotes.delete(id);
      }
      return batch?.flush() ?? false;
    },
  };
}
