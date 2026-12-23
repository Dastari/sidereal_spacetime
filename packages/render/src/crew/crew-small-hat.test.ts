import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import {
  CREW_STUDY,
  crewStudyPartFile,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import "@babylonjs/loaders/glTF";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { loadFlightlinePart } from "./crew-flightline";
import { itemTriangles } from "./crew-sling";
import { SMALL_HATS, fitSmallHat, smallHatLift } from "./crew-small-hat";

const engine = new NullEngine();
const scene = new Scene(engine);
scene.useRightHandedSystem = true;
beforeAll(() => {
  vi.stubGlobal(
    "fetch",
    async (url: string) =>
      new Response(
        readFileSync(
          new URL(
            `../../../../assets/runtime/${url.slice("/assets/".length)}`,
            import.meta.url,
          ),
        ),
      ),
  );
});
afterAll(() => {
  vi.unstubAllGlobals();
  scene.dispose();
  engine.dispose();
});

/** The part in voxels at a lift, as it is stored: without a pose. */
async function triangles(id: string, lift = 0) {
  const { file } = crewStudyPartFile(id, true, "full", "stand")!;
  const part = (await loadFlightlinePart(scene, file))!;
  fitSmallHat(part.meshes)(lift);
  const found = itemTriangles(
    { getChildMeshes: () => part.meshes },
    Matrix.Identity(),
  ).map((v) => v * 32);
  part.dispose();
  return found;
}

const SIZE = 160;
const SCALE = 4;
/** Nearest point of each pixel, looking from this side and height. */
function draw(tri: Float32Array, turn: number, up: number) {
  const [ct, st, cu, su] = [
    Math.cos(turn),
    Math.sin(turn),
    Math.cos(up),
    Math.sin(up),
  ];
  const depth = new Float32Array(SIZE * SIZE).fill(-Infinity);
  const p = new Float64Array(9);
  for (let t = 0; t < tri.length; t += 9) {
    for (let k = 0; k < 9; k += 3) {
      const y = tri[t + k + 1] - 55;
      const near = tri[t + k] * st + tri[t + k + 2] * ct;
      p[k] = (tri[t + k] * ct - tri[t + k + 2] * st) * SCALE + SIZE / 2;
      p[k + 1] = (y * cu - near * su) * SCALE + SIZE / 2;
      p[k + 2] = near * cu + y * su;
    }
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = p;
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-9) continue;
    const x1 = Math.min(SIZE - 1, Math.max(ax, bx, cx)),
      y1 = Math.min(SIZE - 1, Math.max(ay, by, cy));
    for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y <= y1; y++)
      for (
        let x = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
        x <= x1;
        x++
      ) {
        const dx = x + 0.47 - ax,
          dy = y + 0.47 - ay;
        const u = (dx * (cy - ay) - (cx - ax) * dy) / area,
          v = ((bx - ax) * dy - dx * (by - ay)) / area;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const z = az + u * (bz - az) + v * (cz - az);
        depth[y * SIZE + x] = Math.max(depth[y * SIZE + x], z);
      }
  }
  return depth;
}

const VIEWS = [0.17, 0.75].flatMap((up) =>
  Array.from({ length: 12 }, (_, i) => [(i * Math.PI) / 6, up] as const),
);
/** The share of the hat that the hair leaves in view, over all sides. */
function shown(hat: Float32Array, hair: Float32Array) {
  let all = 0,
    seen = 0;
  for (const [turn, up] of VIEWS) {
    const over = draw(hair, turn, up);
    draw(hat, turn, up).forEach((z, i) => {
      if (z === -Infinity) return;
      all++;
      if (z > over[i]) seen++;
    });
  }
  return seen / all;
}
/** The share of the hat, seen from above, that has hair right under it. */
function resting(hat: Float32Array, hair: Float32Array) {
  const from = Math.PI / 2;
  const top = draw(hair, 0, from);
  // Upside down, the nearest point is the lowest one.
  const under = draw(
    hat.map((v, i) => (i % 3 === 0 ? v : i % 3 === 1 ? 110 - v : -v)),
    0,
    from,
  );
  let all = 0,
    rests = 0;
  under.forEach((z, i) => {
    if (z === -Infinity) return;
    all++;
    if (top[i] >= -z - 0.02) rests++;
  });
  return rests / all;
}

const HAIR = Object.entries(CREW_STUDY.parts)
  .filter(([, part]) => part.slot === "hair")
  .map(([id]) => id);

it.each([...SMALL_HATS])(
  "shows %s on every hairstyle, without a gap under it",
  async (id) => {
    expect(HAIR.length).toBeGreaterThan(25);
    const results: Record<string, [number, number]> = {};
    for (const style of HAIR) {
      const hat = await triangles(id, smallHatLift(style));
      const hair = await triangles(style);
      results[style] = [shown(hat, hair), resting(hat, hair)];
    }
    if (process.env.MEASURE) console.info("@@", JSON.stringify(results));
    for (const [style, [share, rests]] of Object.entries(results)) {
      expect(share, `${style} shown`).toBeGreaterThan(2 / 3);
      expect(rests, `${style} resting`).toBeGreaterThan(0.45);
    }
  },
  60_000,
);
