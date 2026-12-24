import { readFileSync, writeFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import "@babylonjs/loaders/glTF/2.0";
import { Scene } from "@babylonjs/core/scene";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { shipPart } from "@sidereal/content/ship-part-items";
import { drawnSizeM } from "@sidereal/content/ship-part-sizes";
import { expect, it, vi } from "vitest";
import { fleetAsset } from "../prefab-ship/fleet-test-assets";
import { loadGood } from "./goods";

vi.mock("./keeper", () => ({ createShopKeepers: () => ({}) }));

/** The shops choose a stand by these numbers (#917), so they must be those of
 * the models that stand there. After a change of a model:
 * `PART_SIZES=write npx vitest run packages/render/src/station-shops/part-sizes.test.ts` */
it("knows the size of every ship part as it is drawn", async () => {
  vi.stubGlobal("fetch", async (url: string) => fleetAsset(url));
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const finishes = {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  };
  const sizes: Record<string, number[]> = {};
  for (const d of INVENTORY_DEFINITIONS) {
    const part = shipPart(d.id);
    if (!part) continue;
    const model = await loadGood(scene, d, finishes, () => false);
    sizes[part.id] = model!.size.map((n) => Math.round(n * 100) / 100);
  }
  if (process.env.PART_SIZES === "write")
    writeFileSync(
      "packages/content/src/ship-part-sizes.json",
      `{\n${Object.entries(sizes)
        .map(([id, size]) => `  "${id}": ${JSON.stringify(size)}`)
        .join(",\n")}\n}\n`,
    );
  else
    for (const [id, size] of Object.entries(sizes))
      expect(drawnSizeM(id), id).toEqual(size);
  expect(Object.keys(sizes).length).toBeGreaterThan(40);
  expect(
    Object.keys(
      JSON.parse(
        readFileSync("packages/content/src/ship-part-sizes.json", "utf8"),
      ),
    ),
  ).toEqual(Object.keys(sizes));
  scene.dispose();
  engine.dispose();
  vi.unstubAllGlobals();
}, 60_000);
