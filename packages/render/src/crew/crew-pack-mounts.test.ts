import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { Scene } from "@babylonjs/core/scene";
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

const packs = Object.entries(CREW_STUDY.parts)
  .filter(([, part]) => part.slot === "back")
  // A recoloured pack is the model of a released one, and is known by the name of that model.
  .filter(([id]) => !CREW_STUDY.parts[ARSENAL_PARTS[id]?.modelOf ?? ""])
  .map(([id]) => id);
const modelName = (id: string) => ARSENAL_PARTS[id]?.modelOf ?? id;

/** The box of every pack, in voxels from the feet and the spine (wiki `Art/Art Bible/Standard Measurements`):
 * 20 wide or 0.56 m, with a little let through on each side, and 17 deep. Only an aerial on the left stands higher.
 * The epic and legendary packs have shapes of their own, approved one by one. */
const showy = (id: string) => /^(epic|legend)\./.test(id);
const BOX = { side: 10.4, low: 13, high: 44, deep: 17.05 };

it("keeps every pack within its box, and its side for a gun as it is modelled", async () => {
  expect(Object.keys(CREW_PACK_MOUNTS).sort()).toEqual(
    packs.map(modelName).sort(),
  );
  const faults: string[] = [];
  for (const id of packs) {
    const name = modelName(id);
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
    if (process.env.MEASURE)
      console.log(`@@  "${name}": ${JSON.stringify(mount)},`);
    if (JSON.stringify(CREW_PACK_MOUNTS[name]) !== JSON.stringify(mount))
      faults.push(`${id}: mount is ${JSON.stringify(mount)}`);
    // Known as a pack by the name of its mesh, or a weapon would hang through it.
    if (!container.meshes.some((m) => packOf(m.name) === name))
      faults.push(`${id}: its mesh has another name`);
    let side = 0,
      low = Infinity,
      high = 0,
      deep = 0;
    for (let i = 0; i < at.length; i += 3) {
      const [x, up, back] = [at[i] * 32, at[i + 1] * 32, at[i + 2] * 32];
      side = Math.max(side, Math.abs(x));
      low = Math.min(low, up);
      deep = Math.max(deep, Math.abs(back));
      if (x > -4) high = Math.max(high, up);
    }
    if (
      !showy(id) &&
      (side > BOX.side || low < BOX.low || high > BOX.high || deep > BOX.deep)
    )
      faults.push(
        `${id}: ${[side, low, high, deep].map((v) => v.toFixed(1))} (side, low, high, deep)`,
      );
    container.dispose();
  }
  expect(faults).toEqual([]);
}, 60_000);

it("knows packs of other catalogues by their names", () => {
  expect(packOf("GEO-armor.back.keel.rare-all")).toBe("armor.back.keel.rare");
  expect(packOf("GEO-legend.slipway.back-all")).toBe("legend.slipway.back");
  expect(packOf("GEO-headwear.setback-all")).toBeUndefined();
  expect(packOf("GEO-crew-base-male")).toBeUndefined();
});
