import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  CARVING,
  isMassive,
  rockInside,
  type RockInside,
} from "@sidereal/sim/rock-carving";
import {
  cellOnLine,
  partCircle,
  rockKind,
  unpackCells,
  type RockGrid,
} from "@sidereal/sim/rock-pieces";
import {
  rockColumns,
  rockHash as hash,
  rockNoise as noise,
  type AsteroidMineral,
  type RockColumns,
} from "@sidereal/sim/rock-shape";
import { asteroidMesh } from "../environment/asteroid-field";
import type { RockGeometry } from "../environment/asteroid-crystal";
import {
  asteroidMineral,
  hostRock,
  MOLTEN,
  seams,
} from "../environment/asteroid-voxel";
import type { RockForm } from "./rocks";

/**
 * The picture of a massive asteroid, which is carved cell by cell. It is an open quarry: its top lies only
 * a little above the ships, so that no wall hides one, and what a laser takes away opens down to a floor
 * that stays. So there is no roof over a tunnel, and nothing has to be faded away.
 *
 * It is built in square parts of a few cells, and one finished cell builds one or two of them anew.
 */
const chunkOf = (n: number) => (n > 60 ? 24 : 10);
/** Metres. The floor of a cut, and how far the walls stand above the plane of the ships. */
const FLOOR_M = -4.6;
const TOP_M = 5;
/** A cut glows for this long, in so many steps. */
const COOL_S = 4;
const HEAT_STEPS = 4;
const NONE = -99;

export interface MassiveLook {
  readonly inside: RockInside;
  readonly radius: number;
  /** Cells along one side, picture columns in a cell, and columns along one side. */
  readonly n: number;
  readonly sub: number;
  readonly fine: number;
  /** Metres above and below the plane, per column; `top` is 0 where there is no rock. */
  readonly top: Float32Array;
  readonly under: Float32Array;
  readonly pit: Float32Array;
  /** Per column, 1 where a vein comes to the surface. */
  readonly seen: Uint8Array;
  readonly minerals: readonly AsteroidMineral[];
  readonly grain: RockColumns["grain"];
  readonly host: readonly [number, number, number];
  readonly seed: number;
}
const looks = new Map<string, MassiveLook>();
export function massiveLook(
  seed: number,
  radius: number,
  names: string,
): MassiveLook {
  const key = [seed, radius, names].join();
  let look = looks.get(key);
  if (look) return look;
  const list = names.split(","),
    minerals = list.map(asteroidMineral),
    inside = rockInside(seed, radius, list),
    { n } = inside.grid,
    sub = n <= 60 ? 2 : 1,
    fine = n * sub,
    kind = rockKind(seed),
    unit = (2 * radius) / fine,
    whole = rockColumns({ ...kind, resolution: fine }),
    seen = new Uint8Array(fine * fine),
    top = new Float32Array(fine * fine),
    under = new Float32Array(fine * fine),
    cellOf = (c: number) =>
      Math.floor(Math.floor(c / fine) / sub) * n + Math.floor((c % fine) / sub);
  minerals.forEach((mineral, v) => {
    const { ore } = rockColumns({
      ...kind,
      resolution: fine,
      mineral:
        mineral === "none"
          ? (["silica", "copper", "iron"] as const)[v % 3]
          : mineral,
    });
    for (let c = 0; c < seen.length; c++)
      if (ore[c] && inside.vein[cellOf(c)] === v) seen[c] = 1;
  });
  for (let c = 0; c < top.length; c++) {
    if (!inside.grid.solid[cellOf(c)]) continue;
    const x = (c % fine) / fine,
      y = Math.floor(c / fine) / fine,
      // Where the finer picture has no rock in a solid cell, there is a low rim.
      h = Math.max(unit, whole.high[c]! * unit),
      relief =
        TOP_M * (1 - Math.exp(-h / TOP_M)) +
        0.05 * h +
        2.4 * noise(kind.seed + 3, x * 13, y * 13) +
        1.4 * noise(kind.seed + 4, x * 34, y * 34) -
        2.8 * whole.pit[c]!;
    top[c] = Math.max(1, Math.min(8, Math.round(relief / 0.6) * 0.6));
    under[c] = Math.min(-2, whole.low[c]! * unit * 0.62);
  }
  look = {
    ...{ inside, radius, n, sub, fine, top, under, pit: whole.pit, seen },
    ...{ minerals, seed: kind.seed, grain: whole.grain },
    host: hostRock(minerals[0] ?? "none", kind.seed),
  };
  if (looks.size >= 12) looks.clear();
  looks.set(key, look);
  return look;
}

/** For a small piece of a massive rock, which breaks like any other: the same columns, and what was said
 * for each cell of its grid said for each of them. */
export function massiveRecipe(
  seed: number,
  radius: number,
  names: string,
  cells: Uint8Array,
  glow: Float32Array,
  parts: Uint8Array | undefined,
) {
  const look = massiveLook(seed, radius, names),
    { n, sub, fine, inside, minerals } = look,
    unit = (2 * radius) / fine,
    each = <T extends Uint8Array | Float32Array>(out: T, from: T) => {
      for (let c = 0; c < out.length; c++) out[c] = from[cellOf(c)]!;
      return out;
    },
    cellOf = (c: number) =>
      Math.floor(Math.floor(c / fine) / sub) * n + Math.floor((c % fine) / sub);
  return {
    resolution: fine,
    left: each(new Uint8Array(fine * fine), cells),
    glow: each(new Float32Array(fine * fine), glow),
    parts: parts && each(new Uint8Array(fine * fine), parts),
    columns: {
      n: fine,
      high: Int16Array.from(look.top, (h) =>
        h ? Math.max(1, Math.round(h / unit)) : 0,
      ),
      low: Int16Array.from(look.under, (h) => Math.round(h / unit)),
      ...{ pit: look.pit, ore: look.seen, grain: look.grain },
      mineralOf: (c: number) => minerals[inside.vein[cellOf(c)]!] ?? "none",
    },
  };
}

/** One part of the rock in metres from the middle of its grid. */
export function massiveChunk(
  look: MassiveLook,
  cells: Uint8Array,
  /** Per cell, 0..1: how hot the sides of the hole still are. */
  heat: ArrayLike<number>,
  chunk: number,
  /** A part that came loose has none: the floor stayed with the old rock. */
  floor: boolean,
): RockGeometry {
  const { inside, radius, n, sub, fine, top, under, pit, seen, minerals } =
      look,
    { host, seed } = look,
    { solid } = inside.grid,
    chunkCells = chunkOf(n),
    across = Math.ceil(n / chunkCells),
    unit = (2 * radius) / fine,
    positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const quad = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    half: number,
    r: number,
    g: number,
    b: number,
    foot: number,
  ) => {
    const start = positions.length / 3;
    for (let corner = 0; corner < 4; corner++) {
      const a = ((corner === 0 || corner === 3 ? -1 : 1) * unit) / 2,
        d = (corner < 2 ? -1 : 1) * half,
        shade = corner < 2 ? foot : 1;
      positions.push(
        x + (ny ? a : a * nz),
        y + (ny ? 0 : d),
        z + (ny ? -ny * d : -a * nx),
      );
      normals.push(nx, ny, nz);
      colors.push(r * shade, g * shade, b * shade, 1);
    }
    indices.push(start, start + 2, start + 1, start, start + 3, start + 2);
  };
  const cellAt = (i: number, j: number) =>
    i < 0 || j < 0 || i >= fine || j >= fine
      ? -1
      : Math.floor(j / sub) * n + Math.floor(i / sub);
  /** 2: rock, 1: the floor of a cut, 0: open space. */
  const kindOf = (i: number, j: number) => {
    const k = cellAt(i, j);
    return k < 0 || !solid[k] ? 0 : cells[k] ? 2 : floor ? 1 : 0;
  };
  const wasRock = (i: number, j: number) => {
    const k = cellAt(i, j);
    return k >= 0 && !!solid[k] && !cells[k];
  };
  const DIRECTIONS = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const;
  /** Height of a column in metres. A cut leaves chipped lips above and rubble at its feet. */
  const heightOf = (i: number, j: number, kind: number) => {
    const c = j * fine + i,
      by = (what: number) =>
        DIRECTIONS.some(([dx, dy]) => kindOf(i + dx, j + dy) === what);
    if (kind === 2) {
      const chip = hash(seed + 61, i, j);
      return chip < 0.42 && DIRECTIONS.some(([x, y]) => wasRock(i + x, j + y))
        ? Math.max(0.6, top[c]! - (chip < 0.16 ? 2.4 : 1.2))
        : top[c]!;
    }
    const rough = hash(seed + 62, i, j),
      base = FLOOR_M + 1.3 * noise(seed + 63, i * 0.21, j * 0.21);
    return by(2)
      ? base + (rough < 0.55 ? 0.35 + 2.6 * rough : 0)
      : base + (rough < 0.12 ? 0.6 : rough < 0.3 ? 0.3 : 0);
  };
  const cx = (chunk % across) * chunkCells * sub,
    cy = Math.floor(chunk / across) * chunkCells * sub;
  for (let j = cy; j < Math.min(fine, cy + chunkCells * sub); j++)
    for (let i = cx; i < Math.min(fine, cx + chunkCells * sub); i++) {
      const kind = kindOf(i, j);
      if (!kind) continue;
      const c = j * fine + i,
        k = cellAt(i, j),
        x = (i + 0.5) * unit - radius,
        z = radius - (j + 0.5) * unit,
        high = heightOf(i, j, kind),
        v = inside.vein[k]!,
        ore = v >= 0 && minerals[v] !== "none" ? seams[minerals[v]!] : null,
        fleck = hash(seed + 9, i, j),
        band = noise(seed + 10, (x / radius) * 7, (z / radius) * 7),
        shade =
          (1.02 + band * 0.72 + (fleck - 0.5) * 0.42) * (1 - pit[c]! * 0.5);
      if (kind === 2) {
        const out = seen[c] && ore,
          [r, g, b] = out || host,
          value = out ? 0.95 + 0.4 * fleck : Math.max(0.42, shade);
        quad(
          ...([x, high, z, 0, 1, 0, unit / 2] as const),
          ...([r * value, g * value, b * value, out ? 0.78 : 0.93] as const),
        );
      } else {
        // The floor lies in the shadow of the walls, deeper where they are near.
        let walls = 0;
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++)
            if (kindOf(i + dx, j + dy) === 2) walls++;
        // The vein runs on through the floor, and in the core there are nests beside it.
        const out =
            (seen[c] ||
              noise(seed + 65, i * 0.23, j * 0.23) >
                0.4 - 0.22 * inside.depth[k]!) &&
            fleck > 0.14 &&
            ore,
          [r, g, b] = out || host,
          warm = heat[k]! * 0.55 * hash(seed + 64, i, j),
          value =
            (out ? 0.5 + 0.2 * fleck : 0.72 * Math.max(0.5, shade)) *
            (1 - 0.034 * Math.min(14, walls)),
          mix = (from: number, to: number) =>
            from * value * (1 - warm) + to * 0.6 * warm;
        quad(
          ...([x, high, z, 0, 1, 0, unit / 2] as const),
          mix(r, MOLTEN[0]),
          mix(g, MOLTEN[1]),
          mix(b, MOLTEN[2]),
          0.9,
        );
      }
      for (const [dx, dy] of DIRECTIONS) {
        const near = kindOf(i + dx, j + dy),
          cut = kind === 2 && wasRock(i + dx, j + dy),
          // Below the floor there is only the outside of the rock.
          to = near ? heightOf(i + dx, j + dy, near) : under[c]!;
        if (to >= high) continue;
        const pieces = cut
            ? Math.max(1, Math.round((high - to) / unit))
            : high - to > 6
              ? 3
              : 1,
          tall = (high - to) / pieces,
          hot = cut ? heat[cellAt(i + dx, j + dy)]! : 0;
        for (let s = 0; s < pieces; s++) {
          const middle = to + (s + 0.5) * tall,
            level = Math.round(middle / unit),
            strata = noise(seed + 47, (i + j) * 0.24, level * 0.9),
            grit = hash(seed + 48, c, level + 40),
            // In a cut the vein lies open: runs of it between layers of rock.
            shows =
              cut &&
              ore &&
              noise(seed + 49, (i - j) * 0.37, level * 0.62 + i * 0.11) >
                0.12 - 0.3 * inside.depth[k]!,
            [r, g, b] = shows ? ore : host,
            // Down into the dark: under the floor nothing lights it.
            deep = Math.max(
              0.34,
              Math.min(1.08, 0.86 + (middle / (middle > 0 ? 22 : 26)) * 1.1),
            ),
            // The light in space comes from above and leaves the sides nearly black. In a cut the
            // layers of the rock must be seen, so what is freshly broken is a good deal paler.
            value = shows
              ? 1.25 + 0.5 * grit
              : (cut
                  ? 1.75 + strata * 1.9 + (grit - 0.5) * 0.6
                  : 1.55 * Math.max(0.6, shade)) * deep,
            melt = hot && hot * Math.max(0.1, Math.min(1, 1.6 * grit - 0.2)),
            mix = (from: number, molten: number) =>
              from * value * (1 - melt) + molten * melt;
          quad(
            x + (dx * unit) / 2,
            middle,
            z - (dy * unit) / 2,
            ...([dx, 0, -dy, tall / 2] as const),
            mix(r, MOLTEN[0]),
            mix(g, MOLTEN[1]),
            mix(b, MOLTEN[2]),
            s ? 0.94 : 0.72,
          );
        }
      }
    }
  return { positions, normals, colors, indices };
}

interface Body {
  id: string;
  x: number;
  y: number;
  height: number;
  radius: number;
  seed: number;
}
interface Massive {
  body: Body;
  form: RockForm;
  look: MassiveLook;
  cells: Uint8Array;
  floor: boolean;
  /** Per cell: when it was cut, and how hot it is in the picture. */
  cutAt: Float32Array;
  heat: Float32Array;
  hot: Set<number>;
  dirty: Set<number>;
  meshes: (Mesh | undefined)[];
  root: TransformNode;
  ready: boolean;
  born: number;
  last?: { x: number; y: number; at: number };
}
/** Does this rock belong here? The small pieces of a massive one break like any other. */
export const isCarvedForm = (
  { radius }: { radius: number },
  form: RockForm | undefined,
) =>
  !!form?.minerals &&
  isMassive(form.rockRadius) &&
  radius > CARVING.pieceRadiusM;

/** The cells that are `gone`, and those of them that were `hit`: the others left with a part that came
 * loose, which is a rock of its own on the same grid. */
export function cutCells(
  before: Uint8Array,
  now: Uint8Array,
  grid: RockGrid,
  loose: readonly string[],
) {
  const gone: number[] = [];
  now.forEach((there, k) => {
    if (!there && before[k]) gone.push(k);
  });
  const parts = gone.length ? loose.map((p) => unpackCells(p, grid)) : [];
  return { gone, hit: gone.filter((k) => !parts.some((part) => part[k])) };
}

export function createMassiveRocks(
  material: () => StandardMaterial,
  changed: () => void,
) {
  const rocks = new Map<string, Massive>();
  const parts = ({ look: { n } }: Massive) => Math.ceil(n / chunkOf(n)) ** 2;
  /** The parts whose picture a cell is in: its own, and those beside it. */
  function touch(rock: Massive, k: number) {
    const { n } = rock.look,
      chunkCells = chunkOf(n),
      across = Math.ceil(n / chunkCells),
      [x, y] = [k % n, Math.floor(k / n)];
    for (const [dx, dy] of [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const a = x + dx,
        b = y + dy;
      if (a >= 0 && b >= 0 && a < n && b < n)
        rock.dirty.add(
          Math.floor(b / chunkCells) * across + Math.floor(a / chunkCells),
        );
    }
  }
  const drop = (id: string) => {
    const rock = rocks.get(id)!;
    for (const mesh of rock.meshes) mesh?.dispose();
    rock.root.dispose();
    rocks.delete(id);
    changed();
  };
  return {
    has: (id: string) => rocks.has(id),
    /** Answers whether this one draws the body from now on. */
    show(
      body: Body,
      form: RockForm,
      origin: { x: number; y: number },
      time: number,
      still: boolean,
      parentOf: (id: string) => string,
      /** The cells of the parts that came loose from it. */
      loose: () => readonly string[],
    ) {
      let rock = rocks.get(body.id);
      if (
        rock &&
        (rock.body.seed !== body.seed || rock.form.minerals !== form.minerals)
      ) {
        drop(body.id);
        rock = undefined;
      }
      if (!rock) {
        const look = massiveLook(body.seed, form.rockRadius, form.minerals!),
          size = look.n * look.n;
        rock = {
          ...{ body, form, look },
          cells: unpackCells(form.cellsLeft, look.inside.grid),
          floor: !body.id.includes("~"),
          cutAt: new Float32Array(size).fill(NONE),
          heat: new Float32Array(size),
          ...{ hot: new Set(), dirty: new Set(), meshes: [], ready: false },
          root: new TransformNode("massive-rock", material().getScene()),
          born: rocks.has(parentOf(body.id)) && !still ? time : NONE,
        };
        for (let i = 0; i < parts(rock); i++) rock.dirty.add(i);
        rocks.set(body.id, rock);
      }
      let cut: { x: number; y: number; cells: number } | undefined;
      if (form.cellsLeft !== rock.form.cellsLeft) {
        const { grid } = rock.look.inside,
          cells = unpackCells(form.cellsLeft, grid),
          { gone, hit } = cutCells(rock.cells, cells, grid, loose());
        rock.cells = cells;
        for (const k of gone) touch(rock, k);
        for (const k of hit) {
          rock.cutAt[k] = time;
          rock.hot.add(k);
        }
        if (hit.length) {
          const at = partCircle(hit, rock.look.n, form.rockRadius);
          rock.last = { x: at.x, y: at.y, at: time };
          cut = {
            x: form.frameX + at.x - body.x,
            y: form.frameY + at.y - body.y,
            cells: hit.length,
          };
        }
      }
      rock.body = body;
      rock.form = form;
      for (const k of rock.hot) {
        const heat = still
          ? 0
          : Math.max(
              0,
              Math.ceil((1 - (time - rock.cutAt[k]!) / COOL_S) * HEAT_STEPS) /
                HEAT_STEPS,
            );
        if (heat !== rock.heat[k]) {
          rock.heat[k] = heat;
          touch(rock, k);
        }
        if (!heat) rock.hot.delete(k);
      }
      if (rock.dirty.size) {
        // A new rock takes a few pictures, unless it has just come loose from one that is here.
        let most = rock.ready || rock.born > NONE ? Infinity : 4;
        for (const i of [...rock.dirty]) {
          if (!most--) break;
          rock.dirty.delete(i);
          rock.meshes[i]?.dispose();
          rock.meshes[i] = undefined;
          const data = massiveChunk(
            rock.look,
            rock.cells,
            rock.heat,
            i,
            rock.floor,
          );
          if (!data.indices.length) continue;
          const mesh = (rock.meshes[i] = asteroidMesh(data, material()));
          mesh.isPickable = false;
          mesh.parent = rock.root;
        }
        rock.ready ||= !rock.dirty.size;
        changed();
      }
      const { frameX, frameY, fromX, fromY } = form,
        age = time - rock.born,
        way = Math.exp(-0.9 * age) * (age < 8 ? 1 : 0),
        tilt = way * 0.05 * Math.sin(1.3 * age);
      rock.root.setEnabled(rock.ready);
      rock.root.position.set(
        frameX + (fromX - frameX) * way - origin.x,
        body.height,
        origin.y - frameY - (fromY - frameY) * way,
      );
      rock.root.rotation.x = tilt * Math.sign(fromY - frameY);
      rock.root.rotation.z = tilt * Math.sign(fromX - frameX);
      return { drawn: rock.ready, cut };
    },
    /** Lets go of the rocks that are no longer here. */
    keep(here: (id: string) => boolean) {
      for (const id of [...rocks.keys()]) if (!here(id)) drop(id);
    },
    /** Where a beam on its way to a cell meets the rock, in world metres. */
    contact(
      id: string,
      from: { x: number; y: number },
      to: { x: number; y: number },
    ) {
      const rock = rocks.get(id);
      if (!rock) return undefined;
      const { frameX, frameY, rockRadius: radius } = rock.form,
        { n } = rock.look,
        local = ({ x, y }: { x: number; y: number }) => ({
          x: (x - frameX) / radius,
          y: (y - frameY) / radius,
        }),
        met = cellOnLine(rock.cells, n, local(from), local(to), 0.1),
        far = Math.hypot(to.x - from.x, to.y - from.y) || 1,
        half = radius / n,
        // The near side of that cell.
        at =
          met < 0
            ? far
            : Math.max(
                0,
                ((frameX + ((met % n) * 2 + 1) * half - radius - from.x) *
                  (to.x - from.x) +
                  (frameY +
                    (Math.floor(met / n) * 2 + 1) * half -
                    radius -
                    from.y) *
                    (to.y - from.y)) /
                  far -
                  half,
              );
      return {
        x: from.x + ((to.x - from.x) * at) / far,
        y: from.y + ((to.y - from.y) * at) / far,
      };
    },
    freshCut(x: number, y: number, time: number) {
      for (const { form, last } of rocks.values())
        if (
          last &&
          time - last.at < 1.5 &&
          Math.hypot(form.frameX + last.x - x, form.frameY + last.y - y) < 8
        )
          return { x: form.frameX + last.x, y: form.frameY + last.y };
      return undefined;
    },
    mineral(id: string, near: { x: number; y: number }) {
      const rock = rocks.get(id);
      if (!rock) return undefined;
      const { n, inside, minerals } = rock.look,
        { frameX, frameY, rockRadius } = rock.form,
        i = Math.floor(((near.x - frameX) / rockRadius + 1) * (n / 2)),
        j = Math.floor(((near.y - frameY) / rockRadius + 1) * (n / 2));
      return minerals[inside.vein[j * n + i] ?? -1] ?? "none";
    },
    get busy() {
      for (const rock of rocks.values())
        if (rock.hot.size || rock.dirty.size) return true;
      return false;
    },
    /** For the tests and the review page. */
    get meshes() {
      return [...rocks.values()].reduce(
        (sum, { meshes }) => sum + meshes.filter(Boolean).length,
        0,
      );
    },
    dispose() {
      for (const id of [...rocks.keys()]) drop(id);
    },
  };
}
