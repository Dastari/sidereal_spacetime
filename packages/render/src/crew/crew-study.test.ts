import { ARSENAL_PARTS } from "@sidereal/content/crew-arsenal";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync, inflateSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import {
  CREW_STUDY,
  CREW_STUDY_SCALE,
  crewStudyEquipment,
  crewStudyHair,
  crewStudyPartFile,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import { createVoxelCrewVisual } from "./voxel-crew";
import { lateFiles } from "../late-files";
import { flightlineUrl } from "./crew-flightline";
import { createStudyCrewOutfit } from "./crew-study-outfit";
import { studyCrewPalette } from "./crew-study-materials";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { createVoxelItemVisual } from "../equipment/voxel-items";
import { FACTION_UNIQUES } from "@sidereal/content/faction-uniques";
import { LEGENDARY_GUNS } from "@sidereal/content/legendary-guns";
import {
  createVoxelHeldItem,
  studyHolsterTransform,
  studyItemLod,
} from "./voxel-held-item";
import { STUDY_EQUIPMENT_KITS } from "@sidereal/content/crew-study-equipment";
import {
  characterEquipmentFromInventory,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import { wornColours, type CrewAppearance } from "./appearance";
import { WALK_SPEED_MPS } from "@sidereal/sim";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { createGlowOccluders, setGlowOccludingActors } from "../glow-occluders";
import { createConstructionLighting } from "../construction-instance";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import {
  composeCrewFace,
  decodeCrewFacePng,
  type CrewFaceAtlas,
} from "./crew-study-face";

const base = new URL(
  `../../../../assets/runtime/crew/${CREW_STUDY.revision}/`,
  import.meta.url,
);
const bytes = (file: string) =>
  new Uint8Array(readFileSync(new URL(file.replace(/#/g, "%23"), base)));
const urlBytes = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        `../../../../assets/runtime/crew/${url.split("/assets/crew/")[1]}`,
        import.meta.url,
      ),
    ),
  );
const load = async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("review", new Vector3(0, 1, -4), scene);
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("ship", scene),
    bytes("crew-body.glb"),
    { faceAtlas: false, studyAnimation: bytes("anim/crew-anims.glb") },
  );
  return { engine, scene, crew };
};
const settle = async (outfit: { readonly pending: number }) => {
  for (let i = 0; i < 200 && outfit.pending; i++)
    await new Promise((resolve) => setTimeout(resolve, 2));
  expect(outfit.pending).toBe(0);
};

describe("immutable provisional crew study", () => {
  it("rated suit pieces preserve the owned coat until successful load and restore it on removal or failure", async () => {
    const { scene, engine, crew } = await load();
    let release: (() => void) | undefined;
    let reject = false;
    let garment:
      import("@babylonjs/core/assetContainer").AssetContainer | undefined;
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: async (url) => {
        if (url.includes("uniform.pilot")) {
          if (reject) throw new Error("Test pressure layer unavailable");
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        const container = await SceneLoader.LoadAssetContainerAsync(
          "",
          urlBytes(url),
          scene,
          undefined,
          ".glb",
        );
        if (url.includes("uniform.captain")) garment = container;
        return container;
      },
    });
    const base = {
      hairStyle: "none" as const,
      equippedComponents: { uniform: "wardrobe-study-clothing-captain" },
    };
    outfit.apply(base);
    await settle(outfit);
    const indices = () =>
      garment!.meshes.reduce(
        (sum, mesh) => sum + (mesh.isEnabled() ? mesh.getTotalIndices() : 0),
        0,
      );
    const original = indices();
    outfit.apply({
      ...base,
      equippedComponents: {
        ...base.equippedComponents,
        chest: "wardrobe-study-eva-pilot-chest",
      },
    });
    expect(indices()).toBe(original);
    expect(outfit.armour.uniform).toBe("uniform.captain");
    release!();
    await settle(outfit);
    expect(outfit.armour.chest).toBe("uniform.pilot");
    expect(indices()).toBeGreaterThan(0);
    expect(indices()).toBeLessThan(original);
    outfit.apply(base);
    await settle(outfit);
    expect(indices()).toBe(original);
    reject = true;
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    outfit.apply({
      ...base,
      equippedComponents: {
        ...base.equippedComponents,
        chest: "wardrobe-study-eva-pilot-chest",
      },
    });
    await settle(outfit);
    expect(indices()).toBe(original);
    expect(outfit.armour.chest).toBeUndefined();
    warning.mockRestore();
    outfit.dispose();
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("loads all five modular pressure families on both bodies without replacing their clothing identity", async () => {
    const { scene, engine, crew } = await load();
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: (url) =>
        SceneLoader.LoadAssetContainerAsync(
          "",
          urlBytes(url),
          scene,
          undefined,
          ".glb",
        ),
    });
    for (const bodyType of ["male", "female"] as const)
      for (const family of ["medic", "pilot", "marine", "salvage", "recon"]) {
        const equippedComponents = Object.fromEntries(
          STUDY_EQUIPMENT_KITS[`study-eva-${family}`].map((id) => [
            inventoryDefinition(id)!.equipSlot,
            id,
          ]),
        );
        equippedComponents.uniform = "wardrobe-study-clothing-captain";
        outfit.apply({
          bodyType,
          hairStyle: "groom.twin_puffs",
          equippedComponents,
        });
        await settle(outfit);
        expect(outfit.armour.uniform).toBe("uniform.captain");
        expect(Object.keys(outfit.armour)).toHaveLength(7);
        expect(outfit.armour.hair).toBeUndefined();
      }
    outfit.dispose();
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("keeps the data pad mounted at its edge through LOD and palette changes", async () => {
    const { scene, engine, crew } = await load();
    let distance = 3;
    const held = createVoxelHeldItem(scene, crew, {
      distance: () => distance,
      loadVisual: (s, parent, id, options) =>
        createVoxelItemVisual(s, parent, id, {
          ...options,
          source: urlBytes(
            crewStudyUrl(
              CREW_STUDY.items["item.data_pad"].files[options!.lod!].file,
            ),
          ),
        }),
    });
    held.set("data-pad");
    await vi.waitFor(() => expect(held.phase).toBe("held"));
    const check = (emit: string) => {
      const root = held.visual!.root;
      expect(root.parent).toBe(crew.joints.get("prop.R"));
      expect(root.position.length()).toBeCloseTo(1 / 32);
      const q = root.rotationQuaternion!;
      // The display (+Z) faces up and the far edge (-X) clears the hip.
      expect(new Vector3(0, 0, 1).applyRotationQuaternion(q).y).toBeGreaterThan(
        0.85,
      );
      expect(new Vector3(-1, 0, 0).applyRotationQuaternion(q).z).toBeLessThan(
        -0.65,
      );
      const screen = root
        .getChildMeshes()
        .find((m) => m.material?.name === "slot:emit_a@orion")!
        .material as PBRMaterial;
      expect(
        screen.emissiveColor.equalsWithEpsilon(
          Color3.FromHexString(emit).toLinearSpace(),
        ),
      ).toBe(true);
    };
    // The screen says what the pad shows, so an outfit's light colour does not change it.
    check("#35c4ff");
    crew.customize({ light: "#68eff3" });
    held.step();
    check("#35c4ff");
    distance = 25;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    await vi.waitFor(() => expect(held.lod).toBe("lod1"));
    check("#35c4ff");
    held.dispose();
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("uses every source holster frame and swaps a stowed owned item between pinned LODs without changing its pose", async () => {
    const { scene, engine, crew } = await load();
    for (const name of ["back", "belt", "hip.R", "hip.L"]) {
      const transform = studyHolsterTransform(crew, name);
      expect(transform?.parent.name).toBe(name === "back" ? "chest" : "pelvis");
      expect(transform?.position.length()).toBeGreaterThan(0);
      expect(transform?.rotation.length()).toBeCloseTo(1);
    }
    let distance = 4;
    const loads: string[] = [];
    const held = createVoxelHeldItem(scene, crew, {
      resting: () => true,
      distance: () => distance,
      loadVisual: (s, parent, id, options) => {
        loads.push(options!.lod!);
        const item = CREW_STUDY.items[`item.${id.replace(/-/g, "_")}`];
        return createVoxelItemVisual(s, parent, id, {
          ...options,
          source: urlBytes(crewStudyUrl(item.files[options!.lod!].file)),
        });
      },
    });
    held.set("rifle");
    await vi.waitFor(() => expect(held.phase).toBe("stowed"));
    const parent = held.visual!.root.parent;
    const position = held.visual!.root.position.clone();
    distance = 25;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    await vi.waitFor(() => expect(held.lod).toBe("lod1"));
    expect(held.visual!.root.parent).toBe(parent);
    expect(held.visual!.root.position.equalsWithEpsilon(position)).toBe(true);
    distance = 20;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(loads).toEqual(["lod0", "lod1"]);
    distance = 17;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    await vi.waitFor(() => expect(held.lod).toBe("lod0"));
    expect(held.itemId).toBe("rifle");
    expect(studyItemLod(20, "lod1")).toBe("lod1");
    held.set(null);
    expect(held.visual).toBeUndefined();
    held.dispose();
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("hangs every legendary gun of the hip clear of the floor", async () => {
    const { scene, engine, crew } = await load();
    const held = createVoxelHeldItem(scene, crew, {
      resting: () => true,
      loadVisual: (s, parent, id, options) =>
        createVoxelItemVisual(s, parent, id, {
          ...options,
          source: urlBytes(
            crewStudyUrl(
              CREW_STUDY.items[`item.${id.replace(/-/g, "_")}`].files.lod0.file,
            ),
          ),
        }),
    });
    const hip = [...LEGENDARY_GUNS, ...FACTION_UNIQUES].filter(
      (g) =>
        CREW_STUDY.items[`item.${g.id.replace(/-/g, "_")}`].holster === "hip.R",
    );
    expect(hip.length).toBeGreaterThan(3);
    for (const g of hip) {
      held.set(g.id);
      await vi.waitFor(() => expect(held.itemId).toBe(g.id));
      await vi.waitFor(() => expect(held.phase, g.id).toBe("stowed"));
      const { min, max } = held.visual!.root.getHierarchyBoundingVectors(true);
      expect(min.y, g.id).toBeGreaterThan(0.01);
      // Nor does it stand out in front like a lance.
      expect(max.y, g.id).toBeLessThan(1.3);
    }
    held.dispose();
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it.each(["engineer-helmet", "captain-helmet"] as const)(
    "recolours saved controls with %s without loading parts or allocating more materials",
    async (helmet) => {
      const { scene, engine, crew } = await load();
      let loads = 0;
      const outfit = createStudyCrewOutfit(scene, crew, {
        face: false,
        load: (url) => {
          loads++;
          return SceneLoader.LoadAssetContainerAsync(
            "",
            urlBytes(url),
            scene,
            undefined,
            ".glb",
          );
        },
      });
      let appearance = {
        bodyType: "female" as const,
        hairStyle: "scientist" as const,
        equippedComponents: {
          uniform: "wardrobe-uniform-command",
          helmet,
          visor: "engineer-visor",
        },
        suit: "#253450",
        accent: "#506070",
        trim: "#c0d0e0",
        insignia: "#f0c020",
        visor: "#102030",
        light: "#30e0f0",
        skin: "#d09f80",
        hair: "#403020",
        eyes: "#2080d0",
      };
      crew.customize(appearance);
      outfit.apply(appearance);
      await settle(outfit);
      const initialLoads = loads,
        materials = scene.materials.length;
      const slots = {
        suit: ["suit_primary"],
        accent: ["dark"],
        trim: ["suit_secondary", "metal"],
        insignia: ["accent"],
        visor: ["glass", "visor"],
        light: ["emit", "emit_b"],
        skin: ["skin"],
        hair: ["hair"],
        eyes: ["eye"],
      };
      for (const key of Object.keys(slots) as (keyof typeof slots)[]) {
        appearance = { ...appearance, [key]: "#fa2080" };
        crew.customize(appearance);
        outfit.apply(appearance);
        await settle(outfit);
        expect(loads).toBe(initialLoads);
        expect(scene.materials.length).toBe(materials);
        const palette = studyCrewPalette(appearance),
          want = Color3.FromHexString("#fa2080").toLinearSpace();
        for (const slot of slots[key]) expect(palette[slot]).toBe("#fa2080");
        const matching = crew.root
          .getChildMeshes()
          .map((m) => m.material)
          .filter(
            (m): m is PBRMaterial =>
              m instanceof PBRMaterial &&
              slots[key].some((slot) => m.name === `crew.${slot}`),
          );
        // Eye pixels live in the composed face atlas, tested by browser/face composer review.
        const hidden = helmet === "engineer-helmet" ? "hair" : "visor";
        if (key === hidden) expect(matching, key).toHaveLength(0);
        else if (key !== "eyes")
          expect(matching.length, key).toBeGreaterThan(0);
        for (const material of matching)
          expect(material.albedoColor.equalsWithEpsilon(want, 1e-5), key).toBe(
            true,
          );
      }
      outfit.dispose();
      scene.dispose();
      engine.dispose();
    },
  );
  it("uses groom role defaults without replacing saved personal hair and reuses standing files in every state", () => {
    expect(crewStudyHair("scientist", false)).toBe("groom.fluffy_curls");
    expect(crewStudyHair("scientist", true)).toBe("groom.twin_puffs");
    expect(crewStudyHair("cropped", true, "marine")).toBe("groom.twin_tails");
    expect(crewStudyHair("bob", true)).toBe("hair.short_bob");
    expect(crewStudyHair("none", true, "marine")).toBeUndefined();
    for (const id of Object.keys(CREW_STUDY.parts).filter((id) =>
      id.startsWith("groom."),
    ))
      for (const female of [false, true])
        for (const mode of ["full", "cap", "fringe"]) {
          const stand = crewStudyPartFile(id, female, mode)!;
          expect(crewStudyPartFile(id, female, mode, "seated")).toEqual(stand);
          expect(crewStudyPartFile(id, female, mode, "lying")).toEqual(stand);
          const glb = Buffer.from(bytes(stand.file));
          const json = JSON.parse(
            glb.subarray(20, 20 + glb.readUInt32LE(12)).toString(),
          );
          if (mode === "full")
            expect(
              json.meshes.some(
                (mesh: {
                  primitives: { attributes: Record<string, number> }[];
                }) =>
                  mesh.primitives.some(
                    (primitive) => "_GROOM_CLUMP" in primitive.attributes,
                  ),
              ),
            ).toBe(true);
        }
  });

  it("preserves the scientist's blended blue lenses and opaque rounded frame in glow and shadow passes", async () => {
    const { scene, engine, crew } = await load();
    const glow = new GlowLayer("review", scene, { excludeByDefault: true });
    const occlusion = createGlowOccluders(glow);
    occlusion.set(crew.root.getChildMeshes());
    const lighting = createConstructionLighting(scene, []);
    for (const female of [false, true]) {
      const id = crewStudyEquipment(
        "visor",
        "engineer-visor",
        female,
        "scientist",
      )!.id;
      expect(id).toBe(female ? "visor.glasses" : "visor.glasses_blue");
      const file = crewStudyPartFile(id, female)!;
      const container = await SceneLoader.LoadAssetContainerAsync(
        "",
        bytes(file.file),
        scene,
        undefined,
        ".glb",
      );
      const detach = crew.attachPart(container);
      const lenses = container.meshes.filter((mesh) =>
        mesh.material?.name.startsWith("crew.glass"),
      );
      // The female rounded export contains only an opaque frame, no lens geometry.
      expect(lenses.length).toBe(female ? 0 : 1);
      if (female)
        expect(container.materials.every((m) => m.alpha === 1)).toBe(true);
      setGlowOccludingActors(scene, lenses);
      lighting.addActor(lenses);
      for (const lens of lenses) {
        expect(lens.material!.alpha).toBeCloseTo(0.35);
        expect(lens.material!.needAlphaBlending()).toBe(true);
        expect(glow.hasMesh(lens)).toBe(false);
      }
      // Babylon's shadow render skips its transparent queue with this default.
      const shadow = lighting.primaryLight.getShadowGenerator()!;
      expect(shadow).toBeInstanceOf(ShadowGenerator);
      expect((shadow as ShadowGenerator).transparencyShadow).toBe(false);
      detach();
    }
    occlusion.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("attaches groom defaults to both scientist bodies and the female marine while a saved hairstyle wins", async () => {
    const { scene, engine, crew } = await load();
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: (url) =>
        SceneLoader.LoadAssetContainerAsync(
          "",
          urlBytes(url),
          scene,
          undefined,
          ".glb",
        ),
    });
    for (const bodyType of ["male", "female"] as const) {
      const appearance = {
        bodyType,
        equippedComponents: {
          chest: "scientist-chest",
          visor: "engineer-visor",
        },
      };
      crew.customize(appearance);
      outfit.apply(appearance);
      await settle(outfit);
      expect(
        crew.root
          .getChildMeshes()
          .some((m) =>
            m.name.includes(
              bodyType === "female" ? "groom.twin_puffs" : "groom.fluffy_curls",
            ),
          ),
      ).toBe(true);
    }
    const marine = {
      bodyType: "female" as const,
      equippedComponents: { chest: "marine-chest" },
    };
    crew.customize(marine);
    outfit.apply(marine);
    await settle(outfit);
    expect(
      crew.root
        .getChildMeshes()
        .some((m) => m.name.includes("groom.twin_tails")),
    ).toBe(true);
    outfit.apply({ ...marine, hairStyle: "bob" });
    await settle(outfit);
    expect(
      crew.root
        .getChildMeshes()
        .some((m) => m.name.includes("groom.twin_tails")),
    ).toBe(false);
    expect(
      crew.root.getChildMeshes().some((m) => m.name.includes("hair.short_bob")),
    ).toBe(true);
    outfit.dispose();
    scene.dispose();
    engine.dispose();
  });
  it("pins every selected export, including hair filename fragments, without mixed source revisions", () => {
    const snapshot = JSON.parse(
      readFileSync(new URL("source-snapshot.json", base), "utf8"),
    );
    expect(snapshot.sourceCommit).toBe(CREW_STUDY.sourceCommit);
    expect(snapshot.runtimeCrewScale).toBe(0.9);
    // 124 pinned study parts and the added EVA jetpack.
    expect(
      Object.keys(CREW_STUDY.parts).filter(
        (id) => !Object.hasOwn(ARSENAL_PARTS, id),
      ),
    ).toHaveLength(126);
    expect(CREW_STUDY.parts["groom.fluffy_curls"]).toBeDefined();
    expect(CREW_STUDY.parts["groom.twin_puffs"]).toBeDefined();
    expect(CREW_STUDY.parts["groom.twin_tails"]).toBeDefined();
    expect(CREW_STUDY.parts["groom.high_ponytail"]).toBeDefined();
    for (const [file, record] of Object.entries(snapshot.files) as [
      string,
      { sha256: string; bytes: number },
    ][]) {
      const data = bytes(file);
      expect(data.length, file).toBe(record.bytes);
      expect(createHash("sha256").update(data).digest("hex"), file).toBe(
        record.sha256,
      );
    }
    expect(
      crewStudyUrl(crewStudyPartFile("hair.long_wavy", true)!.file),
    ).toContain("%23full.glb");
    expect(crewStudyEquipment("boots", "wardrobe-t2-chest")).toBeUndefined();
    expect(crewStudyEquipment("chest", "unknown")).toBeUndefined();
  });

  it("retargets source clips lazily onto 32 joints and scales body/socket/stride once for both bodies", async () => {
    const { scene, engine, crew } = await load();
    expect(crew.skeleton?.bones).toHaveLength(32);
    expect(crew.model.scaling.asArray()).toEqual([0.9, 0.9, 0.9]);
    expect(crew.hasClip("ZeroG_Flight")).toBe(true);
    expect(crew.hasClip("rifle.aim")).toBe(true);
    expect(
      scene.animationGroups.filter((group) => group.name === "pilot_rest_idle"),
    ).toHaveLength(0);
    crew.prepareClip("pilot_rest_idle");
    expect(
      scene.animationGroups.filter((group) => group.name === "pilot_rest_idle"),
    ).toHaveLength(1);
    crew.prepareClip("pilot_rest_idle");
    expect(
      scene.animationGroups.filter((group) => group.name === "pilot_rest_idle"),
    ).toHaveLength(1);
    for (const bodyType of ["male", "female"] as const) {
      crew.customize({
        bodyType,
        equippedComponents: {},
        hairStyle: "none",
        weapon: "none",
      });
      expect(
        crew.root
          .getChildMeshes()
          .filter((m) => m.isEnabled() && /GEO-crew-head_low/.test(m.name)),
      ).toHaveLength(0);
      expect(
        crew.root
          .getChildMeshes()
          .filter((m) => m.isEnabled() && /GEO-crew-head-/.test(m.name))
          .every((m) => m.name.includes(bodyType)),
      ).toBe(true);
      crew.update({ moving: true, seated: false });
      const walking = scene.animationGroups.find(
        (g) => g.name === "walk" && g.isPlaying,
      )!;
      expect(walking.speedRatio).toBeCloseTo(
        WALK_SPEED_MPS / 1.791 / CREW_STUDY_SCALE,
        3,
      );
    }
    const socket = crew.socketNodes["socket.head"]
      .computeWorldMatrix(true)
      .getTranslation();
    expect(socket.y).toBeLessThan(1.8);
    expect(crew.joints.get("prop.R")).toBeDefined();
    scene.dispose();
    engine.dispose();
  });

  it("uses source coverage only after actual parts load, and keeps the full head under voluminous hair", async () => {
    const { scene, engine, crew } = await load();
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: (url) => {
        return SceneLoader.LoadAssetContainerAsync(
          "",
          urlBytes(url),
          scene,
          undefined,
          ".glb",
        );
      },
    });
    crew.customize({
      bodyType: "female",
      equippedComponents: {},
      hairStyle: "scientist",
    });
    outfit.apply({
      bodyType: "female",
      equippedComponents: {},
      hairStyle: "scientist",
    });
    await settle(outfit);
    expect(
      crew.root
        .getChildMeshes()
        .some((m) => m.isEnabled() && /GEO-crew-head_low-female/.test(m.name)),
    ).toBe(false);
    expect(
      crew.root
        .getChildMeshes()
        .some((m) => m.isEnabled() && /GEO-crew-head-female/.test(m.name)),
    ).toBe(true);
    outfit.apply({
      bodyType: "female",
      hairStyle: "scientist",
      equippedComponents: {
        helmet: "wardrobe-suit-helmet",
        uniform: "wardrobe-uniform-medical",
        gloves: "wardrobe-t2-gloves",
      },
    });
    await settle(outfit);
    expect(outfit.armour.helmet).toBe("headwear.eva_helmet");
    expect(
      crew.root
        .getChildMeshes()
        .filter(
          (m) =>
            m.isEnabled() &&
            /GEO-crew-(head|head_low|hands)-female/.test(m.name),
        ),
    ).toHaveLength(0);
    outfit.apply({
      bodyType: "female",
      hairStyle: "none",
      equippedComponents: {},
    });
    await settle(outfit);
    expect(
      crew.root
        .getChildMeshes()
        .some((m) => m.isEnabled() && /GEO-crew-base-female/.test(m.name)),
    ).toBe(true);
    expect(
      crew.root
        .getChildMeshes()
        .some((m) => m.isEnabled() && /GEO-crew-head-female/.test(m.name)),
    ).toBe(true);
    outfit.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("assembles both T3 fits from existing equipment with authored regional underlayers", async () => {
    const { scene, engine, crew } = await load();
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: (url) => {
        return SceneLoader.LoadAssetContainerAsync(
          "",
          urlBytes(url),
          scene,
          undefined,
          ".glb",
        );
      },
    });
    for (const bodyType of ["male", "female"] as const) {
      const equippedComponents = {
        chest: "crew-marine-chest",
        helmet: "crew-marine-helmet",
        legs: "crew-marine-legs",
        back: "crew-marine-back",
      };
      crew.customize({ bodyType, hairStyle: "none", equippedComponents });
      outfit.apply({ bodyType, hairStyle: "none", equippedComponents });
      await settle(outfit);
      expect(outfit.armour.chest).toBe("armor.chest.t3");
      expect(outfit.armour.helmet).toBe("armor.helmet.t3");
      expect(outfit.armour.back).toBe("armor.back.t3");
      expect(
        crew.root
          .getChildMeshes()
          .some((mesh) => mesh.isEnabled() && /GEO-crew-head/.test(mesh.name)),
      ).toBe(false);
      expect(
        crew.root
          .getChildMeshes()
          .some(
            (mesh) =>
              mesh.isEnabled() &&
              mesh.name.includes(
                `GEO-uniform.marine-${bodyType === "female" ? "narrow" : "wide"}`,
              ),
          ),
      ).toBe(true);
    }
    outfit.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("draws the starter clothing as the plain clothes in the wearer's scheme, with role clothing over it", async () => {
    const { scene, engine, crew } = await load();
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: (url) =>
        SceneLoader.LoadAssetContainerAsync(
          "",
          urlBytes(url),
          scene,
          undefined,
          ".glb",
        ),
    });
    const wear = (...ids: string[]) =>
      ids.map((definitionId) => ({
        definitionId,
        equipmentSlot: inventoryDefinition(definitionId).equipSlot!,
      }));
    const drawn = async (look: CrewAppearance, items: typeof starter) => {
      outfit.apply({
        hairStyle: "none",
        ...look,
        ...wornColours(look, items),
        civilianBase: true,
        equippedComponents: characterEquipmentFromInventory(items),
      });
      await settle(outfit);
      // Every visible garment: mesh, triangles drawn and vertex or slot colours.
      return crew.root
        .getChildMeshes()
        .filter(
          (m) => m.isEnabled() && /GEO-(uniform|boots|armor)/.test(m.name),
        )
        .map((m) => ({
          name: m.name,
          triangles: m.getTotalIndices() / 3,
          tint: [...(m.getVerticesData("color") ?? [])].slice(0, 4096).join(),
          material:
            m.material instanceof PBRMaterial
              ? m.material.albedoColor.toHexString()
              : "",
        }))
        .sort((a, b) => (a.name < b.name ? -1 : 1));
    };
    const starter = wear(
      "wardrobe-basic-jumpsuit",
      "wardrobe-basic-deck-boots",
    );
    for (const bodyType of ["male", "female"] as const) {
      const looks: CrewAppearance[] = [
        { bodyType },
        { bodyType, outfit: "medic" },
        { bodyType, outfit: "medic", suit: "#345678", accent: "#ff00aa" },
      ];
      const seen = new Set<string>();
      for (const look of looks) {
        const worn = await drawn(look, starter);
        expect(outfit.armour).toMatchObject({
          uniform: "uniform.civilian",
          boots: "boots.dress",
        });
        expect(worn.length).toBeGreaterThanOrEqual(2);
        seen.add(JSON.stringify(worn));
        // Taking either piece off leaves the character dressed exactly as before.
        for (const rest of [[], starter.slice(0, 1), starter.slice(1)])
          expect(await drawn(look, rest)).toEqual(worn);
      }
      expect(seen.size).toBe(looks.length);

      // Role clothing replaces the parts it covers instead of vanishing under the
      // jumpsuit. The jumpsuit keeps its scheme beside it.
      const look = looks[1];
      const plain = await drawn(look, starter);
      const chest = await drawn(look, [
        ...starter,
        ...wear("crew-security-chest"),
      ]);
      expect(outfit.armour).toMatchObject({
        uniform: "uniform.civilian",
        chest: "uniform.security",
      });
      const suit = (list: typeof plain) =>
        list.filter((m) => m.name.includes("uniform.civilian"));
      const count = (list: typeof plain) =>
        list.reduce((sum, m) => sum + m.triangles, 0);
      expect(count(suit(chest))).toBeGreaterThan(0);
      expect(count(suit(chest))).toBeLessThan(count(suit(plain)));
      // Fully covered pieces drop out. The rest keep the same paint.
      for (const part of suit(chest))
        expect(suit(plain)).toContainEqual({
          ...part,
          triangles: expect.any(Number),
        });
      // A department uniform still replaces the jumpsuit and hides role clothing.
      await drawn(
        look,
        wear("wardrobe-uniform-medical", "crew-security-chest"),
      );
      expect(outfit.armour).toMatchObject({ uniform: "uniform.medic" });
      expect(outfit.armour.chest).toBeUndefined();
    }
    outfit.dispose();
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("includes sealed gloves in the EVA body item's presentation for both fits, without granting them to pilot clothing", async () => {
    const { scene, engine, crew } = await load();
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: (url) =>
        SceneLoader.LoadAssetContainerAsync(
          "",
          urlBytes(url),
          scene,
          undefined,
          ".glb",
        ),
    });
    for (const bodyType of ["male", "female"] as const) {
      const look = {
        bodyType,
        hairStyle: "none" as const,
        equippedComponents: {
          uniform: "wardrobe-suit-body",
          helmet: "wardrobe-suit-helmet",
          back: "wardrobe-suit-pack",
          boots: "wardrobe-suit-boots",
        },
      };
      // Hidden while staged on join, or until a remote character's deck becomes visible.
      crew.root.setEnabled(false);
      crew.customize(look);
      outfit.apply(look);
      await settle(outfit);
      crew.root.setEnabled(true);
      for (const id of ["uniform.pilot", "back.eva_jetpack"]) {
        const part = crew.root
          .getChildMeshes()
          .filter((m) => m.name.includes("GEO-" + id));
        expect(
          part.some((m) => m.isEnabled() && m.getTotalIndices() > 0),
          id + " " + bodyType,
        ).toBe(true);
      }
      expect(outfit.armour.uniform).toBe("uniform.pilot");
      expect(outfit.armour.gloves).toBe("gloves.flight");
      expect(
        crew.root
          .getChildMeshes()
          .some(
            (mesh) =>
              mesh.isEnabled() &&
              mesh.name.includes(
                `GEO-gloves.flight-${bodyType === "female" ? "narrow" : "wide"}`,
              ),
          ),
      ).toBe(true);
      expect(
        crew.root
          .getChildMeshes()
          .some(
            (mesh) =>
              mesh.isEnabled() && mesh.name === `GEO-crew-hands-${bodyType}`,
          ),
      ).toBe(false);
      outfit.apply({
        bodyType,
        hairStyle: "none",
        equippedComponents: {
          chest: "crew-pilot-chest",
          legs: "crew-pilot-legs",
        },
      });
      await settle(outfit);
      expect(outfit.armour.gloves).toBeUndefined();
      expect(
        crew.root
          .getChildMeshes()
          .some(
            (mesh) =>
              mesh.isEnabled() && mesh.name === `GEO-crew-hands-${bodyType}`,
          ),
      ).toBe(true);
    }
    outfit.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("binds the face to the visible head when a roster switch omits default fields", async () => {
    const { scene, engine, crew } = await load();
    vi.stubGlobal("fetch", async (url: string) => new Response(urlBytes(url)));
    const outfit = createStudyCrewOutfit(scene, crew);
    try {
      const base = { hairStyle: "none", equippedComponents: {} } as const;
      const female = { ...base, bodyType: "female", skin: "#9c6948" } as const;
      for (const next of [female, base, female]) {
        crew.customize(next);
        outfit.apply(next);
        await settle(outfit);
        const visible = crew.root
          .getChildMeshes()
          .filter(
            (mesh) =>
              mesh.isEnabled() && mesh.material?.name.startsWith("crew.face"),
          );
        expect(visible).toHaveLength(1);
        expect(visible[0]!.name).toContain(
          next === base ? "head-male" : "head-female",
        );
        expect((visible[0]!.material as PBRMaterial).albedoTexture?.name).toBe(
          "crew-face",
        );
        expect(crew.appearance).toEqual(next);
      }
    } finally {
      vi.unstubAllGlobals();
      outfit.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it("repaints the latest facial choices, reusing one atlas and retaining action reactions", async () => {
    const { scene, engine, crew } = await load();
    const fetchFace = vi.fn(async (url: string) => new Response(urlBytes(url)));
    vi.stubGlobal("fetch", fetchFace);
    const onChange = vi.fn();
    const compose = vi.spyOn(crew.face, "setComposer");
    const outfit = createStudyCrewOutfit(scene, crew, { onChange });
    try {
      const look = {
        hairStyle: "none",
        bodyType: "female",
        equippedComponents: {},
      } as const;
      outfit.apply(look);
      outfit.apply({ ...look, expression: "happy", faceDetail: "scar" });
      onChange.mockClear();
      await settle(outfit);
      expect(onChange).toHaveBeenCalled();
      expect(fetchFace).toHaveBeenCalledTimes(2);
      expect(compose).toHaveBeenCalledOnce();
      const draw = compose.mock.calls[0][1];
      const reaction = draw({ expression: "hurt" });
      const resting = draw({ expression: "neutral" });
      expect(resting).toEqual(draw({ expression: "happy" }));
      expect(resting).not.toEqual(reaction);
      outfit.apply({ ...look, expression: "grin", faceDetail: "scar" });
      await settle(outfit);
      const grin = compose.mock.calls[1][1];
      expect(grin({ expression: "neutral" })).not.toEqual(resting);
      expect(grin({ expression: "hurt" })).toEqual(reaction);
      outfit.apply({ ...look, expression: "happy" });
      await settle(outfit);
      expect(compose.mock.calls[2][1]({ expression: "neutral" })).not.toEqual(
        resting,
      );
      expect(fetchFace).toHaveBeenCalledTimes(2);
      const attachedFace = (body: string) =>
        crew.root
          .getChildMeshes()
          .find(
            (mesh) =>
              mesh.name.startsWith("GEO-crew-head-" + body) &&
              mesh.material?.name.startsWith("crew.face"),
          )!.material;
      expect(compose.mock.calls[2][0]).toBe(attachedFace("female"));
      outfit.apply({
        ...look,
        bodyType: "male",
        faceVariant: "f_classic",
        expression: "happy",
      });
      await settle(outfit);
      expect(fetchFace).toHaveBeenCalledTimes(2);
      expect(compose.mock.calls[3][0]).toBe(attachedFace("male"));
      expect(compose.mock.calls[3][0]).not.toBe(compose.mock.calls[2][0]);
    } finally {
      vi.unstubAllGlobals();
      compose.mockRestore();
      outfit.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it("decodes straight-alpha source faces and preserves age/marks layer differences", async () => {
    const atlas = JSON.parse(
      readFileSync(new URL("face/face-f_classic.json", base), "utf8"),
    ) as CrewFaceAtlas;
    const image = await decodeCrewFacePng(
      bytes("face/face-f_classic.png"),
      (data) => inflateSync(data),
    );
    expect(image.height).toBe(atlas.layers.length * 16);
    const neutral = composeCrewFace(atlas, image, { expression: "neutral" });
    expect(
      composeCrewFace(atlas, image, { expression: "neutral", age: "older" }),
    ).not.toEqual(neutral);
    expect(composeCrewFace(atlas, image, { expression: "happy" })).not.toEqual(
      neutral,
    );
    expect(
      composeCrewFace(atlas, image, {
        expression: "neutral",
        blinkEyes: "closed",
      }),
    ).not.toEqual(neutral);
  });

  it("attaches a real asymmetric weapon to prop.R without reflecting it a second time", async () => {
    const { scene, engine, crew } = await load();
    const prop = crew.joints.get("prop.R")!;
    const item = await createVoxelItemVisual(scene, prop, "rifle", {
      source: bytes("items/rifle.glb"),
    });
    const itemMesh = item.root
      .getChildMeshes()
      .find((mesh) => mesh.getTotalVertices())!;
    expect(Math.sign(itemMesh.computeWorldMatrix(true).determinant())).toBe(
      Math.sign(prop.computeWorldMatrix(true).determinant()),
    );
    const muzzle = item.getMuzzleWorld()!;
    expect(
      Vector3.Distance(muzzle.position, prop.getAbsolutePosition()),
    ).toBeCloseTo(Math.hypot(0.26875, 0.7734375) * 0.9, 4);
    expect(muzzle.direction.length()).toBeCloseTo(1);
    item.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("discards a stale helmet load without hiding the new bare body", async () => {
    const { scene, engine, crew } = await load();
    let resolve!: (
      value: Awaited<ReturnType<typeof SceneLoader.LoadAssetContainerAsync>>,
    ) => void;
    const deferred = new Promise<
      Awaited<ReturnType<typeof SceneLoader.LoadAssetContainerAsync>>
    >((done) => {
      resolve = done;
    });
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: () => deferred,
    });
    outfit.apply({
      hairStyle: "none",
      equippedComponents: { helmet: "wardrobe-suit-helmet" },
    });
    outfit.apply({ hairStyle: "none", equippedComponents: {} });
    resolve(
      await SceneLoader.LoadAssetContainerAsync(
        "",
        bytes("parts/headwear/headwear.eva_helmet@all.glb"),
        scene,
        undefined,
        ".glb",
      ),
    );
    await settle(outfit);
    expect(outfit.armour).toEqual({});
    expect(
      crew.root
        .getChildMeshes()
        .some(
          (mesh) => mesh.isEnabled() && /GEO-crew-head-male/.test(mesh.name),
        ),
    ).toBe(true);
    outfit.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("keeps the hair until the helmet that hides it is there", async () => {
    const { scene, engine, crew } = await load();
    const read = (url: string) =>
      SceneLoader.LoadAssetContainerAsync(
        "",
        urlBytes(url),
        scene,
        undefined,
        ".glb",
      );
    let arrive!: () => void;
    const late = new Promise<void>((done) => (arrive = done));
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: async (url) => {
        if (url.includes("headwear")) await late;
        return read(url);
      },
    });
    const hairStyle = Object.keys(CREW_STUDY.parts).find((id) =>
      id.startsWith("hair."),
    )!;
    const hairs = () =>
      crew.root
        .getChildMeshes()
        .filter(
          (mesh) => mesh.isEnabled() && /GEO-(hair|groom)\./.test(mesh.name),
        ).length;
    outfit.apply({ hairStyle: hairStyle as never, equippedComponents: {} });
    await settle(outfit);
    const worn = hairs();
    expect(worn).toBeGreaterThan(0);
    outfit.apply({
      hairStyle: hairStyle as never,
      equippedComponents: { helmet: "wardrobe-suit-helmet" },
    });
    await new Promise((done) => setTimeout(done, 20));
    expect(hairs()).toBe(worn);
    arrive();
    await settle(outfit);
    expect(hairs()).toBe(0);
    outfit.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("retains visible base fallback when a requested helmet rejects or has an incompatible rig", async () => {
    const { scene, engine, crew } = await load();
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    let reject = false;
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: async (url) => {
        if (reject) throw new Error("Unavailable export");
        const file = decodeURIComponent(url.split("/assets/crew/")[1]);
        const container = await SceneLoader.LoadAssetContainerAsync(
          "",
          urlBytes(url),
          scene,
          undefined,
          ".glb",
        );
        container.skeletons[0].bones.pop();
        return container;
      },
    });
    for (const helmet of ["wardrobe-suit-helmet", "crew-marine-helmet"]) {
      outfit.apply({ hairStyle: "none", equippedComponents: { helmet } });
      await settle(outfit);
      expect(outfit.armour).toEqual({});
      expect(
        crew.root
          .getChildMeshes()
          .some(
            (mesh) => mesh.isEnabled() && /GEO-crew-head-male/.test(mesh.name),
          ),
      ).toBe(true);
      reject = true;
    }
    expect(warning).toHaveBeenCalledTimes(2);
    warning.mockRestore();
    outfit.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("stows the same equipped back mesh while seated, including late loads, and restores it without reloading", async () => {
    const { scene, engine, crew } = await load();
    const loaded: string[] = [];
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: (url) => {
        const file = decodeURIComponent(url.split("/assets/crew/")[1]);
        loaded.push(file.split("/").slice(1).join("/"));
        return SceneLoader.LoadAssetContainerAsync(
          "",
          urlBytes(url),
          scene,
          undefined,
          ".glb",
        );
      },
    });
    const appearance = {
      hairStyle: "none" as const,
      equippedComponents: { back: "crew-marine-back" },
    };
    crew.update({ moving: false, seated: true });
    scene.render();
    outfit.apply(appearance);
    await settle(outfit);
    const back = crew.root
      .getChildMeshes()
      .filter((mesh) => /GEO-armor.back.t3/.test(mesh.name));
    expect(back.length).toBeGreaterThan(0);
    expect(back.every((mesh) => !mesh.isEnabled())).toBe(true);
    expect(outfit.armour.back).toBe("armor.back.t3");
    expect(appearance.equippedComponents.back).toBe("crew-marine-back");
    crew.update({ moving: false, seated: false });
    scene.render();
    expect(back.every((mesh) => mesh.isEnabled())).toBe(true);
    crew.update({ moving: false, seated: true });
    scene.render();
    expect(back.every((mesh) => !mesh.isEnabled())).toBe(true);
    expect(loaded).toHaveLength(1);
    outfit.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("keeps study walking ankles on the scaled deck, loads seated hair lazily, then returns to EVA", async () => {
    const { scene, engine, crew } = await load();
    engine.getDeltaTime = () => 16;
    scene.useConstantAnimationDeltaTime = true;
    const loaded: string[] = [];
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: (url) => {
        const file = decodeURIComponent(url.split("/assets/crew/")[1]);
        loaded.push(file.split("/").slice(1).join("/"));
        return SceneLoader.LoadAssetContainerAsync(
          "",
          urlBytes(url),
          scene,
          undefined,
          ".glb",
        );
      },
    });
    crew.customize({
      bodyType: "female",
      hairStyle: "ponytail",
      equippedComponents: {},
      weapon: "none",
    });
    outfit.apply({
      bodyType: "female",
      hairStyle: "ponytail",
      equippedComponents: {},
    });
    await settle(outfit);
    crew.update({ moving: true, seated: false });
    let lowest = Infinity;
    for (let i = 0; i < 120; i++) {
      crew.root.position.z -= WALK_SPEED_MPS * 0.016;
      scene.render();
      for (const side of ["L", "R"])
        lowest = Math.min(
          lowest,
          crew.joints
            .get(`foot.${side}`)!
            .computeWorldMatrix(true)
            .getTranslation().y,
        );
    }
    expect(lowest).toBeGreaterThanOrEqual((3 / 32) * 0.9 - 0.002);
    expect(loaded).toHaveLength(1);
    crew.update({ moving: false, seated: true });
    for (let i = 0; i < 30; i++) scene.render();
    await settle(outfit);
    expect(outfit.hairState).toBe("seated");
    expect(loaded.some((file) => file.includes("@seated.glb"))).toBe(true);
    crew.update({
      moving: false,
      seated: false,
      eva: {
        phase: "free",
        forward: 1,
        strafe: 0,
        turn: 0,
        walking: false,
        cycling: false,
      },
    });
    for (let i = 0; i < 30; i++) scene.render();
    await settle(outfit);
    expect(outfit.hairState).toBe("stand");
    expect(crew.activeClips.some((clip) => clip.startsWith("ZeroG_"))).toBe(
      true,
    );
    outfit.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("on WebGPU holds a newly loaded seated hair part disabled while its pipelines prewarm, keeping the previous hair visible", async () => {
    const { scene, engine, crew } = await load();
    engine.getDeltaTime = () => 16;
    scene.useConstantAnimationDeltaTime = true;
    const { createWebGPUPipelinePrewarm } =
      await import("../webgpu-pipeline-prewarm");
    const prewarm = createWebGPUPipelinePrewarm(scene);
    let pipelinesReady = false;
    Object.defineProperty(prewarm, "supported", { value: true });
    const enqueueShadowCasters = vi.fn(() => 1);
    const ensureMeshReady = vi.fn(() => pipelinesReady);
    const pendingForTag = vi.fn(() => ({
      queued: pipelinesReady ? 0 : 1,
      inFlight: 0,
      total: pipelinesReady ? 0 : 1,
      names: pipelinesReady ? [] : ["hair"],
    }));
    prewarm.enqueueShadowCasters = enqueueShadowCasters;
    prewarm.ensureMeshReady = ensureMeshReady;
    prewarm.pendingForTag = pendingForTag;
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: (url) =>
        SceneLoader.LoadAssetContainerAsync(
          "",
          urlBytes(url),
          scene,
          undefined,
          ".glb",
        ),
    });
    try {
      crew.customize({
        bodyType: "female",
        hairStyle: "ponytail",
        equippedComponents: {},
        weapon: "none",
      });
      outfit.apply({
        bodyType: "female",
        hairStyle: "ponytail",
        equippedComponents: {},
      });
      await settle(outfit);
      // Enter play (frameId > 0) and sit down so @seated hair loads lazily.
      crew.update({ moving: false, seated: true });
      for (let i = 0; i < 30; i++) scene.render();
      // Let GLB load complete while pipelinesReady is still false.
      for (let i = 0; i < 8 && ensureMeshReady.mock.calls.length === 0; i++) {
        await Promise.resolve();
        await Promise.resolve();
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(enqueueShadowCasters).toHaveBeenCalled();
      expect(ensureMeshReady).toHaveBeenCalled();
      const seatedHair = crew.root
        .getChildMeshes()
        .find((m) => m.name.includes("@seated"));
      const standHair = crew.root
        .getChildMeshes()
        .find(
          (m) =>
            m.material?.name.startsWith("crew.hair") &&
            !m.name.includes("@seated"),
        );
      expect(seatedHair?.isEnabled(false)).toBe(false);
      expect(standHair?.isEnabled(false)).toBe(true);

      // Once WebGPU pipelines settle, the seated hair enables and standing hair disposes.
      pipelinesReady = true;
      scene.render();
      await settle(outfit);
      expect(seatedHair?.isEnabled(false)).toBe(true);
      expect(standHair?.isDisposed()).toBe(true);
    } finally {
      prewarm.dispose();
      outfit.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it("clears WebGPU prewarm wait and pending on rapid double clothes change, hidden tab (no frames), and dispose", async () => {
    const { scene, engine, crew } = await load();
    engine.getDeltaTime = () => 16;
    scene.useConstantAnimationDeltaTime = true;
    const { createWebGPUPipelinePrewarm } =
      await import("../webgpu-pipeline-prewarm");
    const prewarm = createWebGPUPipelinePrewarm(scene);
    Object.defineProperty(prewarm, "supported", { value: true });
    prewarm.enqueueShadowCasters = vi.fn(() => 1);
    prewarm.ensureMeshReady = vi.fn(() => false);
    prewarm.pendingForTag = vi.fn(() => ({
      queued: 1,
      inFlight: 0,
      total: 1,
      names: ["part"],
    }));
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: (url) =>
        SceneLoader.LoadAssetContainerAsync(
          "",
          urlBytes(url),
          scene,
          undefined,
          ".glb",
        ),
    });
    try {
      outfit.apply({
        hairStyle: "none",
        equippedComponents: { helmet: "wardrobe-suit-helmet" },
      });
      await settle(outfit);
      expect(outfit.armour.helmet).toBe("headwear.eva_helmet");
      // Enter play (frameId > 0), then stop rendering (simulates hidden tab: no framePassed).
      scene.render();

      // 1. Rapid double clothes change while prewarming never stalls pending or leaves old part forever.
      outfit.apply({
        hairStyle: "none",
        equippedComponents: { helmet: "crew-marine-helmet" },
      });
      await new Promise((r) => setTimeout(r, 20));
      outfit.apply({
        hairStyle: "none",
        equippedComponents: { helmet: "crew-engineer-helmet" },
      });
      // 2. Hidden tab (no scene.render calls): wall-clock bound completes the swap and clears pending to 0.
      await vi.waitFor(() => expect(outfit.pending).toBe(0), { timeout: 2500 });
      expect(outfit.armour.helmet).toBe("headwear.hardhat_lamp");

      // 3. Death / dispose while waiting cancels immediately without hanging pending.
      outfit.apply({
        hairStyle: "none",
        equippedComponents: { helmet: "wardrobe-suit-helmet" },
      });
      await new Promise((r) => setTimeout(r, 20));
      outfit.dispose();
      await vi.waitFor(() => expect(outfit.pending).toBe(0), { timeout: 500 });
    } finally {
      prewarm.dispose();
      outfit.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it("repaints the latest palette when an attachment colour changes during WebGPU prewarm", async () => {
    const { scene, engine, crew } = await load();
    engine.getDeltaTime = () => 16;
    scene.useConstantAnimationDeltaTime = true;
    const { createWebGPUPipelinePrewarm } =
      await import("../webgpu-pipeline-prewarm");
    const prewarm = createWebGPUPipelinePrewarm(scene);
    Object.defineProperty(prewarm, "supported", { value: true });
    let ready = false;
    const ensureMeshReady = vi.fn(() => ready);
    prewarm.enqueueShadowCasters = vi.fn(() => 1);
    prewarm.ensureMeshReady = ensureMeshReady;
    prewarm.pendingForTag = vi.fn(() => ({
      queued: ready ? 0 : 1,
      inFlight: 0,
      total: ready ? 0 : 1,
      names: ready ? [] : ["helmet"],
    }));
    const outfit = createStudyCrewOutfit(scene, crew, {
      face: false,
      load: (url) =>
        SceneLoader.LoadAssetContainerAsync(
          "",
          urlBytes(url),
          scene,
          undefined,
          ".glb",
        ),
    });
    try {
      scene.render();
      outfit.apply({
        hairStyle: "none",
        suit: "#cc2222",
        equippedComponents: { helmet: "wardrobe-suit-helmet" },
      });
      await vi.waitFor(() =>
        expect(ensureMeshReady.mock.calls.length).toBeGreaterThan(0),
      );
      // Change palette on the same slot while the helmet is still held in prewarm.
      outfit.apply({
        hairStyle: "none",
        suit: "#22cc44",
        equippedComponents: { helmet: "wardrobe-suit-helmet" },
      });
      ready = true;
      for (let i = 0; i < 6 && outfit.pending > 0; i++) {
        scene.render();
        await Promise.resolve();
        await Promise.resolve();
      }
      await vi.waitFor(() => expect(outfit.pending).toBe(0), { timeout: 1000 });
      const suitPrimary = crew.root
        .getChildMeshes()
        .map((m) => m.material)
        .find(
          (mat): mat is PBRMaterial =>
            mat instanceof PBRMaterial &&
            mat.name.includes("crew.suit_primary"),
        );
      expect(suitPrimary).toBeDefined();
      expect(suitPrimary!.albedoColor.g).toBeGreaterThan(
        suitPrimary!.albedoColor.r,
      );
    } finally {
      prewarm.dispose();
      outfit.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
});

it("resolves every explicit study hairstyle unchanged for either body, mode and state, while invalid ids fail", () => {
  const ids = Object.keys(CREW_STUDY.parts).filter((id) =>
    /^(hair|groom)\./.test(id),
  );
  expect(ids).toHaveLength(29);
  for (const female of [false, true])
    for (const id of ids) {
      expect(crewStudyHair(id, female, "scientist")).toBe(id);
      for (const mode of ["full", "cap", "fringe"])
        for (const state of ["stand", "sit", "lie"]) {
          const part = crewStudyPartFile(id, female, mode, state)!;
          expect(part, `${id}/${female}/${mode}/${state}`).toBeDefined();
          expect(bytes(part.file).length).toBeGreaterThan(0);
        }
    }
  for (const [alias, male, female] of [
    ["swept", "hair.swept", "hair.long_wavy"],
    ["cropped", "hair.crop", "hair.short_bob"],
    ["crest", "hair.crest", "hair.pixie"],
    ["scientist", "groom.fluffy_curls", "groom.twin_puffs"],
    ["bob", "hair.short_bob", "hair.short_bob"],
    ["ponytail", "hair.high_ponytail", "hair.long_ponytail"],
    ["bun", "hair.bun", "hair.bun"],
    ["braids", "hair.braids", "hair.braids"],
  ]) {
    expect(crewStudyHair(alias, false)).toBe(male);
    expect(crewStudyHair(alias, true)).toBe(female);
  }
  expect(crewStudyHair("none", false)).toBeUndefined();
  expect(crewStudyHair("none", true)).toBeUndefined();
  for (const invalid of [
    "hair.missing",
    "groom.missing",
    "bad",
    "constructor",
    "toString",
  ])
    expect(() => crewStudyHair(invalid, false, "scientist")).toThrow(
      "Unknown crew hairstyle",
    );
});

it("all 29 saved hairstyles hide under a full equipped helmet and return unchanged for both bodies", async () => {
  const { scene, engine, crew } = await load();
  const outfit = createStudyCrewOutfit(scene, crew, {
    face: false,
    load: (url) =>
      SceneLoader.LoadAssetContainerAsync(
        "",
        urlBytes(url),
        scene,
        undefined,
        ".glb",
      ),
  });
  for (const bodyType of ["male", "female"] as const) {
    const ids = Object.keys(CREW_STUDY.parts).filter((id) =>
      /^(hair|groom)\./.test(id),
    );
    for (const hairStyle of ids) {
      const saved = {
        bodyType,
        hairStyle: hairStyle as never,
        equippedComponents: {},
      };
      crew.customize(saved);
      outfit.apply(saved);
      await settle(outfit);
      expect(
        crew.root
          .getChildMeshes()
          .some((mesh) => mesh.name.includes(hairStyle) && mesh.isEnabled()),
      ).toBe(true);
      outfit.apply({
        ...saved,
        equippedComponents: { helmet: "wardrobe-suit-helmet" },
      });
      await settle(outfit);

      expect(
        crew.root
          .getChildMeshes()
          .filter(
            (mesh) => /GEO-(hair|groom)\./.test(mesh.name) && mesh.isEnabled(),
          ),
      ).toHaveLength(0);
      outfit.apply(saved);
      await settle(outfit);
      expect(
        crew.root
          .getChildMeshes()
          .some((mesh) => mesh.name.includes(hairStyle) && mesh.isEnabled()),
      ).toBe(true);
      expect(saved.hairStyle).toBe(hairStyle);
    }
    for (const facialHair of [
      "stubble",
      "short",
      "full",
      "goatee",
      "moustache",
      "handlebar",
      "sideburns",
      "chin_strap",
      "soul_patch",
    ] as const) {
      outfit.apply({
        bodyType,
        hairStyle: "none",
        facialHair,
        equippedComponents: {},
      });
      await settle(outfit);
      expect(
        crew.root
          .getChildMeshes()
          .some(
            (mesh) =>
              mesh.name.includes(`facial.${facialHair}`) && mesh.isEnabled(),
          ),
      ).toBe(true);
    }
  }
  outfit.dispose();
  scene.dispose();
  engine.dispose();
}, 30000);

it("hidden crew pauses owned animation tracks and skips frame observers until re-enabled", async () => {
  const { engine, scene, crew } = await load();
  const parent = crew.root.parent as TransformNode;
  try {
    crew.update({ moving: true, seated: false });
    const playingGroups = () =>
      scene.animationGroups.filter((g) => g.isPlaying);
    expect(playingGroups().length).toBeGreaterThan(0);
    const faceTick = vi.spyOn(crew.face, "tick");
    // Disabling crew.root pauses tracks immediately and skips observers.
    crew.root.setEnabled(false);
    expect(playingGroups()).toHaveLength(0);
    scene.onBeforeAnimationsObservable.notifyObservers(scene);
    scene.onAfterAnimationsObservable.notifyObservers(scene);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(faceTick).not.toHaveBeenCalled();
    // Re-enabling crew.root resumes tracks and observers on the next frame.
    crew.root.setEnabled(true);
    expect(playingGroups().length).toBeGreaterThan(0);
    scene.onBeforeAnimationsObservable.notifyObservers(scene);
    scene.onAfterAnimationsObservable.notifyObservers(scene);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(faceTick).toHaveBeenCalledTimes(1);
    // Disabling an ancestor parent pauses tracks on the next animation pass too.
    faceTick.mockClear();
    parent.setEnabled(false);
    scene.onBeforeAnimationsObservable.notifyObservers(scene);
    expect(playingGroups()).toHaveLength(0);
    scene.onAfterAnimationsObservable.notifyObservers(scene);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(faceTick).not.toHaveBeenCalled();
    parent.setEnabled(true);
    scene.onBeforeAnimationsObservable.notifyObservers(scene);
    expect(playingGroups().length).toBeGreaterThan(0);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(faceTick).toHaveBeenCalledTimes(1);
  } finally {
    crew.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it("disposing a crew mid-load cancels its outfit without WeakMap errors, lateFiles retries, or leaks while a staying person gets boots, hat and hair (#3064)", async () => {
  const { engine, scene, crew: goneByCrew } = await load();
  const bodyBytes = bytes("crew-body.glb");
  const animBytes = bytes("anim/crew-anims.glb");
  const makeCrew = (name: string) =>
    createVoxelCrewVisual(scene, new TransformNode(name, scene), bodyBytes, {
      faceAtlas: false,
      studyAnimation: animBytes,
    });
  const goneByParent = await makeCrew("gone-room");
  const parent2 = goneByParent.root.parent as TransformNode;
  const goneDefault = await makeCrew("gone-default");
  const staying = await makeCrew("stay-room");
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const askSpy = vi.spyOn(lateFiles, "ask").mockImplementation(() => {});
  try {
    const look = {
      bodyType: "male" as const,
      hairStyle: "hair.crop" as const,
      equippedComponents: {
        boots: "wear-boots-undercity-common",
        helmet: "wear-hat-regent-common",
      },
    };
    const loadDiskPart = (url: string) => {
      const rel = url.split(`/assets/crew/${CREW_STUDY.revision}/`)[1];
      const packed = rel && flightlineUrl(rel);
      const raw = urlBytes(packed || url);
      const data =
        raw[0] === 0x1f && raw[1] === 0x8b
          ? new Uint8Array(gunzipSync(raw))
          : raw;
      return SceneLoader.LoadAssetContainerAsync(
        "",
        data,
        scene,
        undefined,
        ".glb",
      );
    };
    const deferred: { release: () => void }[] = [];
    const loadedForGone: { dispose: ReturnType<typeof vi.spyOn> }[] = [];
    const makeDeferredLoader = (trackDisposed: boolean) => (url: string) =>
      new Promise<Awaited<ReturnType<typeof loadDiskPart>>>((resolve) => {
        deferred.push({
          release: () => {
            void loadDiskPart(url).then((container) => {
              if (trackDisposed) {
                loadedForGone.push({
                  dispose: vi.spyOn(container, "dispose"),
                });
              }
              resolve(container);
            });
          },
        });
      });

    // Three rigs disposed mid-load (via crew.dispose(), parent room disposal, and
    // default loader rejection) WITHOUT calling outfit.dispose() manually; a fourth
    // visible rig stays on the same scene and must receive every part.
    const outfitGone1 = createStudyCrewOutfit(scene, goneByCrew, {
      face: false,
      load: makeDeferredLoader(true),
    });
    const outfitGone2 = createStudyCrewOutfit(scene, goneByParent, {
      face: false,
      load: makeDeferredLoader(true),
    });
    const outfitGoneDefault = createStudyCrewOutfit(scene, goneDefault, {
      face: false,
    });
    const outfitStay = createStudyCrewOutfit(scene, staying, {
      face: false,
      load: makeDeferredLoader(false),
    });

    outfitGone1.apply(look);
    outfitGone2.apply(look);
    outfitGoneDefault.apply(look);
    outfitStay.apply(look);
    expect(outfitGone1.pending).toBeGreaterThan(0);
    expect(outfitGone2.pending).toBeGreaterThan(0);
    expect(outfitStay.pending).toBeGreaterThan(0);

    // Dispose all three transient bodies while boots, hat and hair are still in flight.
    goneByCrew.dispose();
    parent2.dispose();
    goneDefault.dispose();

    // Release every deferred GLB load (both for the disposed bodies and the staying person).
    for (const item of deferred) item.release();
    await settle(outfitGone1);
    await settle(outfitGone2);
    await settle(outfitGoneDefault);
    await settle(outfitStay);

    // No WeakMap / Crew study part warnings, no lateFiles re-asks, and every late container disposed.
    const outfitWarnings = warnSpy.mock.calls.filter((args) =>
      args.some((arg) => /Crew study part|weak map key/i.test(String(arg))),
    );
    expect(outfitWarnings).toHaveLength(0);
    expect(askSpy).not.toHaveBeenCalled();
    expect(loadedForGone.length).toBeGreaterThanOrEqual(6);
    for (const entry of loadedForGone) {
      expect(entry.dispose).toHaveBeenCalledTimes(1);
    }

    // The visible person that stayed receives boots, hat and hair intact.
    expect(outfitStay.armour).toMatchObject({
      boots: "wear.boots.undercity.common",
      helmet: "wear.hat.regent.common",
    });
    const stayingMeshes = staying.root
      .getChildMeshes()
      .filter((m) => m.isEnabled() && m.getTotalVertices() > 0);
    expect(stayingMeshes.some((m) => /boot/i.test(m.name))).toBe(true);
    expect(stayingMeshes.some((m) => /hat|regent|helmet/i.test(m.name))).toBe(
      true,
    );
    expect(stayingMeshes.some((m) => /hair/i.test(m.name))).toBe(true);

    outfitStay.dispose();
    staying.dispose();
  } finally {
    warnSpy.mockRestore();
    askSpy.mockRestore();
    scene.dispose();
    engine.dispose();
  }
}, 30000);
