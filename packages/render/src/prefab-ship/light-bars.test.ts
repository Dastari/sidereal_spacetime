import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { expect, test, vi } from "vitest";
import { prefabById, SHIP_LIGHT_BARS } from "@sidereal/content/prefabs";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { createShipLightBars } from "./light-bars";

test("one mesh carries the bars of all Watch ships and follows them", () => {
  const scene = new Scene(new NullEngine());
  const onMesh = vi.fn();
  const bars = createShipLightBars(scene, onMesh);
  const patrol = prefabById("cw.s.patrol")!,
    root = new TransformNode("ship", scene),
    other = new TransformNode("other", scene);
  // A ship without a bar costs nothing.
  expect(
    bars.update([{ doc: prefabById("fed.s.wren")!, root: other }], 0, false),
  ).toBe(false);
  expect(onMesh).not.toHaveBeenCalled();

  const ships = [
    { doc: patrol, root },
    { doc: prefabById("cw.m.cutter")!, root: other },
  ];
  expect(bars.update(ships, 0, false)).toBe(true);
  expect(onMesh).toHaveBeenCalledOnce();
  const mesh = onMesh.mock.calls[0]![0] as Mesh;
  expect(mesh.thinInstanceCount).toBe(2);
  // The public getter keeps the first matrices it was asked for.
  const place = () =>
    Matrix.FromArray(mesh._thinInstanceDataStorage.matrixData!);
  const [x, y, z] = SHIP_LIGHT_BARS[patrol.id]!,
    [ox, oy] = prefabOrigin(patrol);
  // Fore of a ship is render -z, port is render -x.
  const at = place().getTranslation();
  expect(at.x).toBeCloseTo(-(y - oy));
  expect(at.y).toBeCloseTo(z);
  expect(at.z).toBeCloseTo(-(x - ox));
  // The red lamp (+x of the model) is on the port side.
  expect(Vector3.TransformNormal(Vector3.Right(), place()).x).toBeCloseTo(-1);

  root.position.set(50, 0, 20);
  expect(bars.update(ships, 16, false)).toBe(false);
  expect(place().getTranslation().x).toBeCloseTo(at.x + 50);
  expect(bars.update([], 32, false)).toBe(true);
  expect(mesh.isVisible).toBe(false);
  bars.dispose();
  expect(mesh.isDisposed()).toBe(true);
});
