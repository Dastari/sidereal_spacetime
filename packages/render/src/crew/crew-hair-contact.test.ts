import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { SPRINT_SPEED_MPS } from "@sidereal/sim";
import { expect, it, vi } from "vitest";
import { createStudyCrewOutfit } from "./crew-study-outfit";
import { createVoxelCrewVisual } from "./voxel-crew";

const bytes = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        "../../../../assets/runtime/" + url.slice("/assets/".length),
        import.meta.url,
      ),
    ),
  );

// Exercise the same cloned skeleton as the in-game local and remote crew.
const bodyUrl =
  "data:model/gltf-binary;base64," +
  Buffer.from(bytes(crewStudyUrl(CREW_STUDY.body.file))).toString("base64");

async function reviewCrew() {
  const engine = new NullEngine();
  engine.getDeltaTime = () => 16;
  const scene = new Scene(engine);
  scene.useConstantAnimationDeltaTime = true;
  scene.activeCamera = new FreeCamera("review", new Vector3(0, 1, -4), scene);
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("deck", scene),
    bodyUrl,
    {
      shared: true,
      faceAtlas: false,
      studyAnimation: bytes(crewStudyUrl(CREW_STUDY.animation.file)),
      gaitAnimation: bytes(crewGaitUrl(CREW_GAITS.file)),
    },
  );
  const outfit = createStudyCrewOutfit(scene, crew, { face: false });
  vi.stubGlobal("fetch", async (url: string) => new Response(bytes(url)));
  return {
    crew,
    scene,
    outfit,
    dispose() {
      vi.unstubAllGlobals();
      outfit.dispose();
      crew.dispose();
      scene.dispose();
      engine.dispose();
    },
  };
}

it("keeps the braid tails animated under open caps and hides them under a flapped hard hat and full helmets", async () => {
  const { crew, outfit, scene, dispose } = await reviewCrew();
  try {
    const hair = () =>
      crew.root
        .getChildMeshes()
        .filter(
          (mesh) => mesh.name.includes("hair.braids") && mesh.isEnabled(),
        );
    const wear = async (helmet?: string) => {
      outfit.apply({
        hairStyle: "hair.braids",
        equippedComponents: helmet ? { helmet, visor: "engineer-visor" } : {},
      });
      await vi.waitFor(() => expect(outfit.pending).toBe(0), {
        interval: 5,
        timeout: 5000,
      });
    };
    for (const hat of [
      "captain-helmet",
      "security-helmet",
      "mechanic-helmet",
      "salvage-helmet",
    ]) {
      await wear(hat);
      const mesh = hair()[0];
      const vertices = mesh.getVerticesData("position")!;
      let bottom = Infinity,
        top = -Infinity;
      for (let i = 0; i < vertices.length; i += 3) {
        if (vertices[i + 2] > 5 / 32)
          bottom = Math.min(bottom, vertices[i + 1]);
        top = Math.max(top, vertices[i + 1]);
      }
      expect(bottom).toBeLessThan(35 / 32);
      expect(top).toBeLessThan(53 / 32);
      // Measure the skinned tips in model space while the wearer turns in place.
      crew.update({ moving: false, seated: false, reducedMotion: true });
      scene.render();
      const before = Float32Array.from(mesh.getPositionData(true)!);
      crew.update({ moving: false, seated: false });
      for (let i = 0; i < 10; i++) {
        crew.root.rotation.y += 0.05;
        scene.render();
      }
      const after = mesh.getPositionData(true)!;
      let swing = 0;
      for (let i = 0; i < vertices.length; i += 3)
        if (vertices[i + 1] < 35 / 32)
          swing = Math.max(swing, Math.abs(before[i] - after[i]));
      expect(swing, hat).toBeGreaterThan(0.025);
    }
    for (const helmet of ["engineer-helmet", "medic-helmet", "pilot-helmet"]) {
      await wear(helmet);
      expect(hair(), helmet).toHaveLength(0);
      await wear("captain-helmet");
      expect(hair().length).toBeGreaterThan(0);
    }
    await wear();
    expect(hair().length).toBeGreaterThan(0);
  } finally {
    dispose();
  }
});

it.each([
  ["hair.braids", "medic-back", undefined],
  ["hair.braids", "medic-back", "captain-helmet"],
  ["hair.braids", "mechanic-back", "mechanic-helmet"],
  ["hair.braids", "mechanic-back", undefined],
  ["hair.long_ponytail", "medic-back", undefined],
  ["hair.high_ponytail", "pilot-back", undefined],
  ["groom.high_ponytail", "mechanic-back", undefined],
] as const)(
  "drapes %s outside %s with headwear %s during motion and restores its exact loose cut after gear swaps",
  async (hairStyle, back, helmet) => {
    const { crew, scene, outfit, dispose } = await reviewCrew();
    try {
      const wear = async (equippedComponents: Record<string, string>) => {
        outfit.apply({
          bodyType: "female",
          hairStyle,
          equippedComponents: { helmet, ...equippedComponents },
        });
        await vi.waitFor(() => expect(outfit.pending).toBe(0), {
          interval: 5,
          timeout: 5000,
        });
      };
      await wear({});
      const hair = crew.root
        .getChildMeshes()
        .find((m) => m.name.includes(hairStyle))!;
      const positions = () =>
        Float32Array.from(hair.getVerticesData("position")!);
      const normals = () => Float32Array.from(hair.getVerticesData("normal")!);
      const weights = () =>
        Float32Array.from(hair.getVerticesData("matricesWeights")!);
      const indices = () =>
        Float32Array.from(hair.getVerticesData("matricesIndices")!);
      const originalWeights = weights(),
        originalIndices = indices();
      const loose = positions(),
        light = normals();
      await wear({ back });
      const fitted = positions();
      expect(fitted).not.toEqual(loose);
      if (hairStyle === "hair.braids") {
        // An arc that clears the pack can still pull the roots through a cap.
        // Preserve the binding and require a hanging section below the rim.
        let rootDrift = 0,
          bottom = Infinity,
          looseBottom = Infinity,
          backEdge = -Infinity;
        for (let i = 0; i < fitted.length; i += 3) {
          if (loose[i + 1] >= 50 / 32) {
            for (let j = 0; j < 3; j++)
              rootDrift = Math.max(
                rootDrift,
                Math.abs(loose[i + j] - fitted[i + j]),
              );
          }
          if (loose[i + 1] < 32 / 32 && loose[i + 2] > 9 / 32) {
            bottom = Math.min(bottom, fitted[i + 1]);
            looseBottom = Math.min(looseBottom, loose[i + 1]);
            backEdge = Math.max(backEdge, fitted[i + 2]);
          }
        }
        expect(rootDrift).toBe(0);
        // The tails still hang: they ride over the pack, not up in the air.
        expect(bottom - looseBottom).toBeLessThan(4 / 32);
        expect(backEdge).toBeLessThan(22 / 32);
        expect(weights()).not.toEqual(originalWeights);
      }
      const pack = crew.root
        .getChildMeshes()
        .filter((m) => m.name.includes("GEO-back.") && m.isEnabled());
      expect(pack.length).toBeGreaterThan(0);
      // Each pack is rigid on the chest. Test the moving hair in that frame
      // against its full skinned box, including the buckles and trim.
      const chest = crew.joints.get("chest")!;
      const point = Vector3.Zero(),
        lo = new Vector3(Infinity, Infinity, Infinity),
        hi = lo.scale(-1);
      let inside = 0;
      for (let frame = 0; frame < 42; frame++) {
        const moving = frame > 7 && frame <= 29;
        crew.update({
          moving,
          seated: false,
          sprinting: moving,
          reducedMotion: frame === 0,
        });
        if (moving) {
          crew.root.position.z -= SPRINT_SPEED_MPS * 0.016;
          crew.root.rotation.y += 0.05;
        }
        scene.render();
        const inv = chest.computeWorldMatrix(true).clone().invert();
        for (const mesh of frame === 0 ? [...pack, hair] : [hair]) {
          const matrix = mesh.computeWorldMatrix(true).multiply(inv);
          const vertices = mesh.getPositionData(true)!;
          for (let i = 0; i < vertices.length; i += 3) {
            Vector3.TransformCoordinatesFromFloatsToRef(
              vertices[i],
              vertices[i + 1],
              vertices[i + 2],
              matrix,
              point,
            );
            if (mesh === hair) {
              // The mechanic pack's full box includes empty space at the nape.
              // Check the hanging tail, excluding the scalp and side locks.
              if (back === "mechanic-back" && loose[i + 2] <= 9.8 / 32)
                continue;
              if (
                hairStyle === "groom.high_ponytail" &&
                loose[i + 2] <= 10 / 32
              )
                continue;
              if (
                point.x > lo.x &&
                point.x < hi.x &&
                point.y > lo.y &&
                point.y < hi.y &&
                point.z > lo.z &&
                point.z < hi.z
              )
                inside++;
            } else {
              lo.minimizeInPlace(point);
              hi.maximizeInPlace(point);
            }
          }
        }
      }
      expect(inside, hairStyle).toBe(0);
      await wear({ back, visor: "engineer-visor" });
      await wear({ back });
      expect(positions()).toEqual(fitted);
      await wear({});
      expect(positions()).toEqual(loose);
      expect(normals()).toEqual(light);
      expect(weights()).toEqual(originalWeights);
      expect(indices()).toEqual(originalIndices);
    } finally {
      dispose();
    }
  },
);

it.each(["hair.braids", "hair.long_ponytail", "groom.high_ponytail"] as const)(
  "tucks %s in under every pack that rises behind the head and lets it down again",
  async (hairStyle) => {
    const { crew, outfit, dispose } = await reviewCrew();
    try {
      const wear = async (equippedComponents: Record<string, string>) => {
        outfit.apply({ bodyType: "female", hairStyle, equippedComponents });
        await vi.waitFor(() => expect(outfit.pending).toBe(0), {
          interval: 5,
          timeout: 5000,
        });
        const meshes = crew.root.getChildMeshes().filter((m) => m.isEnabled());
        const reach = (match: RegExp, axis: 1 | 2, side: 1 | -1) => {
          let most = -Infinity;
          for (const mesh of meshes.filter((m) => match.test(m.name))) {
            const p = mesh.getVerticesData("position")!;
            for (let i = axis; i < p.length; i += 3)
              most = Math.max(most, side * p[i] * 32);
          }
          return side * most;
        };
        return {
          hairBack: reach(/GEO-(hair|groom)\./, 2, 1),
          packTop: reach(/GEO-(armor\.)?back\./, 1, 1),
        };
      };
      const down = await wear({});
      expect(down.hairBack).toBeGreaterThan(12);
      for (const back of [
        "engineer-back",
        "security-back",
        "salvage-back",
        "marine-back",
        "wardrobe-suit-pack",
      ]) {
        const { hairBack, packTop } = await wear({ back });
        expect(packTop, back).toBeGreaterThan(44);
        expect(hairBack, back).toBeLessThan(10);
      }
      for (const back of [
        "captain-back",
        "medic-back",
        "pilot-back",
        "scout-back",
        "recon-back",
        "scientist-back",
        "mechanic-back",
        "wardrobe-t1-back",
        "wardrobe-t2-back",
      ]) {
        const { hairBack, packTop } = await wear({ back });
        expect(packTop, back).toBeLessThanOrEqual(44);
        expect(hairBack, back).toBeGreaterThan(12);
      }
      expect((await wear({})).hairBack).toBe(down.hairBack);
    } finally {
      dispose();
    }
  },
);
