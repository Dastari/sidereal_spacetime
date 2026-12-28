import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { farOutside } from "./far-outside";
import { createFlightScale } from "./flight-scale";
import { configureShipBatches } from "./ship-palette";
import { createShipWoundLayer } from "./ship-wounds";

// There is no card here that could build a shader.
vi.spyOn(Mesh.prototype, "isReady").mockReturnValue(true);

/** The own ship: ten plates of single meshes, its merged version and its wounds. */
function ownShip() {
  const engine = new NullEngine();
  Object.assign(engine.getCaps(), {
    textureFloat: true,
    instancedArrays: true,
  });
  const scene = new Scene(engine),
    root = new TransformNode("ship", scene);
  new FreeCamera("camera", Vector3.Zero(), scene);
  new HemisphericLight("sky", Vector3.Up(), scene);
  configureShipBatches(scene);
  for (let i = 0; i < 10; i++) {
    const plate = CreateGround(
      `plate${i}`,
      { width: 14, height: 2.2, subdivisions: 4 },
      scene,
    );
    plate.parent = root;
    plate.position.z = 2.2 * (i - 4.5);
    plate.material = new PBRMaterial(plate.name, scene);
    plate.metadata = { role: "hull" };
  }
  let time = 0,
    picture = 0;
  scene.getFrameId = () => picture;
  const scale = createFlightScale(
      farOutside(root, undefined, () => (time += 10)),
      undefined,
    ),
    layer = createShipWoundLayer(
      ...([scene, root, prefabById("fed.s.wren-plan")!] as const),
      prefabComponentCatalogFor("ship-components-v1@4"),
    );
  return {
    scene,
    /** As many pictures at this size, with these wounds. */
    fly(pixelsPerMetre: number, wounds: string, pictures = 400) {
      for (let i = 0; i < pictures; i++) {
        picture++;
        scale.update(pixelsPerMetre);
        scale.before(wounds);
        layer.set(wounds, picture * 16);
        scale.after(!!layer.shown().ended);
      }
    },
    drawn: () =>
      root
        .getChildMeshes()
        .filter(
          (m) =>
            /^plate/.test(m.name) &&
            m.isEnabled() &&
            m.isVisible &&
            m.layerMask,
        )
        .map((m) => m.name.replace(/\d/, ""))
        .sort(),
  };
}
const whole = Array(10).fill("plate"),
  torn = whole.map((name) => `${name}:torn`);

test("the own ship that is lost far out is torn part by part, and small again when it is saved", () => {
  const { scene, fly, drawn } = ownShip();
  fly(2, "");
  expect(drawn()).toEqual(["plate:formation"]);
  fly(2, "||x", 1200);
  expect(drawn()).toEqual(torn);
  fly(40, "||x", 20);
  expect(drawn()).toEqual(torn);
  fly(2, "");
  expect(drawn()).toEqual(["plate:formation"]);
  fly(40, "", 3);
  expect(drawn()).toEqual(whole);
  scene.dispose();
});

test("a wreck stays a wreck when one flies out and in again", () => {
  const { scene, fly, drawn } = ownShip();
  fly(2, "");
  fly(40, "", 3);
  fly(40, "||x", 1200);
  expect(drawn()).toEqual(torn);
  for (const size of [2, 40, 2, 40]) {
    fly(size, "||x");
    expect(drawn()).toEqual(torn);
  }
  scene.dispose();
});
