/** Run after ship_parts_unseen.py. Keep each near reactor within the original
 * size's triangle count. Small shelf displays use the separate far meshes. */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { format } from "prettier";
import { POLICY, deriveGlb, readGlb } from "../build-authored-template-lod.mjs";

import {
  shelfModel,
  geometry,
  verifyReduction,
  weldedIndices,
} from "./technology-geometry.mjs";
import { fit } from "./distant-fittings.mjs";
const archive = "assets/source/ship-kit/orbital-r001/orbital.kit.gz";
const manifest = "packages/render/src/prefab-ship/orbital-kit.json";
const pins = JSON.parse(readFileSync(manifest));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const input = readFileSync(archive);
if (sha(input) !== pins.sha256) throw Error("Archive does not match manifest");
const data = gunzipSync(input);
let at = 512 * 512 * 12;
const out = [data.subarray(0, at)],
  far = [],
  pieces = [];
const budget = new Map(pins.pieces.map((p) => [p.id, p.triangles]));
async function reduce(bytes, ratio) {
  const { bytes: result, metrics } = await deriveGlb(bytes, {
    ...POLICY,
    revision: "reactor-near-r001",
    compactIndices: true,
    targetRatio: ratio,
    normalWeight: 0.009,
    uvWeight: 0,
    absoluteError: 0.038,
    flags: ["ErrorAbsolute", "Permissive", "PreserveFolds"],
  });
  return [result, metrics.reduce((n, p) => n + p.after, 0)];
}
// Preserve the exposed backs of the T3 fins and the T5 bearing while
// keeping the 14% minimum saving on these two small assemblies.
async function shelf(id, bytes) {
  const tuned = {
    "reactor.t3.md": [0.45, 0.016],
    "reactor.t5.sm": [0.77, 0.028],
  }[id];
  if (!tuned) return shelfModel(id, bytes, deriveGlb);
  const [targetRatio, absoluteError] = tuned;
  const { bytes: result } = await deriveGlb(bytes, {
    revision: "reactor-far-r002",
    compactIndices: true,
    reduceIndices: weldedIndices,
    targetRatio,
    absoluteError,
  });
  verifyReduction(id, bytes, result);
  return result;
}
function pin(id, b, triangles) {
  return { id, sha256: sha(b), triangles, bytes: b.length };
}
for (const part of pins.pieces) {
  const id = part.id;
  let b = data.subarray(at, (at += part.bytes));
  if (sha(b) !== part.sha256) throw Error(id);
  if (id.startsWith("far.reactor.")) continue;
  let row = part;
  if (id.startsWith("reactor.")) {
    const limit = budget.get(id.replace(/\.t[2-5]\./, "."));
    if (part.triangles > limit) {
      // Keep every winding and display intact. Spend the remaining budget on the structure.
      const { json } = readGlb(b);
      let lit = 0;
      for (const primitive of json.meshes[0].primitives)
        if (
          json.materials[primitive.material].emissiveFactor?.some((c) => c > 0)
        )
          lit += json.accessors[primitive.indices].count / 3;
      const [reduced, count] = await reduce(
        b,
        (0.986 * limit - lit) / (part.triangles - lit),
      );
      b = reduced;
      row = pin(id, b, count);
    }
    let mini = await shelf(id, b);
    const baseline = "far." + id.replace(/\.t[2-5]\./, ".");
    const cap = far.find(([p]) => p.id === baseline)?.[0].triangles;
    if (/\.t[2-5]\./.test(id) && !cap)
      throw Error("Missing T1 shelf model " + baseline);
    if (cap && geometry(mini).triangles.length > cap) {
      const { ids } = fit(mini, b, cap, "reactor");
      let face = 0;
      mini = (
        await deriveGlb(mini, {
          revision: "reactor-far-r003",
          compactIndices: true,
          keepTriangle: () => ids.has(face++),
        })
      ).bytes;
      verifyReduction(id, b, mini);
    }
    const count = geometry(mini).triangles.length;
    console.log(
      id,
      part.triangles,
      row.triangles,
      limit,
      count,
      b.length,
      mini.length,
    );
    if (
      (cap && count > cap) ||
      row.triangles > limit ||
      count >= row.triangles * 0.86
    )
      throw Error("Triangle budget exceeded for " + id);
    far.push([pin("far." + id, mini, count), mini]);
  }
  pieces.push(row);
  out.push(b);
}
if (at !== data.length) throw Error("Trailing archive bytes");
for (const [pin, b] of far) {
  pieces.push(pin);
  out.push(b);
}
const packed = gzipSync(Buffer.concat(out), { level: 6 });
console.log("archive", packed.length);
writeFileSync(archive, packed);
writeFileSync(
  manifest,
  await format(
    JSON.stringify({
      ...pins,
      sha256: sha(packed),
      bytes: packed.length,
      pieces,
    }),
    { parser: "json" },
  ),
);
