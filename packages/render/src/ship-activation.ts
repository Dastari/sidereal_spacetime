import { RAIL_TRAIL, SHELL_TRAIL, SHOT_TRAIL } from "./environment/fog-stir";
import type { AimedTool } from "./mining";
import {
  createOrdnance,
  type MissileEvent,
  type OrdnanceImpactEvent,
} from "./ship-ordnance";
import {
  createShieldWaves,
  shieldTint,
  type ShieldImpactEvent,
  type StationField,
} from "./ship-shield-wave";
import {
  createShieldHazardWaves,
  type ShieldHazardKind,
  type ShieldHazardLoad,
  type ShieldHazardSector,
} from "./ship-shield-hazard";
import { shipFx } from "./ship-breaks";
import type { FightDetail } from "./fight-budget";
import {
  dice,
  SIZE_GAIN,
  type ImpactKind,
  type ShipImpacts,
} from "./ship-impacts";
import type { StruckQuery } from "./struck-surface";
import type { RoundEmitter } from "./game-sound-rounds";
export type {
  MissileEvent,
  OrdnanceImpactEvent,
  ShieldImpactEvent,
  ShieldHazardKind,
  ShieldHazardLoad,
  ShieldHazardSector,
};
import { buildWhenQuiet } from "./shader-keeping";
import { createEmptyTubes, type LoadedTubes } from "./loaded-tubes";
export type { LoadedTubes };
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  prefabOrigin,
  placeMount,
  volumeGeometry,
  prefabMountArcs,
  type ShipPrefabDocumentV1,
  type PrefabComponentCatalog,
} from "@sidereal/content/ship-prefab";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PDC_BURST } from "@sidereal/sim/ship-defense";
import { shipGunMuzzles, sideGunMuzzles } from "./orbital-sockets";
import { gunPlinth } from "./gun-kit/plinths";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { ENERGY_COLOR } from "@sidereal/content/weapon-feel";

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
  /** Matched by ship, mount and accepted sequence. A bit for each barrel, in the
   * order of the muzzles of its model. */
  barrelMask?: number;
};
/** A live server charge. Its sequence is the discharge it will become. */
export type MountChargeEvent = {
  key: string;
  shipId: string;
  mountId: string;
  component: string;
  sequence: bigint;
  localHeading: number;
  startedMicros: bigint;
  readyMicros: bigint;
};
type Target = {
  root: TransformNode;
  activeMounts?(
    ids: ReadonlySet<string>,
    headings: ReadonlyMap<string, number>,
    kicks?: ReadonlyMap<string, number>,
  ): void;
};
type ShipTarget = Target & {
  doc: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
};
/** A station names the places of its guns itself. */
export type StationMounts = Target & {
  mounts: ReadonlyMap<string, MountOrigin>;
};
export type MountFrame = {
  /** World XY at the render origin. */
  x: number;
  y: number;
  aim?: ReadonlyMap<string, number>;
  round?: RoundEmitter;
  /** Hidden roof mounts still have world-space muzzle locations on deck. */
  cabin?: ShipTarget;
  pixelsPerM?: number;
  charges?: readonly MountChargeEvent[];
  missiles?: readonly MissileEvent[];
  ordnanceImpacts?: readonly OrdnanceImpactEvent[];
  /** Launchers that are not full. */
  tubes?: readonly LoadedTubes[];
  shieldImpacts?: readonly ShieldImpactEvent[];
  /** Steady environmental loads on shields (star radiation, plasma/thermal storms). */
  shieldHazards?: readonly ShieldHazardLoad[];
  /** Less-flashing setting (photosensitive players): calmer shield hazard waves. */
  calm?: boolean;
  /** The field of a station's wing, by the id its impacts carry. */
  stationField?: (id: string) => StationField | undefined;
  /** The guns of a station, by the id its shots carry. */
  stationMounts?: (id: string) => StationMounts | undefined;
  /** What is drawn at the end of a shot. Without it every hit is one in open space. */
  struck?: StruckQuery;
  /** What the effects may cost. */
  detail?: FightDetail;
  /** Mining lasers that are on: each turns to its rock and gets the place of its lens. */
  tools?: readonly AimedTool[];
};
export type MountOrigin = {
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

const MAX_BURSTS = 48;
const ALL: FightDetail = { pieces: 1, layers: Infinity };
/** The last picture of a flight may come late; the hit is still seen. */
const LAND_MS = 140;
const BURST_SPACING_MS = PDC_BURST.periodMs / PDC_BURST.rounds;
const BURST_RELEASE_MS = PDC_BURST.periodMs - BURST_SPACING_MS;
// The slug is gone in a fraction of a second. Its ionized wake is not.
const RAIL_TRAIL_MS = 3600;
const RAIL_RECOIL_MS = 1250;
const RAIL_BLUE = 0x4f9bff;
const AMBER = 0xff8019;
const CYAN = 0x22ceff;
const PLASMA = Number.parseInt(ENERGY_COLOR.plasma.slice(1), 16);

// The muzzles of the model in the local frame before the yaw joint. The roof
// axis is -Z. Rotary guns fire from their hub.
export function muzzleSockets(
  id: string,
  deck: number,
  y: number,
  tip: number,
) {
  const side = sideGunMuzzles(id),
    muzzles = side.length ? side : shipGunMuzzles(id);
  if (!muzzles.length) return [new Vector3(0, y, -tip)];
  for (const muzzle of muzzles) muzzle.y += deck;
  return muzzles;
}

/** Where the weapons of a ship stand, and their muzzles. */
export function mountOrigins(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const [ox, oy] = prefabOrigin(doc);
  const arcs = new Map(
    prefabMountArcs(doc, catalog).map((arc) => [arc.mount, arc]),
  );
  const origins = new Map<string, MountOrigin>();
  // Use the exact same anchor and quarter turns as the authored mesh. A tool's
  // asymmetric envelope and its support plate do not define its optical axis.
  const projectors = doc.mounts.filter(
    (m) => m.attach === "top" && /^tractor-projector\./.test(m.component),
  );
  if (projectors.length) {
    const geoms = doc.volumes.map(volumeGeometry);
    for (const mount of projectors) {
      const spec = catalog.get(mount.component);
      if (!spec) continue;
      const { anchor, anchorZ, quarterTurns } = placeMount(
        mount,
        spec,
        geoms,
        doc,
      );
      // orbital_sensors.tractor and orbital_systems_levels.projector scale
      // their glass face by the width in cells. +Y forward maps to -Z.
      const width = spec.cells[0],
        deck = anchorZ / 16,
        tip = width * (/\.t[2-5]\./.test(mount.component) ? 0.16 : 0.159),
        y = deck + 0.84 * width;
      origins.set(mount.id, {
        id: "mount:" + mount.id,
        component: mount.component,
        x: oy - anchor[1],
        z: ox - anchor[0],
        rest: (quarterTurns * Math.PI) / 2,
        deck,
        tip,
        y,
        sockets: [new Vector3(0, y, -tip)],
      });
    }
  }
  for (const obj of prefabShipObjects(doc, catalog)) {
    if (obj.componentId?.startsWith("tractor-projector.")) continue;
    const arc = arcs.get(obj.sourceId),
      side = arc?.heightM;
    if ((obj.attach !== "top" && side === undefined) || !obj.componentId)
      continue;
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
    const deck = side ?? obj.min[2] + gunPlinth(doc.id, obj.sourceId),
      sockets = muzzleSockets(
        obj.componentId,
        deck,
        side ?? deck + (obj.max[2] - obj.min[2]) * 0.62,
        tip,
      );
    origins.set(obj.sourceId, {
      x: oy - port,
      y: sockets[0].y,
      deck,
      sockets,
      z: ox - fore,
      rest,
      tip,
      component: obj.componentId,
      id: obj.id,
    });
  }
  return { catalog, origins };
}

/** The muzzles of the barrels that fired; the first one for a barrel the model lacks. */
export function firedMuzzles<T>(sockets: readonly T[], mask: number): T[] {
  const fired = sockets.filter((_, i) => mask & (1 << i));
  return fired.length ? fired : sockets.slice(0, 1);
}

function pattern(id: string) {
  if (id === "autocannon.lg" || id === "autocannon.xl") return "heavy";
  if (/missile|torpedo/.test(id)) return "launch";
  if (/laser|beam/.test(id)) return "beam";
  if (/railgun/.test(id)) return "rail";
  if (/plasma/.test(id)) return "bolt";
  if (id.startsWith("flak-cannon.")) return "flak";
  return id.startsWith("point-defense.") ? "pdc" : "twin";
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
  origin: MountOrigin;
  root: TransformNode | undefined;
  type: ReturnType<typeof pattern>;
  start: number;
  hit: boolean;
  travel: number;
  release: number;
  reach: number;
  sampleMs: number;
  sampleX: number;
  sampleZ: number;
  sampleBearing: number;
  sockets: Vector3[];
  launched: number;
  pulses: Pulse[];
  endX: number;
  endZ: number;
  /** How many of its rounds have hit. */
  landed: number;
  /** The answer of the shield that stopped it. */
  shield?: ShieldImpactEvent;
};
function rig() {
  return {
    active: new Set<string>(),
    headings: new Map<string, number>(),
    kicks: new Map<string, number>(),
  };
}
type Rig = ReturnType<typeof rig>;
function rigOf(pass: BurstFrame, shipId: string) {
  if (shipId === pass.own) return pass.local;
  const controls = pass.remotes.get(shipId) ?? rig();
  pass.remotes.set(shipId, controls);
  return controls;
}
// A violent stroke, then a slow hydraulic return to battery.
export function railRecoil(ms: number) {
  if (ms < 0 || ms >= RAIL_RECOIL_MS) return 0;
  if (ms < 45) return ms / 45;
  const t = (ms - 45) / (RAIL_RECOIL_MS - 45);
  return (1 - t) ** 2 * (1 + 0.5 * t);
}
function railTrail(
  batch: CombatBatch,
  p: Pulse,
  frame: MountFrame,
  elapsed: number,
  travel: number,
  scale: number,
) {
  const reach = p.length * Math.min(1, elapsed / travel);
  if (reach <= 0) return;
  const segments = 10;
  const at = (i: number, width: number, gain: number, power: number) => {
    const s = (reach * i) / segments;
    // Each point ages from the moment the slug passed it.
    const age = Math.max(0, elapsed - (p.length ? (travel * s) / p.length : 0));
    const t = Math.min(1, age / RAIL_TRAIL_MS);
    const radius = width * scale * (0.45 + 1.9 * Math.sqrt(t));
    return {
      x: p.x - frame.x + p.dx * s,
      z: p.z + frame.y + p.dz * s,
      nx: -p.dz * radius,
      nz: p.dx * radius,
      distance: s,
      energy: gain * (1 - t) ** power,
    };
  };
  for (let i = 0; i < segments; i++) {
    batch.ribbon(
      Shape.Wake,
      p.y,
      at(i, 0.55, 0.62, 1.4),
      at(i + 1, 0.55, 0.62, 1.4),
      RAIL_BLUE,
    );
    batch.ribbon(
      Shape.Wake,
      p.y,
      at(i, 0.14, 1.5, 3.2),
      at(i + 1, 0.14, 1.5, 3.2),
      0xbfe0ff,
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
  if (burst.type === "beam")
    batch.fog.line(
      ...([p.x, -p.z, p.x + dx * length, -p.z - dz * length] as const),
      SHOT_TRAIL,
    );
  else if (burst.type !== "launch")
    batch.fog.trail(
      p,
      ...([p.x + dx * length * t, -p.z - dz * length * t] as const),
      burst.type === "heavy"
        ? SHELL_TRAIL
        : burst.type === "rail"
          ? RAIL_TRAIL
          : SHOT_TRAIL,
    );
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
  const bolt = burst.type === "bolt" || burst.type === "rail";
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
    burst.type === "bolt" ? PLASMA : bolt ? 0x66aeff : 0xffa135,
    1.7,
  );
}

interface BurstFrame {
  frame: MountFrame;
  own?: string;
  scale: number;
  reduced: boolean;
  local: Rig;
  remotes: Map<string, Rig>;
  impacts: ShipImpacts;
  now: number;
  shieldAt(b: Burst): ShieldImpactEvent | undefined;
}
/** A shield answers in the same step of the server as the shot, and where it ends. */
const SAME_STEP_MICROS = 120_000n,
  SAME_PLACE_M = 4;
const IMPACTS: Record<Burst["type"], ImpactKind | undefined> = {
  ...{ heavy: "shell", beam: "laser", rail: "rail", bolt: "plasma" },
  ...{ flak: "flak", pdc: "point", twin: "gun", launch: undefined },
};
/** Every how many rounds of a burst one is seen to hit. */
const BURST_HIT = 2;
function land(b: Burst, y: number, elapsed: number, pass: BurstFrame) {
  const kind = IMPACTS[b.type];
  if (!kind) return;
  b.shield ??= pass.shieldAt(b);
  const shield = b.shield && shieldTint(b.shield.strength),
    rounds = b.type === "pdc" ? PDC_BURST.rounds / BURST_HIT : 1,
    due =
      b.type === "beam"
        ? 1
        : Math.min(
            rounds,
            Math.floor(
              (elapsed - b.travel) / (BURST_SPACING_MS * BURST_HIT) + 1 + 1e-6,
            ),
          );
  for (; b.landed < due; b.landed++) {
    const from = b.pulses[0],
      l = from && Math.hypot(b.endX - from.x, b.endZ - from.z),
      dx = l ? (b.endX - from.x) / l : 0,
      dz = l ? (b.endZ - from.z) / l : 1,
      // The rounds of a burst do not all hit the same rivet.
      aside = b.landed ? 0.45 * (b.landed % 2 ? 1 : -1) : 0,
      x = b.endX - dz * aside,
      z = b.endZ + dx * aside,
      component = b.event.componentId ?? b.origin.component;
    pass.impacts.add(
      {
        ...{ kind, x, y, z, dx, dz, shield },
        size: SIZE_GAIN[component.split(".").at(-1)!] ?? 1,
        struck:
          shield === undefined
            ? pass.frame.struck?.(x - pass.frame.x, z + pass.frame.y)
            : undefined,
      },
      pass.now,
      pass.frame,
    );
  }
}

function drawBurst(
  batch: CombatBatch | undefined,
  b: Burst,
  root: TransformNode,
  elapsed: number,
  pass: BurstFrame,
) {
  const { frame, own, scale, reduced } = pass;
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
    b.type === "beam"
      ? CYAN
      : b.type === "bolt"
        ? PLASMA
        : b.type === "rail"
          ? 0x82baff
          : AMBER;
  const heavy = b.type === "heavy";
  const rail = b.type === "rail";
  const burst = b.type === "pdc";
  const held =
    b.type === "beam" ? b.travel : rail ? 190 : heavy ? 115 : b.release + 65;
  if (batch && !reduced && rail && elapsed < RAIL_RECOIL_MS)
    rigOf(pass, event.shipId).kicks.set(origin.id, 1.8 * railRecoil(elapsed));
  if (batch && !reduced && elapsed < held) {
    const controls = rigOf(pass, event.shipId);
    if (!controls.active.has(origin.id)) {
      controls.active.add(origin.id);
      if (!tracking)
        controls.headings.set(origin.id, bearing - yaw - origin.rest);
    }
  }
  const count = burst
    ? 1 +
      Math.min(
        PDC_BURST.rounds - 1,
        Math.floor(elapsed / BURST_SPACING_MS + 1e-6),
      )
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
        // Quick guns fire up to nine times a second: small and calm, or the bow flickers white.
        (rail ? 1.9 : heavy ? 1.22 : 0.58) * flashScale,
        colour,
        energy * (rail ? 2.4 : heavy ? 2.05 : 1),
      );
      // Its light on the hull it stands on: one for the whole shot, and faint for quick guns,
      // or three of them flicker a pale bow to white.
      if (k === 0)
        batch.piece(
          Shape.Wash,
          mx - frame.x,
          barrel.y + 0.2,
          mz + frame.y,
          ...([rail ? 9 : heavy ? 7.5 : 3.2, 0, colour] as const),
          ...([energy * (rail || heavy ? 0.35 : 0.12), 0] as const),
        );
      if (heavy || rail)
        batch.strip(
          Shape.Trail,
          mx - frame.x,
          barrel.y,
          mz + frame.y,
          -sin,
          -cos,
          Math.min(
            (rail ? 6 : 2.5) * flashScale * energy,
            Math.max(0, range - tip),
          ),
          0.55 * flashScale,
          colour,
          energy * 1.6,
        );
    }
    if (k >= b.launched || b.type === "beam") {
      const p = (b.pulses[k] ??= { x: 0, y: 0, z: 0, dx: 0, dz: 0, length: 0 });
      p.y = barrel.y;
      p.x = mx;
      p.z = mz;
      let { endX, endZ } = b;
      // The first round carries the confirmed contact. Later rounds take the
      // live bearing once at release, then coast without cursor steering.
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
      if (b.type === "pdc" || b.type === "twin" || b.type === "flak" || heavy)
        frame.round?.(
          p,
          b.travel,
          age,
          event.shipId === own,
          heavy,
          b.type === "flak",
        );
    }
    if (batch && !reduced && smokes(b))
      muzzleSmoke(batch, b.pulses[k], frame, age, heavy ? 1.7 : 1);
    if (batch && !reduced && rail)
      railTrail(batch, b.pulses[k], frame, elapsed, b.travel, scale);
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
  if (burst && b.launched < PDC_BURST.rounds) {
    b.sampleMs = tracking ? elapsed : -1;
    b.sampleX = x;
    b.sampleZ = z;
    b.sampleBearing = bearing;
  }
  if (!batch) return;
  if (hit) land(b, y, elapsed, pass);
}

/** How long the smoke of a big gun hangs before its muzzle. */
const MUZZLE_SMOKE_MS = 1100;
const smokes = ({ type }: Burst) => type === "heavy" || type === "flak";
/** Burnt powder: thrown out with the round, then slower, wider and thinner. */
function muzzleSmoke(
  batch: CombatBatch,
  pulse: Pulse,
  frame: MountFrame,
  age: number,
  size: number,
) {
  const v = age / MUZZLE_SMOKE_MS;
  if (v <= 0 || v >= 1) return;
  for (let i = 0; i < 3; i++) {
    const h = dice(pulse.x * 7 + pulse.z * 3 + i * 11),
      out = (0.5 + (1.6 + 1.5 * i) * (1 - (1 - v) ** 3)) * size,
      aside = (h - 0.5) * size * 1.4 * v;
    batch.piece(
      Shape.Billow,
      pulse.x - frame.x + pulse.dx * out - pulse.dz * aside,
      pulse.y + 0.1,
      pulse.z + frame.y + pulse.dz * out + pulse.dx * aside,
      size * (0.4 + (0.8 + 0.4 * h) * v),
      h * 6.283 + v,
      0x57504e,
      0.5 * (1 - v) ** 1.6 * Math.min(1, v * 14),
      h,
    );
  }
}

// Energy climbs the rails and gathers at the muzzle that will fire next.
function drawCharge(
  batch: CombatBatch,
  charge: MountChargeEvent,
  origin: MountOrigin,
  sockets: readonly Vector3[],
  root: TransformNode,
  now: number,
  progress: number,
  pass: BurstFrame,
) {
  const { frame, own, scale, reduced } = pass;
  const aim = charge.shipId === own ? frame.aim?.get(origin.id) : undefined;
  const tracking = aim !== undefined && Number.isFinite(aim);
  const local = tracking ? aim : charge.localHeading;
  const controls = rigOf(pass, charge.shipId);
  if (!tracking && !reduced)
    controls.headings.set(origin.id, local - origin.rest);
  const yaw = root.rotation.y,
    c = Math.cos(yaw),
    s = Math.sin(yaw);
  const sin = Math.sin(yaw + local),
    cos = Math.cos(yaw + local);
  const x = root.position.x + c * origin.x + s * origin.z;
  const z = root.position.z - s * origin.x + c * origin.z;
  const power = progress * progress;
  const live = Number((charge.sequence - 1n) % BigInt(sockets.length));
  const flicker = reduced ? 1 : 0.86 + 0.14 * Math.sin(now * 0.06);
  // The carriage runs forward and trembles as the field tightens.
  if (!reduced)
    controls.kicks.set(
      origin.id,
      -0.5 * progress + 0.09 * power * Math.sin(now * 0.11),
    );
  for (const [i, barrel] of sockets.entries()) {
    const gain = i === live ? 1 : 0.35;
    const mx = x - sin * -barrel.z + cos * barrel.x;
    const mz = z - cos * -barrel.z - sin * barrel.x;
    const rail = -barrel.z * 0.8 * (reduced ? 1 : progress);
    batch.strip(
      Shape.Beam,
      mx + sin * -barrel.z * 0.8,
      barrel.y,
      mz + cos * -barrel.z * 0.8,
      -sin,
      -cos,
      rail,
      0.16 + 0.22 * power,
      RAIL_BLUE,
      gain * flicker * (0.25 + 1.1 * power),
    );
    if (i !== live) continue;
    batch.flash(
      mx,
      barrel.y,
      mz,
      (0.3 + 0.95 * power) * scale,
      0x82baff,
      flicker * (0.35 + 1.5 * power),
    );
    if (reduced) continue;
    for (let k = 0; k < 7; k++) {
      const fall = (now * 0.0019 + k / 7) % 1;
      const a = k * 2.4;
      const dx = Math.sin(a),
        dz = Math.cos(a);
      const r = (1 - fall) * 2.3 * scale;
      batch.strip(
        Shape.Tracer,
        mx + dx * r,
        barrel.y,
        mz + dz * r,
        -dx,
        -dz,
        Math.min(r, 0.7 * scale),
        0.07 * scale,
        0x82baff,
        fall * (0.3 + progress),
      );
    }
  }
}

type FieldTarget = ShipTarget | StationField | undefined;
/** Whose field it is: a station's wing, the own ship from inside, or a ship in the picture. */
function resolveField(
  id: string,
  own: string | undefined,
  frame: MountFrame,
  ship: (id: string) => ShipTarget | undefined,
): FieldTarget {
  if (id.startsWith("station:")) return frame.stationField?.(id);
  return frame.cabin && id === own ? frame.cabin : ship(id);
}

/** Turns a mining laser to its rock, no faster than a machine of its weight, and says where its lens is. */
function aimTool(
  tool: AimedTool,
  target: ShipTarget | StationMounts,
  origin: MountOrigin,
  frame: MountFrame,
  controls: Rig,
  reduced: boolean,
) {
  const { root } = target,
    yaw = root.rotation.y,
    c = Math.cos(yaw),
    s = Math.sin(yaw),
    x = root.position.x + c * origin.x + s * origin.z,
    z = root.position.z - s * origin.x + c * origin.z,
    wanted = tool.rests
      ? 0
      : Math.atan2(x + frame.x - tool.target.x, z - frame.y + tool.target.y) -
        yaw -
        origin.rest,
    last = controls.headings.get(origin.id) ?? 0,
    way = Math.atan2(Math.sin(wanted - last), Math.cos(wanted - last)),
    turned = last + (reduced ? way : way * (tool.ease ?? 0.14));
  controls.headings.set(origin.id, turned);
  if (!reduced && !tool.rests) controls.active.add(origin.id);
  const bearing = yaw + origin.rest + turned,
    barrel = origin.sockets[0]!,
    dx = -Math.sin(bearing),
    dz = -Math.cos(bearing);
  tool.component = origin.component;
  tool.foot = (tool.foot ?? new Vector3()).set(
    x,
    root.position.y + origin.deck,
    z,
  );
  tool.muzzle = (tool.muzzle ?? new Vector3()).set(
    x + dx * -barrel.z - dz * barrel.x,
    root.position.y + barrel.y,
    z + dz * -barrel.z + dx * barrel.x,
  );
}

// Every tracer is a spent round of an accepted discharge.
export function createMountEffects(scene: Scene) {
  const seen = new Map<string, bigint>();
  const local = rig();
  const remotes = new Map<string, Rig>();
  // Next release slot per rotary mount, so network jitter keeps the rhythm.
  const rhythm = new Map<string, number>();
  const charging = new Map<string, { started: bigint; at: number }>();
  const origins = new WeakMap<
    ShipPrefabDocumentV1,
    ReturnType<typeof mountOrigins>
  >();
  const fx = shipFx(scene),
    hits = fx.impacts;
  fx.fighting = true;
  /** The frame that a shield counts its places in. */
  let fieldOf: (id: string) => ReturnType<typeof resolveField> = () =>
    undefined;
  const shieldAt = ({ event, endX, endZ }: Burst) =>
    shieldNear(event.activatedMicros, endX, endZ);
  function landMissile(event: OrdnanceImpactEvent, dx: number, dz: number) {
    const { x, y } = event,
      down = event.payload === "intercept",
      field = shieldNear(event.impactMicros, x, -y),
      shield = field && shieldTint(field.strength);
    hits.add(
      {
        kind:
          event.payload === "emp" || event.payload === "cluster"
            ? event.payload
            : down
              ? "downed"
              : "blast",
        ...{ x, z: -y, y: 3.6 },
        // Its pieces fly on, those of a burst fly back.
        ...(down
          ? { dx: -dx, dz: -dz, size: 1 }
          : { dx, dz, size: Math.max(2, event.radiusM) }),
        shield,
        struck: field
          ? undefined
          : pass.frame.struck?.(x - pass.frame.x, pass.frame.y - y),
      },
      ...([pass.now, pass.frame] as const),
    );
    return shield;
  }
  function shieldNear(micros: bigint, endX: number, endZ: number) {
    const { x, y, shieldImpacts = [] } = pass.frame;
    return shieldImpacts.find((row) => {
      const apart = row.activatedMicros - micros;
      if (
        row.absorbed <= 0 ||
        apart > SAME_STEP_MICROS ||
        apart < -SAME_STEP_MICROS
      )
        return false;
      const root = fieldOf(row.shipId)?.root;
      if (!root) return false;
      const c = Math.cos(root.rotation.y),
        s = Math.sin(root.rotation.y);
      return (
        Math.hypot(
          x + root.position.x + c * row.localX - s * row.localY - endX,
          root.position.z - y - s * row.localX - c * row.localY - endZ,
        ) < SAME_PLACE_M
      );
    });
  }
  const pass: BurstFrame = {
    ...{ frame: { x: 0, y: 0 }, scale: 1, reduced: false, now: 0 },
    ...{ local, remotes, impacts: hits, shieldAt },
  };
  const ordnance = createOrdnance(),
    shields = createShieldWaves(),
    hazardShields = createShieldHazardWaves(),
    emptyTubes = createEmptyTubes(scene),
    // Where the guns of other ships were left when they fell silent.
    turned = new Map<string, ReadonlyMap<string, number>>(),
    standing = new Matrix();
  const empty: readonly never[] = [];
  const pool: Burst[] = [],
    heeded: number[] = [];
  const idle: Burst[] = [];
  let previousOwn: string | undefined,
    initialized = false;
  let batch: CombatBatch | undefined;
  // Aiming alone needs no geometry. Warm the same disabled mesh that will
  // draw the first shot, unless combat already created it during entry.
  buildWhenQuiet(
    scene,
    () => [(batch ??= createCombatBatch(scene)).mesh],
    "jump",
  );
  function layout(
    target: ShipTarget | StationMounts,
  ): ReadonlyMap<string, MountOrigin> {
    if ("mounts" in target) return target.mounts;
    const { doc, catalog } = target;
    let entry = origins.get(doc);
    if (entry?.catalog !== catalog) {
      entry = mountOrigins(doc, catalog);
      origins.set(doc, entry);
    }
    return entry.origins;
  }
  /** How long until the shot that a shield answers to is there, in milliseconds. */
  const arrival = (row: ShieldImpactEvent) => {
    const b = pool.find(
      ({ shield }) =>
        shield?.key === row.key && shield.sequence === row.sequence,
    );
    return b && b.type !== "beam"
      ? Math.max(0, b.start + b.travel - pass.now)
      : 0;
  };
  return {
    missilePosition: ordnance.position,
    active: local.active,
    headings: local.headings,
    kicks: local.kicks,
    update(
      events: readonly MountEvent[],
      own: string | undefined,
      resolveShip: (id: string) => ShipTarget | undefined,
      now: number,
      reduced: boolean,
      wallMs = Date.now(),
      frame: MountFrame = { x: 0, y: 0 },
    ) {
      const resolve = (id: string) =>
        id.startsWith("station:") ? frame.stationMounts?.(id) : resolveShip(id);
      local.active.clear();
      local.kicks.clear();
      if (own !== previousOwn || reduced) {
        local.headings.clear();
        previousOwn = own;
      }
      for (const remote of remotes.values()) {
        remote.active.clear();
        remote.kicks.clear();
      }
      if (own && frame.aim?.size) {
        const self = resolve(own);
        if (self) {
          for (const obj of layout(self).values()) {
            const aim = frame.aim.get(obj.id);
            if (aim !== undefined && Number.isFinite(aim))
              local.headings.set(obj.id, aim - obj.rest);
          }
        }
      }
      pass.frame = frame;
      pass.now = now;
      fieldOf = (id) => resolveField(id, own, frame, resolveShip);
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
        if (
          cabin &&
          (!frame.round ||
            type === "launch" ||
            type === "beam" ||
            type === "rail" ||
            type === "bolt")
        )
          continue;
        const b = idle.pop() ?? ({ pulses: [] as Pulse[] } as Burst);
        b.event = event;
        b.origin = origin;
        b.root = root;
        b.type = type;
        b.start = now;
        if (type === "pdc") {
          const next = rhythm.get(event.key) ?? now;
          if (next > now && next - now < PDC_BURST.periodMs * 0.6)
            b.start = next;
          rhythm.set(event.key, b.start + PDC_BURST.periodMs);
        }
        b.hit =
          type !== "launch" &&
          event.hit === true &&
          event.distanceM !== undefined;
        b.launched = 0;
        b.landed = 0;
        b.shield = undefined;
        b.sampleMs = -1;
        b.reach = range;
        b.release = type === "pdc" ? BURST_RELEASE_MS : 0;
        b.travel =
          type === "beam"
            ? 220
            : type === "launch"
              ? 105
              : type === "rail"
                ? 45 + range * 0.4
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
            (event.barrelMask ?? 0) & ((1 << sockets.length) - 1) ||
            1 <<
              Number(
                (event.sequence > 0n ? event.sequence - 1n : 0n) %
                  BigInt(sockets.length),
              );
          b.sockets = firedMuzzles(sockets, mask);
        } else if (type === "flak" || type === "rail") {
          b.sockets = [
            sockets[Number((event.sequence - 1n) % BigInt(sockets.length))],
          ];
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
        if (b.hit) {
          // What the player shoots at is what they look at.
          if (event.shipId === own) heeded.push(b.endX, -b.endZ);
          b.shield = shieldAt(b);
          // Holes show when the shot is there, not when it is fired.
          const root =
            !b.shield &&
            frame.struck?.(b.endX - frame.x, b.endZ + frame.y)?.root;
          if (root)
            fx.landing.set(
              root,
              Math.max(fx.landing.get(root) ?? 0, b.start + b.travel),
            );
        }
        pool.push(b);
      }
      initialized = true;
      const { budget } = (batch ?? {}) as Partial<CombatBatch>;
      budget?.begin(now, frame, frame.detail ?? ALL);
      for (let i = 0; i < heeded.length; i += 2)
        budget?.heed(heeded[i]!, heeded[i + 1]!);
      heeded.length = 0;
      // Retain recent sequences across brief visibility gaps. Removing a
      // trace from the view must not let the shot play a second time.
      if (seen.size > Math.max(512, events.length)) {
        const visible = new Set(events.map((event) => event.key));
        for (const key of seen.keys()) {
          if (!visible.has(key)) {
            seen.delete(key);
            rhythm.delete(key);
          }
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
          (reduced && !b.hit) || cabin
            ? Math.max(160, b.release + BURST_SPACING_MS)
            : b.type === "rail" && !reduced
              ? arrival + RAIL_TRAIL_MS
              : // One picture more, for the hit.
                Math.max(
                  arrival + (b.hit && b.type !== "beam" ? LAND_MS : 0),
                  !reduced && smokes(b) ? b.release + MUZZLE_SMOKE_MS : 0,
                );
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
        if (now < b.start) continue;
        if (!cabin) batch ??= createCombatBatch(scene);
        drawBurst(cabin ? undefined : batch, b, root, elapsed, pass);
      }
      const charges = frame.charges ?? empty;
      for (const charge of charges) {
        const duration =
          Number(charge.readyMicros - charge.startedMicros) / 1000;
        let clock = charging.get(charge.key);
        if (clock?.started !== charge.startedMicros) {
          // Run from arrival. Only a late observer skips ahead by wall time.
          const late = wallMs - Number(charge.startedMicros) / 1000;
          clock = {
            started: charge.startedMicros,
            at: late > 400 ? now - Math.min(late, duration) : now,
          };
          charging.set(charge.key, clock);
        }
        if (charge.shipId === own && frame.cabin) continue;
        const target = resolve(charge.shipId);
        const origin = target && layout(target).get(charge.mountId);
        if (!target || !origin || !Number.isFinite(charge.localHeading))
          continue;
        batch ??= createCombatBatch(scene);
        drawCharge(
          batch,
          charge,
          origin,
          charge.component === origin.component
            ? origin.sockets
            : muzzleSockets(
                charge.component,
                origin.deck,
                origin.y,
                origin.tip,
              ),
          target.root,
          now,
          Math.min(1, Math.max(0, (now - clock.at) / Math.max(1, duration))),
          pass,
        );
      }
      if (charging.size > charges.length)
        for (const key of charging.keys())
          if (!charges.some((c) => c.key === key)) charging.delete(key);
      for (const tool of frame.tools ?? empty) {
        const target =
            (tool.shipId === own ? frame.cabin : undefined) ??
            resolve(tool.shipId),
          origin = target && layout(target).get(tool.mountId);
        if (
          !target ||
          !origin ||
          (tool.projector && !origin.component.startsWith("tractor-projector."))
        ) {
          // A refit, a visibility change or a newer route can invalidate a
          // cached tool between frames. Never reuse its old world-space lens.
          tool.muzzle = tool.foot = undefined;
          tool.component = undefined;
          continue;
        }
        aimTool(tool, target, origin, frame, rigOf(pass, tool.shipId), reduced);
      }
      for (const [id, remote] of remotes) {
        resolve(id)?.activeMounts?.(
          remote.active,
          remote.headings,
          remote.kicks,
        );
        turned.set(id, remote.headings);
        if (!remote.active.size && !remote.kicks.size) remotes.delete(id);
      }
      for (const id of turned.keys()) if (!resolve(id)) turned.delete(id);
      emptyTubes.begin();
      for (const { shipId, mountId, mask } of frame.tubes ?? empty) {
        const target = resolve(shipId),
          origin = target && layout(target).get(mountId);
        if (!target || !origin) continue;
        const headings = shipId === own ? local.headings : turned.get(shipId);
        Matrix.RotationYToRef(
          origin.rest + (headings?.get(origin.id) ?? 0),
          standing,
        );
        standing.setTranslationFromFloats(origin.x, origin.deck, origin.z);
        standing.multiplyToRef(target.root.computeWorldMatrix(true), standing);
        emptyTubes.add(origin.component, mask, standing);
      }
      const reloaded = emptyTubes.end();
      const missiles = frame.missiles ?? empty,
        impacts = frame.ordnanceImpacts ?? empty,
        fields = frame.shieldImpacts ?? empty,
        hazards = frame.shieldHazards ?? empty;
      if (
        !batch &&
        (missiles.length ||
          impacts.length ||
          fields.length ||
          hazards.length ||
          hazardShields.busy ||
          fx.busy)
      ) {
        batch = createCombatBatch(scene);
        batch.budget.begin(now, frame, frame.detail ?? ALL);
      }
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
          landMissile,
        );
        shields(
          fields,
          fieldOf,
          now,
          wallMs,
          batch,
          pass.scale,
          reduced,
          frame.cabin ? own : undefined,
          arrival,
        );
        if (hazards.length || hazardShields.busy)
          hazardShields.update(
            hazards,
            fieldOf,
            frame.x,
            frame.y,
            now,
            batch,
            pass.scale,
            reduced,
            !!(reduced || frame.calm),
            frame.detail?.pieces ?? 1,
            frame.cabin ? own : undefined,
          );
        // Aboard, the outside of the own ship is not in the picture.
        if (!frame.cabin)
          fx.draw(
            ...([batch, frame, now, pass.scale] as const),
            ...([batch.budget.share, reduced] as const),
          );
      }
      return (batch?.flush() ?? false) || reloaded;
    },
  };
}
