import { afterEach, describe, expect, it } from "vitest";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { DOOR_FLOOR_M } from "../prefab-ship/doors";
import { createEvaCollars, type EvaCollarSceneState } from "./eva-collars";

const link: EvaCollarSceneState = {
  id: "a",
  a: { localX: 3, localY: 1 },
  b: { localX: 3, localY: 3.4 },
  widthM: 1.25,
  pressurized: true,
};

describe("visible docking collar", () => {
  let engine: NullEngine;
  function setup() {
    engine = new NullEngine();
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const ship = new TransformNode("ship", scene);
    const collars = createEvaCollars(scene, ship);
    return { scene, ship, collars };
  }
  afterEach(() => engine.dispose());

  it("fits both hatch centres and follows the rotating ship without rebuilding the sleeve", () => {
    const { scene, ship, collars } = setup();
    ship.position.set(3, 0, -8);
    ship.rotation.y = 1.14;
    collars.update([link]);
    const mesh = scene.meshes[0];
    const buffer = mesh.getVertexBuffer(VertexBuffer.PositionKind);
    for (const b of [
      link.b,
      { localX: -2, localY: 3 },
      { localX: 5, localY: 1 },
    ]) {
      collars.update([{ ...link, b }]);
      const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      const world = mesh.computeWorldMatrix(true);
      for (const [z, p] of [
        [0, link.a],
        [1, b],
      ] as const) {
        const expected = Vector3.TransformCoordinates(
          new Vector3(p.localX, DOOR_FLOOR_M, -p.localY),
          ship.getWorldMatrix(),
        );
        for (const sign of [-1, 1]) {
          const corner = new Vector3(sign * (link.widthM / 2 - 0.12), 0, z);
          let found = false;
          for (let i = 0; i < positions.length; i += 3) {
            if (
              Vector3.Distance(Vector3.FromArray(positions, i), corner) < 1e-5
            )
              found = true;
          }
          expect(found).toBe(true);
        }
        const actual = Vector3.TransformCoordinates(
          new Vector3(0, 0, z),
          world,
        );
        expect(Vector3.Distance(actual, expected)).toBeLessThan(1e-5);
      }
      expect(mesh.getVertexBuffer(VertexBuffer.PositionKind)).toBe(buffer);
      expect(scene.meshes).toEqual([mesh]);
    }
    expect(mesh.isPickable).toBe(false);
    collars.dispose();
  });

  it("changes seal colour, shares one material and drops stale or invalid pairs", () => {
    const { scene, collars } = setup();
    const other = { ...link, id: "b", widthM: 2.5, pressurized: false };
    collars.update([link, other]);
    const [a, b] = scene.meshes;
    expect(a.material).toBe(b.material);
    const colors = (mesh: typeof a) =>
      mesh.getVerticesData(VertexBuffer.ColorKind)!;
    expect(colors(a)).not.toEqual(colors(b));
    collars.update([{ ...link, pressurized: false }, other]);
    expect(colors(a)).toEqual(colors(b));
    collars.update([{ ...link, b: link.a }, other]);
    expect(a.isDisposed()).toBe(true);
    expect(b.isDisposed()).toBe(false);
    collars.update([{ ...other, widthM: NaN }]);
    expect(scene.meshes).toHaveLength(0);
    collars.update([link]);
    collars.update([]);
    expect(scene.meshes).toHaveLength(0);
    collars.update([link]);
    collars.dispose();
    expect(scene.meshes).toHaveLength(0);
    expect(scene.getMaterialByName("eva-collar")).toBeNull();
  });
});
