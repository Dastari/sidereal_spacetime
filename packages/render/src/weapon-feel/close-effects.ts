import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  BATON,
  GRENADE,
  STUN_GUN,
  STUNNED_S,
  type HitMaterial,
  type ImpactFeel,
  type SwingFeel,
} from "@sidereal/content/weapon-feel";
import type { WeaponEvent } from "../weapon-events";
import { Shape } from "./batch";
import { trailCurve, type TrailPoint } from "./trail-curve";
import {
  Fade,
  type EffectKit,
  type FeelPose,
  type FeelRay,
  type HitLook,
} from "./player";

export interface CloseShot {
  shooterId?: string;
  muzzle: FeelPose & { follow?: () => FeelPose | undefined };
  rays: readonly FeelRay[];
}
const linear = (hex: string) => Color3.FromHexString(hex);
const SMOKE = linear("#3b3a41");
const DUST = linear("#8a8a92");
const SCRAP = linear("#3f434e");

/**
 * Stun gun, baton and grenade, in the same batch and under the same caps as every gun. Accepted
 * actions only: the ends and the blast are the server's.
 */
export function createCloseEffects(kit: EffectKit) {
  const { add, some, spread, random, later, emit } = kit;
  const shock = linear(STUN_GUN.color),
    flame = linear(GRENADE.color),
    lamp = linear(GRENADE.fuseColor),
    ward = linear("#4cc3ff");
  const say = (
    id: string,
    shooterId: string | undefined,
    at: Vector3,
    detail: Pick<WeaponEvent, "kind"> & object,
  ) =>
    emit({
      characterId: shooterId ?? "",
      profile: id,
      x: at.x,
      y: -at.z,
      ...detail,
    } as WeaponEvent);
  /** The recorded hit of a weapon, at a body. */
  const touchSound = (
    id: string,
    profile: string,
    surface: "body" | "shield",
    { x, z }: Vector3,
  ) => emit({ characterId: id, profile, kind: "impact", surface, x, y: -z });
  const touch = (
    source: { id: string; impact: ImpactFeel },
    shot: CloseShot,
    ray: FeelRay,
    look: HitLook = "shock",
    color = shock,
  ) =>
    kit.hit({
      id: source.id,
      look,
      impact: source.impact,
      color,
      shooterId: shot.shooterId ?? "",
      from: shot.muzzle.position,
      at: ray.end,
      ray,
      share: 1,
      speaks: true,
    });
  /** Light lying on the deck. */
  const pool = (
    color: Color3,
    x: number,
    deck: number,
    z: number,
    size: number,
    life: number,
    power: number,
    slot: 1 | 2,
  ) =>
    add(Shape.Pool, color, {
      fade: Fade.Quick,
      x,
      y: deck + 0.02,
      z,
      ay: 1,
      size,
      life,
      power,
      bright: true,
      pool: slot,
    });
  /**
   * The way of something that moves, as one curve that is thinnest and faintest at its tail. It is
   * read once a frame, which is only a few times in a fast swing, so the points between are curved.
   */
  const trail = (
    read: () => Vector3 | undefined,
    seconds: number,
    look: {
      color: Color3;
      size: number;
      tailS: number;
      hot: number;
      power: number;
    },
    moved?: (from: Vector3, to: Vector3) => void,
  ) => {
    /** Oldest first. */
    let points: TrailPoint[] = [];
    let clock = 0;
    kit.each((dt) => {
      clock += dt;
      const now = clock < seconds ? read() : undefined;
      if (now) {
        const last = points.at(-1);
        const far = last ? Vector3.Distance(last.at, now) : Infinity;
        // A jump is a cut, not a swing.
        if (last && far >= 1.2) points = [];
        if (far > 0.012) points.push({ at: now.clone(), time: clock });
        if (last && far > 0.012 && far < 1.2) moved?.(last.at, now);
      }
      // One point past the end keeps the bend of the last piece.
      while (points.length > 2 && clock - points[1].time > look.tailS)
        points.shift();
      const ends = trailCurve(points, kit.reduced() ? 20 : 64).map((p) => {
        const left = Math.max(0, 1 - (clock - p.time) / look.tailS);
        return {
          at: p.at,
          way: p.way,
          // The very front is narrow, like the edge that made it.
          wide: look.size * left ** 0.8 * Math.min(1, 0.45 + (1 - left) * 4),
          strong: left ** 1.5,
        };
      });
      for (let i = 1; i < ends.length; i++)
        kit.ribbon(ends[i - 1], ends[i], look.color, look.hot, look.power);
      return now
        ? true
        : points.length > 0 && clock - points.at(-1)!.time < look.tailS;
    });
  };

  return {
    shock(shot: CloseShot) {
      const { muzzle, rays } = shot;
      const ray = rays[0];
      if (!ray) return;
      const { arc, id } = STUN_GUN;
      const { position: from } = muzzle;
      say(id, shot.shooterId, from, {
        kind: "shot",
        endX: ray.end.x,
        endY: -ray.end.z,
      } as never);
      const anchor = kit.anchor(muzzle, muzzle.follow);
      const deck = ray.deckY ?? 0;
      add(Shape.Glow, shock, {
        anchor,
        fade: Fade.Burst,
        hot: 0.6,
        size: 0.2,
        life: 0.09,
        power: 0.8,
        bright: true,
      });
      add(Shape.Flame, shock, {
        anchor,
        fade: Fade.Burst,
        hot: 1,
        ahead: 0.04,
        size: 0.13,
        roll: random() * 6.28,
        life: 0.05,
        bright: true,
      });
      pool(shock, from.x, deck, from.z, arc.pool.radiusM * 1.4, 0.16, 0.34, 1);
      const line = (width: number, life: number, delay: number, power = 1) =>
        add(Shape.Arc, shock, {
          anchor,
          toPoint: true,
          ax: ray.end.x,
          ay: ray.end.y,
          az: ray.end.z,
          hot: kit.calm() ? 0 : 1,
          size: arc.widthM * width,
          life,
          delay,
          power,
          fade: Fade.Burst,
          bright: true,
        });
      line(1, arc.lifeS, 0);
      line(0.75, arc.lifeS * 0.6, 0.03, 0.7);
      // Close enough together to lie on the deck as one band.
      const spots = Math.min(
        7,
        Math.max(2, Math.round(Vector3.Distance(from, ray.end) / 0.8)),
      );
      for (let k = 1; k <= spots; k++)
        pool(
          shock,
          from.x + ((ray.end.x - from.x) * k) / (spots + 1),
          deck,
          from.z + ((ray.end.z - from.z) * k) / (spots + 1),
          arc.pool.radiusM,
          arc.lifeS,
          arc.pool.power,
          1,
        );
      touch(STUN_GUN, shot, ray);
    },

    swing(shot: CloseShot, look: SwingFeel = BATON) {
      const { muzzle, rays } = shot;
      const color = look === BATON ? shock : linear(look.color);
      say(BATON.id, shot.shooterId, muzzle.position, { kind: "swing" });
      if (muzzle.follow)
        trail(
          () => muzzle.follow!()?.position,
          look.trailS,
          { color, size: look.trailM, tailS: look.tailS, hot: 0.7, power: 0.9 },
          (a, b) => {
            if (random() < 0.4)
              add(Shape.Spark, color, {
                hot: 1,
                x: b.x,
                y: b.y,
                z: b.z,
                vx: (b.x - a.x) * 9 + spread(0.8),
                vy: (b.y - a.y) * 9 + spread(0.8),
                vz: (b.z - a.z) * 9 + spread(0.8),
                gravity: 9,
                drag: 3,
                streak: 0.022,
                size: 0.007,
                life: 0.1 + random() * 0.12,
              });
          },
        );
      const ray = rays[0];
      if (ray?.struck)
        later(look.contactS, () =>
          look === BATON
            ? touch(look, shot, ray)
            : touch(look, shot, ray, "laser", color),
        );
    },

    /** A stun landed: charge crawls over the body for a moment. */
    stunned(at: () => Vector3 | undefined) {
      const beats = kit.calm() ? 3 : 8;
      for (let i = 0; i < beats; i++)
        later((STUNNED_S * (i + random() * 0.6)) / beats, () => {
          const feet = at();
          if (!feet) return;
          const point = () => {
            const a = random() * 6.28;
            return [
              feet.x + Math.cos(a) * 0.3,
              feet.y + 0.35 + random() * 1.2,
              feet.z + Math.sin(a) * 0.3,
            ] as const;
          };
          for (let n = i < beats / 2 ? 2 : 1; n > 0; n--) {
            const [x, y, z] = point(),
              [u, v, w] = point();
            add(Shape.Arc, shock, {
              fade: Fade.Burst,
              hot: kit.calm() ? 0 : 1,
              x,
              y,
              z,
              ax: u - x,
              ay: v - y,
              az: w - z,
              size: 0.1,
              life: 0.09,
              bright: true,
            });
          }
          pool(shock, feet.x, feet.y, feet.z, 0.8, 0.12, 0.3, 2);
        });
    },

    /** A body on fire, for as long as `at` gives a place. */
    burning(id: string, at: () => Vector3 | undefined) {
      let age = 0,
        due = 0,
        sear = 0;
      kit.each((dt) => {
        const feet = at();
        if (!feet) return false;
        age += dt;
        if (age >= sear) {
          sear += 1;
          touchSound(id, "laser.pistol", "body", feet);
        }
        if (age < due) return true;
        due = age + (kit.calm() ? 0.16 : 0.05);
        pool(
          flame,
          feet.x,
          feet.y,
          feet.z,
          1.5,
          kit.calm() ? 0.4 : 0.14,
          kit.calm() ? 0.3 : 0.3 + random() * 0.15,
          2,
        );
        // Tongues of fire that lick up the body and lean as they go.
        for (let n = kit.calm() ? 2 : 3; n > 0; n--) {
          const a = random() * 6.28,
            tall = 0.42 + random() * 0.4;
          add(Shape.Plume, flame, {
            hot: 0.55,
            x: feet.x + Math.cos(a) * 0.24,
            y: feet.y + 0.05 + random() * 1.15,
            z: feet.z + Math.sin(a) * 0.24,
            ax: spread(0.12),
            ay: tall,
            az: spread(0.12),
            vy: 0.5 + random() * 0.4,
            size: 0.13 + random() * 0.06,
            life: kit.calm() ? 0.34 : 0.2 + random() * 0.12,
            power: 0.95,
            bright: true,
          });
        }
        if (random() < 0.4)
          add(Shape.Spark, flame, {
            hot: 1,
            x: feet.x + spread(0.25),
            y: feet.y + 0.6 + random() * 0.9,
            z: feet.z + spread(0.25),
            vx: spread(0.5),
            vy: 1.2 + random() * 1.2,
            vz: spread(0.5),
            drag: 1,
            streak: 0.03,
            size: 0.008,
            life: 0.35 + random() * 0.3,
          });
        if (random() < 0.3)
          add(
            Shape.Smoke,
            SMOKE,
            {
              fade: Fade.Puff,
              x: feet.x + spread(0.15),
              y: feet.y + 1.7,
              z: feet.z + spread(0.15),
              vy: 0.8,
              size: 0.2,
              grow: 2.2,
              life: 0.7,
              power: 0.3,
              roll: random() * 6.28,
            },
            true,
          );
        return true;
      });
    },

    /** A knock-out: the hit, then a crackling ring over the head for as long as it lasts. */
    knocked(id: string, at: () => Vector3 | undefined) {
      const LINKS = 5,
        STEP_S = kit.calm() ? 0.14 : 0.07;
      const first = at();
      if (!first) return;
      touchSound(id, "plasma.melee", "body", first);
      add(Shape.Glow, shock, {
        fade: Fade.Quick,
        hot: 0.7,
        x: first.x,
        y: first.y + 1.2,
        z: first.z,
        size: 1.2,
        life: 0.25,
        power: 0.9,
        bright: true,
      });
      let age = 0,
        due = 0;
      kit.each((dt) => {
        const feet = at();
        if (!feet) return false;
        age += dt;
        if (age < due) return true;
        due = age + STEP_S;
        pool(shock, feet.x, feet.y, feet.z, 1.3, STEP_S * 2, 0.4, 2);
        const turn = kit.calm() ? 0 : age * 2.2,
          y = feet.y + 1.78;
        for (let i = 0; i < LINKS; i++) {
          const a = turn + (i / LINKS) * 6.283,
            b = turn + ((i + 1) / LINKS) * 6.283,
            x = feet.x + Math.cos(a) * 0.42,
            z = feet.z + Math.sin(a) * 0.42;
          add(Shape.Arc, shock, {
            hot: kit.calm() ? 0 : 1,
            x,
            y,
            z,
            ax: feet.x + Math.cos(b) * 0.42 - x,
            ay: 0,
            az: feet.z + Math.sin(b) * 0.42 - z,
            size: 0.13,
            life: STEP_S * 1.7,
            bright: true,
          });
        }
        return true;
      });
    },

    /** The large discharge of a Unique: arcs run along the deck to its edge. `feet` is its middle. */
    groundFault(id: string, feet: Vector3, radiusM: number) {
      const calm = kit.calm(),
        { x, y, z } = feet,
        deck = y + 0.05;
      emit({
        characterId: id,
        profile: "plasma.launcher",
        kind: "blast",
        radiusM,
        x,
        y: -z,
      });
      pool(shock, x, y, z, radiusM * 1.15, 0.65, calm ? 0.35 : 0.6, 2);
      add(Shape.Glow, shock, {
        fade: Fade.Quick,
        hot: 0.7,
        x,
        y: y + 0.8,
        z,
        size: 1.8,
        life: 0.35,
        power: 0.8,
        bright: true,
      });
      const SPOKES = 10,
        RUNS = calm ? 1 : 4;
      for (let run = 0; run < RUNS; run++)
        later(run * 0.12, () => {
          for (let i = 0; i < SPOKES; i++) {
            const a = ((i + random() * 0.7) / SPOKES) * 6.283,
              // Three legs, each with a turn of its own, out to the edge.
              turn = spread(0.35);
            let px = x,
              pz = z;
            for (let leg = 1; leg <= 3; leg++) {
              const way = a + (leg - 2) * turn,
                far = (radiusM * leg) / 3,
                nx = x + Math.cos(way) * far,
                nz = z + Math.sin(way) * far;
              add(Shape.Arc, shock, {
                fade: Fade.Burst,
                hot: calm ? 0 : 0.9,
                x: px,
                y: deck,
                z: pz,
                ax: nx - px,
                az: nz - pz,
                size: 0.16,
                life: calm ? 0.5 : 0.16,
                delay: run ? 0 : leg * 0.03,
                bright: true,
              });
              px = nx;
              pz = nz;
            }
          }
        });
      // The edge, so that everyone sees how far it reaches.
      const SIDES = 28;
      for (let i = 0; i < SIDES; i++) {
        const a = (i / SIDES) * 6.283,
          b = ((i + 1) / SIDES) * 6.283;
        add(Shape.Beam, shock, {
          fade: Fade.Mark,
          hot: 0.2,
          x: x + Math.cos(a) * radiusM,
          y: deck,
          z: z + Math.sin(a) * radiusM,
          ax: (Math.cos(b) - Math.cos(a)) * radiusM,
          az: (Math.sin(b) - Math.sin(a)) * radiusM,
          size: 0.03,
          life: 0.6,
          delay: 0.09,
          power: 0.8,
        });
      }
    },

    /** An emergency shield: panes of light that turn around the body while it is up. */
    shielded(id: string, at: () => Vector3 | undefined) {
      const PANES = 6,
        STEP_S = 0.08;
      let age = 0,
        due = 0;
      const first = at();
      if (first) {
        touchSound(id, "plasma.pistol", "shield", first);
        add(Shape.Glow, ward, {
          fade: Fade.Quick,
          hot: 0.5,
          x: first.x,
          y: first.y + 0.95,
          z: first.z,
          size: 1.3,
          life: 0.3,
          power: 0.6,
          bright: true,
        });
      }
      kit.each((dt) => {
        const feet = at();
        if (!feet) return false;
        age += dt;
        if (age < due) return true;
        due = age + STEP_S;
        pool(ward, feet.x, feet.y, feet.z, 1.3, STEP_S * 2, 0.34, 2);
        const turn = kit.calm() ? 0 : age * 1.1;
        for (let i = 0; i < PANES; i++) {
          const a = turn + (i / PANES) * 6.283,
            b = turn + ((i + 1) / PANES) * 6.283,
            from = [
              feet.x + Math.cos(a) * 0.62,
              feet.z + Math.sin(a) * 0.62,
            ] as const,
            to = [
              feet.x + Math.cos(b) * 0.62,
              feet.z + Math.sin(b) * 0.62,
            ] as const;
          const bar = (
            y: number,
            ax: number,
            ay: number,
            az: number,
            size: number,
          ) =>
            add(Shape.Beam, ward, {
              fade: Fade.Linear,
              hot: 0.15,
              x: from[0],
              y: feet.y + y,
              z: from[1],
              ax,
              ay,
              az,
              size,
              life: STEP_S * 2,
              power: 0.6,
            });
          bar(0.12, 0, 1.65, 0, 0.022);
          for (const y of [0.12, 0.95, 1.77])
            bar(y, to[0] - from[0], 0, to[1] - from[1], 0.016);
        }
        return true;
      });
    },

    /** A charge in the air and on the deck, until it goes off. `at` stops when it is gone. */
    fuse(shooterId: string, at: () => Vector3 | undefined, deck: number) {
      const start = at();
      if (start) say(GRENADE.id, shooterId, start, { kind: "throw" });
      trail(at, 1.2, {
        color: lamp,
        size: 0.022,
        tailS: 0.16,
        hot: 0,
        power: 0.6,
      });
      let age = 0,
        due = 0;
      kit.each((dt) => {
        const p = at();
        if (!p || age > 8) return false;
        age += dt;
        if (age < due) return true;
        const [slow, quick] = GRENADE.blinkS;
        due = age + Math.max(quick, slow - age * 0.13) * (kit.calm() ? 2 : 1);
        add(Shape.Glow, lamp, {
          hot: 0.8,
          x: p.x,
          y: p.y + 0.06,
          z: p.z,
          size: 0.13,
          life: 0.06,
          power: 0.9,
        });
        pool(lamp, p.x, deck, p.z, 0.55, 0.07, 0.35, 1);
        return true;
      });
    },

    /** The charge goes off: pressure, burning gas, scrap and smoke. No ring, no ball. */
    blast(
      shooterId: string,
      at: Vector3,
      deck: number,
      radiusM: number,
      surface?: HitMaterial,
    ) {
      say(GRENADE.id, shooterId, at, { kind: "blast", radiusM } as never);
      const k = Math.sqrt(Math.max(0.5, radiusM) / 3.5);
      const { x, z } = at,
        y = Math.max(at.y, deck + 0.12);
      const burst = { x, z, bright: true, fade: Fade.Burst };
      add(Shape.Glow, flame, {
        ...burst,
        y: y + 0.25,
        hot: 0.5,
        size: 1.5 * k,
        life: 0.12,
        power: 0.85,
      });
      for (let i = 0; i < 3; i++)
        add(Shape.Flame, flame, {
          ...burst,
          x: x + spread(0.18 * k),
          y: y + 0.12 + 0.22 * i * k,
          z: z + spread(0.18 * k),
          hot: 1,
          size: (0.95 - 0.18 * i) * k,
          grow: 1.35,
          roll: random() * 6.28,
          life: 0.07 + 0.035 * i,
          delay: 0.012 * i,
        });
      // Jets of burning gas thrown out low, uneven in length and direction.
      for (let i = 0; i < 6; i++) {
        const a = random() * 6.28,
          l = (0.45 + random() * 0.95) * k;
        add(Shape.Plume, flame, {
          ...burst,
          y,
          hot: 0.9,
          ax: Math.cos(a) * l,
          ay: (0.12 + random() * 0.7) * l,
          az: Math.sin(a) * l,
          size: l * 0.12,
          power: 0.6,
          delay: random() * 0.03,
          life: 0.05 + random() * 0.05,
        });
      }
      // Fragments: fast, low, out to the edge of what it hurts.
      for (let i = some(34 * k); i > 0; i--) {
        const a = random() * 6.28,
          v = (7 + random() * 13) * k;
        add(Shape.Spark, flame, {
          hot: 1,
          x,
          y,
          z,
          vx: Math.cos(a) * v,
          vy: (0.05 + random() * 0.55) * v * 0.7,
          vz: Math.sin(a) * v,
          gravity: 11,
          drag: 2.6,
          floor: deck + 0.02,
          streak: 0.026,
          size: 0.012 + random() * 0.006,
          life: 0.16 + random() * 0.34,
        });
      }
      kit.pieces(some(12 * k), x, y, z, Vector3.UpReadOnly, SCRAP, deck, 3.4);
      // Dust lifted off the deck in front of the pressure.
      for (let i = some(11 * k); i > 0; i--) {
        const a = random() * 6.28,
          v = (4.5 + random() * 4.5) * k;
        add(
          Shape.Smoke,
          DUST,
          {
            fade: Fade.Puff,
            x: x + Math.cos(a) * 0.3,
            y: deck + 0.1 + random() * 0.12,
            z: z + Math.sin(a) * 0.3,
            vx: Math.cos(a) * v,
            vy: 0.1 + random() * 0.3,
            vz: Math.sin(a) * v,
            drag: 3.6,
            size: 0.17 + random() * 0.12,
            grow: 3,
            tall: 0.7,
            life: 0.6 + random() * 0.5,
            power: 0.34,
            roll: spread(0.4),
          },
          true,
        );
      }
      // Smoke that is lit from inside at first, then climbs and thins.
      for (let i = some(9 * k); i > 0; i--)
        add(
          Shape.Smoke,
          SMOKE,
          {
            fade: Fade.Puff,
            hot: 0.9,
            x: x + spread(0.3 * k),
            y: y + random() * 0.45 * k,
            z: z + spread(0.3 * k),
            vx: spread(1.1),
            vy: 0.6 + random() * 1.1,
            vz: spread(1.1),
            drag: 1.7,
            size: (0.24 + random() * 0.18) * k,
            grow: 2.8,
            life: 1.1 + random() * 1.1,
            delay: 0.03 + random() * 0.05,
            power: 0.62,
            roll: random() * 6.28,
            spin: spread(0.6),
          },
          true,
        );
      if (!surface || surface === "floor")
        add(Shape.Scorch, flame, {
          fade: Fade.Mark,
          // Char with a dull edge: a blast scours, it does not melt.
          hot: 0.16,
          x,
          y: deck + 0.014,
          z,
          ay: 1,
          roll: random() * 6.28,
          size: 0.95 * k,
          life: 9,
        });
      pool(flame, x, deck, z, 2.6 * k, 0.3, 0.8, 2);
    },
  };
}
export type CloseEffects = ReturnType<typeof createCloseEffects>;
