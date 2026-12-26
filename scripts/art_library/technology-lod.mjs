/** Process one independent family. Preserve material names, UVs, emissive
 * surfaces and exits. A model over budget fails before publishing anything. */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { POLICY, deriveGlb, readGlb } from "../build-authored-template-lod.mjs";
const [, , source, out] = process.argv;
const read = (path) => JSON.parse(readFileSync(path));
const base = "packages/render/src/prefab-ship/";
const limits = new Map(
  read(base + "orbital-kit.json").pieces.map((p) => [p.id, p.triangles]),
);
for (const p of read(base + "part-looks.json").pieces)
  limits.set(p.part, p.triangles);
const manifest = join(source, "models.json");
const files = existsSync(manifest)
  ? read(manifest)
  : Object.fromEntries(
      readdirSync(source)
        .filter((f) => f.endsWith(".glb"))
        .map((f) => [f.slice(0, -4), {}]),
    );
const pins = [];
const count = (bytes) => {
  const { json } = readGlb(bytes);
  return json.meshes
    .flatMap((m) => m.primitives)
    .reduce((n, p) => n + json.accessors[p.indices].count / 3, 0);
};
async function reduced(id, bytes, target, distant) {
  const original = count(bytes);
  if (original <= target) return bytes;
  let ratio = Math.min(distant ? 0.29 : 0.99, (0.99 * target) / original);
  let best = bytes,
    n = original;
  for (let tries = 0; tries < 6; tries++) {
    const { bytes: next } = await deriveGlb(bytes, {
      ...POLICY,
      revision: distant ? "technology-far-r001" : "technology-near-r001",
      compactIndices: true,
      protectSlot: /^(metal@tip|emit_w@gun)(~|$)/,
      targetRatio: ratio,
      normalWeight: 0.009,
      uvWeight: 0,
      absoluteError: (distant ? 0.04 : 0.022) * 1.33 ** tries,
      flags: ["ErrorAbsolute", "Permissive", "PreserveFolds"],
    });
    const size = count(next);
    if (size < n) {
      best = next;
      n = size;
    }
    if (n <= target) break;
    ratio *= (0.91 * target) / n;
  }
  if (n > target)
    throw Error(
      id + " needs a simpler source mesh (" + n + " > " + target + ")",
    );
  return best;
}
function save(id, bytes, extra) {
  writeFileSync(join(out, id + ".glb"), bytes);
  pins.push({
    id,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: bytes.length,
    triangles: count(bytes),
    ...extra,
  });
}
for (const id of Object.keys(files).sort()) {
  const plain = id.replace(/\.t[2-5](?=\.[^.]+$)/, "");
  const limit = limits.get(plain);
  if (!/^(module|drive)\.[a-z0-9.-]+$/.test(id) || plain === id || !limit)
    throw Error("Unknown technology model " + id);
  const src = readFileSync(join(source, id + ".glb"));
  const near = await reduced(id, src, limit, false);
  const far = await reduced(id, near, count(near) - 1, true);
  const extra = files[id].exits ? { exits: files[id].exits } : {};
  save(id, near, extra);
  save("far." + id, far, extra);
  console.log(id, count(src), "->", count(near), "/", limit, "far", count(far));
}
if (!pins.length) throw Error("No technology models");
writeFileSync(join(out, "pins.json"), JSON.stringify(pins));
