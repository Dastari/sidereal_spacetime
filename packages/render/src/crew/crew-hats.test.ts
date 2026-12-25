import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Engine } from "@babylonjs/core/Engines/engine";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import {
  CREW_STUDY,
  crewStudyPartFile,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import { measured } from "@sidereal/content/test-measured";
import "@babylonjs/loaders/glTF";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { loadFlightlinePart } from "./crew-flightline";
import { itemTriangles } from "./crew-sling";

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

const bytes = (file: string) =>
  readFileSync(
    new URL(
      `../../../../assets/runtime/${crewStudyUrl(file).slice("/assets/".length)}`,
      import.meta.url,
    ),
  );
/** The part in voxels, as it is stored: without a pose. */
async function triangles(id: string, mode: string) {
  const { file } = crewStudyPartFile(id, true, mode, "stand")!;
  const part = (await loadFlightlinePart(scene, file))!;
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
const sides = (tri: Float32Array) =>
  VIEWS.map(([turn, up]) => draw(tri, turn, up));
/** The pixels that the hat fills on each side; most of a picture is empty. */
const filled = (hat: Float32Array[]) =>
  hat.map((view) => {
    const at: number[] = [];
    for (let i = 0; i < view.length; i++) if (view[i] !== -Infinity) at.push(i);
    return at;
  });
/** The share of the hat that the hair leaves in view, over all sides. */
function shown(hat: Float32Array[], pixels: number[][], hair: Float32Array[]) {
  let all = 0,
    seen = 0;
  pixels.forEach((at, side) => {
    all += at.length;
    for (const i of at) if (hat[side][i] > hair[side][i]) seen++;
  });
  return seen / all;
}
const width = (tri: Float32Array) => {
  let most = 0;
  for (let i = 0; i < tri.length; i += 3)
    most = Math.max(most, Math.abs(tri[i]));
  return 2 * most;
};

const parts = Object.entries(CREW_STUDY.parts);
const HAIR = parts.filter(([, p]) => p.slot === "hair").map(([id]) => id);
/** Worn on the head with the hair still showing. */
const HATS = parts.filter(
  ([, p]) => p.slot === "helmet" && p.hair_mode !== "hidden",
);

it("wears every hat over hair that is cut for it", () => {
  expect(HATS.length).toBeGreaterThan(20);
  for (const [id, part] of HATS)
    expect(["cap", "fringe"], id).toContain(part.hair_mode);
});

it("shows every hat on every hairstyle, and none narrower than the head", async () => {
  expect(HAIR.length).toBeGreaterThan(25);
  function* inputs() {
    yield Engine.Version;
    for (const file of ["hats.test", "flightline", "sling"])
      yield readFileSync(new URL(`./crew-${file}.ts`, import.meta.url));
    for (const id of [...HAIR, ...HATS.map(([id]) => id)])
      for (const mode of ["cap", "fringe", "full"]) {
        yield `${id} ${mode}`;
        yield bytes(crewStudyPartFile(id, true, mode, "stand")!.file);
      }
    yield JSON.stringify(HATS.map(([, part]) => part.hair_mode));
  }
  await measured("hats on hair", inputs(), async () => {
    const hair: Record<string, Record<string, Float32Array[]>> = {};
    for (const mode of ["cap", "fringe"]) {
      hair[mode] = {};
      for (const id of HAIR) hair[mode][id] = sides(await triangles(id, mode));
    }
    // Many hats are one shape in other colours. Each shape is held against the hair once.
    const done = new Set<string>();
    for (const [id, part] of HATS) {
      const tri = await triangles(id, "full");
      const shape = createHash("sha1").update(tri).digest("base64");
      if (done.has(`${shape} ${part.hair_mode}`)) continue;
      done.add(`${shape} ${part.hair_mode}`);
      const hat = sides(tri),
        pixels = filled(hat);
      const shares = HAIR.map(
        (style) =>
          [shown(hat, pixels, hair[part.hair_mode!][style]), style] as const,
      ).sort((a, b) => a[0] - b[0]);
      if (process.env.MEASURE)
        console.info(
          "@@",
          id,
          width(tri).toFixed(1),
          shares.slice(0, 3).join(" "),
        );
      expect(width(tri), id).toBeGreaterThan(19);
      expect(shares[0][0], `${id} on ${shares[0][1]}`).toBeGreaterThan(0.8);
    }
  });
}, 120_000);
