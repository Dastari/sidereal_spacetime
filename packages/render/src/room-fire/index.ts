/**
 * Fires aboard as they look (#3000): flames, light on the walls, smoke under the ceiling, the white cloud
 * of an extinguisher, and what is left on floor and walls. Looks only: which places burn, and how
 * strongly, comes from the server. All of it is one draw, and none without a fire or a mark of one.
 * The light goes through the lamps of the ship (`ship-lamps`), so walls and shut doors stop it.
 */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { flameWidth, type FireSceneRow } from "@sidereal/sim/ship-fire";
import type { WallQuery } from "../hit-surface";
import { WALL_RAYS } from "../ship-lamps/choose";
import type { Lamp } from "../ship-lamps/types";
import { flashReduced, weaponFeelSettings } from "../weapon-feel/settings";
import { createFireBoards } from "./boards";
import { createFireBatch, type FireBatch, type Rgb } from "./batch";
import { FireShape } from "./shaders";
import { createSoot, type SootPlace } from "./soot";

export type { SootPlace } from "./soot";

const FLAME: Rgb = [1, 0.3, 0.035],
  EMBER: Rgb = [1, 0.42, 0.06],
  GLOW: Rgb = [1, 0.36, 0.08],
  SMOKE: Rgb = [0.055, 0.048, 0.056],
  STEAM: Rgb = [0.86, 0.9, 0.96],
  CLOUD: Rgb = [0.97, 0.985, 1],
  LIGHT: Rgb = [1, 0.34, 0.07];
/** Where smoke gathers, metres over the floor. The walls are 2.31 m high. */
const CEILING_M = 1.95,
  WALL_M = 2.25,
  /** No flame is higher than the walls. */
  FLAME_M = 2.1;
/** Smoke leaves this much of the picture free round the own character. */
const CLEAR_M = 1.05;
/** The most fires that light a room at once: four lamps with walls are all there are, and people carry some. */
const MOST_LIT = 2;
/** Seconds: a flame goes out, its smoke clears, the doors may have moved. */
const OUT_S = 0.55,
  SMOKE_S = 3.2,
  LOOK_S = 0.4;
const PUFFS = 260;
/** Beds of a large fire, and how high the tongues of one stand beside each other. */
const BEDS = 7,
  TONGUES = [1, 0.72, 0.5, 0.36, 0.3];
/** So far a look goes for walls: more than any light, or the last piece of a wall would have no end. */
const LOOK_M = 60,
  WALLS_M = 5,
  STEP_M = 0.2;
const TURN = Math.PI * 2;

/** 0..1, from any text, always the same. */
export function seedOf(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++)
    h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 9973) / 9973;
}
const part = (n: number) => n - Math.floor(n);
const smooth = (t: number) => t * t * (3 - 2 * t);
/** Soft noise over time, -1..1, slower than two beats a second. */
function waver(time: number, seed: number) {
  return (
    0.55 * Math.sin(time * 5.1 + seed * 40) +
    0.3 * Math.sin(time * 8.3 + seed * 91) +
    0.15 * Math.sin(time * 11.7 + seed * 17)
  );
}

/** How a fire of this strength is drawn. Small under a third, large over two thirds, without a step between. */
export function fireSize(strength: number) {
  const s = Math.min(1, Math.max(0, strength));
  return {
    /** Metres round the middle that burn, and how high the highest tongue is. */
    wide: flameWidth(s),
    tall: 0.62 + 1.2 * s,
    embers: Math.round(3 + 15 * s),
    puffs: Math.round(4 + 8 * s + 16 * s * s),
    /** How far the light reaches, and how strong it is. */
    reach: 3.4 + 5.2 * s,
    light: 2.4 + 5.2 * s,
  };
}

/** How far a burnt place reaches, metres. */
const markSize = (shown: number) => 0.34 + 1.36 * shown;

/** A wall as a fire before it sees it, ship metres. */
interface Wall {
  /** The shortest way to it, and how long that is. */
  dx: number;
  dy: number;
  near: number;
  /** So far it goes on to the right and to the left of there. */
  from: number;
  to: number;
}
interface Fire {
  row: FireSceneRow;
  seed: number;
  /** What is shown, on its way to what is. */
  strength: number;
  /** The same for the smoke, which comes and goes more slowly. */
  smoke: number;
  /** Metres to the wall in WALL_RAYS directions, from astern round by port and ahead. */
  walls: number[];
  round: Wall[];
  /** Where it burns once it is large. */
  beds: Bed[];
  looked: number;
  gone: boolean;
}
/** One bed of coals and low fire with its own tongues. A small fire is the first, a large one all of them. */
interface Bed {
  x: number;
  z: number;
  /** The strength of the fire from which on it burns. */
  from: number;
  seed: number;
  /** It stands at a wall or at furniture and climbs that. */
  climbs?: boolean;
  /** Metres of open deck round it. */
  free: number;
}
/** Something on the deck, as people walk into it: its outline and its top, ship metres. */
export interface Stand {
  vertices: readonly (readonly [number, number])[];
  topM?: number;
}
interface Spray {
  row: FireSceneRow;
  owed: number;
  /** The mouth of the horn. */
  tip: Vector3;
}
interface Puff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  seed: number;
  /** Metres it may still go before a wall. */
  left: number;
}

export interface RoomFireInput {
  /** What the server shows on this deck, or undefined when nobody sees the rooms. */
  rows?: readonly FireSceneRow[];
  /** Whether a visitor sees the room at this place. */
  shows?: (x: number, y: number) => boolean;
  /** How far it is to the next wall or shut door. */
  wall: WallQuery;
  /** What stands on the deck: a large fire takes hold of it. */
  stands?: () => readonly Stand[];
  /** The own character, whom smoke never hides. */
  me?: { x: number; y: number };
  /** The end of the horn in somebody's hands, in the scene. */
  muzzle?: (characterId: string) => Vector3 | undefined;
  /** For players who want less motion: slower, and the light does not waver. */
  still: boolean;
  /** Surfaces that show themselves where it burnt (#2969). True when they do: then nothing lies over them. */
  blacken?: (places: readonly SootPlace[] | undefined) => boolean;
}

export function createRoomFire(
  scene: Scene,
  ship: TransformNode,
  floor: () => number,
  onChange: () => void = () => {},
) {
  const fires = new Map<string, Fire>(),
    marks = new Map<
      string,
      {
        row: FireSceneRow;
        shown: number;
        seed: number;
        walls: Wall[];
      }
    >(),
    sprays = new Map<string, Spray>(),
    puffs: Puff[] = [],
    soot = createSoot(seedOf);
  /** The surfaces of the ship show the burnt places. */
  let inSurface = false;
  /** Powder where the cloud came down. It is swept away by the air of the ship. */
  const powder: { x: number; z: number; amount: number; seed: number }[] = [];
  const root = new TransformNode("room-fire", scene);
  root.parent = ship;
  const boards = createFireBoards(scene, root, onChange);
  let batch: FireBatch | undefined,
    time = 0,
    drew = false;
  const settings = weaponFeelSettings(scene);
  const at = new Vector3();

  const look = (x: number, y: number, wall: WallQuery, reach: number) =>
    Array.from({ length: WALL_RAYS }, (_, i) => {
      const turn = Math.PI * ((2 * i) / (WALL_RAYS - 1) - 1);
      // As the shader counts them: round the lamp's own way, which is +x; z of the scene is -y of the ship.
      return Math.min(
        reach,
        wall([x, y], [Math.cos(turn), -Math.sin(turn)], reach),
      );
    });
  const wallAt = (walls: readonly number[], dx: number, dz: number) => {
    const ray = ((Math.atan2(dz, dx) / Math.PI + 1) * (WALL_RAYS - 1)) / 2;
    return walls[Math.round(ray)] ?? 0;
  };
  /** The walls round a fire that stand straight before it, and how far each goes on to either side. */
  const wallsRound = (x: number, y: number, wall: WallQuery): Wall[] => {
    const found: Wall[] = [];
    for (let k = 0; k < 8; k++) {
      const dx = Math.cos((k * Math.PI) / 4),
        dy = Math.sin((k * Math.PI) / 4),
        near = wall([x, y], [dx, dy], WALLS_M);
      if (near >= WALLS_M || near < 0.03) continue;
      const goesOn = (side: number) => {
        const free = wall([x, y], [-dy * side, dx * side], WALLS_M);
        let far = 0;
        for (let s = STEP_M; s <= free; s += STEP_M) {
          const there = wall(
            [x - dy * side * s, y + dx * side * s],
            [dx, dy],
            WALLS_M,
          );
          if (Math.abs(there - near) > 0.05) break;
          far = s;
        }
        return far;
      };
      const to = goesOn(1),
        from = goesOn(-1);
      if (to + from >= 0.4) found.push({ dx, dy, near, from, to });
    }
    return found;
  };

  function spawn(spray: Spray, input: RoomFireInput, dt: number) {
    const { row } = spray,
      length = Math.hypot(row.dx, row.dy) || 1,
      dx = row.dx / length,
      dz = -row.dy / length;
    const tip = input.muzzle?.(row.characterId);
    if (tip) {
      root.computeWorldMatrix(true);
      Vector3.TransformCoordinatesToRef(
        tip,
        root.getWorldMatrix().clone().invert(),
        at,
      );
    } else at.set(row.x + dx * 0.75, 1.0, -row.y + dz * 0.75);
    spray.tip.copyFrom(at);
    const reach = Math.max(0.4, row.strength),
      rate = settings.quality === "reduced" ? 34 : 62;
    spray.owed += dt * rate;
    while (spray.owed >= 1) {
      spray.owed--;
      if (puffs.length >= PUFFS) puffs.shift();
      const seed = Math.random(),
        turn = (Math.random() - 0.5) * 0.3,
        lift = (Math.random() - 0.5) * 0.16,
        speed = 7.2 * (0.8 + 0.4 * Math.random());
      const late = Math.random() * dt;
      puffs.push({
        x: at.x + dx * speed * late,
        y: at.y,
        z: at.z + dz * speed * late,
        vx: (dx - dz * turn) * speed,
        vy: (-0.17 + lift) * speed,
        vz: (dz + dx * turn) * speed,
        age: 0,
        life: 1.8 + 2 * Math.random(),
        size: 0.05,
        seed,
        left: Math.max(
          0.15,
          reach -
            (tip
              ? Math.max(0, (at.x - row.x) * dx + (at.z + row.y) * dz)
              : 0.75) -
            0.1,
        ),
      });
    }
  }

  function fly(dt: number) {
    for (let i = puffs.length - 1; i >= 0; i--) {
      const p = puffs[i]!;
      p.age += dt;
      if (p.age > p.life) {
        puffs.splice(i, 1);
        continue;
      }
      // Fast out of the horn, then the air stops it and its weight takes it down.
      const drag = Math.exp(-dt * 3.4);
      p.vx *= drag;
      p.vz *= drag;
      p.vy = p.vy * drag - 1.5 * dt;
      const step = Math.hypot(p.vx, p.vz) * dt;
      if (step > p.left) {
        // At a wall it rolls back a little and sinks.
        p.vx *= -0.16;
        p.vz *= -0.16;
        p.left = 0.4;
      } else {
        p.left -= step;
        p.x += p.vx * dt;
        p.z += p.vz * dt;
      }
      const rest = p.size * 0.42;
      p.y = Math.max(rest, p.y + p.vy * dt);
      if (p.y === rest) {
        p.vy = 0;
        if (p.age > 0.5 && part(p.seed * 7) < 0.12 && p.age - dt <= 0.5)
          dust(p);
      }
      const t = Math.min(1, p.age / 0.85);
      p.size = 0.055 + 0.34 * (1 - (1 - t) ** 2) * (0.75 + 0.5 * p.seed);
    }
  }
  function dust({ x, z, seed }: Puff) {
    const near = powder.find((d) => (d.x - x) ** 2 + (d.z - z) ** 2 < 0.16);
    if (near) near.amount = Math.min(1, near.amount + 0.2);
    else {
      if (powder.length >= 40) powder.shift();
      powder.push({ x, z, amount: 0.3, seed });
    }
  }

  function drawMarks(fx: FireBatch, still: boolean) {
    for (const mark of marks.values()) {
      const { row, shown, seed } = mark,
        z = -row.y,
        r = markSize(inSurface ? (soot.of(row.id) ?? shown) : shown),
        heat = still ? 0.5 * heatOf(row) : heatOf(row);
      // The surfaces are black there already: only what still glows is missing.
      if (inSurface && heat <= 0) continue;
      for (const { dx, dy, near, from, to } of inSurface ? [] : mark.walls) {
        // Not over a corner or a door.
        if (near > 1.25 || from < 0.2 || to < 0.2) continue;
        const wide = Math.min(0.42 + 0.5 * shown, from + 0.1, to + 0.1),
          high = 0.55 + 0.62 * shown;
        fx.put(
          FireShape.Soot,
          row.x + dx * (near + 0.015),
          high,
          z - dy * (near + 0.015),
          -dx,
          0,
          dy,
          0,
          SMOKE,
          Math.min(1, 0.35 + shown) * smooth(Math.min(1, (1.35 - near) / 0.8)),
          wide,
          high,
          0,
          part(seed + near),
        );
      }
      fx.put(
        FireShape.Scorch,
        row.x,
        0.012,
        z,
        0,
        1,
        0,
        seed * TURN,
        // How deep it went: brown and grey after a small fire, black after a large one.
        [Math.min(1, Math.max(0, (shown - 0.12) / 0.55)), +inSurface, 0],
        Math.min(1, 0.8 + 0.6 * shown),
        r,
        r,
        heat,
        seed,
      );
    }
    for (const d of powder)
      fx.put(
        FireShape.Powder,
        d.x,
        0.016,
        d.z,
        0,
        1,
        0,
        d.seed * TURN,
        CLOUD,
        0.8 * Math.min(1, d.amount),
        0.5,
        0.5,
        0,
        d.seed,
      );
  }
  /** A mark still glows while there is fire on it, and for a moment after. */
  const heatOf = (row: FireSceneRow) => {
    let heat = 0;
    for (const f of fires.values())
      if ((f.row.x - row.x) ** 2 + (f.row.y - row.y) ** 2 < 0.8)
        heat = Math.max(heat, Math.min(1, f.smoke * 1.4));
    return heat;
  };

  /** Light on floor and walls: slices up to the wall, and the pieces of wall between their ends. */
  function drawLight(fx: FireBatch, still: boolean) {
    const eye =
      scene.activeCamera && toLocal(scene.activeCamera.globalPosition);
    for (const f of fires.values()) {
      if (f.strength < 0.02 || !f.walls.length) continue;
      const { row, seed, walls } = f,
        size = fireSize(f.strength),
        reach = 1.1 + size.reach * 0.55,
        calm = still || flashReduced(settings),
        power =
          Math.min(1, f.strength / 0.15) *
          (0.75 + 0.25 * f.strength) *
          (1 + (calm ? 0.02 : 0.09) * waver(time, seed)),
        z = -row.y;
      const last = WALL_RAYS - 1,
        half = Math.PI / last;
      for (let i = 0; i < last; i++) {
        const turn = Math.PI * ((2 * i + 1) / last - 1),
          dx = Math.cos(turn),
          dz = Math.sin(turn),
          [a, b] = [walls[i]!, walls[i + 1]!],
          far = Math.min(reach, (a + b) / 2 + 0.05);
        fx.put(
          FireShape.FloorLight,
          row.x + (dx * far) / 2,
          0.01,
          z + (dz * far) / 2,
          0,
          1,
          0,
          Math.atan2(dx, dz),
          GLOW,
          power,
          far * Math.tan(half),
          far / 2,
          far / reach,
          (far * Math.tan(half)) / reach,
        );
      }
      for (const { dx, dy, near, from, to } of f.round) {
        if (near >= reach) continue;
        // From behind nobody sees it.
        if (
          eye &&
          (eye.x - row.x - dx * near) * dx + (-eye.z - row.y - dy * near) * dy >
            0
        )
          continue;
        const left = Math.min(from, reach),
          right = Math.min(to, reach),
          middle = (right - left) / 2,
          half = (left + right) / 2;
        fx.put(
          FireShape.WallLight,
          row.x + dx * (near - 0.07) - dy * middle,
          WALL_M / 2,
          z - dy * (near - 0.07) - dx * middle,
          -dx,
          0,
          dy,
          -middle / reach,
          GLOW,
          power,
          half,
          WALL_M / 2,
          near / reach,
          half / reach,
        );
      }
    }
  }

  /** A place so far from the fire, but never in a wall: a fire beside one burns away from it. */
  function within(f: Fire, turn: number, out: number, free: number) {
    const dx = Math.cos(turn),
      dz = Math.sin(turn),
      far = wallAt(f.walls, dx, dz) - free,
      by = Math.min(out, far);
    return [f.row.x + dx * by, dz * by - f.row.y] as const;
  }
  /** Where a fire burns as it grows: over the tiles round it, at the nearest wall and on what stands there. */
  function spread(f: Fire, stands: readonly Stand[]): Bed[] {
    const { row, seed } = f,
      z = -row.y,
      beds: Bed[] = [{ x: row.x, z, from: 0, seed, free: 2 }];
    // What stands high enough to burn. It takes hold of that from the deck: outlines hold gaps, as between
    // a table and its bench, and nothing burns in the air.
    const near = stands
      .filter(({ topM = 0 }) => topM > 0.12)
      .map(({ vertices }) => {
        const xs = vertices.map((v) => v[0]),
          ys = vertices.map((v) => v[1]),
          [x0, x1, y0, y1] = [
            Math.min(...xs),
            Math.max(...xs),
            Math.min(...ys),
            Math.max(...ys),
          ],
          // The place on its side that is nearest, and a step back from it.
          x = Math.min(x1, Math.max(x0, row.x)),
          y = Math.min(y1, Math.max(y0, row.y)),
          far = Math.hypot(x - row.x, y - row.y),
          back = 1 - 0.3 / Math.max(far, 0.3);
        return {
          x: row.x + (x - row.x) * back,
          y: row.y + (y - row.y) * back,
          far,
          least: Math.min(x1 - x0, y1 - y0),
          off: (px: number, py: number) =>
            Math.hypot(
              px - Math.min(x1, Math.max(x0, px)),
              py - Math.min(y1, Math.max(y0, py)),
            ),
          /** A place on it, or behind it as seen from the fire. */
          hides: (px: number, py: number) => {
            for (let t = 0.1; t < 1.01; t += 0.1) {
              const qx = row.x + (px - row.x) * t,
                qy = row.y + (py - row.y) * t;
              if (qx > x0 && qx < x1 && qy > y0 && qy < y1) return true;
            }
            return false;
          },
        };
      });
    const clear = (x: number, y: number) => {
      const far = Math.hypot(x - row.x, y - row.y);
      return far < wallAt(f.walls, (x - row.x) / far, (row.y - y) / far) - 0.1;
    };
    const hold = near
      .filter(
        // A stool is too small for it.
        (s) => s.least > 0.5 && s.far > 0.4 && s.far < 1.9 && clear(s.x, s.y),
      )
      .sort((a, b) => a.far - b.far)[0];
    if (hold)
      beds.push({
        x: hold.x,
        z: -hold.y,
        from: 0.38,
        seed: part(seed + 0.31),
        climbs: true,
        free: 2,
      });
    const wall = [...f.round].sort((a, b) => a.near - b.near)[0];
    if (wall && wall.near > 0.35 && wall.near < 1.8)
      beds.push({
        x: row.x + wall.dx * (wall.near - 0.3),
        z: z - wall.dy * (wall.near - 0.3),
        from: 0.36,
        seed: part(seed + 0.57),
        climbs: true,
        free: 2,
      });
    for (let i = 0; i < 9 && beds.length < BEDS; i++) {
      const turn = seed * TURN + i * 2.399,
        [x, bz] = within(f, turn, i < 4 ? 0.62 : 1.28, 0.3);
      // Not twice in one place, and not inside a machine or behind one.
      if (beds.some((b) => Math.hypot(b.x - x, b.z - bz) < 0.42)) continue;
      if (near.some((s) => s.hides(x, -bz))) continue;
      beds.push({
        ...{ x, z: bz, seed: part(seed + i * 0.618) },
        from: 0.13 + 0.08 * beds.length,
        free: 2,
      });
    }
    // Its glowing bed ends at the wall and at the foot of the furniture: it does not run under them.
    for (const bed of beds) {
      const x = bed.x - row.x,
        y = -bed.z - row.y;
      bed.free = Math.min(
        2,
        ...near.map((s) => s.off(bed.x, -bed.z)).filter((off) => off > 0),
        ...f.round
          .filter((w) => {
            const side = y * w.dx - x * w.dy;
            return side > w.from - 0.4 && side < w.to + 0.4;
          })
          .map((w) => w.near - x * w.dx - y * w.dy),
      );
    }
    return beds;
  }
  function drawFlames(fx: FireBatch, still: boolean) {
    const pace = still ? 0.35 : 1;
    const eye =
      scene.activeCamera && toLocal(scene.activeCamera.globalPosition);
    for (const f of fires.values()) {
      if (f.strength < 0.02) continue;
      const { row, seed } = f,
        size = fireSize(f.strength),
        low = Math.min(1, f.strength / 0.12),
        z = -row.y,
        lean = push(row);
      fx.put(
        FireShape.Glow,
        row.x,
        0.3 + size.tall * 0.25,
        z,
        0,
        0,
        0,
        0,
        GLOW,
        0.3 * low * (1 + 0.1 * waver(time * pace, seed)),
        size.wide * 1.25 + 0.6,
        size.wide * 1.1 + 0.6,
        0,
        seed,
      );
      const beds = (
        f.beds.length ? f.beds : [{ x: row.x, z, from: 0, seed, free: 2 }]
      )
        .map((bed) => ({
          bed,
          lit: bed.from
            ? smooth(Math.min(1, Math.max(0, (f.strength - bed.from) / 0.28)))
            : 1,
        }))
        .filter(({ lit }) => lit > 0.02);
      const tongues = [];
      for (const { bed, lit } of beds) {
        const first = !bed.from,
          r = first ? 0.2 + 0.34 * f.strength : 0.16 + 0.3 * lit,
          glow = Math.min(r * 1.75 + 0.12, Math.max(0.3, bed.free + 0.06));
        fx.put(
          FireShape.Bed,
          bed.x,
          0.018,
          bed.z,
          0,
          1,
          0,
          bed.seed * TURN,
          FLAME,
          low * lit,
          glow,
          glow,
          0,
          bed.seed,
        );
        const top = first
          ? size.tall
          : (0.42 + 0.5 * f.strength) * lit * (bed.climbs ? 1.5 : 1);
        for (let i = 0; i < TONGUES.length; i++) {
          const s = part(bed.seed + i * 0.618),
            // The first is the highest and stands in the middle, the last are low and wide.
            turn = i * 2.1 + bed.seed * TURN,
            out = i ? Math.min(r * 0.85, Math.max(0.12, bed.free - 0.08)) : 0,
            beat = 0.5 + 0.5 * Math.sin(time * pace * (1.9 + 1.6 * s) + s * 50),
            tall = Math.max(
              0.24,
              Math.min(
                FLAME_M,
                top *
                  TONGUES[i]! *
                  (0.78 + 0.34 * beat) *
                  (first && !i ? 1.1 : 0.8 + 0.36 * s),
              ),
            );
          tongues.push({
            x: bed.x + Math.cos(turn) * out,
            z: bed.z + Math.sin(turn) * out,
            s,
            power: low * lit,
            tall,
            // Never wider than high, or it would lie there like a shard.
            wide: Math.min(0.62 * tall, 0.34 * r + 0.1 + 0.14 * tall),
          });
        }
      }
      // From the back to the front, so that the nearest tongue is the last.
      if (eye)
        tongues.sort(
          (a, b) =>
            (b.x - eye.x) ** 2 +
            (b.z - eye.z) ** 2 -
            (a.x - eye.x) ** 2 -
            (a.z - eye.z) ** 2,
        );
      for (const t of tongues) {
        // Each ducks where the jet meets it. It leans but little: laid down it would look like a splinter.
        const away = push({ x: t.x, y: -t.z }),
          hit = Math.hypot(away.x, away.z);
        fx.put(
          FireShape.Tongue,
          t.x,
          0.02,
          t.z,
          away.x * 0.22,
          1,
          away.z * 0.22,
          0,
          FLAME,
          t.power * (1 - 0.5 * hit),
          t.wide * (1 - 0.3 * hit),
          t.tall * (1 - 0.45 * hit),
          0,
          t.s,
        );
      }
      if (still) continue;
      for (let i = 0; i < size.embers; i++) {
        const s = part(seed * 3 + i * 0.7548),
          life = part(time * (0.38 + 0.25 * s) + s * 7),
          { bed } = beds[i % beds.length]!,
          turn = s * 90 + life * (2.5 * s + 1),
          out = (0.12 + 0.3 * s) * (0.5 + life);
        fx.put(
          FireShape.Ember,
          bed.x + Math.cos(turn) * out + lean.x * life,
          0.15 + life * (0.7 + size.tall * 0.75),
          bed.z + Math.sin(turn) * out + lean.z * life,
          0,
          0,
          0,
          0,
          EMBER,
          low * Math.min(1, 6 * life) * (1 - life) * 1.5,
          0.028 + 0.022 * s,
          0.028 + 0.022 * s,
          0,
          s,
        );
      }
    }
  }
  const toLocal = (place: Vector3) =>
    Vector3.TransformCoordinates(place, root.getWorldMatrix().clone().invert());
  /** Sprays press the flames away from them. */
  function push(row: { x: number; y: number }) {
    let x = 0,
      z = 0;
    for (const { row: s } of sprays.values()) {
      const l = Math.hypot(s.dx, s.dy) || 1,
        dx = s.dx / l,
        dy = s.dy / l,
        ox = row.x - s.x,
        oy = row.y - s.y,
        ahead = ox * dx + oy * dy,
        beside = Math.abs(ox * dy - oy * dx);
      if (ahead < 0 || ahead > s.strength + 0.6) continue;
      const hit = Math.max(0, 1 - beside / 1.1);
      x += dx * hit;
      z -= dy * hit;
    }
    const l = Math.hypot(x, z);
    return l > 1 ? { x: x / l, z: z / l } : { x, z };
  }

  function drawSmoke(fx: FireBatch, still: boolean) {
    const pace = still ? 0.4 : 1;
    for (const f of fires.values()) {
      if (f.smoke < 0.02) continue;
      const { row, seed } = f,
        size = fireSize(f.smoke),
        z = -row.y,
        lean = push(row),
        // Wet by a spray it is steam for the most part.
        wet = Math.min(1, Math.hypot(lean.x, lean.z));
      const colour: Rgb = [0, 1, 2].map(
        (c) => SMOKE[c]! + (STEAM[c]! * 0.75 - SMOKE[c]!) * wet * 0.8,
      ) as never;
      const fade = Math.min(1, f.smoke * 3),
        thick = f.smoke * f.smoke,
        beds = f.beds.filter((b) => b.from < f.smoke - 0.1);
      for (let i = 0; i < size.puffs; i++) {
        const s = part(seed * 5 + i * 0.5698),
          life = part(
            time * pace * (0.13 + 0.05 * s) + i / size.puffs + s * 0.2,
          ),
          // Up to the ceiling in the first third, then along it.
          climb = Math.min(1, life / 0.34),
          along = Math.max(0, (life - 0.2) / 0.8),
          turn = s * 57 + 0.5 * Math.sin(time * 0.3 + s * 9),
          dx = Math.cos(turn),
          dz = Math.sin(turn),
          r =
            0.24 +
            (0.24 + 0.2 * thick) * climb +
            (0.34 + 0.5 * f.smoke) * along,
          bed = beds[i % Math.max(1, beds.length)],
          fromX = ((bed?.x ?? row.x) - row.x) * (1 - along),
          fromZ = ((bed?.z ?? z) - z) * (1 - along),
          free = Math.max(0.05, wallAt(f.walls, dx, dz) - r * 0.8),
          out = Math.min(free, along * (0.7 + 2.3 * f.smoke) + 0.1 * climb);
        fx.put(
          FireShape.Smoke,
          row.x + fromX + dx * out + lean.x * climb * 0.5,
          size.tall * 0.55 +
            (CEILING_M - 0.1 * s - size.tall * 0.55) * smooth(climb),
          z + fromZ + dz * out + lean.z * climb * 0.5,
          0,
          0,
          0,
          s * TURN + time * 0.12 * (s - 0.5),
          colour,
          fade *
            Math.min(1, life * 7) *
            (1 - along) ** 0.9 *
            (0.46 + 0.5 * f.smoke),
          r,
          r,
          f.strength * (1 - climb) * (1 - wet),
          s,
        );
      }
    }
  }
  function drawCloud(fx: FireBatch) {
    // It leaves the horn as one dense stream, whatever the frame rate.
    for (const { row, tip } of sprays.values()) {
      const length = Math.hypot(row.dx, row.dy) || 1,
        long = Math.min(1.1, row.strength - 0.7);
      for (let k = 0; k * 0.09 < long; k++) {
        const d = 0.03 + k * 0.09 + 0.05 * Math.sin(time * 41 + k * 5.1),
          size = 0.13 + d * 0.24;
        fx.put(
          FireShape.Cloud,
          tip.x + (row.dx / length) * d,
          tip.y - 0.1 * d,
          tip.z - (row.dy / length) * d,
          0,
          0,
          0,
          k * 1.7 + time * 9,
          CLOUD,
          0.95,
          size,
          size,
          0.12,
          (k * 0.37) % 1,
        );
      }
    }
    for (const p of puffs) {
      const t = p.age / p.life;
      // Its weight presses it down on the deck and out to the sides.
      const flat = smooth(Math.min(1, Math.max(0, (p.age - 0.5) / 1.9)));
      fx.put(
        FireShape.Cloud,
        p.x,
        p.y * (1 - 0.4 * flat),
        p.z,
        0,
        0,
        0,
        // Flat it lies level.
        (p.seed - 0.5) * 2.4 * (1 - flat),
        CLOUD,
        0.93 * Math.min(1, p.age * 25),
        p.size * (1.25 + 0.5 * flat),
        p.size * (1.25 - 0.6 * flat),
        t,
        p.seed,
      );
    }
  }

  return {
    /** What to prepare after the first picture, so that the first fire builds nothing. */
    prepare() {
      batch ??= createFireBatch(scene, root, 900);
      return [batch.mesh];
    },
    /** Once a frame. True when it begins or ends to draw something. */
    update(input: RoomFireInput, dt: number): boolean {
      const { rows, shows, still } = input;
      const step = Math.min(0.1, Math.max(0, dt));
      if (!rows) {
        fires.clear();
        marks.clear();
        soot.clear();
        sprays.clear();
        puffs.length = powder.length = 0;
        boards.set([]);
      } else {
        time += step;
        root.position.y = floor();
        for (const f of fires.values()) f.gone = true;
        const kept = new Set<string>();
        for (const row of rows) {
          if (shows && !shows(row.x, row.y)) continue;
          kept.add(row.id);
          if (row.kind === "fire") {
            const f = fires.get(row.id);
            if (f) {
              if (f.row.x !== row.x || f.row.y !== row.y) f.looked = -9;
              f.row = row;
              f.gone = false;
            } else
              fires.set(row.id, {
                row,
                seed: seedOf(row.id),
                strength: 0,
                smoke: 0,
                walls: [],
                round: [],
                beds: [],
                looked: -9,
                gone: false,
              });
          } else if (row.kind === "scorch") {
            const m = marks.get(row.id);
            if (m) m.row = row;
            else
              marks.set(row.id, {
                row,
                seed: seedOf(row.id),
                shown: row.strength,
                walls: wallsRound(row.x, row.y, input.wall),
              });
          } else if (row.kind === "spray") {
            const s = sprays.get(row.id);
            if (s) s.row = row;
            else sprays.set(row.id, { row, owed: 1, tip: new Vector3() });
          }
        }
        soot.see(rows, input.wall, step, shows);
        for (const id of [...marks.keys()]) if (!kept.has(id)) marks.delete(id);
        for (const id of [...sprays.keys()])
          if (!kept.has(id)) sprays.delete(id);
        boards.set(
          rows.filter(
            (row) => row.kind === "holder" && (!shows || shows(row.x, row.y)),
          ),
        );
        for (const m of marks.values())
          m.shown += (m.row.strength - m.shown) * Math.min(1, step * 1.5);
        for (const [id, f] of fires) {
          // Out of sight it is gone at once.
          if (f.gone && shows && !shows(f.row.x, f.row.y)) {
            fires.delete(id);
            continue;
          }
          const to = f.gone ? 0 : f.row.strength;
          f.strength += Math.max(
            -step / OUT_S,
            Math.min(step * 1.1, to - f.strength),
          );
          f.smoke += Math.max(
            -step / SMOKE_S,
            Math.min(step * 0.6, to - f.smoke),
          );
          if (f.gone && f.smoke <= 0 && f.strength <= 0) fires.delete(id);
          else if (time - f.looked > LOOK_S) {
            f.looked = time;
            f.walls = look(f.row.x, f.row.y, input.wall, LOOK_M);
            f.round = wallsRound(f.row.x, f.row.y, input.wall);
            f.beds = spread(f, input.stands?.() ?? []);
          }
        }
        fly(step);
        for (const s of sprays.values()) spawn(s, input, step);
        for (let i = powder.length - 1; i >= 0; i--)
          if ((powder[i]!.amount -= step / 28) <= 0) powder.splice(i, 1);
      }
      inSurface = input.blacken?.(soot.news()) ?? false;
      if (!inSurface) soot.again();
      if (fires.size || marks.size || puffs.length || powder.length) {
        batch ??= createFireBatch(scene, root, 900);
        root.computeWorldMatrix(true);
        drawMarks(batch, still);
        drawLight(batch, still);
        // Flames shine through their own smoke.
        drawSmoke(batch, still);
        drawFlames(batch, still);
        drawCloud(batch);
      }
      const { me } = input;
      const drawn = !!batch?.flush(
          time,
          me && { x: me.x, y: 0.95, z: -me.y },
          CLEAR_M,
        ),
        other = drawn !== drew;
      drew = drawn;
      return other;
    },
    /** The strongest fires as lamps of the ship: they light people and things, and stop at walls. */
    lamps(): Lamp[] {
      if (!fires.size) return [];
      const calm = flashReduced(settings);
      return [...fires.values()]
        .filter((f) => f.strength > 0.03 && f.walls.length)
        .sort(
          (a, b) => b.strength - a.strength || (a.row.id < b.row.id ? -1 : 1),
        )
        .slice(0, MOST_LIT)
        .map((f) => {
          const size = fireSize(f.strength);
          Vector3.TransformCoordinatesFromFloatsToRef(
            f.row.x,
            0.45 + 0.35 * size.tall,
            -f.row.y,
            root.getWorldMatrix(),
            at,
          );
          const way = Vector3.TransformNormal(
            Vector3.Right(),
            root.getWorldMatrix(),
          ).normalize();
          return {
            id: `fire/${f.row.id}`,
            at: [at.x, at.y, at.z] as const,
            way: [way.x, way.y, way.z] as const,
            // All round.
            inner: 179.4,
            outer: 180,
            reach: size.reach,
            colour: LIGHT,
            strength:
              size.light *
              Math.min(1, f.strength / 0.15) *
              (1 + (calm ? 0.02 : 0.1) * waver(time, f.seed)),
            halo: { metres: 0.0005, least: 0 },
            walls: () => f.walls,
          };
        });
    },
    dispose() {
      boards.dispose();
      batch?.dispose();
      root.dispose();
    },
  };
}
export type RoomFire = ReturnType<typeof createRoomFire>;
