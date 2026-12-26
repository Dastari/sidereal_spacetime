import { formGrid } from "@sidereal/sim/rock-pieces";
import {
  rockBuilder,
  rockLid,
  type RockMineral,
  type RockPart,
  type RockSkin,
  type RockVolume,
} from "./rock";

/** What a picture of a rock is made from. All of it is plain data, so that a worker can do it. */
export interface RockModel {
  /** Number of its form, which is its seed too (`rock-form.ts`). */
  form: number;
  /** Cells along one side, and metres. */
  n: number;
  radius: number;
  /** The first is the one that shows on its skin. "none" is bare rock. */
  ores: readonly RockMineral[];
  /** Squares of the skin where the first ore comes up (`rock-sight.ts`). */
  skin: Uint8Array;
  step: number;
}
export type RockJob =
  | { kind: "whole"; rock: RockModel }
  | {
      kind: "parts";
      rock: RockModel;
      left: Uint8Array;
      /** Per cell the number of its ore, less than 0 where nothing is to be seen. */
      told: Int8Array;
      heat?: Float32Array;
      /** The clock by which it cools. */
      now?: number;
      /** Of a rock that is carved the low part, in which ships fly, and the high one, which opens for them. */
      layer?: "low" | "high";
      pieceM?: number;
      cracks?: { parts: Uint8Array; far: number };
      parts: readonly RockPart[];
    }
  /** The last bit of a rock flies apart: per cell the number of its piece, from 1 on. */
  | { kind: "pieces"; rock: RockModel; told: Int8Array; of: Uint8Array };

/** Metres above the plane of the ships: the top of the low part, and where the high one begins. */
export const LOW_TOP_M = 5.5,
  HIGH_FROM_M = 2.5,
  FLOOR_M = -4.8;

/** A skin in 40 bytes a corner instead of 100, and 8 more while something in it is hot. */
export interface PackedRock {
  positions: Float32Array;
  normals: Int8Array;
  /** Roots of the colour, so that dark stone keeps its shades. */
  colors: Uint16Array;
  skin: Uint8Array;
  vein: Uint8Array;
  veinSkin: Uint8Array;
  lines: Int16Array;
  /** Two for each corner: how hot, and the second when it was. */
  heat?: Float32Array;
  indices: Uint32Array | Uint16Array;
}
/** What the shader multiplies by, for values that go beyond 1. */
export const PACK = { colour: 4, wide: 4, glow: 2, lines: 16 } as const;

/** `now`: the clock by which `rock.heat` cools. */
export function packRock(rock: RockSkin, now = 0): PackedRock {
  const count = rock.positions.length / 3,
    byte = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v))),
    root = (v: number) => Math.sqrt(Math.min(1, Math.max(0, v / PACK.colour))),
    normals = new Int8Array(4 * count),
    colors = new Uint16Array(4 * count),
    skin = new Uint8Array(4 * count),
    vein = new Uint8Array(4 * count),
    veinSkin = new Uint8Array(4 * count),
    lines = new Int16Array(2 * count);
  const hot = rock.heat.some((heat) => heat > 0.01);
  for (let i = 0; i < count; i++) {
    const at = 4 * i;
    for (let o = 0; o < 3; o++) {
      normals[at + o] = Math.round(127 * rock.normals[3 * i + o]!);
      vein[at + o] = byte(root(rock.vein[at + o]!));
    }
    for (let o = 0; o < 4; o++) {
      colors[at + o] = Math.round(65535 * root(rock.colors[at + o]!));
      skin[at + o] = byte(rock.skin[at + o]!);
    }
    vein[at + 3] = byte(rock.vein[at + 3]! / PACK.wide);
    veinSkin[at] = byte(rock.veinSkin[at]!);
    veinSkin[at + 1] = byte(rock.veinSkin[at + 1]!);
    veinSkin[at + 2] = byte(rock.veinSkin[at + 2]! / PACK.glow);
    veinSkin[at + 3] = byte((rock.veinSkin[at + 3]! + 1) / 2);
    for (let o = 0; o < 2; o++)
      lines[2 * i + o] = Math.round(
        32767 * Math.max(-1, Math.min(1, rock.lines[2 * i + o]! / PACK.lines)),
      );
  }
  return {
    ...{ positions: rock.positions, normals, colors, skin, vein, veinSkin },
    lines,
    ...(hot && {
      heat: Float32Array.from({ length: 2 * count }, (_, i) =>
        i % 2 ? now : rock.heat[i >> 1]!,
      ),
    }),
    indices: count < 65536 ? Uint16Array.from(rock.indices) : rock.indices,
  };
}
export const cornersOf = (rock: PackedRock) => rock.positions.length / 3;
/** Parts that lie side by side as one, so that a rock takes one draw. */
export function joinRocks(rocks: readonly PackedRock[]): PackedRock {
  if (rocks.length === 1) return rocks[0]!;
  const count = rocks.reduce((sum, rock) => sum + cornersOf(rock), 0),
    size = rocks.reduce((sum, { indices }) => sum + indices.length, 0),
    all: PackedRock = {
      positions: new Float32Array(3 * count),
      normals: new Int8Array(4 * count),
      colors: new Uint16Array(4 * count),
      skin: new Uint8Array(4 * count),
      vein: new Uint8Array(4 * count),
      veinSkin: new Uint8Array(4 * count),
      lines: new Int16Array(2 * count),
      ...(rocks.some(({ heat }) => heat) && {
        heat: new Float32Array(2 * count),
      }),
      indices: count < 65536 ? new Uint16Array(size) : new Uint32Array(size),
    };
  let first = 0,
    at = 0;
  for (const rock of rocks) {
    all.positions.set(rock.positions, 3 * first);
    for (const name of [
      ...(["normals", "colors", "skin", "vein", "veinSkin"] as const),
    ])
      all[name].set(rock[name], 4 * first);
    all.lines.set(rock.lines, 2 * first);
    if (rock.heat) all.heat!.set(rock.heat, 2 * first);
    for (let i = 0; i < rock.indices.length; i++)
      all.indices[at + i] = rock.indices[i]! + first;
    at += rock.indices.length;
    first += cornersOf(rock);
  }
  return all;
}

const maskOf = (cells: ArrayLike<number>, value: number) =>
  Uint8Array.from(cells, (cell) => (cell === value ? 1 : 0));
function volumeOf(
  rock: RockModel,
  told?: ArrayLike<number>,
): Omit<RockVolume, "left"> {
  const { form, n, radius, ores, skin, step } = rock,
    { solid } = formGrid(form, n),
    host = ores[0] ?? "none",
    bare = host === "none";
  return {
    // Plain rock is cut stone; rock with ore in it is a crust round a heart.
    ...{ look: bare ? "facets" : "geode", seed: form },
    ...{ n, radius, solid, step, host },
    skinOre: { n: Math.sqrt(skin.length), mask: skin },
    veins: ores.flatMap((mineral, i) =>
      mineral === "none"
        ? []
        : [
            {
              mineral,
              mask: told ? maskOf(told, i) : new Uint8Array(n * n),
            },
          ],
    ),
  };
}
/** An empty part is undefined. */
export function runRockJob(job: RockJob): (PackedRock | undefined)[] {
  const done = (skin: RockSkin, now = 0) =>
    skin.indices.length ? packRock(skin, now) : undefined;
  if (job.kind === "whole") return [done(rockBuilder(volumeOf(job.rock))())];
  const volume = volumeOf(job.rock, job.told);
  if (job.kind === "pieces")
    return Array.from({ length: Math.max(0, ...job.of) }, (_, i) =>
      done(rockBuilder({ ...volume, left: maskOf(job.of, i + 1) })()),
    );
  const { left, heat, now, layer, pieceM, cracks } = job,
    build = rockBuilder({
      ...{ ...volume, left, heat, pieceM, cracks },
      ...(layer === "low" && { quarry: { top: LOW_TOP_M, floor: FLOOR_M } }),
      ...(layer === "high" && { above: HIGH_FROM_M }),
    });
  return job.parts.map((part) => {
    const skin = build(part);
    return done(layer === "high" ? rockLid(skin, HIGH_FROM_M) : skin, now);
  });
}
/** What can go to the other side without a copy. */
export const buffersOf = (rocks: readonly (PackedRock | undefined)[]) =>
  rocks.flatMap((rock) =>
    rock
      ? Object.values(rock).flatMap((v) => (v ? [v.buffer as ArrayBuffer] : []))
      : [],
  );
