/** Process one independent family. Preserve material names, UVs, emissive
 * surfaces and exits. A model over budget fails before publishing anything. */
import {
  shelfModel,
  verifyReduction,
  weldedIndices,
} from "./technology-geometry.mjs";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { POLICY, deriveGlb, readGlb } from "../build-authored-template-lod.mjs";
const [, , source, out] = process.argv;
const read = (path) => JSON.parse(readFileSync(path));
const guns = read("packages/render/src/gun-kit/gun-kit.json").pieces;
const base = "packages/render/src/prefab-ship/";
const limits = new Map(
  read(base + "orbital-kit.json").pieces.map((p) => [p.id, p.triangles]),
);
for (const p of read(base + "part-looks.json").pieces)
  limits.set(p.part, p.triangles);
// Jump machinery loads its own animated models in place of the orbital kit.
const jumpModels = new Map([
  ["drive.warp-drive.lg", "jump-drive.lg"],
  ["drive.warp-drive.xl", "jump-drive.xl"],
  ["module.quantum-tank.md", "quantum-tank.medium"],
  ["module.quantum-tank.lg", "quantum-tank.large"],
]);
const manifest = join(source, "models.json");
const files = existsSync(manifest)
  ? read(manifest)
  : Object.fromEntries(
      readdirSync(source)
        .filter((f) => f.endsWith(".glb") && !f.startsWith("far."))
        .map((f) => [
          f.slice(0, -4),
          { far: existsSync(join(source, "far." + f)) },
        ]),
    );
const pins = [];
const count = (bytes) => {
  const { json } = readGlb(bytes);
  return json.meshes
    .flatMap((m) => m.primitives)
    .reduce((n, p) => n + json.accessors[p.indices].count / 3, 0);
};
async function reduced(id, bytes, target) {
  const original = count(bytes);
  if (original <= target) return bytes;
  let ratio = (0.99 * target) / original;
  let best = bytes,
    n = original;
  for (let tries = 0; tries < 6; tries++) {
    const { bytes: next } = await deriveGlb(bytes, {
      ...POLICY,
      revision: "technology-near-r002",
      reduceIndices: weldedIndices,
      compactIndices: true,
      protectSlot: /^(metal@tip|emit_w@gun)(~|$)/,
      targetRatio: ratio,
      normalWeight: 0.009,
      uvWeight: 0,
      absoluteError: 0.009 * 1.48 ** tries,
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
  verifyReduction(id, bytes, best);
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
  const jump = jumpModels.get(plain);
  const baseline = jump
    ? count(readFileSync("assets/runtime/jump-drive/r002/" + jump + ".glb"))
    : limits.get(plain);
  if (!/^(module|drive)\.[a-z0-9.-]+$/.test(id) || plain === id || !baseline)
    throw Error("Unknown technology model " + id);
  // Only authored high-tier guns get room for complete shells, rims and
  // cooling pipes. Shelf copies still have the original triangle limit.
  const gun =
    plain.startsWith("module.") &&
    guns[plain.slice(7)]?.sockets["socket.muzzle"];
  const limit =
    files[id].far && gun && /\.t[45]\./.test(id)
      ? Math.floor(baseline * 1.3)
      : baseline;
  const src = readFileSync(join(source, id + ".glb"));
  if (files[id].far && count(src) > limit)
    throw Error(
      id +
        " paired with an authored far model must fit the near budget (" +
        count(src) +
        " > " +
        limit +
        ")",
    );
  const near = await reduced(id, src, limit);
  const far = files[id].far
    ? readFileSync(join(source, "far." + id + ".glb"))
    : await shelfModel(id, near, deriveGlb);
  if (count(far) >= count(near))
    throw Error(id + " far must have fewer triangles");
  if (count(far) > (limits.get("far." + plain) ?? baseline))
    throw Error(id + " far exceeds original budget");
  const mount = plain.startsWith("module.") && guns[plain.slice(7)];
  if (mount) {
    const { json } = readGlb(far);
    let drawn = 0;
    for (const m of json.meshes)
      for (const p of m.primitives)
        if (mount.side || json.materials[p.material].name.includes("~"))
          drawn += json.accessors[p.indices].count / 3;
    if (drawn > mount.triangles[1])
      throw Error(id + " exceeds the T1 far gun budget");
  }
  if (files[id].far) verifyReduction(id, near, far);
  const extra = files[id].exits ? { exits: files[id].exits } : {};
  save(id, near, extra);
  save("far." + id, far, extra);
  console.log(id, count(src), "->", count(near), "/", limit, "far", count(far));
}
if (!pins.length) throw Error("No technology models");
writeFileSync(join(out, "pins.json"), JSON.stringify(pins));
