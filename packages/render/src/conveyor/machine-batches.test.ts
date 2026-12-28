import { expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { BUILD_MACHINES } from "@sidereal/sim/factory-build";
import { batchMachines } from "./machine-batches";
import { createMachine, type MachineView } from "./machines";

const library = new URL("../../../../assets/art-library/", import.meta.url);
const inline = (path: string) =>
  "data:model/gltf-binary;base64," +
  readFileSync(new URL(path, library)).toString("base64");

/** Every corner that is drawn, sorted, in tenths of a millimetre. */
function corners(meshes: readonly Mesh[], each: (mesh: Mesh) => Matrix[]) {
  const seen: string[] = [];
  const at = new Vector3();
  for (const mesh of meshes) {
    mesh.skeleton?.prepare(true);
    // Hidden pieces on joints lie in one point.
    const p = mesh.skeleton
        ? mesh.getPositionData(true)!
        : mesh.getVerticesData("position")!,
      joint = mesh.skeleton && mesh.getVerticesData("matricesIndices")!;
    for (const matrix of each(mesh))
      for (let i = 0; i < p.length; i += 3) {
        if (
          joint &&
          !mesh
            .skeleton!.bones[joint[(i / 3) * 4]!]!.getLocalMatrix()
            .determinant()
        )
          continue;
        Vector3.TransformCoordinatesFromFloatsToRef(
          p[i]!,
          p[i + 1]!,
          p[i + 2]!,
          matrix,
          at,
        );
        seen.push(
          [mesh.material!.name, at.x, at.y, at.z]
            .map((v) => (typeof v === "number" ? Math.round(v * 500) || 0 : v))
            .join(),
        );
      }
  }
  return seen.sort();
}

test("sixteen machines are drawn together, each where it is and in its own pose", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const root = new TransformNode("line", scene);
  root.position.set(31, 2, -7);
  root.rotation.y = 0.3;
  const kinds = Object.values(BUILD_MACHINES);
  const machines: MachineView[] = [];
  for (let i = 0; i < 16; i++)
    machines.push(
      await createMachine(
        scene,
        inline,
        "federation",
        {
          ...{ id: "m" + i, ...kinds[i % kinds.length]! },
          ...{ x: (i % 4) * 6, y: Math.floor(i / 4) * 5 },
          turns: (i % 4) as 0 | 1 | 2 | 3,
        },
        root,
      ),
    );
  const own = machines.flatMap((m) => m.meshes);
  const together = batchMachines(scene, root, machines);
  const states = ["working", "starved", "power", "damaged"] as const;
  for (const seconds of [3, 40.7]) {
    machines.forEach((m, i) => {
      m.update(seconds, states[i % 4]!, 0.37, 8);
      m.gate("solid_in", (i % 3) / 2);
    });
    const drawn = together.update();
    // 34 to 45 for each machine before, 600 in all. Machines of another make share less.
    expect(drawn).toBeLessThan(75);
    const was = corners(own, (mesh) => {
      const world = mesh.computeWorldMatrix(true);
      return Math.abs(world.determinant()) < 1e-9 ? [] : [world];
    });
    const is = corners(
      together.meshes.filter((m) => m.isEnabled()),
      (mesh) => {
        const world = mesh.computeWorldMatrix(true);
        return mesh.hasThinInstances
          ? mesh.thinInstanceGetWorldMatrices().map((m) => m.multiply(world))
          : [world];
      },
    );
    // A camera leaves a line out by this box, so all of the line must be in it.
    for (const mesh of together.meshes.filter((m) => m.skeleton)) {
      const { minimum, maximum } = mesh.getBoundingInfo().boundingBox,
        p = mesh.getPositionData(true)!;
      expect(p.some((v, i) => v && v < minimum.asArray()[i % 3]!)).toBe(false);
      expect(p.some((v, i) => v && v > maximum.asArray()[i % 3]!)).toBe(false);
    }
    expect(is.length).toBe(was.length);
    // Rounding may differ in the last place.
    const other = new Set(was);
    expect(is.filter((c) => !other.has(c)).length).toBeLessThan(is.length / 50);
  }
  // Only the shared meshes reach a camera; the own ones stay for picking and outlines.
  expect(own.every((m) => m.layerMask === 0 && m.isEnabled())).toBe(true);
  together.dispose();
  scene.dispose();
  engine.dispose();
}, 60_000);
