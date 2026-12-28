// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { sharedCatalog } from "@sidereal/content/manufacturing";
import { createFloor } from "@sidereal/sim/factory-floor";
import { saveLine } from "@sidereal/sim/factory-line";
import { lineDesign } from "@sidereal/sim/factory-line-designs";
import { openings } from "../openings";
import { createFactoryScene } from "./scene";

const library = new URL("../../../../assets/art-library/", import.meta.url);
/** A line of the test station as the game draws it. */
async function lineOf(id: string) {
  const scene = new Scene(new NullEngine());
  scene.useRightHandedSystem = true;
  const { layout, origin, orders } = lineDesign(id)!,
    bins = Object.fromEntries(
      layout.stores.map((s) => [s.id, { stock: {}, capacity: 64 }]),
    ),
    floor = createFloor(sharedCatalog(), layout, orders, bins),
    row = {
      ...{ id, instanceId: "ship-1", deckId: "deck-0", designId: id },
      ...{ name: "", x: origin[0], y: origin[1], mayOrder: false },
      ...{ cratesJson: "{}", stockJson: JSON.stringify(bins) },
      ...{ layoutJson: JSON.stringify(layout), stateJson: saveLine(floor) },
      savedMicros: 0n,
    };
  const factory = createFactoryScene(
    scene,
    new TransformNode("ship", scene),
    () => 0,
    undefined,
    (path) =>
      "data:model/gltf-binary;base64," +
      readFileSync(new URL(path, library)).toString("base64"),
  );
  let localMs = 0;
  const frame = () => {
    factory.update([row], 0.1, (localMs += 100));
    scene.onBeforeRenderObservable.notifyObservers(scene);
  };
  scene.getEngine().getDeltaTime = () => 100;
  await vi.waitFor(
    () => {
      frame();
      expect(scene.meshes.some((mesh) => mesh.isEnabled())).toBe(true);
    },
    { timeout: 20_000 },
  );
  return {
    ...{ scene, factory },
    run: (frames: number) => {
      for (let i = 0; i < frames; i++) frame();
    },
    /** Hands at a place of the station, and the body before it. */
    at: (x: number, y: number, bodyX: number, bodyY: number) =>
      openings(scene).open(
        new Vector3(x, 0.9, -y),
        new Vector3(bodyX, 0, -bodyY),
      ),
  };
}

test("the large crate of a line opens on the side that somebody stands at", async () => {
  const { scene, at, run } = await lineOf("keystone-yard");
  // Its middle is at 125, 53.
  for (const [x, y, bodyX, bodyY, leaves] of [
    [125, 52.14, 125, 51.6, 2],
    [125, 53.86, 125, 54.4, 2],
    [124.14, 53.2, 123.6, 53.2, 1],
    [125.86, 53.2, 126.4, 53.2, 1],
  ] as const) {
    const here = at(x, y, bodyX, bodyY);
    expect(here?.opening.way).toBe("front");
    run(12);
    expect(here!.opening.part()).toBe(1);
    // The way in looks at the body.
    const front = here!.opening.frame();
    const out = Vector3.TransformNormal(new Vector3(0, 0, 1), front);
    expect(out.x * (bodyX - 125) - out.z * (bodyY - 53)).toBeGreaterThan(0.5);
    const open = () =>
      scene.transformNodes.filter((n) => n.name === "open-piece-leaf");
    expect(open()).toHaveLength(leaves);
    here!.release();
    run(20);
    expect(open()).toHaveLength(0);
  }
}, 60_000);

test("the feed gate of a small machine lifts while hands are at it", async () => {
  const { at, run } = await lineOf("keystone-benches");
  const here = at(99.86, 51.5, 99.3, 51.5);
  expect(here).toBeDefined();
  run(20);
  expect(here!.opening.part()).toBe(1);
  here!.release();
  run(20);
  expect(here!.opening.part()).toBe(0);
}, 60_000);
