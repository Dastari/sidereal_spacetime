/** Run after ship_parts_unseen.py. Keep each near reactor within the original
 * size's triangle count. Small shelf displays use the separate far meshes. */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { format } from "prettier";
import { POLICY, deriveGlb, readGlb } from "../build-authored-template-lod.mjs";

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
async function reduce(bytes, ratio, distant) {
  const { bytes: result, metrics } = await deriveGlb(bytes, {
    ...POLICY,
    revision: distant ? "reactor-far-r001" : "reactor-near-r001",
    compactIndices: true,
    targetRatio: ratio,
    normalWeight: distant ? 0.011 : 0.009,
    uvWeight: 0,
    absoluteError: distant ? 0.024 : 0.038,
    flags: ["ErrorAbsolute", "Permissive", "PreserveFolds"],
  });
  return [result, metrics.reduce((n, p) => n + p.after, 0)];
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
        false,
      );
      b = reduced;
      row = pin(id, b, count);
    }
    const [mini, count] = await reduce(b, 0.24, true);
    console.log(
      id,
      part.triangles,
      row.triangles,
      limit,
      count,
      b.length,
      mini.length,
    );
    if (row.triangles > limit || count >= row.triangles)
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
