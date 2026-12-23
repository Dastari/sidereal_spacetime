import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { Scene } from "@babylonjs/core/scene";
import { ARSENAL_CATALOGUES } from "@sidereal/content/crew-arsenal";
import {
  CREW_PACK_MOUNTS,
  CREW_PACK_SIDES_IN_USE,
} from "@sidereal/content/crew-pack-mounts";
import { ARSENAL_PARTS } from "@sidereal/content/crew-arsenal";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import "@babylonjs/loaders/glTF";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadFlightlinePart } from "./crew-flightline";
import { itemTriangles, measurePackMount, packOf } from "./crew-sling";

const bytes = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        "../../../../assets/runtime/" + url.slice("/assets/".length),
        import.meta.url,
      ),
    ),
  );
let engine: NullEngine, scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  vi.stubGlobal("fetch", async (url: string) => new Response(bytes(url)));
});
afterEach(() => {
  vi.unstubAllGlobals();
  scene.dispose();
  engine.dispose();
});

/** Packs of the usual width, 20 voxels or 0.56 m, with a little let through on each side. The
 * epic catalogue is on its way there and joins these when its packs are narrowed. */
const USUAL = 10.4;
const usual = new Set(
  ARSENAL_CATALOGUES.filter((c) => !c.revision.includes("epics")).flatMap((c) =>
    Object.keys(c.parts),
  ),
);

const packs = Object.entries(CREW_STUDY.parts)
  .filter(([, part]) => part.slot === "back")
  // A recoloured pack is the model of a released one, and is known by the name of that model.
  .filter(([id]) => !CREW_STUDY.parts[ARSENAL_PARTS[id]?.modelOf ?? ""])
  .map(([id]) => id);
const modelName = (id: string) => ARSENAL_PARTS[id]?.modelOf ?? id;

it("has a measured side for every pack, and no others", () => {
  expect(Object.keys(CREW_PACK_MOUNTS).sort()).toEqual(
    packs.map(modelName).sort(),
  );
});

it.each(packs)("keeps the side of %s as it is modelled", async (id) => {
  const file = Object.values(CREW_STUDY.parts[id].files)[0].file;
  const container =
    (await loadFlightlinePart(scene, file)) ??
    (await SceneLoader.LoadAssetContainerAsync(
      "",
      bytes(crewStudyUrl(file)),
      scene,
      undefined,
      ".glb",
    ));
  const at = itemTriangles(
    { getChildMeshes: () => container.meshes },
    Matrix.Identity(),
  );
  const mount = CREW_PACK_SIDES_IN_USE.includes(id)
    ? null
    : (measurePackMount(at) ?? null);
  // Known as a pack by the name of its mesh, or a weapon would hang through it.
  expect(container.meshes.map((m) => packOf(m.name))).toContain(modelName(id));
  if (process.env.MEASURE)
    console.log(`@@  "${modelName(id)}": ${JSON.stringify(mount)},`);
  expect(CREW_PACK_MOUNTS[modelName(id)]).toEqual(mount);
  if (usual.has(id)) {
    let out = 0;
    // Beside a hung weapon, from its muzzle to its butt.
    for (let i = 0; i < at.length; i += 3) {
      const up = at[i + 1] * 32;
      if (up > 13 && up < 44) out = Math.max(out, Math.abs(at[i]) * 32);
    }
    expect(out).toBeLessThan(USUAL);
  }
  container.dispose();
});

it("knows packs of other catalogues by their names", () => {
  expect(packOf("GEO-armor.back.keel.rare-all")).toBe("armor.back.keel.rare");
  expect(packOf("GEO-legend.slipway.back-all")).toBe("legend.slipway.back");
  expect(packOf("GEO-headwear.setback-all")).toBeUndefined();
  expect(packOf("GEO-crew-base-male")).toBeUndefined();
});
