import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { quietMeshes } from "../shader-keeping";
import { createRemoteDarkness, darkCover } from "./remote-dark";

function fixture() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const source = (name: string) => {
    const mesh = CreateBox(`source:${name}`, {}, scene);
    mesh.isVisible = false;
    mesh.material = new PBRMaterial(name, scene);
    return mesh;
  };
  const ship = (id: string, parts: Mesh[]) => {
    const root = new TransformNode(id, scene);
    const instances = parts.map((part) => {
      const made = part.createInstance(`${id}--${part.material!.name}`);
      made.parent = root;
      made.isVisible = true;
      return made;
    });
    return { root, instances };
  };
  const twin = (mesh: InstancedMesh) =>
    mesh.getChildMeshes().find((m) => m.metadata?.runningDark) as
      InstancedMesh | undefined;
  return { engine, scene, source, ship, twin };
}

test("only lamps and windows change, never doors, fault lamps or paint", () => {
  const { engine, scene, source, ship, twin } = fixture();
  const cover = (name: string) => darkCover(source(name));
  for (const name of [
    "emit_a",
    "emit_b@low.002",
    "prefab-federation-emit_c",
    "scr_blue@mid",
    "ion",
    "formation-lights",
  ])
    expect(cover(name), name).toBe("lamp");
  for (const name of ["glass", "glass_dark.001", "prefab-umbra-glass"])
    expect(cover(name), name).toBe("glass");
  for (const name of [
    "emit_r@high",
    "access.cyan",
    "primary.004",
    "formation-paint",
    "iron",
    "SR_decal_wf011",
  ])
    expect(cover(name), name).toBeUndefined();
  const joint = source("formation-paint");
  (joint.material as PBRMaterial).emissiveTexture =
    RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene);
  expect(darkCover(joint)).toBe("joint");
  const far = source("formation-relief");
  expect(darkCover(far)).toBeUndefined();
  // The hull keeps its paint; only the points of light at its engines go out.
  const unlit = new PBRMaterial("formation-relief-unlit", scene);
  const { root, instances } = ship("dark", [far]);
  const look = createRemoteDarkness(scene);
  look.apply(root, "federation", true);
  // The crudest version is painted while the ship is already dark.
  far.material = new PBRMaterial("formation-relief", scene);
  far.metadata = { unlit };
  look.apply(root, "federation", true);
  expect(twin(instances[0]!)!.sourceMesh.material).toBe(unlit);
  engine.dispose();
});

test("one dark ship loses its lamps while its sister keeps them, through detail levels and back", () => {
  const { engine, scene, source, ship, twin } = fixture();
  const parts = ["emit_a", "glass", "primary"].map(source);
  const dark = ship("dark", parts),
    sister = ship("sister", parts);
  const [lamp, pane, hull] = dark.instances;
  lamp!.position.set(3, 1, -2);
  lamp!.scaling.setAll(2);
  const look = createRemoteDarkness(scene);
  look.apply(dark.root, "federation", true);
  look.apply(sister.root, "federation", false);
  const cover = twin(lamp!)!;
  expect(lamp!.layerMask).toBe(0);
  expect(cover.layerMask).not.toBe(0);
  const { emissiveColor } = cover.sourceMesh.material as PBRMaterial;
  expect(emissiveColor.equalsToFloats(0, 0, 0)).toBe(true);
  expect(cover.sourceMesh.geometry).toBe(lamp!.sourceMesh.geometry);
  expect(
    Vector3.Distance(
      cover.computeWorldMatrix(true).getTranslation(),
      lamp!.computeWorldMatrix(true).getTranslation(),
    ),
  ).toBeLessThan(1e-6);
  expect(twin(pane!)!.sourceMesh.material).not.toBe(cover.sourceMesh.material);
  expect(twin(hull!)).toBeUndefined();
  expect(hull!.layerMask).not.toBe(0);
  for (const mesh of sister.instances) {
    expect(mesh.layerMask).not.toBe(0);
    expect(twin(mesh)).toBeUndefined();
  }
  // Repeating it every frame makes nothing new.
  const count = scene.meshes.length;
  look.apply(dark.root, "federation", true);
  expect(scene.meshes).toHaveLength(count);
  // A detail level that hides its part hides the twin with it.
  lamp!.isVisible = false;
  look.apply(dark.root, "federation", true);
  expect(cover.isVisible).toBe(false);
  lamp!.isVisible = true;
  // A detail level that loads later goes dark too.
  const late = parts[0]!.createInstance("late");
  late.parent = dark.root;
  look.apply(dark.root, "federation", true);
  expect(late.layerMask).toBe(0);
  look.apply(dark.root, "federation", false);
  expect(lamp!.layerMask).not.toBe(0);
  expect(cover.isEnabled()).toBe(false);
  expect(late.layerMask).not.toBe(0);
  // Again, with the same twin.
  look.apply(dark.root, "federation", true);
  expect(twin(lamp!)).toBe(cover);
  expect(cover.isEnabled()).toBe(true);
  // Leaving the detail level takes the twins along.
  dark.root.dispose();
  expect(cover.isDisposed()).toBe(true);
  const unlit = cover.sourceMesh;
  parts[0]!.dispose();
  expect(unlit.isDisposed()).toBe(true);
  look.dispose();
  expect(scene.meshes.some((m) => m.name.endsWith(":dark"))).toBe(false);
  expect(scene.materials.some((m) => m.name.startsWith("remote-dark:"))).toBe(
    false,
  );
  engine.dispose();
});

test("the shaders for lamps out are built before, also for parts with colours in their corners", () => {
  const { engine, scene } = fixture(),
    darkness = createRemoteDarkness(scene),
    boxes = quietMeshes(scene);
  expect(boxes.map((box) => box.isVerticesDataPresent("color")).sort()).toEqual(
    [false, true],
  );
  expect(quietMeshes(scene)).toEqual(boxes);
  darkness.dispose();
  expect(boxes.every((box) => box.isDisposed())).toBe(true);
  expect(quietMeshes(scene)).toEqual([]);
  engine.dispose();
});
