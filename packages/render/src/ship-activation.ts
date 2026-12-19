import {
  createOrdnance,
  type MissileEvent,
  type OrdnanceImpactEvent,
} from "./ship-ordnance";
import { createShieldWaves, type ShieldImpactEvent } from "./ship-shield-wave";
import type { RoundEmitter } from "./game-sound-rounds";
export type { MissileEvent, OrdnanceImpactEvent, ShieldImpactEvent };
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  prefabOrigin,
  prefabMountArcs,
  type ShipPrefabDocumentV1,
  type PrefabComponentCatalog,
} from "@sidereal/content/ship-prefab";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { orbitalSockets } from "./orbital-sockets";
import {
  prefabShipObjects,
  prefabComponentDefinition,
} from "@sidereal/sim/prefab-deck-objects";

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
  /** Matched by ship, mount and accepted sequence. Bits 0,1,2 are
   * lower left, lower right and raised centre respectively. */
  barrelMask?: number;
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
  round?: RoundEmitter;
  /** Hidden roof mounts still have world-space muzzle locations on deck. */
  cabin?: Target;
  pixelsPerM?: number;
  missiles?: readonly MissileEvent[];
  ordnanceImpacts?: readonly OrdnanceImpactEvent[];
  shieldImpacts?: readonly ShieldImpactEvent[];
};
type Origin = {
  x: number;
  y: number;
  z: number;
  rest: number;
  tip: number;
  component: string;
  deck: number;
  sockets: Vector3[];
  id: string;
};

const BURST_SPACING_MS = 35;
const BURST_STREAKS = 11;
const MAX_BURSTS = 48;
const FLASH_MS = 135;
const AMBER = 0xff8019;
const CYAN = 0x22ceff;

// Use the same authored lens centres as Atlas, measured in the local
// frame before the yaw joint. The roof axis is -Z. Keep rotary PDC
// streaks on their hub; individual rotating sub-barrels are subpixel.
function muzzleSockets(id: string, deck: number, y: number, tip: number) {
  const envelope = prefabComponentDefinition(id)?.mount.envelopeM;
  if (
    !envelope ||
    !/^(autocannon|flak-cannon|laser-cannon|railgun|plasma-turret)\./.test(id)
  )
    return [new Vector3(0, y, -tip)];
  const [min, max] = envelope;
  return orbitalSockets(
    "module." + id,
    new Vector3(min[0], deck + min[2], -max[1]),
    new Vector3(max[0], deck + max[2], -min[1]),
  );
}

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
    const y = obj.min[2] + (obj.max[2] - obj.min[2]) * 0.62;
    origins.set(obj.sourceId, {
      x: oy - port,
      y,
      deck: obj.min[2],
      sockets: muzzleSockets(obj.componentId, obj.min[2], y, tip),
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
  if (id === "autocannon.lg") return "heavy";
  if (/missile|torpedo/.test(id)) return "launch";
  if (/laser|beam/.test(id)) return "beam";
  if (/railgun|plasma/.test(id)) return "bolt";
  return "burst";
}
type Pulse = {
  y: number;
  x: number;
  z: number;
  dx: number;
  dz: number;
  length: number;
};
type Burst = {
  event: MountEvent;
  origin: Origin;
  root: TransformNode | undefined;
  type: ReturnType<typeof pattern>;
  start: number;
  hit: boolean;
  travel: number;
  release: number;
  reach: number;
  sockets: Vector3[];
  launched: number;
  pulses: Pulse[];
  sampleMs: number;
  sampleX: number;
  sampleZ: number;
  sampleBearing: number;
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
    y = p.y;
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
  // The launch event animates the pod only. All in-flight motion and
  // detonations come from separately scoped ordnance rows.
  if (burst.type === "launch") return;
  if (burst.type === "heavy") {
    const size = Math.min(
      length,
      Math.max(1.05, Math.min(length * 0.11, 4.2 * scale)),
    );
    const tail = (length - size) * t;
    batch.strip(
      Shape.Shell,
      x + dx * tail,
      y,
      z + dz * tail,
      dx,
      dz,
      size,
      0.385 * scale,
      0xff600f,
      1.95,
    );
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
  batch: CombatBatch | undefined,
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
  const y = b.sockets.length === 1 ? b.sockets[0].y : origin.y;
  // Server contacts stay fixed through camera rebases and hull turns.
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
  const colour =
    b.type === "beam" ? CYAN : b.type === "bolt" ? 0x82baff : AMBER;
  const heavy = b.type === "heavy";
  const held = b.type === "beam" ? b.travel : heavy ? 115 : b.release + 65;
  if (batch && !reduced && elapsed < held) {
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
  }
  const burst = b.type === "burst";
  const count = burst
    ? 1 + Math.floor(Math.min(elapsed, b.release) / BURST_SPACING_MS)
    : b.sockets.length;
  const sin = Math.sin(bearing),
    cos = Math.cos(bearing);
  for (let k = 0; k < count; k++) {
    const age = burst ? elapsed - k * BURST_SPACING_MS : elapsed;
    const barrel = b.sockets[k % b.sockets.length];
    const tip = Math.min(range, -barrel.z);
    const mx = x - sin * tip + cos * barrel.x;
    const mz = z - cos * tip - sin * barrel.x;
    if (batch && reduced && elapsed < 160) {
      if (!burst || k === count - 1)
        batch.flash(
          mx - frame.x,
          barrel.y,
          mz + frame.y,
          0.42 * scale,
          colour,
          0.7,
        );
    }
    const flashTime = burst ? 58 : held;
    if (batch && !reduced && age < flashTime) {
      const energy = 1 - age / flashTime;
      // Keep separated optics legible at tactical zoom.
      const flashScale = b.sockets.length > 1 ? Math.min(1.6, scale) : scale;
      batch.flash(
        mx - frame.x,
        barrel.y,
        mz + frame.y,
        (heavy ? 1.22 : 0.84) * flashScale,
        colour,
        energy * (heavy ? 2.05 : 1.5),
      );
      if (heavy)
        batch.strip(
          Shape.Trail,
          mx - frame.x,
          barrel.y,
          mz + frame.y,
          -sin,
          -cos,
          Math.min(2.5 * flashScale * energy, Math.max(0, range - tip)),
          0.55 * flashScale,
          AMBER,
          energy * 1.6,
        );
    }
    if (k >= b.launched || b.type === "beam") {
      const p = (b.pulses[k] ??= { x: 0, y: 0, z: 0, dx: 0, dz: 0, length: 0 });
      p.y = barrel.y;
      p.x = mx;
      p.z = mz;
      let endX = b.endX,
        endZ = b.endZ;
      // The first round carries a confirmed contact. Cosmetic rounds take
      // the live bearing once at release, then coast without cursor steering.
      if (burst && tracking && !(hit && k === 0)) {
        // Several releases can fall between frames. Interpolate world pivots
        // and take the short arc through +/-pi, even across a camera rebase.
        let px = x,
          pz = z,
          angle = bearing;
        if (b.sampleMs >= 0 && elapsed > b.sampleMs && age > 0) {
          const back = Math.min(1, age / (elapsed - b.sampleMs));
          const delta = b.sampleBearing - bearing;
          angle += Math.atan2(Math.sin(delta), Math.cos(delta)) * back;
          px += (b.sampleX - x) * back;
          pz += (b.sampleZ - z) * back;
        }
        const dx = -Math.sin(angle),
          dz = -Math.cos(angle);
        const offset = Math.min(b.reach, -barrel.z);
        p.x = px + dx * offset - dz * barrel.x;
        p.z = pz + dz * offset + dx * barrel.x;
        endX = px + dx * b.reach;
        endZ = pz + dz * b.reach;
      }
      p.length = Math.hypot(endX - p.x, endZ - p.z);
      p.dx = p.length ? (endX - p.x) / p.length : 0;
      p.dz = p.length ? (endZ - p.z) / p.length : 0;
      b.launched = k + 1;
      if (burst || heavy)
        frame.round?.(p, b.travel, age, event.shipId === own, heavy);
    }
    if (batch && !reduced && age < b.travel)
      flight(
        batch,
        b,
        b.pulses[k],
        frame,
        age / b.travel,
        heavy && b.sockets.length > 1 ? Math.min(2, scale) : scale,
      );
  }
  if (burst && b.launched < BURST_STREAKS) {
    b.sampleMs = tracking ? elapsed : -1;
    b.sampleX = x;
    b.sampleZ = z;
    b.sampleBearing = bearing;
  }
  if (!batch) return;
  if (reduced) {
    if (hit && elapsed < 160)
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
        (heavy ? 1.85 : 1.05) * scale,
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
  const ordnance = createOrdnance(),
    shields = createShieldWaves();
  const empty: readonly never[] = [];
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
        seen.delete(event.key);
        seen.set(event.key, event.sequence);
        if (
          !initialized ||
          Math.abs(wallMs - Number(event.activatedMicros) / 1000) > 1500
        )
          continue;
        const cabin = event.shipId === own ? frame.cabin : undefined;
        const target = cabin ?? resolve(event.shipId);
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
        const component = event.componentId ?? origin.component;
        const type = pattern(component);
        if (cabin && (!frame.round || (type !== "burst" && type !== "heavy")))
          continue;
        const b = idle.pop() ?? ({ pulses: [] as Pulse[] } as Burst);
        b.event = event;
        b.origin = origin;
        b.root = root;
        b.type = type;
        b.start = now;
        b.hit =
          type !== "launch" &&
          event.hit === true &&
          event.distanceM !== undefined;
        b.launched = 0;
        b.sampleMs = -1;
        b.reach = range;
        b.release =
          type === "burst" ? (BURST_STREAKS - 1) * BURST_SPACING_MS : 0;
        b.travel =
          type === "beam"
            ? 220
            : type === "launch"
              ? 105
              : type === "heavy"
                ? Math.min(1800, 205 + range * 3.2)
                : Math.min(1600, 125 + range * 1.45);
        const sockets =
          component === origin.component
            ? origin.sockets
            : muzzleSockets(component, origin.deck, origin.y, origin.tip);
        if (type === "heavy") {
          // Older or not-yet-joined traces get a single rotating barrel,
          // never an invented broadside.
          const mask =
            (event.barrelMask ?? 0) & 7 ||
            1 << Number((event.sequence > 0n ? event.sequence - 1n : 0n) % 3n);
          b.sockets = sockets.filter((_, i) => mask & (1 << i));
        } else b.sockets = sockets;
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
      }
      initialized = true;
      // Retain recent sequences across brief visibility gaps. Removing a
      // trace from the view must not let its whole burst play a second time.
      if (seen.size > Math.max(512, events.length)) {
        const visible = new Set(events.map((event) => event.key));
        for (const key of seen.keys()) {
          if (!visible.has(key)) seen.delete(key);
          if (seen.size <= Math.max(512, events.length)) break;
        }
      }
      for (let i = pool.length - 1; i >= 0; i--) {
        const b = pool[i],
          { event, root } = b;
        const elapsed = Math.max(0, now - b.start);
        const cabin = event.shipId === own ? frame.cabin : undefined;
        const target = cabin ?? resolve(event.shipId);
        const arrival = b.release + b.travel;
        const lifetime =
          reduced || cabin
            ? Math.max(160, b.release + BURST_SPACING_MS)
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
        if (!cabin) batch ??= createCombatBatch(scene);
        drawBurst(cabin ? undefined : batch, b, root, elapsed, pass);
      }
      for (const [id, remote] of remotes) {
        resolve(id)?.activeMounts?.(remote.active, remote.headings);
        if (!remote.active.size) remotes.delete(id);
      }
      const missiles = frame.missiles ?? empty,
        impacts = frame.ordnanceImpacts ?? empty,
        fields = frame.shieldImpacts ?? empty;
      if (missiles.length || impacts.length || fields.length)
        batch ??= createCombatBatch(scene);
      if (batch) {
        ordnance(
          missiles,
          impacts,
          frame,
          now,
          wallMs,
          batch,
          pass.scale,
          reduced,
        );
        shields(
          fields,
          frame.cabin
            ? (id) => (id === own ? frame.cabin : resolve(id))
            : resolve,
          now,
          wallMs,
          batch,
          pass.scale,
          reduced,
          frame.cabin ? own : undefined,
        );
      }
      return batch?.flush() ?? false;
    },
  };
}
