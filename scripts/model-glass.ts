import { readFileSync, readdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { panesOf, partsOf, readGlb } from "../packages/content/src/model-glass-bake";
import cabin from "../packages/render/src/prefab-ship/cabin-kit.json";
const out: Record<string, unknown> = {};
const t0 = performance.now();
for (const dir of ["assets/runtime/station/furnish-r008", "assets/runtime/station/kit-r001"])
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".glb"))) {
    const by = new Map<string, ReturnType<typeof partsOf>>();
    for (const part of partsOf(readGlb(readFileSync(`${dir}/${f}`)))) {
      const m = /^(.*)\.lod0/.exec(part.node);
      if (!m) continue;
      by.set(m[1]!, [...(by.get(m[1]!) ?? []), part]);
    }
    for (const [id, parts] of by) if (parts.some((p) => p.glass)) { const p = panesOf(parts); if (p.length) out[id] = p; }
  }
for (const kit of ["assets/source/ship-kit/cabin-r001/cabin.kit.gz","assets/source/ship-kit/orbital-r001/orbital.kit.gz", ...readdirSync("assets/source/ship-kit/technology").map((f)=>"assets/source/ship-kit/technology/"+f)]) {
  const all = gunzipSync(readFileSync(kit));
  for (let at = all.indexOf("glTF"); at >= 0; ) {
    const n = all.readUInt32LE(at + 8);
    if (all.readUInt32LE(at + 4) !== 2) { at = all.indexOf("glTF", at + 4); continue; }
    const parts = partsOf(readGlb(all.subarray(at, at + n)));
    const id = parts[0]!.node.replace(/^GEO-/, "");
    if (parts.some((p) => p.glass)) { const p = panesOf(parts); if (p.length) out[id] = p; }
    at = all.indexOf("glTF", at + n);
  }
}
console.log("{\n" + Object.entries(out).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n") + "\n}");
console.error((performance.now() - t0).toFixed(0), "ms");
void cabin;
