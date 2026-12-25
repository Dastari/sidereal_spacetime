import { readdirSync, readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import { createJumpGates, type JumpGateState } from "./index";

const FOLDER = new URL(
  "../../../../assets/runtime/station/kit-r001/",
  import.meta.url,
);
const kit = createStationKit(
  readdirSync(FOLDER)
    .filter((name) => name.endsWith(".glb"))
    .flatMap((name) => {
      const file = readFileSync(new URL(name, FOLDER));
      return readStationKitFile(
        file.buffer.slice(
          file.byteOffset,
          file.byteOffset + file.byteLength,
        ) as ArrayBuffer,
      );
    }),
);

it("the gate at the other end of a jump needs no new triangles", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    gates = createJumpGates(scene, { kit: () => Promise.resolve(kit) }),
    gate = (id: string, x: number): JumpGateState => ({
      ...{ id, look: "ring", factionId: "", x, y: 0, heading: 0 },
      ...{ phase: "standby", elapsed: 0, length: 1, busy: false },
      ...{ arriving: 0, shipId: "" },
    }),
    solids = (id: string) =>
      (
        scene.getTransformNodeByName(`jump-gate:${id}`)?.getChildMeshes() ?? []
      ).filter((mesh) => /^jump-gate(-ring)?(#|$)/.test(mesh.name)) as Mesh[];
  gates.update([gate("here", 0)], { x: 0, y: 0 }, 1);
  await Promise.resolve();
  gates.update([gate("here", 0)], { x: 0, y: 0 }, 2);
  const before = solids("here").map((mesh) => mesh.geometry);
  expect(before.length).toBeGreaterThan(1);
  // The ship is thrown: this gate is far away, the other one near.
  gates.update([gate("there", 9e6)], { x: 9e6, y: 0 }, 3);
  expect(solids("here")).toEqual([]);
  expect(solids("there").map((mesh) => mesh.geometry)).toEqual(before);
  expect(solids("there").every((mesh) => mesh.isEnabled(false))).toBe(true);
  // Nothing of them stays for long.
  gates.update([], { x: 0, y: 0 }, 100);
  expect(scene.meshes).toHaveLength(0);
  gates.dispose();
  scene.dispose();
  engine.dispose();
});
