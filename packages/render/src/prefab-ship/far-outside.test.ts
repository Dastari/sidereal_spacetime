import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { SHIP_PIECE } from "./cut-piece";
import { farOutside } from "./far-outside";
import { configureShipBatches } from "./ship-palette";

// There is no card here that could build a shader.
vi.spyOn(Mesh.prototype, "isReady").mockReturnValue(true);

interface Middle {
  active: boolean;
  sources: Set<Mesh>;
}
/** Ten plates in a row of twenty metres on a ship that lies far out and turned, with a gun and a window. */
function ship(engines = 0, middle?: (plates: Mesh[]) => Middle) {
  const engine = new NullEngine();
  engine.getCaps().textureFloat = true;
  const scene = new Scene(engine),
    root = new TransformNode("ship", scene);
  new FreeCamera("camera", Vector3.Zero(), scene);
  configureShipBatches(scene);
  root.position.set(4000, 0, -900);
  root.rotation.y = 1;
  const box = (name: string, x: number, metadata: object = {}) => {
    const mesh = CreateBox(name, {}, scene),
      paint = new PBRMaterial(name, scene);
    paint.metallic = 0;
    if (x === 1) {
      paint.metadata = { moldedFinish: "plastic-dark" };
      paint.roughness = 0.38;
    }
    paint.albedoColor = new Color3(x / 10, 0, 0);
    mesh.parent = root;
    mesh.position.x = 2 * x;
    mesh.material = paint;
    mesh.metadata = metadata;
    return mesh;
  };
  const plates = Array.from({ length: 10 }, (_, i) => box(`plate${i}`, i)),
    gun = box("gun", 3, { orbitalJoint: "yaw" }),
    pane = box("pane", 4);
  pane.material!.alpha = 0.3;
  const lamps = Array.from({ length: engines }, (_, i) => {
    const mesh = box(`lamp${i}`, i, {
        authoredStudy: {},
        driveSource: `mount-${i}`,
      }),
      light = mesh.material as PBRMaterial;
    light.name = `emit_a@high.00${i}`;
    light.metadata = { moldedFinish: "emissive" };
    light.backFaceCulling = false;
    light.twoSidedLighting = true;
    return mesh;
  });
  const detail = middle?.(plates);
  // Each part of the work gets a picture of its own.
  let clock = 0;
  const far = farOutside(root, detail, () => (clock += 10))!;
  const frames = (scale: number, n: number) => {
    let changes = 0;
    for (let i = 0; i < n; i++) if (far.update(scale)) changes++;
    return changes;
  };
  const drawn = () =>
    root
      .getChildMeshes()
      .filter((m) => m.isEnabled() && m.isVisible && m.layerMask)
      .map((m) => m.name)
      .sort();
  return {
    engine,
    scene,
    root,
    plates,
    lamps,
    gun,
    pane,
    far,
    frames,
    drawn,
    detail,
  };
}

test("a ship that is small in the picture is one mesh, with its gun and window beside it", () => {
  const { engine, plates, far, frames, drawn } = ship(),
    whole = drawn();
  // Near: nothing is made.
  expect(frames(40, 50)).toBe(0);
  // Small: made over many pictures, then shown once.
  expect(frames(2, 3)).toBe(0);
  expect(drawn()).toEqual(whole);
  expect(frames(2, 60)).toBe(1);
  expect(drawn()).toEqual(["gun", "pane", "plate0:formation"]);
  // In the frame of the ship, wherever that lies.
  const mesh = plates[0]!
      .parent!.getChildMeshes()
      .find(({ name }) => name.endsWith(":formation")) as Mesh,
    { minimum, maximum } = mesh.getBoundingInfo().boundingBox;
  expect(minimum.x).toBeCloseTo(-0.5);
  expect(maximum.x).toBeCloseTo(18.5);
  expect(maximum.z).toBeCloseTo(0.5);
  // Near again: every part as it was.
  expect(frames(40, 1)).toBe(1);
  expect(drawn()).toEqual(whole);
  // Each part keeps its finish: the row of dark plastic is the second one.
  const alpha = mesh.getVerticesData("color")!;
  expect(alpha[3]).toBe(1);
  expect(alpha[7 + 4 * 24]).toBeCloseTo(15 / 16);
  // The mesh is kept, so the next time it is there at once.
  expect(frames(2, 1)).toBe(1);
  far.dispose();
  expect(drawn()).toEqual(whole);
  engine.dispose();
});

test("a small ship that loses a part or gets new paint is itself again, and merged anew later", () => {
  const { engine, plates, frames, drawn } = ship();
  frames(2, 70);
  expect(drawn()).toHaveLength(3);
  plates[5]!.setEnabled(false);
  expect(frames(2, 3)).toBe(1);
  expect(drawn()).toHaveLength(11);
  expect(frames(2, 200)).toBe(1);
  expect(drawn()).toHaveLength(3);
  (plates[2]!.material as PBRMaterial).albedoColor = Color3.Green();
  frames(2, 3);
  expect(drawn()).toHaveLength(11);
  // Triangles taken out of a merged part.
  frames(2, 200);
  plates[1]!.setIndices([0, 1, 2]);
  frames(2, 3);
  expect(drawn()).toHaveLength(11);
  engine.dispose();
});

test("the lamps of the engines are one mesh that follows the light of each", () => {
  const { engine, scene, lamps, frames, drawn } = ship(3);
  frames(2, 90);
  expect(drawn()).toEqual([
    "formation-lights",
    "gun",
    "pane",
    "plate0:formation",
  ]);
  const mesh = scene.getMeshByName("formation-lights")!,
    update = vi.spyOn(
      (mesh.material as PBRMaterial).emissiveTexture as unknown as {
        update(data: Float32Array): void;
      },
      "update",
    );
  (lamps[1]!.material as PBRMaterial).emissiveColor.set(0.5, 0, 0);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  // One slot for each lamp: the first is dark still.
  expect([...update.mock.calls[0]![0]].slice(0, 5)).toEqual([0, 0, 0, 1, 0.5]);
  // The light of an engine is no reason to be itself again.
  expect(frames(2, 20)).toBe(0);
  engine.dispose();
});

test("the hull of the middle distance that comes later is not drawn as well", () => {
  const { engine, root, plates, detail, frames, drawn } = ship(0, (plates) => ({
    active: false,
    sources: new Set(plates),
  }));
  frames(2, 500);
  expect(drawn()).toHaveLength(3);
  const hull = plates[0]!.clone("hull");
  hull.parent = root;
  hull.layerMask = 0x0fffffff;
  hull.metadata = { helmDetail: true };
  for (const plate of plates) plate.setEnabled(false);
  detail!.active = true;
  frames(2, 1);
  expect(drawn()).toHaveLength(3);
  frames(9, 1);
  expect(drawn()).toEqual(["gun", "hull", "pane"]);
  engine.dispose();
});

test("a ship that goes away while it is being merged leaves nothing behind", () => {
  const { engine, scene, root, frames, far } = ship(3),
    before = root.getChildMeshes().length;
  for (let i = 0; i < 60; i++) {
    frames(2, 1);
    if (scene.getMeshByName("plate0:formation")) break;
  }
  far.dispose();
  expect(root.getChildMeshes()).toHaveLength(before);
  expect(scene.getMeshByName("plate0:formation")).toBeNull();
  engine.dispose();
});

test("parts in another light are a mesh of their own, in the same light as before", () => {
  const { engine, scene, plates, frames } = ship();
  const star = new HemisphericLight("star", Vector3.Up(), scene),
    fill = new HemisphericLight("fill", Vector3.Up(), scene);
  fill.excludedMeshes = plates.slice(0, 6);
  frames(2, 90);
  const lights = (name: string) =>
    scene
      .getMeshByName(`${name}:formation`)!
      .lightSources.filter((l) => l === star || l === fill)
      .map((l) => l.name);
  expect(lights("plate0")).toEqual(["star"]);
  expect(lights("plate6")).toEqual(["star", "fill"]);
  engine.dispose();
});

test("a part whose paint has values of its own keeps that paint", () => {
  const { engine, plates, frames, drawn } = ship();
  (plates[1]!.material as PBRMaterial).metallic = 1;
  frames(2, 90);
  expect(drawn()).toEqual(["gun", "pane", "plate0:formation", "plate1"]);
  engine.dispose();
});

test("a part without paint, a piece that flies off and a part that is thrown away meanwhile do not stop the merging", () => {
  const { engine, plates, frames, drawn } = ship();
  plates[1]!.material = null;
  // It drifts away from the ship, so it cannot stand still in the hull.
  plates[3]!.name = SHIP_PIECE;
  // While the others are being read, one goes with its paint.
  frames(2, 3);
  plates[8]!.dispose(false, true);
  expect(() => frames(2, 60)).not.toThrow();
  expect(drawn()).toContain("plate0");
  frames(2, 120);
  expect(drawn()).toEqual([
    "gun",
    "pane",
    "plate0:formation",
    "plate1",
    SHIP_PIECE,
  ]);
  engine.dispose();
});

test("the shutters of a ship that runs dark keep their slats", () => {
  const { engine, scene, plates, frames, drawn } = ship();
  for (const n of [3, 4]) {
    const paint = plates[n]!.material as PBRMaterial;
    paint.albedoColor = Color3.White();
    paint.albedoTexture = new Texture(null, scene);
  }
  frames(2, 70);
  expect(drawn()).toEqual([
    "gun",
    "pane",
    "plate0:formation",
    "plate3",
    "plate4",
  ]);
  engine.dispose();
});
