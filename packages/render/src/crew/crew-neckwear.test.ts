import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { Engine } from "@babylonjs/core/Engines/engine";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import {
  CREW_STUDY,
  crewStudyUrl,
  type StudyPart,
} from "@sidereal/content/crew-study";
import { measured as measuredOnce } from "@sidereal/content/test-measured";
import "@babylonjs/loaders/glTF";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { loadFlightlinePart } from "./crew-flightline";
import {
  NECKWEAR_WIDTHS,
  coversNeck,
  neckwearModel,
  neckwearWidth,
} from "./crew-neckwear";
import { itemTriangles } from "./crew-sling";

/**
 * Every neckwear with every hat, uniform, chest and shoulder piece, on both
 * body types, at the width the game draws. Packs hang behind the cloth and may
 * cover it, so they are not measured.
 *
 * Each pair is drawn in memory from 24 sides. A fault is an island of the other
 * piece that is ringed by the cloth and lies outside it, seen from the neck: a
 * collar that pokes through.
 *
 * After a change of models, from the root of the repository:
 *   NECKWEAR_WRITE=packages/render/src/crew/crew-neckwear.json \
 *     npx vitest run packages/render/src/crew/crew-neckwear.test.ts
 * measures every width again and writes the table. Without that, a kind of clothing is measured when
 * one of its models, the table or the code here has changed (`test-measured.ts`).
 */
const WRITE = process.env.NECKWEAR_WRITE;

/** The most that may poke through in one view, in voxel squares. */
const POKING = 2;
/** A narrower fit is good enough below this. */
const SLIVER = 0.25;
/** The least share of the cloth in view. */
const SHOWN = 0.4;

// The pictures. Lengths are in voxels of 1/32 m.
const SCALE = 6;
const WIDTH = 144;
const HEIGHT = 90;
const FLOOR = 27.5;
const MIDDLE = 34.5; // the cameras turn round this height
const NONE = -1e9;
const VIEWS = [0.17, 0.75].flatMap((up) =>
  Array.from({ length: 12 }, (_, i) => {
    const turn = (i * Math.PI) / 6;
    return {
      ct: Math.cos(turn),
      st: Math.sin(turn),
      cu: Math.cos(up),
      su: Math.sin(up),
    };
  }),
);
type View = (typeof VIEWS)[number];

// The cloth unrolled round the neck: its outer radius by direction and height.
const COLS = 280;
const ROWS = 80;
const ROLL_FLOOR = 27;
const ROLL_SCALE = 5;

/** Fills one triangle and keeps the highest value of each pixel. */
function fill(
  out: Float32Array,
  width: number,
  wrap: boolean,
  p: ArrayLike<number>,
) {
  const ax = p[0];
  const ay = p[1];
  const az = p[2];
  const bx = p[3];
  const by = p[4];
  const bz = p[5];
  const cx = p[6];
  const cy = p[7];
  const cz = p[8];
  const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (Math.abs(area) < 1e-9) return;
  const last = wrap ? Infinity : width - 1;
  const x0 = Math.max(wrap ? -width : 0, Math.floor(Math.min(ax, bx, cx)));
  const x1 = Math.min(last, Math.ceil(Math.max(ax, bx, cx)));
  const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)));
  const y1 = Math.min(out.length / width - 1, Math.ceil(Math.max(ay, by, cy)));
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - ax;
      const dy = y + 0.5 - ay;
      const u = (dx * (cy - ay) - (cx - ax) * dy) / area;
      const v = ((bx - ax) * dy - dx * (by - ay)) / area;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const i = y * width + ((x + width) % width);
      const value = az + u * (bz - az) + v * (cz - az);
      if (value > out[i]) out[i] = value;
    }
}

function draw(tri: Float32Array, { ct, st, cu, su }: View, grow = 1) {
  const depth = new Float32Array(WIDTH * HEIGHT).fill(NONE);
  const p = new Float64Array(9);
  for (let t = 0; t < tri.length; t += 9) {
    for (let k = 0; k < 9; k += 3) {
      const x = tri[t + k] * grow;
      const y = tri[t + k + 1] - MIDDLE;
      const z = tri[t + k + 2] * grow;
      const near = x * st + z * ct;
      p[k] = (x * ct - z * st) * SCALE + WIDTH / 2;
      p[k + 1] = (y * cu - near * su + MIDDLE - FLOOR) * SCALE;
      p[k + 2] = near * cu + y * su;
    }
    fill(depth, WIDTH, false, p);
  }
  return depth;
}

function unroll(tri: Float32Array) {
  const radius = new Float32Array(COLS * ROWS);
  const around = COLS / (2 * Math.PI);
  type Point = readonly [number, number, number];
  const middle = (a: Point, b: Point): Point => [
    (a[0] + b[0]) / 2,
    (a[1] + b[1]) / 2,
    (a[2] + b[2]) / 2,
  ];
  const far = (a: Point, b: Point) =>
    Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const put = (a: Point, b: Point, c: Point): void => {
    if (Math.max(a[1], b[1], c[1]) < ROLL_FLOOR) return;
    const [ab, bc, ca] = [far(a, b), far(b, c), far(c, a)];
    const longest = Math.max(ab, bc, ca);
    // Small pieces, because a flat face is curved once it is unrolled.
    if (longest > 2) {
      if (longest === ab) [a, b, c] = [c, a, b];
      else if (longest === ca) [a, b, c] = [b, c, a];
      const m = middle(b, c);
      put(a, b, m);
      return put(a, m, c);
    }
    const flat = [a, b, c].flatMap(([x, y, z]) => [
      Math.atan2(x, -z) * around + COLS / 2,
      (y - ROLL_FLOOR) * ROLL_SCALE,
      Math.hypot(x, z),
    ]);
    if (Math.min(flat[2], flat[5], flat[8]) < 2) return;
    for (const k of [3, 6]) {
      if (flat[k] - flat[0] > COLS / 2) flat[k] -= COLS;
      if (flat[0] - flat[k] > COLS / 2) flat[k] += COLS;
    }
    fill(radius, COLS, true, flat);
  };
  for (let t = 0; t < tri.length; t += 9)
    put(
      [tri[t], tri[t + 1], tri[t + 2]],
      [tri[t + 3], tri[t + 4], tri[t + 5]],
      [tri[t + 6], tri[t + 7], tri[t + 8]],
    );
  return radius;
}

/** A plain head and neck, so that the far side of a collar does not count. */
const box = (x: number, z: number, y0: number, y1: number) => {
  const c = [y0, y1].flatMap((y) => [
    [-x, y, -z],
    [x, y, -z],
    [x, y, z],
    [-x, y, z],
  ]);
  const sides = [
    [0, 1, 2, 3],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  return sides.flatMap(([a, b, d, e]) =>
    [a, b, d, a, d, e].flatMap((i) => c[i]),
  );
};
const head = VIEWS.map((view) =>
  draw(
    Float32Array.from([...box(7.6, 7.2, 40, 60), ...box(5, 4.6, 30, 41)]),
    view,
  ),
);

/** Many pieces are one shape in other colours. Each pair of shapes is measured once. */
const shapes = new WeakMap<Float32Array, string>();
function shape(tri: Float32Array) {
  let known = shapes.get(tri);
  if (!known) {
    known = createHash("sha1").update(tri).digest("base64");
    shapes.set(tri, known);
  }
  return known;
}
const drawn = new Map<string, Float32Array[]>();
const measured = new Map<string, number>();

type Cloth = {
  shape: string;
  radius: Float32Array;
  grow: number;
  views: { depth: Float32Array; shown: number[] }[];
};
const seen = new Int32Array(WIDTH * HEIGHT);
const queue = new Int32Array(WIDTH * HEIGHT);
let mark = 0;

/** What pokes through in one view, and how much of the cloth is in view. */
function look(worn: Float32Array, cloth: Cloth, view: number) {
  const { depth, shown } = cloth.views[view];
  const { ct, st, cu, su } = VIEWS[view];
  const front = (i: number) =>
    worn[i] > depth[i] && worn[i] > head[view][i] && worn[i] > NONE;
  const outside = (i: number) => {
    if (depth[i] === NONE || worn[i] - depth[i] < 0.02) return false;
    const across = ((i % WIDTH) + 0.5 - WIDTH / 2) / SCALE;
    const rise = (Math.floor(i / WIDTH) + 0.5) / SCALE + FLOOR - MIDDLE;
    const near = worn[i] * cu - rise * su;
    const x = across * ct + near * st;
    const y = rise * cu + worn[i] * su + MIDDLE;
    const z = near * ct - across * st;
    // The tops of the arms may cover the cloth.
    if (Math.abs(x) > 7 && y < 38.5) return false;
    const row = Math.floor((y - ROLL_FLOOR) * ROLL_SCALE);
    if (row < 0 || row >= ROWS) return false;
    const turn = Math.atan2(x, -z) / (2 * Math.PI) + 0.5;
    const radius = cloth.radius[row * COLS + (Math.floor(turn * COLS) % COLS)];
    const out = Math.hypot(x, z) - radius * cloth.grow;
    return radius > 0 && out > 0 && out < 3;
  };
  let poking = 0;
  let inView = 0;
  mark++;
  for (const start of shown) {
    // The cloth itself lies in front of the head here.
    if (worn[start] <= depth[start]) {
      inView++;
      continue;
    }
    if (seen[start] === mark || !outside(start)) continue;
    let size = 0;
    let ring = 0;
    let edge = 0;
    queue[size++] = start;
    seen[start] = mark;
    for (let q = 0; q < size; q++) {
      const at = queue[q];
      const x = at % WIDTH;
      for (const next of [
        x ? at - 1 : -1,
        x < WIDTH - 1 ? at + 1 : -1,
        at - WIDTH,
        at + WIDTH,
      ]) {
        if (next < 0 || next >= worn.length) edge++;
        else if (front(next)) {
          if (seen[next] !== mark) {
            seen[next] = mark;
            queue[size++] = next;
          }
        } else if (depth[next] > NONE && depth[next] > head[view][next]) ring++;
        else edge++;
      }
    }
    if (ring / (ring + edge) <= 0.6) continue;
    poking += queue.subarray(0, size).filter(outside).length / SCALE ** 2;
  }
  return { poking, inView };
}

/** The worst view of a pair in voxel squares. Buried cloth counts as endless. */
function worst(tri: Float32Array, cloth: Cloth) {
  const key = `${shape(tri)} ${cloth.shape} ${cloth.grow}`;
  let found = measured.get(key);
  if (found === undefined) {
    let worn = drawn.get(shape(tri));
    if (!worn) {
      worn = VIEWS.map((view) => draw(tri, view));
      // The pieces of one shape are near each other in the catalogue.
      if (drawn.size > 40) drawn.clear();
      drawn.set(shape(tri), worn);
    }
    found = measure(worn, cloth);
    measured.set(key, found);
  }
  return found;
}
function measure(worn: Float32Array[], cloth: Cloth) {
  let inView = 0;
  let all = 0;
  let most = 0;
  worn.forEach((depth, view) => {
    const seenHere = look(depth, cloth, view);
    most = Math.max(most, seenHere.poking);
    inView += seenHere.inView;
    all += cloth.views[view].shown.length;
  });
  return inView / all < SHOWN ? Infinity : most;
}

/** The narrowest clean width, or else the best one, or null: not drawn. */
function choose(poking: number[]) {
  const best = Math.min(...poking);
  if (best > POKING) return null;
  return NECKWEAR_WIDTHS[poking.findIndex((p) => p <= Math.max(best, SLIVER))];
}

const bytes = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        `../../../../assets/runtime/${url.slice("/assets/".length)}`,
        import.meta.url,
      ),
    ),
  );
const engine = new NullEngine();
const scene = new Scene(engine);
scene.useRightHandedSystem = true;
beforeAll(() => {
  vi.stubGlobal("fetch", async (url: string) => new Response(bytes(url)));
});
afterAll(() => {
  vi.unstubAllGlobals();
  scene.dispose();
  engine.dispose();
});
/** The model in voxels, as it is stored: without a pose. */
async function triangles(part: StudyPart, fit: string) {
  const files = part.files as Record<string, { file: string }>;
  const { file } = files[fit] ?? files.all ?? Object.values(files)[0];
  const loaded =
    (await loadFlightlinePart(scene, file)) ??
    (await SceneLoader.LoadAssetContainerAsync(
      "",
      bytes(crewStudyUrl(file)),
      scene,
      undefined,
      ".glb",
    ));
  const found = itemTriangles(
    { getChildMeshes: () => loaded.meshes },
    Matrix.Identity(),
  );
  loaded.dispose();
  // Only what is near the neck: the rest is out of every picture.
  const near: number[] = [];
  for (let t = 0; t < found.length; t += 9) {
    const p = Array.from(found.subarray(t, t + 9), (v) => v * 32);
    if (Math.max(p[1], p[4], p[7]) < 26) continue;
    if (Math.min(p[1], p[4], p[7]) > 46) continue;
    near.push(...p);
  }
  return Float32Array.from(near);
}

const parts = Object.entries(CREW_STUDY.parts);
const necks = parts.filter(([, part]) => part.slot === "neck");
const cloths = new Map<string, Cloth>();
async function cloth(id: string, part: StudyPart, fit: string, width: number) {
  const key = `${id} ${"all" in part.files ? "" : fit} ${width}`;
  let found = cloths.get(key);
  if (!found) {
    const tri = await triangles(part, fit);
    const grow = 1 + width / 100;
    const same = [...cloths.values()].find(
      (c) => c.shape === shape(tri) && c.grow === grow,
    );
    if (same) {
      cloths.set(key, same);
      return same;
    }
    const views = VIEWS.map((view, k) => {
      const depth = draw(tri, view, grow);
      const shown: number[] = [];
      depth.forEach((z, i) => {
        if (z > NONE && z > head[k][i]) shown.push(i);
      });
      return { depth, shown };
    });
    found = { shape: shape(tri), radius: unroll(tri), grow, views };
    cloths.set(key, found);
  }
  return found;
}

/** All that the pictures depend on: the code, the widths and every model. */
const source = (name: string) => readFileSync(new URL(name, import.meta.url));
function* inputs(pieces: [string, StudyPart][]) {
  yield Engine.Version;
  for (const file of ["neckwear.test", "neckwear", "flightline", "sling"])
    yield source(`./crew-${file}.ts`);
  yield JSON.stringify(
    pieces.map(([id]) =>
      necks.map(([neck]) => [neck, neckwearWidth(neck, [id])]),
    ),
  );
  for (const [id, { files }] of [...necks, ...pieces]) {
    yield id;
    for (const [fit, { file }] of Object.entries(files)) {
      yield fit;
      yield bytes(crewStudyUrl(file));
    }
  }
}

const table: Record<string, Record<string, number | null>> = {};
it.each(["helmet", "uniform", "chest", "shoulders"])(
  "shows no %s poking through neckwear",
  async (slot) => {
    const pieces = parts.filter(
      ([id, part]) => part.slot === slot && !coversNeck(id),
    );
    expect(pieces.length).toBeGreaterThan(0);
    const measure = async () => {
      const faults: string[] = [];
      let hidden = 0;
      for (const [id, part] of pieces) {
        const poking = new Map<string, number[]>();
        for (const fit of Object.keys(part.files)) {
          const tri = await triangles(part, fit);
          for (const [neck, neckPart] of necks) {
            const width = neckwearWidth(neck, [id]);
            if (WRITE) {
              const model = neckwearModel(neck);
              const most = poking.get(model) ?? NECKWEAR_WIDTHS.map(() => 0);
              for (const [i, width] of NECKWEAR_WIDTHS.entries())
                if (most[i] <= POKING)
                  most[i] = Math.max(
                    most[i],
                    worst(tri, await cloth(neck, neckPart, fit, width)),
                  );
              poking.set(model, most);
            } else if (width === null) hidden++;
            else {
              const most = worst(tri, await cloth(neck, neckPart, fit, width));
              if (most > POKING)
                faults.push(`${id} (${fit}) with ${neck}: ${most.toFixed(1)}`);
            }
          }
        }
        for (const [model, most] of poking) {
          const width = choose(most);
          if (width !== 0) (table[id] ??= {})[model] = width;
        }
      }
      expect(faults).toEqual([]);
      if (slot !== "helmet" && !WRITE)
        expect(hidden).toBeLessThan((pieces.length * necks.length) / 2);
    };
    if (WRITE) await measure();
    else await measuredOnce(`neckwear with ${slot}`, inputs(pieces), measure);
  },
  WRITE ? 1_800_000 : 300_000,
);

if (WRITE)
  it("writes the table", () => {
    writeFileSync(WRITE, `${JSON.stringify(table, null, 2)}\n`);
  });
