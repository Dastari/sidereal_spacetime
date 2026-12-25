import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Shape, type FeelBatch } from "../weapon-feel/batch";
import { chance, type OreLook } from "./looks";

/** Seconds: to build the beam up, and to let it go. */
const START_S = 0.45;
const STOP_S = 0.5;
const BITS = 90;
const SPARKS = 150;
const PUFFS = 44;

/** One size of laser, by the end of the name of its part. */
const SIZES: Record<string, number> = { sm: 0.72, md: 1, lg: 1.5 };
export const laserSize = (component: string) =>
  SIZES[component.split(".")[1] ?? ""] ?? 1;

type Colour = readonly [number, number, number];
interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  spin: number;
  seed: number;
  colour: Colour;
}
export interface BeamPlace {
  /** World X/Y with the height between them, as the scene has it: x, height, -y. */
  from: Vector3;
  to: Vector3;
}
interface Beam extends BeamPlace {
  size: number;
  look: OreLook;
  /** Seconds since it began; since it ended, or -1. */
  on: number;
  off: number;
  seed: number;
  sparks: number;
  dust: number;
}

/** The beams of the mining lasers and all that flies off the rock, in the two draws of one batch.
 * Amber as molten rock is, so that every ore keeps its own colour beside it. */
export function createMiningBeams() {
  const beams = new Map<string, Beam>(),
    bits: Particle[] = [],
    sparks: Particle[] = [],
    puffs: Particle[] = [];
  let roll = 1;
  // Its own row of numbers, so that a film is the same twice.
  const random = () => {
    roll = (Math.imul(roll, 48271) >>> 0) % 2147483647 || 1;
    return roll / 2147483647;
  };
  const add = (list: Particle[], most: number, particle: Particle) => {
    if (list.length >= most) list.shift();
    list.push(particle);
  };
  /** Pieces that fly off at `at`, mostly the way that `out` points. */
  function burst(
    at: Vector3,
    out: Vector3,
    look: OreLook,
    count: number,
    force: number,
    size: number,
  ) {
    for (let i = 0; i < count; i++) {
      const speed = force * (0.35 + random()),
        side = (random() - 0.5) * 1.7,
        ore = random() < 0.45;
      add(bits, BITS, {
        x: at.x,
        y: at.y,
        z: at.z,
        vx: (out.x - out.z * side) * speed,
        vy: (0.15 + random()) * force * 0.55,
        vz: (out.z + out.x * side) * speed,
        age: 0,
        life: 0.9 + random() * 1.5,
        size: size * (0.5 + random()),
        spin: (random() - 0.5) * 9,
        seed: random(),
        colour: ore ? look.vein : look.rock,
      });
    }
  }
  function smoke(
    at: Vector3,
    out: Vector3,
    look: OreLook,
    count: number,
    force: number,
    size: number,
    life = 1.5,
  ) {
    for (let i = 0; i < count; i++)
      add(puffs, PUFFS, {
        x: at.x,
        y: at.y,
        z: at.z,
        vx: (out.x + (random() - 0.5) * 1.6) * force * (0.4 + random()),
        vy: (0.2 + random()) * force * 0.4,
        vz: (out.z + (random() - 0.5) * 1.6) * force * (0.4 + random()),
        age: 0,
        life: life * (0.6 + 0.8 * random()),
        size: size * (0.7 + 0.6 * random()),
        spin: random() * 6,
        seed: random(),
        colour: [
          look.rock[0] * 0.75 + 0.06,
          look.rock[1] * 0.7 + 0.04,
          look.rock[2] * 0.7 + 0.04,
        ],
      });
  }
  const out = new Vector3();
  return {
    /** A beam that is on in this picture. Call for each, then `draw`. */
    hold(
      id: string,
      from: Vector3,
      to: Vector3,
      size: number,
      look: OreLook,
      dt: number,
    ) {
      let beam = beams.get(id);
      if (!beam || beam.off >= 0) {
        // Back on while it was going out: go on from there.
        const on = beam ? START_S * (1 - Math.min(1, beam.off / STOP_S)) : 0;
        beams.set(
          id,
          (beam = {
            from: from.clone(),
            to: to.clone(),
            size,
            look,
            on,
            off: -1,
            seed: chance(id),
            sparks: 0,
            dust: 0,
          }),
        );
      } else beam.on += dt;
      beam.from.copyFrom(from);
      // The cut creeps on and does not jump.
      Vector3.LerpToRef(
        beam.to,
        to,
        Vector3.DistanceSquared(beam.to, to) > 400 ? 1 : 1 - Math.exp(-dt * 7),
        beam.to,
      );
      beam.size = size;
      beam.look = look;
      return beam;
    },
    /** Lets go of every beam that is not in `on`. */
    keep(on: ReadonlySet<string>, dt: number) {
      for (const [id, beam] of beams)
        if (!on.has(id)) {
          beam.off = beam.off < 0 ? 0 : beam.off + dt;
          if (beam.off > STOP_S * 3) beams.delete(id);
        }
    },
    burst,
    smoke,
    get busy() {
      return beams.size + bits.length + sparks.length + puffs.length > 0;
    },
    /** `plain`: a steady beam and a steady light, nothing that flies or flickers. */
    draw(
      batch: FeelBatch,
      origin: { x: number; y: number },
      time: number,
      dt: number,
      scale: number,
      plain: boolean,
    ) {
      const ox = origin.x,
        oz = -origin.y;
      if (plain) bits.length = sparks.length = puffs.length = 0;
      // Dust lies under the light.
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i]!;
        if ((p.age += dt) > p.life) {
          puffs.splice(i, 1);
          continue;
        }
        move(p, dt, 1.4);
        const t = p.age / p.life;
        batch.soft(
          Shape.Smoke,
          0.55 * (1 - t),
          p.x - ox,
          p.y,
          p.z - oz,
          0,
          0,
          0,
          p.spin,
          ...p.colour,
          0.5 * (1 - t) * Math.min(1, t * 9),
          p.size * (0.6 + 1.7 * t),
          p.size * (0.6 + 1.7 * t),
          t,
          p.seed,
        );
      }
      for (const beam of beams.values()) {
        const { from, to, seed } = beam,
          power = beam.off < 0 ? Math.min(1, beam.on / START_S) : 1,
          gone = beam.off < 0 ? 0 : Math.min(1, beam.off / STOP_S),
          wide = beam.size * scale,
          x = from.x - ox,
          z = from.z - oz,
          tx = to.x - ox,
          tz = to.z - oz,
          dx = tx - x,
          dy = to.y - from.y,
          dz = tz - z,
          length = Math.hypot(dx, dy, dz) || 1,
          beat = plain
            ? 1
            : 0.9 + 0.1 * Math.sin(time * 43 + seed * 9) * Math.sin(time * 17);
        out.set(-dx / length, 0, -dz / length);
        const cut = plain
          ? gone
            ? 0
            : power
          : Math.max(
              0,
              beam.off < 0 ? power ** 2 : 1 - beam.off / (STOP_S * 3),
            );
        // First the lens gathers light, then the beam goes out, thin before it is thick.
        if (gone < 1) {
          const reach = plain
              ? 1
              : beam.off < 0
                ? Math.max(0, Math.min(1, (power - 0.35) / 0.25))
                : 1,
            thick = plain
              ? 1
              : power < 1
                ? 0.35 + 0.65 * Math.max(0, (power - 0.6) / 0.4)
                : 1,
            // When it stops, it goes dark from the lens on.
            tail = plain ? 0 : gone,
            sx = x + dx * tail,
            sy = from.y + dy * tail,
            sz = z + dz * tail,
            ex = dx * (reach - tail),
            ey = dy * (reach - tail),
            ez = dz * (reach - tail),
            strong = beat * (plain ? 0.9 : 1 - 0.6 * gone);
          if (reach > tail) {
            batch.soft(
              Shape.Beam,
              0,
              sx,
              sy,
              sz,
              ex,
              ey,
              ez,
              0,
              1,
              0.34,
              0.035,
              0.34 * strong,
              1.15 * wide * thick,
              1,
              0,
              seed,
            );
            batch.soft(
              Shape.Beam,
              1,
              sx,
              sy,
              sz,
              ex,
              ey,
              ez,
              0,
              1.25,
              0.6,
              0.1,
              1.15 * strong,
              0.42 * wide * thick,
              1,
              0,
              seed,
            );
            if (!plain) {
              // Knots of light run to the rock, and a thread winds about the beam.
              const run = Math.max(5, 9 * scale),
                count = Math.min(9, Math.floor(length / run) + 1);
              for (let i = 0; i < count; i++) {
                const at = ((i + ((time * 3.1 + seed) % 1)) * run) / length;
                if (at <= tail || at >= Math.min(reach, 1 - 1.4 / length))
                  continue;
                batch.soft(
                  Shape.Bolt,
                  1,
                  x + dx * at,
                  from.y + dy * at,
                  z + dz * at,
                  (dx / length) * 1.5 * scale,
                  (dy / length) * 1.5 * scale,
                  (dz / length) * 1.5 * scale,
                  0,
                  1.5,
                  0.95,
                  0.35,
                  strong,
                  0.36 * wide,
                  1,
                  0,
                  i,
                );
              }
              batch.soft(
                Shape.Arc,
                0.9,
                sx,
                sy,
                sz,
                ex,
                ey,
                ez,
                0,
                1.3,
                0.5,
                0.06,
                0.55 * strong * power,
                0.62 * wide,
                1,
                0,
                seed,
              );
            }
          }
          const lens = plain
            ? power
            : beam.off < 0
              ? Math.min(1, power * 1.6)
              : 1 - gone;
          batch.soft(
            Shape.Glow,
            1,
            x,
            from.y,
            z,
            0,
            0,
            0,
            0,
            1.3,
            0.55,
            0.08,
            lens * beat,
            1.5 * wide,
            1.5 * wide,
            0,
            seed,
          );
          if (!plain)
            batch.soft(
              Shape.Flare,
              1,
              x,
              from.y,
              z,
              0,
              0,
              0,
              0,
              1.3,
              0.6,
              0.12,
              lens * 0.9,
              2.6 * wide,
              2.6 * wide,
              0,
              seed,
            );
        }
        if (cut > 0.02) {
          const flicker = plain
            ? 1
            : 0.82 +
              0.18 * Math.sin(time * 61 + seed * 20) * Math.sin(time * 23);
          // The cut: light on the rock about it, molten rock, a white point.
          batch.soft(
            Shape.Glow,
            0,
            tx,
            to.y + 0.4,
            tz,
            0,
            0,
            0,
            0,
            1.2,
            0.36,
            0.04,
            0.85 * cut * flicker,
            5.2 * wide,
            5.2 * wide,
            0,
            seed,
          );
          batch.soft(
            Shape.Glow,
            1,
            tx,
            to.y + 0.2,
            tz,
            0,
            0,
            0,
            0,
            1.7,
            0.72,
            0.13,
            1.2 * cut * flicker,
            1.9 * wide,
            1.9 * wide,
            0,
            seed,
          );
          if (!plain && beam.off < 0) {
            batch.soft(
              Shape.Flame,
              1,
              tx,
              to.y + 0.3,
              tz,
              0,
              0,
              0,
              time * 3,
              1.5,
              0.62,
              0.1,
              0.9 * cut,
              2.3 * wide,
              2.3 * wide,
              0.2,
              (Math.floor(time * 18) * 0.137 + seed) % 1,
            );
            batch.soft(
              Shape.Flare,
              1,
              tx,
              to.y + 0.3,
              tz,
              0,
              0,
              0,
              0.2,
              1.5,
              0.8,
              0.3,
              0.9 * cut * flicker,
              3.6 * wide,
              3.6 * wide,
              0,
              seed,
            );
          }
        }
        if (plain || beam.off >= 0 || power < 0.75) continue;
        // Sparks, bits and dust at an even rate, whatever the number of pictures in a second.
        for (
          beam.sparks += dt * 46 * beam.size;
          beam.sparks >= 1;
          beam.sparks--
        ) {
          const a = (random() - 0.5) * 2.5,
            speed = 9 + 17 * random(),
            c = Math.cos(a),
            s = Math.sin(a);
          add(sparks, SPARKS, {
            x: to.x,
            y: to.y + 0.2,
            z: to.z,
            vx: (out.x * c - out.z * s) * speed,
            vy: (random() - 0.15) * 9,
            vz: (out.z * c + out.x * s) * speed,
            age: 0,
            life: 0.25 + 0.55 * random(),
            size: 0.07 + 0.05 * random(),
            spin: 0,
            seed: random(),
            colour: random() < 0.7 ? [1.5, 0.7, 0.14] : beam.look.vein,
          });
        }
        for (beam.dust += dt * 7; beam.dust >= 1; beam.dust--) {
          smoke(to, out, beam.look, 1, 3.2, 1.5 * beam.size);
          burst(to, out, beam.look, 1, 7, 0.2 * beam.size);
        }
      }
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i]!;
        if ((p.age += dt) > p.life) {
          sparks.splice(i, 1);
          continue;
        }
        move(p, dt, 1.1);
        const t = p.age / p.life,
          tail = 0.055;
        batch.soft(
          Shape.Spark,
          1 - t,
          p.x - p.vx * tail - ox,
          p.y - p.vy * tail,
          p.z - p.vz * tail - oz,
          p.vx * tail,
          p.vy * tail,
          p.vz * tail,
          0,
          ...p.colour,
          1.2 * (1 - t * t),
          p.size * scale * 1.6,
          1,
          0,
          p.seed,
        );
      }
      for (let i = bits.length - 1; i >= 0; i--) {
        const p = bits[i]!;
        if ((p.age += dt) > p.life) {
          bits.splice(i, 1);
          continue;
        }
        move(p, dt, 0.5);
        const t = p.age / p.life,
          a = p.spin * p.age + p.seed * 6,
          h = Math.sin(a / 2),
          size = p.size * scale * Math.min(1, (1 - t) * 3),
          u = p.seed * 6.28,
          // Still hot from the beam at first.
          warm = Math.max(0, 1 - p.age * 1.8);
        batch.solid(
          p.x - ox,
          p.y,
          p.z - oz,
          size,
          Math.min(0.48, size * 2),
          h * Math.cos(u),
          h * 0.5,
          h * Math.sin(u) * 0.86,
          Math.cos(a / 2),
          p.colour[0] + 1.4 * warm,
          p.colour[1] + 0.4 * warm,
          p.colour[2],
          true,
        );
      }
    },
    /** Without a trace: another place, or the plain version. */
    clear() {
      beams.clear();
      bits.length = sparks.length = puffs.length = 0;
    },
  };
}
function move(p: Particle, dt: number, drag: number) {
  const keep = Math.exp(-drag * dt);
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.z += p.vz * dt;
  p.vx *= keep;
  p.vy *= keep;
  p.vz *= keep;
}
