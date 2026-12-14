import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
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

it.each([
  ["hair.long_ponytail", "medic-back"],
  ["hair.high_ponytail", "pilot-back"],
  ["groom.high_ponytail", "engineer-back"],
] as const)(
  "drapes %s outside %s during motion and restores its exact loose cut after gear swaps",
  async (hairStyle, back) => {
    const engine = new NullEngine();
    engine.getDeltaTime = () => 16;
    const scene = new Scene(engine);
    scene.useConstantAnimationDeltaTime = true;
    scene.activeCamera = new FreeCamera("review", new Vector3(0, 1, -4), scene);
    const crew = await createVoxelCrewVisual(
      scene,
      new TransformNode("deck", scene),
      bytes(crewStudyUrl(CREW_STUDY.body.file)),
      {
        faceAtlas: false,
        studyAnimation: bytes(crewStudyUrl(CREW_STUDY.animation.file)),
      },
    );
    const outfit = createStudyCrewOutfit(scene, crew, { face: false });
    vi.stubGlobal("fetch", async (url: string) => new Response(bytes(url)));
    try {
      const wear = async (equippedComponents: Record<string, string>) => {
        outfit.apply({ bodyType: "female", hairStyle, equippedComponents });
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
      const loose = positions(),
        light = normals();
      await wear({ back });
      const fitted = positions();
      expect(fitted).not.toEqual(loose);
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
        if (moving) crew.root.position.z -= SPRINT_SPEED_MPS * 0.016;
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
              // The field pack's full box includes empty space at the nape.
              // Check the sculpted tail, excluding the scalp and side locks.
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
    } finally {
      vi.unstubAllGlobals();
      outfit.dispose();
      crew.dispose();
      scene.dispose();
      engine.dispose();
    }
  },
);
