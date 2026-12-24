import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { HitMaterial } from "@sidereal/content/weapon-feel";
import { Shape } from "./batch";
import { Fade, type EffectKit } from "./player";

/** What a drone loses: its shield plates, the shell over its body, or everything.
 * A camera on a wall breaks (`camera`), and later its loose wires spark (`wires`). */
export type DroneLoss = "plates" | "shell" | "down" | "camera" | "wires";
export interface DroneBreak {
  loss: DroneLoss;
  /** Middle of the drone now; undefined once it is gone. Effect frame: x, height, -y. */
  at: () => Vector3 | undefined;
  /** Level direction the parts leave in: the front for plates. */
  away: Vector3;
  radiusM: number;
  /** Paint of the drone type, on half of what comes off. */
  color: string;
  deck: number;
}

const FIRE = Color3.FromHexString("#ffa63d");
const ARC = Color3.FromHexString("#8fd0ff");
const METAL = Color3.FromHexString("#8f929c");
/** The pale shell all five types wear. */
const PLATE = Color3.FromHexString("#d9d7d0");
const SMOKE = Color3.FromHexString("#2f3037");
const DUST = Color3.FromHexString("#8a8b93");

/** Parts coming off the arena's drones, in the same batch and under the same caps as every shot. */
export function createDroneEffects(kit: EffectKit) {
  const { add, some, spread, random, later } = kit;
  const sparks = (
    n: number,
    p: Vector3,
    away: Vector3,
    speed: number,
    deck: number,
    /** Bigger ones, for what hangs far from the middle of the picture. */
    big = 1,
  ) => {
    for (let i = some(n); i > 0; i--) {
      const v = speed * (0.35 + random());
      add(Shape.Spark, FIRE, {
        hot: 1,
        x: p.x,
        y: p.y,
        z: p.z,
        vx: (away.x + spread(0.9)) * v,
        vy: (0.15 + random() * 0.7) * v * 0.6,
        vz: (away.z + spread(0.9)) * v,
        gravity: 12,
        drag: 2,
        floor: deck + 0.02,
        streak: 0.026,
        size: 0.011 * big,
        life: (0.16 + random() * 0.32) * big,
      });
    }
  };
  const smoke = (
    n: number,
    p: Vector3,
    size: number,
    rise: number,
    power: number,
    color = SMOKE,
  ) => {
    for (let i = some(n); i > 0; i--)
      add(
        Shape.Smoke,
        color,
        {
          fade: Fade.Puff,
          hot: 0.4,
          x: p.x + spread(size),
          y: p.y + spread(size * 0.5),
          z: p.z + spread(size),
          vx: spread(0.5),
          vy: rise * (0.6 + random() * 0.8),
          vz: spread(0.5),
          drag: 1.6,
          size: size * (0.7 + random() * 0.6),
          grow: 2.6,
          life: 0.7 + random() * 0.8,
          power,
          roll: random() * 6.28,
          spin: spread(0.5),
        },
        true,
      );
  };
  const flash = (p: Vector3, size: number, deck: number) => {
    const here = { x: p.x, y: p.y, z: p.z, bright: true, fade: Fade.Burst };
    add(Shape.Glow, FIRE, { ...here, size: size * 1.5, life: 0.1, power: 0.7 });
    add(Shape.Flame, FIRE, {
      ...here,
      hot: 1,
      size,
      roll: random() * 6.28,
      life: 0.06,
    });
    add(Shape.Pool, FIRE, {
      fade: Fade.Quick,
      x: p.x,
      y: deck + 0.02,
      z: p.z,
      ay: 1,
      size: size * 2.2,
      life: 0.16,
      power: 0.45,
      bright: true,
      pool: 2,
    });
  };
  /** A short circuit jumping between two places on the body. */
  const short = (p: Vector3, r: number) => {
    const from = [spread(r), spread(r * 0.4), spread(r)] as const;
    add(Shape.Arc, ARC, {
      fade: Fade.Burst,
      hot: kit.calm() ? 0 : 1,
      x: p.x + from[0],
      y: p.y + from[1],
      z: p.z + from[2],
      ax: spread(r) - from[0],
      ay: spread(r * 0.4) - from[1],
      az: spread(r) - from[2],
      size: 0.07,
      life: 0.08,
      bright: true,
    });
  };

  return function lose({
    loss,
    at,
    away,
    radiusM: r,
    color,
    deck,
  }: DroneBreak) {
    const p = at()?.clone();
    if (!p) return;
    const k = Math.sqrt(r / 0.45);
    if (loss === "wires") {
      short(p, r);
      sparks(6, p, away, 2.2, deck, 2);
      later(0.14, () => {
        short(p, r);
        sparks(12, p, away, 3, deck, 2);
        smoke(1, p, 0.12, 0.7, 0.4, DUST);
      });
      return;
    }
    const paint = Color3.FromHexString(color);
    /** Crumbs of both colours, and `parts` pieces big enough to be read from above. */
    const scrap = (n: number, parts: number, from: Vector3, speed: number) => {
      const half = Math.ceil(n / 2);
      const throwOff = (
        count: number,
        tone: Color3,
        pace: number,
        size: number,
      ) =>
        kit.pieces(count, from.x, from.y, from.z, away, tone, deck, pace, size);
      throwOff(some(half), METAL, speed, 1);
      throwOff(some(n - half), paint, speed, 1);
      // Never fewer: they say what was lost.
      const wide = loss === "plates" ? 8 : 5;
      throwOff(Math.ceil(parts / 2), PLATE, speed * 0.8, wide * k);
      throwOff(Math.floor(parts / 2), paint, speed * 0.8, 4 * k);
    };
    if (loss === "camera") {
      flash(p, 0.85, deck);
      sparks(38, p, away, 6, deck, 2.2);
      scrap(12, 5, p, 1.6);
      smoke(4, p, 0.26, 0.8, 0.7);
      smoke(5, p, 0.2, 1, 0.6, DUST);
      // The head hangs by its wires: they spit, and it smokes a little longer.
      for (const s of [0.18, 0.42, 0.95, 1.7])
        later(s + random() * 0.08, () => {
          short(p, r);
          sparks(9, p, away, 2.8, deck, 2);
        });
      for (let i = 0; i < 9; i++)
        later(0.3 + i * 0.28, () =>
          smoke(1, p, 0.17, 0.9, 0.55 * (1 - i / 11), i % 2 ? SMOKE : DUST),
        );
      return;
    }
    if (loss !== "down") {
      const front = p.add(away.scale(r * 0.8));
      const plates = loss === "plates";
      flash(front, (plates ? 0.34 : 0.26) * k, deck);
      sparks(plates ? 22 : 13, front, away, 5.5, deck);
      scrap(plates ? 12 : 7, plates ? 5 : 3, front, plates ? 1.5 : 1.1);
      smoke(3, front, 0.13 * k, 0.5, 0.4);
      if (!plates) later(0.12, () => short(at() ?? p, r * 0.7));
      return;
    }
    // The cell lets go first, then the lift fails and the body meets the deck.
    flash(p, 0.6 * k, deck);
    sparks(26 * k, p, Vector3.ZeroReadOnly, 7.5, deck);
    scrap(14 * k, 6, p, 1.7);
    smoke(6 * k, p, 0.24 * k, 1, 0.6);
    for (let i = 0; i < 3; i++)
      later(0.1 + i * 0.13 + random() * 0.06, () => {
        const now = at();
        if (!now) return;
        short(now, r * 0.8);
        sparks(5, now, Vector3.ZeroReadOnly, 3, deck);
      });
    // 0.45 s is the fall from the height it flies at.
    later(0.45, () => {
      const now = at();
      if (!now) return;
      sparks(9 * k, now, Vector3.ZeroReadOnly, 4, deck);
      for (let i = some(7 * k); i > 0; i--) {
        const a = random() * 6.28;
        add(
          Shape.Smoke,
          DUST,
          {
            fade: Fade.Puff,
            x: now.x + Math.cos(a) * r * 0.7,
            y: deck + 0.08,
            z: now.z + Math.sin(a) * r * 0.7,
            vx: Math.cos(a) * 2.2 * k,
            vy: 0.12,
            vz: Math.sin(a) * 2.2 * k,
            drag: 3.8,
            size: 0.13 * k,
            grow: 2.6,
            tall: 0.7,
            life: 0.5 + random() * 0.35,
            power: 0.32,
          },
          true,
        );
      }
    });
    for (let i = 0; i < 9; i++)
      later(0.6 + i * 0.28, () => {
        const now = at();
        if (now) smoke(1, now, 0.14 * k, 0.8, 0.45 * (1 - i / 11));
      });
  };
}

/** What a drone looks like this frame, as far as its hits need it (`DronePose` has all of it). */
export interface SeenDrone {
  id: string;
  type: string;
  /** Station frame, metres; `z` is height over the deck. */
  x: number;
  y: number;
  z: number;
  /** Clockwise from north. */
  yaw: number;
  guarded: boolean;
  /** 0 shut shield plates, 1 folded away to shoot. */
  open: number;
  hurt: boolean;
  wreck: boolean;
}
export interface DroneBuild {
  radiusM: number;
  /** Half the arc its shield plates cover, for a type that has them. */
  guardHalfAngle?: number;
  color: string;
}

/**
 * Turns what the server says about each drone into parts coming off, once each. A drone that is
 * already hurt when it comes into view has nothing left to lose there.
 */
export function createDroneHits(
  lose: (event: DroneBreak) => void,
  buildOf: (type: string) => DroneBuild | undefined,
) {
  const known = new Map<
    string,
    Pick<SeenDrone, "guarded" | "hurt" | "wreck">
  >();
  let shown: readonly SeenDrone[] = [];
  return {
    step(drones: readonly SeenDrone[], floorM: number) {
      shown = drones;
      for (const d of drones) {
        const old = known.get(d.id);
        const { guarded, hurt, wreck, yaw, id } = d;
        known.set(id, { guarded, hurt, wreck });
        const build = buildOf(d.type);
        if (!old || !build) continue;
        const front = new Vector3(Math.sin(yaw), 0, -Math.cos(yaw));
        const tell = (loss: DroneLoss, away: Vector3) =>
          lose({
            loss,
            away,
            radiusM: build.radiusM,
            color: build.color,
            deck: floorM,
            at() {
              const now = shown.find((s) => s.id === id);
              return now && new Vector3(now.x, floorM + now.z, -now.y);
            },
          });
        if (wreck && !old.wreck) tell("down", Vector3.ZeroReadOnly);
        else if (!wreck) {
          if (build.guardHalfAngle && old.guarded && !guarded)
            tell("plates", front);
          if (hurt && !old.hurt) tell("shell", front);
        }
      }
      if (known.size > drones.length) {
        const here = new Set(drones.map((d) => d.id));
        for (const id of known.keys()) if (!here.has(id)) known.delete(id);
      }
    },
    /** What a shot that ended here struck, for `onBody` in `createCombatFx`. */
    material(x: number, y: number): HitMaterial | undefined {
      for (const d of shown) {
        const build = buildOf(d.type);
        const dx = x - d.x,
          dy = y - d.y;
        if (!build || Math.hypot(dx, dy) >= build.radiusM + 0.3) continue;
        const off = Math.atan2(dx, dy) - d.yaw;
        const front = Math.abs(Math.atan2(Math.sin(off), Math.cos(off)));
        return d.guarded &&
          !d.wreck &&
          d.open < 0.5 &&
          front <= (build.guardHalfAngle ?? -1)
          ? "armor"
          : "drone";
      }
      return undefined;
    },
  };
}
