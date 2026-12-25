import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import "@babylonjs/loaders/glTF";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { ARSENAL_WEARABLES } from "@sidereal/content/crew-arsenal";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { STARTER_CLOTHING } from "@sidereal/content/crew-study-equipment";
import type { CrewAppearance } from "./appearance";
import { createStudyCrewOutfit } from "./crew-study-outfit";
import { PATTERN_ATTRIBUTE } from "../surface-pattern";
import { createVoxelCrewVisual } from "./voxel-crew";

const RUNTIME = fileURLToPath(
  new URL("../../../../assets/runtime/", import.meta.url),
);
const bytes = (url: string) => {
  const data = readFileSync(
    RUNTIME + decodeURIComponent(url.slice("/assets/".length)),
  );
  return new Uint8Array(url.endsWith(".pack") ? gunzipSync(data) : data);
};
const sets = [...new Set(ARSENAL_WEARABLES.map((w) => w.set))];
const worn = (set: string) =>
  Object.fromEntries(
    ARSENAL_WEARABLES.filter((w) => w.set === set).map((w) => [
      w.slot,
      `wardrobe-${w.id}`,
    ]),
  );

const engine = new NullEngine();
const scene = new Scene(engine);
let crew: Awaited<ReturnType<typeof createVoxelCrewVisual>>;
let outfit: ReturnType<typeof createStudyCrewOutfit>;
/** Holds back one file until the promise settles. */
let slow: { url: string; until: Promise<void> } | undefined;
beforeAll(async () => {
  scene.activeCamera = new FreeCamera("view", new Vector3(0, 1, -5), scene);
  crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("wearer", scene),
    bytes(crewStudyUrl(CREW_STUDY.body.file)),
    {
      faceAtlas: false,
      studyAnimation: bytes(crewStudyUrl(CREW_STUDY.animation.file)),
    },
  );
  outfit = createStudyCrewOutfit(scene, crew, {
    face: false,
    load: async (url) => {
      if (slow && url === slow.url) await slow.until;
      return SceneLoader.LoadAssetContainerAsync(
        "",
        bytes(url),
        scene,
        undefined,
        ".glb",
      );
    },
  });
}, 30_000);
afterAll(() => {
  outfit.dispose();
  crew.dispose();
  scene.dispose();
  engine.dispose();
});
async function wear(
  equippedComponents: Record<string, string>,
  more: Partial<CrewAppearance> = {},
) {
  outfit.apply({
    bodyType: "male",
    hairStyle: "hair.long_wavy",
    equippedComponents,
    ...more,
  } as CrewAppearance);
  await vi.waitFor(() => expect(outfit.pending).toBe(0), {
    timeout: 20_000,
    interval: 5,
  });
}

it("draws every piece of every set on both body types", async () => {
  for (const [i, set] of sets.entries()) {
    const pieces = worn(set);
    await wear(pieces, { bodyType: i % 2 ? "female" : "male" });
    for (const [slot, id] of Object.entries(pieces))
      expect(`wardrobe-${outfit.armour[slot]?.replaceAll(".", "-")}`).toBe(id);
  }
}, 180_000);

it("shows the suit liner at the joints of armour worn without a uniform", async () => {
  await wear(worn("cordon.rare"));
  expect(outfit.armour["chest-cloth"]).toBe("uniform.liner.rare");
  expect(outfit.armour["legs-cloth"]).toBe("uniform.liner.rare");
  await wear({
    ...worn("cordon.rare"),
    uniform: "wardrobe-uniform-garrison-common",
  });
  expect(outfit.armour["chest-cloth"]).toBeUndefined();
  expect(outfit.armour.uniform).toBe("uniform.garrison.common");
}, 30_000);

it("colours the cloth under a set to match it, also straight after another set", async () => {
  const cloth = () =>
    crew.root
      .getChildMeshes()
      .filter((m) => m.isEnabled() && m.name.includes("uniform.marine"))
      .map((m) => (m.material as PBRMaterial).albedoColor.toHexString());
  await wear(worn("epic.kilnborn"));
  const kilnborn = cloth();
  expect(kilnborn.length).toBeGreaterThan(0);
  await wear(worn("legend.orrery"));
  expect(outfit.armour["chest-cloth"]).toBe("uniform.marine");
  expect(cloth()).not.toEqual(kilnborn);
  const orrery = cloth();
  await wear({ chest: "marine-chest", legs: "marine-legs" });
  expect(outfit.armour["chest-cloth"]).toBe("uniform.marine");
  expect(cloth()).not.toEqual(orrery);
}, 30_000);

it("shows the face behind the open visor of a visored helmet only", async () => {
  const head = () =>
    crew.root
      .getChildMeshes()
      .some((m) => m.isEnabled() && m.name.includes("GEO-crew-head"));
  for (const [set, open] of [
    ["cordon.common", true],
    ["sapper.superior", true],
    ["cordon.common", false],
  ] as const) {
    await wear({}, { visorOpen: open });
    await wear(worn(set), { visorOpen: open });
    expect(head(), `${set} ${open}`).toBe(open);
  }
  await wear(worn("picket.common"), { visorOpen: false });
  expect(head()).toBe(true);
}, 30_000);

it("shows the hair below an open hat put on straight after a visored helmet", async () => {
  const hair = () =>
    crew.root
      .getChildMeshes()
      .some((m) => m.isEnabled() && m.name.includes("hair.swept"));
  const look = { hairStyle: "swept" } as const;
  // The hair is there first, while the visored helmet is still worn.
  await wear(worn("epic.kilnborn"), look);
  let arrive = () => {};
  slow = {
    url: crewStudyUrl(
      CREW_STUDY.parts["epic.lamplighter.helmet"].files.all.file,
    ),
    until: new Promise((done) => (arrive = done)),
  };
  outfit.apply({
    bodyType: "male",
    ...look,
    equippedComponents: worn("epic.lamplighter"),
  } as CrewAppearance);
  await vi.waitFor(() => expect(outfit.pending).toBe(1), {
    timeout: 20_000,
    interval: 5,
  });
  expect(hair()).toBe(false);
  slow = undefined;
  arrive();
  await vi.waitFor(() => expect(outfit.pending).toBe(0));
  expect(hair()).toBe(true);
}, 30_000);

it("shows the armour's own cloth over basic clothing, which leaves the study armour as it was", async () => {
  const uniform = `wardrobe-${STARTER_CLOTHING.find((w) => w.slot === "uniform")!.id}`;
  await wear({ ...worn("cordon.common"), uniform });
  expect(outfit.armour["chest-cloth"]).toBe("uniform.liner.common");
  expect(outfit.armour["legs-cloth"]).toBe("uniform.liner.common");
  await wear({ chest: "wardrobe-t2-chest", uniform });
  expect(outfit.armour["chest-cloth"]).toBeUndefined();
}, 30_000);

it("keeps the colours of an issued uniform, whatever the wearer chose", async () => {
  const checked = () =>
    crew.root
      .getChildMeshes()
      .filter(
        (m) => m.isEnabled() && m.isVerticesDataPresent(PATTERN_ATTRIBUTE),
      )
      .map((m) => [...m.getVerticesData("color")!]);
  await wear(worn("security.riot"));
  const plain = checked();
  expect(plain.length).toBeGreaterThan(0);
  await wear(worn("security.riot"), { suit: "#ff0000", trim: "#00ff00" });
  expect(checked()).toEqual(plain);
  await wear(worn("sapper.uncommon"));
  expect(checked()).toEqual([]);
}, 30_000);
