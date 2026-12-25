import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { createShipWoundLayer, hullOutward } from "./ship-wounds";

const doc = prefabById("fed.s.wren")!,
  catalog = prefabComponentCatalogFor("ship-components-v1@4");

test("the wounds of all ships are instances of the same meshes and follow the row", () => {
  const scene = new Scene(new NullEngine());
  const ships = [0, 40].map((x) => {
    const root = new TransformNode("ship", scene);
    root.position.x = x;
    const hull = MeshBuilder.CreateBox("hull", { size: 7, height: 5 }, scene);
    hull.parent = root;
    return createShipWoundLayer(scene, root, doc, catalog, {
      exteriorOnly: true,
    });
  });
  const row = "55,31 -56,-1|turret";
  for (const ship of ships) {
    expect(ship.set(row, 0)).toBe(true);
    // A few looks for the surface of each hole; then everything stands and the picture can rest.
    let frames = 0;
    while (ship.set(row, 16) && frames < 100) frames++;
    expect(frames).toBeLessThan(20);
  }
  const wounds = () =>
    scene.meshes.filter((m) => m.name.startsWith("ship-wounds:"));
  expect(wounds()).toHaveLength(6);
  expect(
    new Set(wounds().map((m) => (m as InstancedMesh).sourceMesh)).size,
  ).toBe(2);
  // The hull is a box of 3.5 m to each side; the hole lies on it, not inside or beside it.
  const hole = wounds().find((m) => m.name.includes("hole:3.4"))!;
  expect(hole.position.x).toBeGreaterThan(2.9);
  expect(hole.position.x).toBeLessThan(3.8);

  // A part that breaks before one's eyes throws pieces, and they go away.
  ships[0]!.set(row + ",rad-a", 100);
  expect(wounds().length).toBeGreaterThan(8);
  ships[0]!.set(row + ",rad-a", 10_000);
  expect(wounds()).toHaveLength(7);
  // Mended.
  expect(ships[0]!.set("", 10_016)).toBe(true);
  expect(wounds()).toHaveLength(3);
  scene.dispose();
});

test("a hole looks out of the hull, also where two outlines touch", () => {
  const hull = prefabEvaModel(doc, catalog);
  expect(hullOutward(hull, [3.45, 1])).toEqual([1, 0]);
  expect(hullOutward(hull, [-3.45, 1])).toEqual([-1, 0]);
  const [x, y] = hullOutward(hull, [2.5, 5]);
  expect(x).toBeGreaterThan(0.5);
  expect(y).toBeGreaterThan(0.5);
});

test("a hole made in the simple hull of a far ship lies on the full hull when the ship is near", () => {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("ship", scene);
  const [far, near] = [6.4, 5].map((height) => {
    const hull = MeshBuilder.CreateBox("hull", { size: 7, height }, scene);
    hull.parent = root;
    return hull;
  });
  const layer = createShipWoundLayer(scene, root, doc, catalog, {
    exteriorOnly: true,
  });
  const show = (hull: "full" | "proxy") => {
    far!.setEnabled(hull === "proxy");
    near!.setEnabled(hull === "full");
    layer.setHull(hull);
    for (let i = 0; i < 20; i++) layer.set("55,31", i);
    const holes = scene.meshes.filter((m) => m.name.includes(":hole:"));
    expect(holes).toHaveLength(1);
    return holes[0]!.position.y;
  };
  const away = show("proxy"),
    close = show("full");
  expect(away).toBeGreaterThan(close + 0.4);
  expect(show("proxy")).toBeCloseTo(away);
  scene.dispose();
});
