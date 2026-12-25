import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Ray } from "@babylonjs/core/Culling/ray";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { asteroidMesh, rockRecipe } from "../environment/asteroid-field";
import {
  buildAsteroid,
  type AsteroidCut,
  type AsteroidMineral,
} from "../environment/asteroid-voxel";
import { chance } from "./looks";

/** A rock that has lost ore: how much is left of how much. */
export interface MinedRock {
  id: string;
  left: number;
  total: number;
}
export interface RockBody {
  id: string;
  kind: string;
  x: number;
  y: number;
  height: number;
  radius: number;
  seed: number;
  heading: number;
  appearance?: string;
}
/** Rocks farther than this, and all but the nearest few, are drawn whole. */
const NEAR_M = 500;
const MOST = 12;
const BREAK_S = 4;
/** A cut glows for this long after the beam has left it. */
const COOL_S = 1.6;
const UNITS_A_CUT = 5;
/** What part of the ore has gone when the rock begins to crack. */
const CRACK = 0.38;

interface Worked {
  body: RockBody;
  mineral: AsteroidMineral;
  left: number;
  total: number;
  most: number;
  size: number;
  cuts: AsteroidCut[];
  /** Seconds: the last moment a beam was on it, and when it last lost a piece. */
  lit: number;
  cutAt: number;
  key: string;
  mesh?: Mesh;
  breaking?: {
    at: number;
    meshes: { mesh: Mesh; vx: number; vy: number; spin: number }[];
    push: { x: number; y: number };
    key: number;
  };
}
const step = (value: number) => Math.round(value * 4) / 4;
/** Where the next cut falls on a rock that nobody was seen to work on: along the edge, then deeper. */
export function plannedCut(
  id: string,
  i: number,
  size: number,
  towards = chance(id, 3) * 6.283,
): AsteroidCut {
  const a = towards + ((i % 5) - 2) * size * 1.25 + (i % 2) * 0.1,
    d = 0.86 - Math.floor(i / 5) * size * 1.35;
  return { x: Math.cos(a) * d, y: Math.sin(a) * d, radius: size };
}
export const cutsOf = (total: number) =>
  Math.max(5, Math.min(26, Math.round(total / UNITS_A_CUT)));

/** From the frame of a rock into the world. */
export function outOf({ x, y, heading }: RockBody, lx: number, ly: number) {
  const c = Math.cos(heading),
    s = Math.sin(heading);
  return { x: x + lx * c - ly * s, y: y + lx * s + ly * c };
}

/** Rocks under a mining beam. While one is here, the environment does not draw it. */
export function createWorkedRocks(
  material: () => StandardMaterial,
  changed: () => void,
) {
  const worked = new Map<string, Worked>(),
    ray = new Ray(Vector3.Zero(), new Vector3(0, 0, 1), 1);
  function geometry(
    rock: Worked,
    time: number,
    fracture: "intact" | "shatter",
    heat: number,
  ) {
    const last = rock.cuts.length - 1,
      cool = Math.max(0, 1 - (time - rock.lit) / COOL_S);
    return buildAsteroid({
      ...rockRecipe(rock.body),
      mineral: rock.mineral,
      // As fine as the environment draws one that is near.
      resolution: rock.body.radius < 8 ? 20 : 32,
      cuts: rock.cuts.map((cut, i) => ({
        ...cut,
        heat: step(cool * Math.max(0, 1 - (last - i) * 0.5)),
      })),
      fracture,
      heat,
    });
  }
  function draw(rock: Worked, time: number) {
    const gone = 1 - rock.left / rock.total,
      cool = step(Math.max(0, 1 - (time - rock.lit) / COOL_S)),
      crack = Math.max(0, Math.round(((gone - CRACK) / (1 - CRACK)) * 8) / 8),
      key = `${rock.cuts.length}:${cool}:${crack}:${rock.mineral}`;
    if (key === rock.key) return;
    rock.key = key;
    const data = geometry(
      rock,
      time,
      crack ? "shatter" : "intact",
      crack ? cool * (0.35 + 0.5 * crack) : 0,
    );
    // The parts move away from each other, and the gaps show how far it is.
    if (crack)
      for (const { x, y, first, count } of data.fragments) {
        const far = (0.025 + 0.1 * crack) / Math.max(0.2, Math.hypot(x, y));
        for (let i = first; i < first + count; i++) {
          data.positions[i * 3]! += x * far;
          data.positions[i * 3 + 2]! -= y * far;
        }
      }
    rock.mesh?.dispose();
    rock.mesh = asteroidMesh(data, material());
    rock.mesh.scaling.setAll(rock.body.radius);
    rock.mesh.isPickable = false;
    changed();
  }
  function shatter(
    rock: Worked,
    time: number,
    still: boolean,
    push: { x: number; y: number },
  ) {
    rock.mesh?.dispose();
    rock.mesh = undefined;
    const data = geometry(rock, time, "shatter", 0.75),
      meshes = data.fragments.map(
        ({ first, count, indexStart, indexCount, vx, vy, spin }) => {
          const mesh = asteroidMesh(
            {
              positions: data.positions.slice(first * 3, (first + count) * 3),
              normals: data.normals.slice(first * 3, (first + count) * 3),
              colors: data.colors.slice(first * 4, (first + count) * 4),
              indices: data.indices
                .slice(indexStart, indexStart + indexCount)
                .map((i) => i - first),
            },
            material(),
          );
          mesh.isPickable = false;
          return { mesh, vx, vy, spin };
        },
      );
    rock.breaking = {
      at: still ? time - BREAK_S * 0.8 : time,
      meshes,
      push,
      key: 0.75,
    };
    changed();
  }
  /** The parts of a broken rock, `age` seconds after it broke. */
  function drift(
    rock: Worked,
    age: number,
    origin: { x: number; y: number },
    still: boolean,
  ) {
    const { meshes, push } = rock.breaking!;
    const { x, y, height, radius, heading } = rock.body,
      // Off with a jerk, then on and on ever slower.
      way = still ? 0 : 0.5 * (1 - Math.exp(-2.6 * age)) + 0.12 * age,
      size = radius * Math.min(1, ((BREAK_S - age) / (BREAK_S * 0.45)) ** 0.8);
    for (const { mesh, vx, vy, spin } of meshes) {
      const speed = 0.75 / Math.max(0.3, Math.hypot(vx, vy)),
        fx = vx * speed + push.x * 0.3,
        fy = vy * speed + push.y * 0.3,
        c = Math.cos(heading),
        s = Math.sin(heading);
      mesh.position.set(
        x - origin.x + (fx * c - fy * s) * way * radius,
        height + (still ? 0 : spin * way * radius * 0.12),
        origin.y - y - (fx * s + fy * c) * way * radius,
      );
      mesh.rotation.y = heading + spin * way * 1.6;
      mesh.rotation.x = still ? 0 : vy * way * 0.5;
      mesh.scaling.setAll(Math.max(0.001, size));
    }
  }
  const drop = (rock: Worked) => {
    rock.mesh?.dispose();
    for (const { mesh } of rock.breaking?.meshes ?? []) mesh.dispose();
    worked.delete(rock.body.id);
    changed();
  };
  return {
    /** Takes in what the server says; returns the bodies that the environment still draws, and tells
     * of every cut and of a rock that broke. */
    update<T extends RockBody>(
      bodies: readonly T[],
      mined: readonly MinedRock[],
      beams: ReadonlyMap<string, { x: number; y: number }>,
      origin: { x: number; y: number },
      time: number,
      still: boolean,
      told: (
        kind: "cut" | "break",
        rock: { body: RockBody; mineral: AsteroidMineral },
      ) => void,
    ): readonly T[] {
      if (!mined.length && !beams.size && !worked.size) return bodies;
      const left = new Map(mined.map((rock) => [rock.id, rock])),
        near = bodies
          .filter(
            ({ id, kind, x, y }) =>
              kind === "asteroid" &&
              (beams.has(id) ||
                (left.get(id)?.left ?? 0) < (left.get(id)?.total ?? 0)) &&
              Math.hypot(x - origin.x, y - origin.y) < NEAR_M,
          )
          .sort(
            (a, b) =>
              Number(beams.has(b.id)) - Number(beams.has(a.id)) ||
              Math.hypot(a.x - origin.x, a.y - origin.y) -
                Math.hypot(b.x - origin.x, b.y - origin.y),
          )
          .slice(0, MOST);
      for (const body of near) {
        const amount = left.get(body.id),
          total = Math.max(1, amount?.total ?? 1),
          { mineral } = rockRecipe(body),
          beam = beams.get(body.id);
        let rock = worked.get(body.id);
        if (rock?.breaking) continue;
        if (!rock) {
          const most = cutsOf(total);
          worked.set(
            body.id,
            (rock = {
              body,
              mineral,
              total,
              most,
              left: amount?.left ?? total,
              size: Math.max(0.13, Math.min(0.24, Math.sqrt(0.5 / most))),
              cuts: [],
              lit: -99,
              cutAt: -99,
              key: "",
            }),
          );
          const towards = beam && Math.atan2(beam.y - body.y, beam.x - body.x);
          for (let i = 0; i < Math.floor((1 - rock.left / total) * most); i++)
            rock.cuts.push(plannedCut(body.id, i, rock.size, towards));
        }
        rock.body = body;
        if (mineral !== "none") rock.mineral = mineral;
        if (beam) rock.lit = time;
        if (amount && amount.left < rock.left) {
          rock.left = amount.left;
          rock.cutAt = time;
          if (beam) told("cut", rock);
        }
        const wanted = Math.min(
          rock.most,
          Math.ceil((1 - rock.left / rock.total) * rock.most),
        );
        while (rock.cuts.length < wanted) {
          // On from the place that the beam was on.
          const hit =
            beam && !rock.mesh?.isDisposed()
              ? this.contact(body.id, beam)
              : undefined;
          if (hit) {
            const x = hit.x / body.radius,
              y = hit.y / body.radius,
              d = Math.hypot(x, y) || 1,
              side = ((rock.cuts.length % 3) - 1) * rock.size * 1.5,
              deep = rock.size * 0.35;
            rock.cuts.push({
              x: x - (x / d) * deep - (y / d) * side,
              y: y - (y / d) * deep + (x / d) * side,
              radius: rock.size,
            });
          } else
            rock.cuts.push(plannedCut(body.id, rock.cuts.length, rock.size));
        }
      }
      const here = new Set(near.map(({ id }) => id));
      for (const [id, rock] of worked) {
        if (rock.breaking) {
          const { at } = rock.breaking,
            age = time - at;
          if (age >= BREAK_S || time < at - 1) {
            drop(rock);
            continue;
          }
          drift(rock, age, origin, still);
          continue;
        }
        if (!here.has(id)) {
          const lost = !bodies.some((body) => body.id === id);
          // Gone out of view is not broken: it was under a beam a moment ago.
          if (
            lost &&
            time - rock.lit < 2.5 &&
            Math.hypot(rock.body.x - origin.x, rock.body.y - origin.y) < NEAR_M
          ) {
            const cut = rock.cuts.at(-1) ?? { x: 0, y: 1 },
              d = Math.hypot(cut.x, cut.y) || 1;
            shatter(rock, time, still, { x: -cut.x / d, y: -cut.y / d });
            drift(rock, time - rock.breaking!.at, origin, still);
            told("break", rock);
          } else drop(rock);
          continue;
        }
        draw(rock, time);
        const { x, y, height, heading } = rock.body,
          mesh = rock.mesh!,
          shake = still || !beams.has(id) ? 0 : 0.0035;
        mesh.position.set(x - origin.x, height, origin.y - y);
        mesh.rotation.y = heading + shake * Math.sin(time * 71);
        mesh.rotation.x = shake * Math.sin(time * 57);
      }
      return worked.size
        ? bodies.filter(
            ({ id }) => !worked.has(id) || !!worked.get(id)!.breaking,
          )
        : bodies;
    },
    /** Where a beam from `from` (world metres) meets the rock: metres from its middle, in its own frame. */
    contact(id: string, from: { x: number; y: number }) {
      const rock = worked.get(id);
      if (!rock?.mesh || rock.breaking) return undefined;
      const { x, y, radius, heading } = rock.body,
        mesh = rock.mesh,
        c = Math.cos(heading),
        s = Math.sin(heading),
        dx = from.x - x,
        dy = from.y - y,
        // Into the frame of the rock, whose own X/Z are X/-Y of the world.
        lx = (dx * c + dy * s) / radius,
        ly = (dy * c - dx * s) / radius,
        d = Math.hypot(lx, ly) || 1;
      ray.origin.set((lx / d) * 1.5, 0.12, (-ly / d) * 1.5);
      ray.direction.set(-lx / d, 0, ly / d);
      ray.length = 3;
      const positions = mesh.getVerticesData("position")!,
        indices = mesh.getIndices()!;
      let best = 1.42;
      const a = new Vector3(),
        b = new Vector3(),
        e = new Vector3();
      for (let i = 0; i < indices.length; i += 3) {
        Vector3.FromArrayToRef(positions, indices[i]! * 3, a);
        Vector3.FromArrayToRef(positions, indices[i + 1]! * 3, b);
        Vector3.FromArrayToRef(positions, indices[i + 2]! * 3, e);
        const hit = ray.intersectsTriangle(a, b, e);
        if (hit && hit.distance > 0.3 && hit.distance < best)
          best = hit.distance;
      }
      const at = 1.5 - best;
      return { x: (lx / d) * at * radius, y: (ly / d) * at * radius };
    },
    rock: (id: string) => {
      const rock = worked.get(id);
      return rock?.breaking ? undefined : rock;
    },
    /** Where a beam has cut in the last seconds. */
    freshCut(x: number, y: number, time: number) {
      for (const { body, cuts, cutAt, breaking } of worked.values()) {
        const cut = cuts.at(-1);
        if (!cut || Math.hypot(body.x - x, body.y - y) > body.radius * 2 + 30)
          continue;
        if (time - cutAt < 1.5 || (breaking && time - breaking.at < 1.5))
          return outOf(body, cut.x * body.radius, cut.y * body.radius);
      }
      return undefined;
    },
    /** Something here changes from picture to picture. */
    get busy() {
      for (const rock of worked.values())
        if (rock.breaking || rock.key.split(":")[1] !== "0") return true;
      return false;
    },
    dispose() {
      for (const rock of [...worked.values()]) drop(rock);
    },
  };
}
