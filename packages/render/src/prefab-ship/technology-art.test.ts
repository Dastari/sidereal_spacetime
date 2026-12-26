import { createHash } from "node:crypto";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { technologyPacks } from "@sidereal/content/technology-art";
import {
  plainPartId,
  technologyPartId,
  TECHNOLOGIES,
} from "@sidereal/content/technology";
import { jumpPartModel } from "@sidereal/content/jump-parts";
import { shipPartIcon } from "@sidereal/content/item-models";
import { fleetModel } from "./fleet-components";
import looks from "./part-looks.json";
import { gunKitPiece, gunMuzzles } from "../gun-kit/pieces";
import kit from "./orbital-kit.json";

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const assets = new URL("../../../../assets/", import.meta.url);
it("discovers every technology family independently and keeps unmodelled parts usable", () => {
  const folder = new URL(
    "../../../content/src/technology-art/",
    import.meta.url,
  );
  expect(
    Object.keys(technologyPacks)
      .map((k) => k.split("/").at(-1))
      .sort(),
  ).toEqual(
    existsSync(folder)
      ? readdirSync(folder)
          .filter((k) => k.endsWith(".json"))
          .sort()
      : [],
  );
  expect(fleetModel("console.navigation.t3.sm")).toBe(
    fleetModel("console.navigation.sm"),
  );
});

function jumpBudget(id: string) {
  const path = jumpPartModel(id.slice(id.indexOf(".") + 1));
  if (!path) return;
  const bytes = readFileSync(
    new URL(path.replace("/assets/", "runtime/"), assets),
  );
  const doc = JSON.parse(
    bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)),
  );
  let triangles = 0;
  for (const mesh of doc.meshes)
    for (const p of mesh.primitives)
      triangles += doc.accessors[p.indices].count / 3;
  return { triangles };
}

const known = new Set(kit.pieces.map((p) => p.id));
for (const [file, pack] of Object.entries(technologyPacks)) {
  const family = file
    .split("/")
    .at(-1)!
    .replace(/\.json$/, "");
  it("checks every model, derivative, slot and icon in " + family, () => {
    const archive = readFileSync(
      new URL("source/ship-kit/technology/" + family + ".kit.gz", assets),
    );
    expect(sha(archive)).toBe(pack.sha256);
    expect(archive.length).toBe(pack.bytes);
    const data = gunzipSync(archive);
    let offset = 0;
    const pins = new Map(pack.pieces.map((p) => [p.id, p]));
    expect(pins.size).toBe(pack.pieces.length);
    for (const p of pack.pieces) {
      expect(known.has(p.id)).toBe(false);
      const bytes = data.subarray(offset, (offset += p.bytes));
      expect(sha(bytes)).toBe(p.sha256);
      const glb = JSON.parse(
        bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString(),
      );
      let triangles = 0,
        moving = 0;
      for (const mesh of glb.meshes)
        for (const primitive of mesh.primitives) {
          expect(glb.materials[primitive.material].name).toBeTruthy();
          const count = glb.accessors[primitive.indices].count / 3;
          triangles += count;
          if (glb.materials[primitive.material].name.includes("~"))
            moving += count;
        }
      expect(triangles).toBe(p.triangles);
      expect(triangles).toBeGreaterThan(0);
      if (p.id.startsWith("far.")) {
        expect(p.triangles).toBeLessThan(pins.get(p.id.slice(4))!.triangles);
        const id = p.id.slice(4);
        const plain = plainPartId(id);
        const gun = id.startsWith("module.") && gunKitPiece(id.slice(7));
        if (gun) {
          // Station rings provide the foot. Hull mounts bring their own frame.
          expect(gun.side ? triangles : moving, p.id).toBeLessThanOrEqual(
            gun.triangles[1]!,
          );
        }
        const original =
          kit.pieces.find((k) => k.id === "far." + plain) ??
          jumpBudget(plain) ??
          looks.pieces.find((l) => l.part === plain) ??
          kit.pieces.find((k) => k.id === plain);
        expect(triangles, p.id).toBeLessThanOrEqual(original!.triangles);
        continue;
      }
      const plain = plainPartId(p.id);
      expect(plain).not.toBe(p.id);
      for (const t of TECHNOLOGIES.slice(1))
        expect(pins.has(technologyPartId(plain, t))).toBe(true);
      expect(pins.has("far." + p.id)).toBe(true);
      const original =
        jumpBudget(plain) ??
        looks.pieces.find((l) => l.part === plain) ??
        kit.pieces.find((k) => k.id === plain);
      const extra =
        plain.startsWith("module.") &&
        gunMuzzles(plain.slice(7)).length > 0 &&
        /\.t[45]\./.test(p.id);
      expect(p.triangles).toBeLessThanOrEqual(
        original!.triangles * (extra ? 1.3 : 1),
      );
      const id = p.id.slice(p.id.indexOf(".") + 1);
      expect(fleetModel(id)).toMatchObject(p);
      const hash = sha(
        readFileSync(
          new URL("runtime/ship-components/icons-r001/" + id + ".webp", assets),
        ),
      );
      expect(pack.parts[id]).toEqual({ sha256: hash, model: p.sha256 });
      expect(shipPartIcon(id)).toContain(
        "/" + id + ".webp?v=" + hash.slice(0, 8),
      );
    }
    expect(offset).toBe(data.length);
    expect(Object.keys(pack.parts).length * 2).toBe(pins.size);
  });
}
