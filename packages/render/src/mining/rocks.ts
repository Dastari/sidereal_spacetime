import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Ray } from "@babylonjs/core/Culling/ray";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import {
  ROCK_RULES,
  bareStone,
  breakLines,
  cellAt,
  rockGrid,
  rockResolution,
  unpackCells,
  type RockGrid,
} from "@sidereal/sim/rock-pieces";
import { asteroidMesh, rockRecipe } from "../environment/asteroid-field";
import {
  buildAsteroid,
  type AsteroidMineral,
} from "../environment/asteroid-voxel";
import { createMassiveRocks, isCarvedForm, massiveRecipe } from "./massive";

/** A rock that has lost ore: how much is left of how much. */
export interface MinedRock {
  id: string;
  left: number;
  total: number;
  /** Which cells are left, once a laser has been on it or it broke off from a larger rock. */
  form?: RockForm;
}
export interface RockForm {
  cellsLeft: string;
  /** The rock whose grid it is: its radius, where its middle is for what is left, and where that was
   * before this piece broke off. World metres. */
  rockRadius: number;
  frameX: number;
  frameY: number;
  fromX: number;
  fromY: number;
  /** What its veins look like, for a rock that is carved and for its pieces. */
  minerals?: string;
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
const MOST = 64;
/** So many are built in one picture; a piece that has just broken off does not wait. */
const BUILT_AT_ONCE = 2;
/** The last bit of a rock falls to dust in this time. */
const DUST_S = 4;
/** A cut glows for this long after the beam has left it, and the sides of a fresh piece. */
const COOL_S = 1.6;
const FRESH_S = 3;
/** What part of the ore has gone when a rock begins to crack that is too small to break. */
const CRACK = 0.38;

interface Worked {
  body: RockBody;
  mineral: AsteroidMineral;
  left: number;
  total: number;
  form: RockForm;
  grid: RockGrid;
  cells: Uint8Array;
  /** Per cell, the number of the cut that took it; 0 for one that was gone from the start. */
  taken: Uint16Array;
  cuts: number;
  /** Middle of the last cut, in metres from the middle of the body. */
  last?: { x: number; y: number };
  /** Seconds: the last moment a beam was on it, when it last lost a piece, and when it broke off. */
  lit: number;
  cutAt: number;
  born: number;
  key: string;
  mesh?: Mesh;
  breaking?: {
    at: number;
    meshes: { mesh: Mesh; vx: number; vy: number; spin: number }[];
    push: { x: number; y: number };
  };
}
const step = (value: number) => Math.round(value * 4) / 4;
/** The rock that a piece broke off from. */
const parentOf = (id: string) => id.replace(/(~\d+)?\.\d+$/, "");
const wholeForm = ({ x, y, radius }: RockBody): RockForm => ({
  cellsLeft: "",
  rockRadius: radius,
  frameX: x,
  frameY: y,
  fromX: x,
  fromY: y,
});
/** Stone without ore cracks by what is chipped off. */
function stoneOf(body: RockBody, { cellsLeft, rockRadius }: RockForm) {
  const grid = rockGrid(body.seed, rockRadius);
  return bareStone(unpackCells(cellsLeft, grid), grid, body.radius, rockRadius);
}
/** Middle of the body in the frame of the rock whose grid it has. */
const middleOf = ({ body, form }: Pick<Worked, "body" | "form">) => ({
  x: (body.x - form.frameX) / form.rockRadius,
  y: (body.y - form.frameY) / form.rockRadius,
});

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
    massive = createMassiveRocks(material, changed),
    ray = new Ray(Vector3.Zero(), new Vector3(0, 0, 1), 1);
  /** Vertices count from the middle of the body, in units of the radius of the whole rock. */
  function geometry(
    rock: Worked,
    time: number,
    look: { parts?: Uint8Array; fracture?: "shatter"; heat: number },
  ) {
    const { form, grid, cells, taken, cuts, lit, born } = rock,
      cool = Math.max(0, 1 - (time - lit) / COOL_S),
      fresh = Math.max(0, 1 - (time - born) / FRESH_S),
      glow = Float32Array.from(taken, (cut) =>
        step(cut ? cool * Math.max(0, 1 - (cuts - cut) * 0.5) : fresh),
      ),
      data = buildAsteroid({
        ...rockRecipe(rock.body),
        mineral: rock.mineral,
        // As fine as the environment draws one that is near.
        resolution: rockResolution(form.rockRadius),
        ...{ left: cells, glow },
        ...look,
        ...(form.minerals &&
          massiveRecipe(
            rock.body.seed,
            form.rockRadius,
            form.minerals,
            cells,
            glow,
            look.parts,
          )),
      }),
      middle = middleOf(rock);
    if (grid.n && (middle.x || middle.y)) {
      for (let i = 0; i < data.positions.length; i += 3) {
        data.positions[i]! -= middle.x;
        data.positions[i + 2]! += middle.y;
      }
      for (const part of data.fragments) {
        part.x -= middle.x;
        part.y -= middle.y;
      }
    }
    return data;
  }
  /** How far it is to the break, 0 to 1, and where the lines will run. */
  function cracks(rock: Worked) {
    const gone = 1 - rock.left / rock.total,
      breaks = rock.body.radius >= ROCK_RULES.minRadiusM,
      [from, to] = breaks
        ? [ROCK_RULES.crackAt, ROCK_RULES.breakAt]
        : [CRACK, 1],
      crack = Math.max(
        0,
        Math.min(1, Math.round(((gone - from) / (to - from)) * 8) / 8),
      );
    if (!crack || !breaks) return { crack };
    const lines = breakLines(rock.cells, rock.grid.n, {
      id: rock.body.id,
      middle: middleOf(rock),
      size: rock.body.radius / rock.form.rockRadius,
      radiusM: rock.body.radius,
    });
    if (lines.length < 2) return { crack: 0 };
    const parts = new Uint8Array(rock.cells.length);
    lines.forEach((cells, i) => cells.forEach((k) => (parts[k] = i + 1)));
    return { crack, parts };
  }
  const keyOf = (rock: Worked, time: number) =>
    [
      rock.form.cellsLeft,
      rock.left,
      rock.mineral,
      step(Math.max(0, 1 - (time - rock.lit) / COOL_S)),
      step(Math.max(0, 1 - (time - rock.born) / FRESH_S)),
    ].join();
  function draw(rock: Worked, time: number) {
    const cool = step(Math.max(0, 1 - (time - rock.lit) / COOL_S)),
      { crack, parts } = cracks(rock);
    rock.key = keyOf(rock, time);
    const data = geometry(rock, time, {
      parts,
      fracture: crack && !parts ? "shatter" : undefined,
      heat: crack ? cool * (0.35 + 0.5 * crack) : 0,
    });
    // The parts move away from each other, and the gaps show how far it is.
    if (crack)
      for (const { x, y, first, count } of data.fragments) {
        const size = rock.body.radius / rock.form.rockRadius,
          far =
            ((0.02 + 0.07 * crack) * size) / Math.max(0.2, Math.hypot(x, y));
        for (let i = first; i < first + count; i++) {
          data.positions[i * 3]! += x * far;
          data.positions[i * 3 + 2]! -= y * far;
        }
      }
    rock.mesh?.dispose();
    rock.mesh = asteroidMesh(data, material());
    rock.mesh.scaling.setAll(rock.form.rockRadius);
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
    const data = geometry(rock, time, { fracture: "shatter", heat: 0.75 }),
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
      at: still ? time - DUST_S * 0.8 : time,
      meshes,
      push,
    };
    changed();
  }
  /** What is left of a small rock, `age` seconds after its last ore was cut. */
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
      size =
        rock.form.rockRadius *
        Math.min(1, ((DUST_S - age) / (DUST_S * 0.45)) ** 0.8);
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
        rock: {
          body: RockBody;
          mineral: AsteroidMineral;
          /** Where it was hit, in metres from its middle. */
          last?: { x: number; y: number; cells?: number };
        },
      ) => void,
    ): readonly T[] {
      const known = new Map<string, MinedRock>();
      for (const rock of mined)
        if (rock.form || beams.has(rock.id)) known.set(rock.id, rock);
      if (!known.size && !beams.size && !worked.size && !massive.meshes)
        return bodies;
      // Rocks that are carved have a picture of their own.
      const carved = new Set<string>(),
        drawn = new Set<string>();
      for (const body of bodies) {
        const form = known.get(body.id)?.form;
        if (!isCarvedForm(body, form)) continue;
        carved.add(body.id);
        const shown = massive.show(
          body,
          form!,
          origin,
          time,
          still,
          parentOf,
          () =>
            [...known.values()].flatMap(({ id, form }) =>
              form && id !== body.id && parentOf(id) === body.id
                ? [form.cellsLeft]
                : [],
            ),
        );
        if (shown.drawn) drawn.add(body.id);
        if (shown.cut)
          told("cut", {
            body,
            mineral: massive.mineral(body.id, body) ?? "none",
            last: shown.cut,
          });
      }
      const apart = ({ x, y }: RockBody) =>
          Math.hypot(x - origin.x, y - origin.y),
        near = bodies
          .filter(
            (body) =>
              body.kind === "asteroid" &&
              !carved.has(body.id) &&
              (known.has(body.id) || beams.has(body.id)) &&
              apart(body) < NEAR_M,
          )
          .sort(
            (a, b) =>
              Number(beams.has(b.id)) - Number(beams.has(a.id)) ||
              apart(a) - apart(b),
          )
          .slice(0, MOST);
      let built = 0;
      for (const body of near) {
        const amount = known.get(body.id),
          form = amount?.form ?? wholeForm(body),
          { mineral } = rockRecipe(body);
        let rock = worked.get(body.id);
        const { left, total } =
          !amount || amount.total
            ? {
                left: amount?.left ?? 1,
                total: Math.max(1, amount?.total ?? 1),
              }
            : rock?.form.cellsLeft === form.cellsLeft
              ? rock
              : stoneOf(body, form);
        if (rock?.breaking) continue;
        if (!rock) {
          const parent = parentOf(body.id),
            broke = worked.has(parent) || massive.has(parent);
          if (!broke && !beams.has(body.id) && ++built > BUILT_AT_ONCE)
            continue;
          const grid = rockGrid(body.seed, form.rockRadius);
          worked.set(
            body.id,
            (rock = {
              ...{ body, mineral, total, left, form, grid },
              cells: unpackCells(form.cellsLeft, grid),
              taken: new Uint16Array(grid.solid.length),
              cuts: 0,
              ...{ lit: -99, cutAt: -99, key: "" },
              born: broke && !still ? time : -99,
            }),
          );
        }
        rock.body = body;
        if (mineral !== "none") rock.mineral = mineral;
        const beam = beams.has(body.id);
        if (beam) rock.lit = time;
        if (form.cellsLeft !== rock.form.cellsLeft) {
          const cells = unpackCells(form.cellsLeft, rock.grid),
            middle = middleOf({ body, form }),
            last = { x: 0, y: 0 };
          let n = 0;
          rock.cuts++;
          cells.forEach((there, k) => {
            if (there || !rock.cells[k]) return;
            rock.taken[k] = rock.cuts;
            const at = cellAt(k, rock.grid.n);
            last.x += (at.x - middle.x) * form.rockRadius;
            last.y += (at.y - middle.y) * form.rockRadius;
            n++;
          });
          if (n) rock.last = { x: last.x / n, y: last.y / n };
          rock.cells = cells;
        }
        rock.form = form;
        if (left < rock.left) {
          rock.cutAt = time;
          // A laser or a shot: what is left at the end falls to dust in either case.
          rock.lit = time;
          told("cut", rock);
        }
        rock.left = left;
        rock.total = total;
      }
      const here = new Set(near.map(({ id }) => id));
      for (const [id, rock] of worked) {
        if (rock.breaking) {
          const { at } = rock.breaking,
            age = time - at;
          if (age >= DUST_S || time < at - 1) {
            drop(rock);
            continue;
          }
          drift(rock, age, origin, still);
          continue;
        }
        if (!here.has(id)) {
          const lost = !bodies.some((body) => body.id === id),
            broke = lost && near.some((body) => parentOf(body.id) === id);
          if (broke) {
            told("break", rock);
            drop(rock);
          }
          // Gone out of view is not cut to the end: it was under a beam a moment ago.
          else if (lost && time - rock.lit < 2.5 && apart(rock.body) < NEAR_M) {
            const cut = rock.last ?? { x: 0, y: 1 },
              d = Math.hypot(cut.x, cut.y) || 1;
            shatter(rock, time, still, { x: -cut.x / d, y: -cut.y / d });
            drift(rock, time - rock.breaking!.at, origin, still);
            told("break", rock);
          } else drop(rock);
          continue;
        }
        if (rock.key !== keyOf(rock, time)) draw(rock, time);
        const { x, y, height, heading } = rock.body,
          { frameX, frameY, fromX, fromY } = rock.form,
          mesh = rock.mesh!,
          age = time - rock.born,
          // Off with a jerk, then ever slower to where the server has it from the start.
          way = Math.exp(-1.7 * age) * (age < 4 ? 1 : 0),
          tilt = way * 0.16 * Math.sin(2.3 * age),
          shake = still || !beams.has(id) ? 0 : 0.0035;
        mesh.position.set(
          x + (fromX - frameX) * way - origin.x,
          height,
          origin.y - y - (fromY - frameY) * way,
        );
        mesh.rotation.y = heading + shake * Math.sin(time * 71);
        mesh.rotation.x =
          shake * Math.sin(time * 57) + tilt * Math.sign(fromY - frameY);
        mesh.rotation.z = tilt * Math.sign(fromX - frameX);
      }
      // Only now, so that the pieces of one that has gone know where they came from.
      massive.keep((id) => carved.has(id));
      return worked.size || drawn.size
        ? bodies.filter(
            ({ id }) =>
              !drawn.has(id) && (!worked.has(id) || !!worked.get(id)!.breaking),
          )
        : bodies;
    },
    /** Of a rock that is carved: the point where a beam on its way to a cell meets it, in the world. */
    meets: massive.contact,
    /** The ore at a point of a rock. */
    oreAt: (id: string, at: { x: number; y: number }) =>
      massive.has(id) ? massive.mineral(id, at) : worked.get(id)?.mineral,
    /** Where a beam from `from` (world metres) meets the rock: metres from its middle, in its own frame. */
    contact(id: string, from: { x: number; y: number }) {
      const rock = worked.get(id);
      if (!rock?.mesh || rock.breaking) return undefined;
      const { x, y, heading } = rock.body,
        radius = rock.form.rockRadius,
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
      for (const { body, last, cutAt, breaking } of worked.values()) {
        if (!last || Math.hypot(body.x - x, body.y - y) > body.radius * 2 + 30)
          continue;
        if (time - cutAt < 1.5 || (breaking && time - breaking.at < 1.5))
          return outOf(body, last.x, last.y);
      }
      return massive.freshCut(x, y, time);
    },
    /** How many pictures the carved rocks near here take. */
    get massiveMeshes() {
      return massive.meshes;
    },
    /** Something here changes from picture to picture. */
    get busy() {
      if (massive.busy) return true;
      for (const rock of worked.values())
        if (rock.breaking || !rock.key.endsWith(",0,0")) return true;
      return false;
    },
    dispose() {
      for (const rock of [...worked.values()]) drop(rock);
      massive.dispose();
    },
  };
}
