/** Finds the triangles of the repeated structural pieces that cannot be seen from
 * anywhere outside the piece, for packages/render/src/prefab-ship/structural-hidden.ts.
 *   npx tsx scripts/build-structural-hidden.ts            writes the table
 *   npx tsx scripts/build-structural-hidden.ts PIECE      prints one row
 * From many points of every triangle, on both of its sides, rays leave in all
 * directions. A triangle stays when a single ray of it escapes from the piece.
 * Then rays from outside look for slots between those points, and give back
 * every triangle they meet, until no more turn up. */
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  partMark,
  reduceMicroBevels,
  STRUCTURAL_PIECES,
} from "../packages/render/src/prefab-ship/structural-detail";
import { rayIndex, raysToward } from "./triangle-rays";

const { accessorData, readGlb } = await import(
  new URL("./build-authored-template-lod.mjs", import.meta.url).href
);

const KIT = new URL(
  "../assets/runtime/ship-study/template-authored-r001/",
  import.meta.url,
);
const OUT = new URL(
  "../packages/render/src/prefab-ship/structural-hidden.ts",
  import.meta.url,
);
const DIRECTIONS = 512;
/** Rays from outside in one round of the second search. */
const ROUND = 400_000;
/** Between the points of one triangle, and how far they stand off its surface. */
const SPACING_M = 0.01,
  OFFSET_M = 1e-5;

export interface PiecePart {
  material: string;
  positions: number[];
  indices: number[];
}
/** The opaque parts of a piece in file order, as the game holds them. */
export function pieceParts(id: string): PiecePart[] {
  const { json, binary } = readGlb(readFileSync(new URL(`${id}.glb`, KIT)));
  if (
    json.nodes.some(
      (n: Record<string, unknown>) =>
        n.matrix || n.translation || n.rotation || n.scale,
    )
  )
    throw Error(`${id} has a moved node`);
  const parts: PiecePart[] = [];
  for (const mesh of json.meshes)
    for (const p of mesh.primitives) {
      const material: string = json.materials[p.material].name;
      // Glass hides nothing, and none of it is taken away.
      if (material.startsWith("glass")) continue;
      const values = (index: number): number[] =>
        accessorData(json, binary, index).values;
      const { positions, indices } = reduceMicroBevels({
        positions: values(p.attributes.POSITION),
        normals: values(p.attributes.NORMAL),
        indices: values(p.indices),
      });
      parts.push({ material, positions, indices });
    }
  return parts;
}

function hiddenRow(id: string) {
  const parts = pieceParts(id);
  const triangles = parts.flatMap(({ positions, indices }) =>
    Array.from({ length: indices.length / 3 }, (_, t) =>
      [0, 1, 2].flatMap((k) => {
        const i = indices[t * 3 + k] * 3;
        return positions.slice(i, i + 3);
      }),
    ),
  );
  const marks = parts.map((p) => p.material + partMark(p.positions, p.indices));
  if (new Set(marks).size !== marks.length)
    throw Error(`${id}: two equal parts`);
  const { escapes, first: distance, struck } = rayIndex(triangles);
  const directions = Array.from({ length: DIRECTIONS }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / DIRECTIONS,
      r = Math.sqrt(1 - y * y),
      a = i * Math.PI * (3 - Math.sqrt(5));
    return [r * Math.cos(a), y, r * Math.sin(a)] as const;
  });
  let turn = 0;
  const visible = (v: number[]) => {
    const u = [v[3] - v[0], v[4] - v[1], v[5] - v[2]],
      w = [v[6] - v[0], v[7] - v[1], v[8] - v[2]];
    const n = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    const length = Math.hypot(...n);
    if (!(length > 0)) return false;
    const longest = Math.max(
      Math.hypot(...u),
      Math.hypot(...w),
      Math.hypot(v[6] - v[3], v[7] - v[4], v[8] - v[5]),
    );
    const steps = Math.min(12, Math.max(2, Math.ceil(longest / SPACING_M)));
    for (let i = 0; i <= steps; i++)
      for (let j = 0; i + j <= steps; j++) {
        // Points close to the corners and edges, never on them.
        const a = 0.01 + (0.97 * i) / steps,
          b = 0.01 + (0.97 * j) / steps;
        // Every point takes the other half of the directions.
        turn = 1 - turn;
        for (const side of [OFFSET_M / length, -OFFSET_M / length]) {
          const x = v[0] + u[0] * a + w[0] * b + n[0] * side,
            y = v[1] + u[1] * a + w[1] * b + n[1] * side,
            z = v[2] + u[2] * a + w[2] * b + n[2] * side;
          for (let q = turn; q < DIRECTIONS; q += 2) {
            const d = directions[q];
            if (
              (d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) * side > 0 &&
              escapes(x, y, z, d[0], d[1], d[2])
            )
              return true;
          }
        }
      }
    return false;
  };
  const hidden = triangles.map(() => true);
  let seed = 1;
  const lookFromOutside = (rounds: number) => {
    for (let more = true; more && rounds; rounds--) {
      more = false;
      for (const ray of raysToward(triangles, ROUND, (seed += 7919)))
        if (distance(...ray) < Infinity && hidden[struck()])
          more = !(hidden[struck()] = false);
    }
  };
  lookFromOutside(1);
  triangles.forEach((v, i) => (hidden[i] &&= !visible(v)));
  lookFromOutside(8);
  let first = 0;
  return parts.map(({ material, positions, indices }) => {
    const count = indices.length / 3;
    const mask = Buffer.alloc(Math.ceil(count / 8));
    for (let t = 0; t < count; t++)
      if (hidden[first + t]) mask[t >> 3] |= 1 << (t & 7);
    first += count;
    return [
      material,
      partMark(positions, indices),
      mask.toString("base64"),
    ] as const;
  });
}

async function main() {
  if (process.argv[2]) {
    console.log(JSON.stringify(hiddenRow(process.argv[2])));
    return;
  }
  const { pieces } = JSON.parse(
    readFileSync(new URL("manifest.json", KIT), "utf8"),
  );
  const run = promisify(execFile);
  const todo = [...STRUCTURAL_PIECES];
  const rows = new Map<string, string>();
  await Promise.all(
    Array.from({ length: STRUCTURAL_PIECES.length }, async () => {
      for (let id = todo.shift(); id; id = todo.shift()) {
        const { stdout } = await run(process.execPath, [
          "--import",
          "tsx",
          fileURLToPath(import.meta.url),
          id,
        ]);
        rows.set(id, stdout);
      }
    }),
  );
  const table = STRUCTURAL_PIECES.map((id) => {
    const { sha256 } = pieces.find((p: { id: string }) => p.id === id);
    const parts = (JSON.parse(rows.get(id)!) as [string, string, string][])
      .filter(([, , mask]) => /[^A=]/.test(mask))
      .map((row) => `      ${JSON.stringify(row)},\n`);
    return `  "${id}": {\n    sha256:\n      "${sha256}",\n    parts: [\n${parts.join("")}    ],\n  },\n`;
  });
  writeFileSync(
    OUT,
    `// Written by scripts/build-structural-hidden.ts. Do not edit by hand.
/** For each part of a piece: material, the mark of its shape once the small
 * bevels are gone, and one bit for every triangle that nobody can see from outside. */
export const STRUCTURAL_HIDDEN: Readonly<
  Record<
    string,
    { sha256: string; parts: readonly (readonly [string, string, string])[] }
  >
> = {
${table.join("")}};
`,
  );
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
