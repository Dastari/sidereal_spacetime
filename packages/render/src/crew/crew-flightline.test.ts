import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import {
  CREW_WARDROBE_KITS,
  crewWardrobeItem,
} from "@sidereal/content/crew-wardrobe";
import { crewStudyEquipment } from "@sidereal/content/crew-study";
import { createConstructionLighting } from "../construction-instance";
import { loadFlightlinePart } from "./crew-flightline";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { Scene } from "@babylonjs/core/scene";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { SPRINT_SPEED_MPS } from "@sidereal/sim";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { ARSENAL_PARTS } from "@sidereal/content/crew-arsenal";
import {
  CREW_MEDICAL,
  CREW_MEDICAL_CAP,
  CREW_PACKS,
  CREW_STUDY,
  CREW_VISORS,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import { CHARACTER_COMPONENT_SETS } from "@sidereal/content/character-components";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { flightlineUrl, FLIGHTLINE_REVISION } from "./crew-flightline";
import { createStudyCrewOutfit } from "./crew-study-outfit";
import { createVoxelCrewVisual } from "./voxel-crew";
import { flightlineMotion } from "./crew-flightline-motion";

const read = (url: string) =>
  readFileSync(
    new URL(
      "../../../../assets/runtime/" + url.slice("/assets/".length),
      import.meta.url,
    ),
  );
const gaitAnimation = new Uint8Array(read(crewGaitUrl(CREW_GAITS.file)));
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const rig = (buffer: Buffer) =>
  JSON.parse(buffer.subarray(20, 20 + buffer.readUInt32LE(12)).toString());

it("pins the fitted exports to the source or join refit, preserving each rig and consolidating opaque paint", () => {
  const manifest = JSON.parse(
    read(`/assets/crew/${FLIGHTLINE_REVISION}/manifest.json`).toString(),
  );
  // The packs, the helmets with a moving visor and the medic pieces have revisions of their own.
  Object.assign(
    manifest.files,
    CREW_VISORS.packs,
    CREW_MEDICAL.packs,
    CREW_MEDICAL_CAP.packs,
    CREW_PACKS.packs,
  );
  // The medic pieces replace files of another name, and the wide cap the small one.
  for (const file of Object.keys(CREW_MEDICAL.packs))
    delete manifest.files[file.replace("_mark@", "@")];
  for (const file of Object.keys(CREW_MEDICAL_CAP.packs))
    delete manifest.files[file.replace("_field@", "_mark@")];
  for (const file of Object.keys(CREW_PACKS.packs))
    for (const old of ["@", "_mark@"])
      delete manifest.files[file.replace("_pack@", old)];
  // `crew-arsenal.test.ts` pins the parts made after the study.
  const files = Object.entries(CREW_STUDY.parts)
    .flatMap(([id, part]) => (Object.hasOwn(ARSENAL_PARTS, id) ? [] : [part]))
    .flatMap((p) => Object.values(p.files))
    .map((f) => f.file)
    .filter((f) => flightlineUrl(f));
  expect(files).toHaveLength(265);
  expect(Object.keys(manifest.files).sort()).toEqual(files.sort());
  let previous = 0,
    current = 0,
    triangles = 0,
    decoded = 0,
    size = 0,
    original = 0;
  for (const file of files) {
    const compressed = read(flightlineUrl(file)!);
    const source = read(crewStudyUrl(file));
    expect(manifest.files[file], file).toEqual({
      source: hash(source),
      sha256: hash(compressed),
      bytes: compressed.length,
    });
    const packed = gunzipSync(compressed);
    decoded += packed.length;
    const base = rig(source),
      derived = rig(packed);
    const joints = (d: typeof base) =>
      d.skins[0].joints.map((i: number) => d.nodes[i].name);
    expect(joints(derived), file).toEqual(joints(base));
    expect(derived.nodes, file).toEqual(base.nodes);
    expect(derived.meshes[0].name).toEqual(base.meshes[0].name);
    for (const p of derived.meshes[0].primitives) {
      triangles += derived.accessors[p.indices].count / 3;
      expect(derived.accessors[p.attributes.COLOR_0], file).toMatchObject({
        type: "VEC4",
        normalized: true,
        componentType: 5121,
      });
      const weights = derived.accessors[p.attributes.WEIGHTS_0];
      if (weights.componentType === 5121) {
        expect(weights.normalized).toBe(true);
        const start =
          28 +
          packed.readUInt32LE(12) +
          derived.bufferViews[weights.bufferView].byteOffset;
        for (let i = start; i < start + 4 * weights.count; i += 4) {
          // The source can bind a rigid vertex to any of the four lanes.
          const word = packed.readUInt32LE(i);
          if (
            word !== 0xff &&
            word !== 0xff00 &&
            word !== 0xff0000 &&
            word !== 0xff000000
          )
            throw Error("Expected exact rigid weight in " + file);
        }
      } else expect(weights.componentType).toBe(5126);
      const spans = derived.materials[p.material].extras?.crewPaint;
      if (spans)
        expect(
          spans.reduce(
            (sum: number, [, count]: [string, number]) => sum + count,
            0,
          ),
          file,
        ).toBe(derived.accessors[p.attributes.POSITION].count);
    }
    current += derived.meshes[0].primitives.length;
    previous += base.meshes[0].primitives.length;
    size += compressed.length;
    original += source.length;
  }
  // 214 standing parts and 50 trimmed seated hair cuts. A player downloads
  // only the few that are worn nearby.
  expect(current).toBeLessThan(previous * 0.65);
  expect(size).toBeLessThan(original * 0.32);
  // Three more than the study: the marks on the medic's field cap, pack and narrow suit are lit.
  expect(current).toBeLessThanOrEqual(332);
  expect(triangles).toBeLessThan(460_000);
  expect(decoded).toBeLessThan(28_500_000);
  expect(size).toBeLessThan(6_100_000);
  expect(
    flightlineUrl("parts/hair/hair.long_ponytail@all#full@lying.glb"),
  ).toBeUndefined();
  expect(
    flightlineUrl("parts/hair/facial.moustache@all#full.glb"),
  ).toBeUndefined();
});

it("loads real compressed equipment through the default path and repaints without fetching or losing baked occlusion", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const bytes = (file: string) => new Uint8Array(read(crewStudyUrl(file)));
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("review", scene),
    bytes(CREW_STUDY.body.file),
    { faceAtlas: false, studyAnimation: bytes(CREW_STUDY.animation.file) },
  );
  const outfit = createStudyCrewOutfit(scene, crew, { face: false });
  const fetchFile = vi.fn(
    async (url: string) =>
      new Response(
        new Uint8Array(
          url.includes("pilot_helmet") ? gunzipSync(read(url)) : read(url),
        ),
      ),
  );
  vi.stubGlobal("fetch", fetchFile);
  try {
    const look = {
      bodyType: "female",
      outfit: "pilot",
      equippedComponents: CHARACTER_COMPONENT_SETS.pilot,
    } as const;
    outfit.apply(look);
    await vi.waitFor(() => expect(outfit.pending).toBe(0), { timeout: 5000 });
    expect(outfit.armour.helmet).toBe("headwear.pilot_helmet");
    expect(outfit.armour.shoulders).toBe("armor.shoulders.t1");
    expect(outfit.armour.chest).toBe("uniform.pilot");
    expect(outfit.armour.legs).toBe("uniform.pilot");
    const requests = fetchFile.mock.calls.map(([url]) => url);
    expect(
      requests.filter((url) => url.includes("uniform.pilot")),
    ).toHaveLength(1);
    expect(requests.every((url) => url.endsWith(".glb.pack"))).toBe(true);
    const shell = crew.root
      .getChildMeshes()
      .find(
        (m) =>
          m.isEnabled() &&
          m.material?.name === "crew.flightline" &&
          m.name.includes("headwear.pilot_helmet"),
      )!;
    const capture = () =>
      Array.from(shell.getVerticesData(VertexBuffer.ColorKind)!);
    const before = capture();
    outfit.apply({ ...look, suit: "#00aa00" });
    expect(capture()).not.toEqual(before);
    outfit.apply(look);
    expect(capture()).toEqual(before);
    expect(fetchFile).toHaveBeenCalledTimes(requests.length);
    expect(
      crew.root
        .getChildMeshes()
        .some((m) => m.isEnabled() && m.material?.name === "crew.visor"),
    ).toBe(true);

    // Marine and pressure boots use exactly the same GLB. Changing the
    // inventory ID alone must repaint the boot without swapping its meshes.
    const eva = {
      ...look,
      hairStyle: "none" as const,
      equippedComponents: {
        helmet: "wardrobe-suit-helmet",
        boots: "wardrobe-suit-boots",
        back: "wardrobe-suit-pack",
        uniform: "wardrobe-suit-body",
      },
    };
    outfit.apply(eva);
    await vi.waitFor(() => expect(outfit.pending).toBe(0), { timeout: 5000 });
    const fitted = (id: string) =>
      crew.root
        .getChildMeshes()
        .find(
          (m) =>
            m.isEnabled() &&
            m.material?.name === "crew.flightline" &&
            m.name.includes(id),
        )!;
    const boots = fitted("boots.heavy");
    const helmet = fitted("headwear.eva_helmet");
    const lens = crew.root
      .getChildMeshes()
      .find((m) => m.isEnabled() && m.material?.name === "crew.visor")!;
    const highlights = () =>
      Array.from(lens.getVerticesData(VertexBuffer.ColorKind)!);
    const shaded = highlights();
    expect(Math.max(...shaded)).toBeGreaterThan(1);
    const reads = fetchFile.mock.calls.length;
    const count = helmet.getTotalIndices();
    const head = () =>
      crew.root
        .getChildMeshes()
        .some((m) => m.name.startsWith("GEO-crew-head") && m.isEnabled());
    expect(head()).toBe(false);
    // The glass is part of the helmet and only moves.
    outfit.apply({ ...eva, visorOpen: true });
    expect(helmet.isEnabled() && lens.isEnabled()).toBe(true);
    expect(head()).toBe(true);
    expect(helmet.getTotalIndices()).toBe(count);
    outfit.apply(eva);
    expect(lens.isEnabled()).toBe(true);
    expect(helmet.getTotalIndices()).toBe(count);
    expect(head()).toBe(false);
    expect(fetchFile).toHaveBeenCalledTimes(reads);
    const bootPaint = () =>
      Array.from(boots.getVerticesData(VertexBuffer.ColorKind)!);
    const ceramic = bootPaint();
    const helmetPaint = () =>
      Array.from(helmet.getVerticesData(VertexBuffer.ColorKind)!);
    const crown = helmetPaint();
    const pack = fitted("back.eva_jetpack");
    const packPaint = () =>
      Array.from(pack.getVerticesData(VertexBuffer.ColorKind)!);
    const pressurePack = packPaint();
    outfit.apply({ ...eva, suit: "#902838", trim: "#282838" });
    expect(packPaint()).not.toEqual(pressurePack);
    outfit.apply(eva);
    expect(packPaint()).toEqual(pressurePack);
    // The pressure helmet keeps a pale crown over a navy collar.
    const xyz = helmet.getVerticesData(VertexBuffer.PositionKind)!;
    let pale = 0,
      navy = 0;
    for (let i = 0; i < helmet.getTotalVertices(); i++) {
      const [r, , blue] = crown.slice(4 * i, 4 * i + 3);
      if (xyz[3 * i + 1] > 57 / 32 && r > 0.3 && blue > r) pale++;
      if (xyz[3 * i + 1] < 42 / 32 && blue > 3 * r) navy++;
    }
    expect(pale).toBeGreaterThan(40);
    expect(navy).toBeGreaterThan(40);
    outfit.apply({
      ...eva,
      equippedComponents: { ...eva.equippedComponents, boots: "marine-boots" },
    });
    expect(fitted("boots.heavy")).toBe(boots);
    const lightness = (paint: number[]) =>
      paint.reduce((sum, c, i) => (i % 4 < 3 ? sum + c : sum), 0);
    expect(lightness(bootPaint())).toBeLessThan(lightness(ceramic) * 0.5);
    outfit.apply({ ...eva, insignia: "#0088aa", suit: "#005511" });
    expect(helmetPaint()).not.toEqual(crown);
    outfit.apply(eva);
    expect(helmetPaint()).toEqual(crown);
    expect(bootPaint()).toEqual(ceramic);
    expect(highlights()).toEqual(shaded);
    expect(fetchFile).toHaveBeenCalledTimes(reads);
    // The marine keeps the combat pack.
    outfit.apply({
      ...eva,
      equippedComponents: { ...eva.equippedComponents, back: "marine-back" },
    });
    await vi.waitFor(() => expect(outfit.pending).toBe(0), { timeout: 5000 });
    expect(outfit.armour.back).toBe("armor.back.t3");
    expect(helmetPaint()).toEqual(crown);
  } finally {
    vi.unstubAllGlobals();
    outfit.dispose();
    crew.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it("wears goggles in front of the fringe and stows duplicate optics only under a loaded shell", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const bytes = (file: string) => new Uint8Array(read(crewStudyUrl(file)));
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("review", scene),
    bytes(CREW_STUDY.body.file),
    { faceAtlas: false, studyAnimation: bytes(CREW_STUDY.animation.file) },
  );
  const outfit = createStudyCrewOutfit(scene, crew, { face: false });
  const fetchFile = vi.fn(
    async (url: string) => new Response(new Uint8Array(read(url))),
  );
  vi.stubGlobal("fetch", fetchFile);
  try {
    const wear = async (equippedComponents: Record<string, string>) => {
      outfit.apply({
        bodyType: "female",
        hairStyle: "hair.messy_bun",
        equippedComponents,
      });
      await vi.waitFor(() => expect(outfit.pending).toBe(0), {
        timeout: 5000,
        interval: 5,
      });
    };
    const parts = (id: string) =>
      crew.root.getChildMeshes().filter((m) => m.name.includes(id));
    await wear({});
    const hair = parts("hair.messy_bun")[0];
    const positions = () =>
      Float32Array.from(hair.getVerticesData(VertexBuffer.PositionKind)!);
    const loose = positions();
    const goggles = { helmet: "wardrobe-study-goggles_up_orange" };
    await wear(goggles);
    expect(positions()).toEqual(loose);
    const frame = parts("visor.goggles_up_orange");
    const lens = frame.find((m) => m.material?.name.startsWith("crew.emit"))!;
    const bounds = lens.getBoundingInfo().boundingBox;
    let sampled = 0;
    for (let i = 0; i < loose.length; i += 3) {
      if (
        loose[i + 1] >= bounds.minimum.y &&
        loose[i + 1] <= bounds.maximum.y &&
        loose[i] >= bounds.minimum.x &&
        loose[i] <= bounds.maximum.x
      ) {
        sampled++;
        expect(loose[i + 2]).toBeGreaterThan(bounds.maximum.z);
      }
    }
    expect(sampled).toBeGreaterThan(0);
    // The covered NV piece would otherwise request a cap cut.
    await wear({ ...goggles, visor: "recon-visor" });
    expect(parts("hair.messy_bun")[0]).toBe(hair);
    const mixed = { ...goggles, visor: "engineer-visor" };
    await wear(mixed);
    const duplicate = parts("visor.goggles_teal");
    expect(duplicate.length).toBeGreaterThan(0);
    expect(duplicate.every((m) => !m.isEnabled())).toBe(true);
    expect(frame.every((m) => m.isEnabled())).toBe(true);
    expect(positions()).toEqual(loose);
    const requests = fetchFile.mock.calls.length;
    await wear({ visor: "engineer-visor" });
    expect(duplicate.every((m) => m.isEnabled())).toBe(true);
    await wear({});
    expect(positions()).toEqual(loose);
    expect(fetchFile).toHaveBeenCalledTimes(requests);
    await wear({ visor: "recon-visor" });
    const nv = parts("visor.nv_goggles");
    expect(nv.length).toBeGreaterThan(0);
    const swapping = wear({ helmet: "recon-helmet", visor: "recon-visor" });
    expect(nv.every((m) => m.isEnabled())).toBe(true);
    await swapping;
    expect(outfit.armour).toMatchObject({
      helmet: "headwear.nv_helmet",
      visor: "visor.nv_goggles",
    });
    expect(nv.every((m) => !m.isEnabled())).toBe(true);
    await wear({ visor: "recon-visor" });
    expect(nv.every((m) => m.isEnabled())).toBe(true);
    for (const helmet of [
      "marine-helmet",
      "medic-helmet",
      "pilot-helmet",
      "wardrobe-suit-helmet",
    ]) {
      await wear({ helmet, visor: "recon-visor" });
      expect(
        nv.every((m) => !m.isEnabled()),
        helmet,
      ).toBe(true);
    }
    await wear({ helmet: "engineer-helmet", visor: "recon-visor" });
    expect(nv.every((m) => m.isEnabled())).toBe(true);
  } finally {
    vi.unstubAllGlobals();
    outfit.dispose();
    crew.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it("never changes the size of a joint in a clip, so the head keeps its fit", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const source = await SceneLoader.LoadAssetContainerAsync(
      "",
      new Uint8Array(read(crewStudyUrl(CREW_STUDY.animation.file))),
      scene,
      undefined,
      ".glb",
    );
    expect(source.animationGroups.length).toBeGreaterThan(200);
    expect(
      source.animationGroups
        .flatMap((group) => group.targetedAnimations)
        .filter((track) => track.animation.targetProperty === "scaling"),
    ).toEqual([]);
    source.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("banks the torso through changes of direction, counter-rotates the head, restores the clip and honors reduced motion", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const spine = new TransformNode("spine", scene),
      head = new TransformNode("head", scene);
    spine.rotationQuaternion = Quaternion.Identity();
    head.rotationQuaternion = Quaternion.Identity();
    const layer = flightlineMotion(
      new Map([
        ["spine", spine],
        ["head", head],
      ]),
    )!;
    const m = {
      moving: true,
      seated: false,
      combat: true,
      travelYaw: Math.PI / 2,
    };
    for (let i = 0; i < 60; i++) {
      layer.restore();
      layer.update(m, 1 / 60, false, false);
    }
    expect(spine.rotationQuaternion.z).toBeCloseTo(Math.sin(0.055 / 2), 4);
    expect(head.rotationQuaternion.z).toBeLessThan(0);
    layer.restore();
    expect(spine.rotationQuaternion.equals(Quaternion.Identity())).toBe(true);
    layer.update({ ...m, travelYaw: -Math.PI / 2 }, 1 / 60, false, false);
    expect(spine.rotationQuaternion.z).toBeGreaterThan(0);
    layer.restore();
    layer.update({ ...m, reducedMotion: true }, 0.1, false, false);
    expect(spine.rotationQuaternion.equals(Quaternion.Identity())).toBe(true);
    layer.update(
      {
        ...m,
        eva: {
          phase: "free",
          turn: 1,
          strafe: 1,
          forward: 0,
          cycling: false,
          walking: false,
        },
      },
      0.1,
      false,
      false,
    );
    expect(spine.rotationQuaternion.z).toBeGreaterThan(0.05);
    layer.restore();
    layer.update({ ...m, seated: true }, 1 / 60, false, false);
    expect(spine.rotationQuaternion.equals(Quaternion.Identity())).toBe(true);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("absorbs starts and stops at different frame rates without baking a correction into a held pose", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const pelvis = new TransformNode("pelvis", scene);
    const spine = new TransformNode("spine", scene);
    const head = new TransformNode("head", scene);
    pelvis.position.z = 0.625;
    spine.rotationQuaternion = Quaternion.Identity();
    head.rotationQuaternion = Quaternion.Identity();
    const layer = flightlineMotion(
      new Map([
        ["pelvis", pelvis],
        ["spine", spine],
        ["head", head],
      ]),
    )!;
    const run = { moving: true, seated: false, sprinting: true };
    layer.update(run, 0.08, false, false);
    const dip = pelvis.position.z;
    const lead = spine.rotationQuaternion.x;
    expect(dip).toBeLessThan(0.59);
    expect(lead).toBeGreaterThan(0.06);
    expect(head.rotationQuaternion.x).toBeLessThan(0);
    layer.restore();
    expect(pelvis.position.z).toBe(0.625);
    layer.update({ ...run, reducedMotion: true }, 0.08, false, false);
    for (let i = 0; i < 5; i++) {
      layer.restore();
      layer.update(run, 0.016, false, false);
    }
    expect(pelvis.position.z).toBeCloseTo(dip, 6);
    expect(spine.rotationQuaternion.x).toBeCloseTo(lead, 6);
    for (let i = 0; i < 20; i++) {
      layer.restore();
      layer.update(run, 0.08, false, false);
    }
    expect(pelvis.position.z).toBe(0.625);
    layer.restore();
    layer.update({ ...run, moving: false }, 0.08, true, false);
    expect(spine.rotationQuaternion.x).toBeLessThan(-0.06);
    expect(pelvis.position.z).toBeCloseTo(dip, 6);
    layer.restore();
    layer.update(run, 0.08, false, true);
    expect(pelvis.position.z).toBe(0.625);
    expect(spine.rotationQuaternion.equals(Quaternion.Identity())).toBe(true);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("fits all role, tier and EVA sets on both body variants and keeps the pixel face clear of self-shadow bands", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const bytes = (file: string) => new Uint8Array(read(crewStudyUrl(file)));
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("wearer", scene),
    bytes(CREW_STUDY.body.file),
    { faceAtlas: false, studyAnimation: bytes(CREW_STUDY.animation.file) },
  );
  const outfit = createStudyCrewOutfit(scene, crew, { face: false });
  const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    async (url: string) =>
      new Response(
        new Uint8Array(
          url.includes("pilot_helmet") ? gunzipSync(read(url)) : read(url),
        ),
      ),
  );
  const kits: Record<string, Record<string, string>> = {
    ...CHARACTER_COMPONENT_SETS,
  };
  const tiers = CREW_WARDROBE_KITS["uniforms-and-tiers"];
  for (const [label, ids] of Object.entries({
    ...CREW_WARDROBE_KITS,
    t1: tiers.filter((k) => k.startsWith("wardrobe-t1-")),
    t2: tiers.filter((k) => k.startsWith("wardrobe-t2-")),
  })) {
    if (!/^(?:study-eva-|eva-suit|t[12])/.test(label)) continue;
    kits[label] = Object.fromEntries(
      ids.map((id) => [crewWardrobeItem(id)!.slot, id]),
    );
  }
  try {
    const lighting = createConstructionLighting(scene, []);
    const body = crew.root.getChildMeshes();
    lighting.addActor(body);
    const face = body.find((m) => m.material?.name.startsWith("crew.face"))!;
    expect(face.receiveShadows).toBe(false);
    expect(
      body.find((m) => m.material?.name.startsWith("crew.skin"))!
        .receiveShadows,
    ).toBe(true);
    expect(
      lighting.primaryLight.getShadowGenerator()!.getShadowMap()!.renderList,
    ).toContain(face);
    for (const bodyType of ["male", "female"] as const) {
      for (const [id, equippedComponents] of Object.entries(kits)) {
        outfit.apply({
          bodyType,
          hairStyle: "none",
          equippedComponents,
          civilianBase: true,
        });
        await vi.waitFor(() => expect(outfit.pending).toBe(0), {
          timeout: 5000,
          interval: 5,
        });
        const expected = Object.fromEntries(
          Object.entries(equippedComponents).flatMap(([slot, component]) => {
            const part = crewStudyEquipment(
              slot,
              component,
              bodyType === "female",
              id === "scientist" ? "scientist" : undefined,
            );
            return part ? [[slot, part.id]] : [];
          }),
        );
        expect(Object.keys(expected).length, id).toBeGreaterThan(1);
        expect(outfit.armour, id).toMatchObject(expected);
      }
      const wear = async (equippedComponents: Record<string, string>) => {
        outfit.apply({
          bodyType,
          hairStyle: "none",
          civilianBase: true,
          equippedComponents,
        });
        await vi.waitFor(() => expect(outfit.pending).toBe(0), {
          timeout: 5000,
          interval: 5,
        });
      };
      const shown = (id: string) =>
        crew.root
          .getChildMeshes()
          .reduce(
            (sum, m) =>
              sum +
              (m.isEnabled() && m.name.includes(id) ? m.getTotalIndices() : 0),
            0,
          );
      await wear({});
      expect(outfit.armour).toEqual({});
      const base = shown("uniform.civilian");
      expect(base).toBeGreaterThan(0);
      expect(shown("boots.dress")).toBeGreaterThan(0);
      await wear({ chest: "pilot-chest", boots: "pilot-boots" });
      expect(outfit.armour).toEqual({
        chest: "uniform.pilot",
        boots: "boots.flight",
      });
      expect(shown("boots.dress")).toBe(0);
      expect(shown("uniform.civilian")).toBeGreaterThan(0);
      expect(shown("uniform.civilian")).toBeLessThan(base);
      await wear({ uniform: "wardrobe-study-clothing-captain" });
      expect(shown("uniform.civilian")).toBe(0);
      expect(shown("boots.dress")).toBeGreaterThan(0);
      await wear({});
      expect(shown("uniform.civilian")).toBe(base);
      expect(outfit.armour).toEqual({});
    }
    expect(
      warnings.mock.calls.filter(([text]) => String(text).startsWith("Crew")),
    ).toEqual([]);
    outfit.apply({ equippedComponents: {}, hairStyle: "none" });
    expect(outfit.armour).toEqual({});
  } finally {
    warnings.mockRestore();
    vi.unstubAllGlobals();
    outfit.dispose();
    crew.dispose();
    scene.dispose();
    engine.dispose();
  }
}, 30000);

it("loads the original pinned GLB when a pack is missing, invalid or gzip is unavailable", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const file = "parts/armor/armor.helmet.t3@all.glb";
  const source = crewStudyUrl(file);
  const glb = new Uint8Array(read(source));
  const load = SceneLoader.LoadAssetContainerAsync.bind(SceneLoader);
  const sceneLoader = vi
    .spyOn(SceneLoader, "LoadAssetContainerAsync")
    .mockImplementation((root, file, scene, progress, extension) =>
      load(root, file === source ? glb : file, scene, progress, extension),
    );
  const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
  const fetchFile = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response("unexpected index.html"));
  vi.stubGlobal("fetch", fetchFile);
  try {
    for (let i = 0; i < 3; i++) {
      if (i === 2) vi.stubGlobal("DecompressionStream", undefined);
      const part = await loadFlightlinePart(scene, file);
      expect(part.skeletons[0].bones).toHaveLength(34);
      expect(sceneLoader.mock.calls.at(-1)?.[1]).toBe(source);
      part.dispose();
    }
    expect(fetchFile).toHaveBeenCalledTimes(2);
    expect(warnings).toHaveBeenCalledTimes(2);
  } finally {
    warnings.mockRestore();
    sceneLoader.mockRestore();
    vi.unstubAllGlobals();
    scene.dispose();
    engine.dispose();
  }
});

it("keeps a fitted boot out of the deck and both sprint fists below the long fringe", async () => {
  const engine = new NullEngine();
  engine.getDeltaTime = () => 16;
  const scene = new Scene(engine);
  scene.useConstantAnimationDeltaTime = true;
  // Keep the runner in view so Babylon continues refreshing the skinned vertices.
  scene.activeCamera = new FreeCamera("review", new Vector3(0, 1, -12), scene);
  const bytes = (file: string) => new Uint8Array(read(crewStudyUrl(file)));
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("ship", scene),
    bytes(CREW_STUDY.body.file),
    {
      faceAtlas: false,
      studyAnimation: bytes(CREW_STUDY.animation.file),
      gaitAnimation,
    },
  );
  const outfit = createStudyCrewOutfit(scene, crew, { face: false });
  vi.stubGlobal(
    "fetch",
    async (url: string) => new Response(new Uint8Array(read(url))),
  );
  try {
    const look = {
      bodyType: "female" as const,
      outfit: "medic" as const,
      hairStyle: "ponytail" as const,
      equippedComponents: {
        uniform: "wardrobe-uniform-medical",
        boots: "medic-boots",
        gloves: "medic-gloves",
      },
    };
    crew.customize(look);
    outfit.apply(look);
    await vi.waitFor(() => expect(outfit.pending).toBe(0));
    const boots = crew.root
      .getChildMeshes()
      .find((mesh) => mesh.name === "GEO-boots.white-narrow")!;
    expect(boots).toBeDefined();
    const joint = (name: string) =>
      crew.joints.get(name)!.computeWorldMatrix(true).getTranslation();
    let contacts = 0;
    for (let i = 0; i < 100; i++) {
      const moving = i > 0 && i <= 74;
      crew.update({
        moving,
        sprinting: moving,
        seated: false,
        reducedMotion: i === 0,
      });
      if (moving) crew.root.position.z -= SPRINT_SPEED_MPS * 0.016;
      scene.render();
      const headScale = crew.joints.get("head")!.scaling;
      expect(headScale.x).toBeCloseTo(0.86, 5);
      expect(headScale.y).toBeCloseTo(0.95, 5);
      expect(headScale.z).toBeCloseTo(0.9, 5);
      // Verify actual skinned vertices, independently of the IK corner probes.
      const points = boots.getPositionData(true)!;
      const m = boots.computeWorldMatrix(true).m;
      let lowest = Infinity;
      for (let k = 0; k < points.length; k += 3)
        lowest = Math.min(
          lowest,
          points[k] * m[1] +
            points[k + 1] * m[5] +
            points[k + 2] * m[9] +
            m[13],
        );
      // Reduced motion, frame 0, holds the clip without foot placement.
      expect(lowest, "boot clearance at " + i).toBeGreaterThan(
        i === 0 ? -0.005 : -0.003,
      );
      if (moving && lowest < 0.004) contacts++;
      for (const side of ["L", "R"]) {
        const fist = joint("prop." + side),
          head = joint("head");
        if (fist.z < head.z)
          expect(head.y - fist.y, "fringe clearance at " + i).toBeGreaterThan(
            0.16,
          );
      }
    }
    expect(contacts).toBeGreaterThan(10);
  } finally {
    vi.unstubAllGlobals();
    outfit.dispose();
    crew.dispose();
    scene.dispose();
    engine.dispose();
  }
});
it("anchors fitted heavy boots through an abrupt launch, a supported stop and an airborne stop", async () => {
  const engine = new NullEngine();
  engine.getDeltaTime = () => 16;
  const scene = new Scene(engine);
  scene.useConstantAnimationDeltaTime = true;
  // Keep the runner in view so Babylon continues refreshing the skinned vertices.
  scene.activeCamera = new FreeCamera("review", new Vector3(0, 1, -12), scene);
  const bytes = (file: string) => new Uint8Array(read(crewStudyUrl(file)));
  const ship = new TransformNode("moving-deck", scene);
  const crew = await createVoxelCrewVisual(
    scene,
    ship,
    bytes(CREW_STUDY.body.file),
    {
      faceAtlas: false,
      studyAnimation: bytes(CREW_STUDY.animation.file),
      gaitAnimation,
    },
  );
  const outfit = createStudyCrewOutfit(scene, crew, { face: false });
  vi.stubGlobal(
    "fetch",
    async (url: string) => new Response(new Uint8Array(read(url))),
  );
  try {
    const look = {
      bodyType: "female" as const,
      outfit: "marine" as const,
      hairStyle: "none" as const,
      equippedComponents: CHARACTER_COMPONENT_SETS.marine,
    };
    crew.customize(look);
    outfit.apply(look);
    await vi.waitFor(() => expect(outfit.pending).toBe(0), { timeout: 5000 });
    const boots = crew.root
      .getChildMeshes()
      .find((mesh) => mesh.name === "GEO-boots.heavy-narrow")!;
    const bind = boots.getVerticesData(VertexBuffer.PositionKind)!;
    // Deck-frame sole points of each boot, so a heel may roll up over a planted toe.
    let previous: Map<number, [number, number]>[] | undefined;
    let slip = 0,
      contacts = 0;
    for (let i = 0; i < 86; i++) {
      const moving = (i > 7 && i <= 20) || (i > 47 && i <= 65);
      ship.position.x += 0.03;
      ship.rotation.y += 0.008;
      crew.update({
        moving,
        sprinting: moving,
        seated: false,
        reducedMotion: i === 0,
      });
      if (moving) crew.root.position.z -= SPRINT_SPEED_MPS * 0.016;
      scene.render();
      const inverse = ship.computeWorldMatrix(true).clone().invert();
      const points = boots.getPositionData(true)!;
      const m = boots.computeWorldMatrix(true).multiply(inverse).m;
      const heights = [Infinity, Infinity];
      const touching = [0, 1].map(() => new Map<number, [number, number]>());
      for (let k = 0; k < points.length; k += 3) {
        const leg = bind[k] < 0 ? 0 : 1;
        const [x, y, z] = [0, 1, 2].map(
          (axis) =>
            points[k] * m[axis] +
            points[k + 1] * m[axis + 4] +
            points[k + 2] * m[axis + 8] +
            m[axis + 12],
        );
        heights[leg] = Math.min(heights[leg], y);
        if (y < 0.009) touching[leg].set(k, [x, z]);
      }
      // At 6.72 m/s the first burst ends on stance, the second during flight.
      if (i === 20) expect(Math.min(...heights)).toBeLessThan(0.009);
      if (i === 65) expect(Math.min(...heights)).toBeGreaterThan(0.03);
      if ([8, 21, 48, 66].includes(i)) {
        slip = contacts = 0;
      }
      for (const [idx, height] of heights.entries()) {
        expect(height, "boot height at " + i).toBeGreaterThan(
          i === 0 ? -0.005 : -0.004,
        );
        const moved = [...touching[idx]].flatMap(([k, [x, z]]) => {
          const prior = previous?.[idx].get(k);
          return prior ? [Math.hypot(x - prior[0], z - prior[1])] : [];
        });
        if (moved.length) {
          slip += moved.reduce((sum, d) => sum + d, 0) / moved.length;
          contacts++;
        }
      }
      if ([20, 36, 63, 82].includes(i)) {
        expect(contacts).toBeGreaterThan(0);
        expect(
          slip,
          "deck slide in contact window ending at " + i,
        ).toBeLessThan(moving ? 0.015 : 0.16);
      }
      previous = touching;
    }
    expect(crew.root.position.z).toBeCloseTo(-31 * SPRINT_SPEED_MPS * 0.016, 5);
  } finally {
    vi.unstubAllGlobals();
    outfit.dispose();
    crew.dispose();
    scene.dispose();
    engine.dispose();
  }
});
