import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import { stationKitPieces } from "../station-kit/kit-pieces";
import { createStationExteriors } from "./exterior";

it("uses lighter closed pad walls from space and brings back the kit before entry", () => {
  const kit = createStationKit(
    ["structure", "facade", "hull", "roof", "docks"].flatMap((group) => {
      const file = readFileSync(
        new URL(
          `../../../../assets/runtime/station/kit-r001/${group}.glb`,
          import.meta.url,
        ),
      );
      return readStationKitFile(
        file.buffer.slice(
          file.byteOffset,
          file.byteOffset + file.byteLength,
        ) as ArrayBuffer,
      );
    }),
  );
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(110, 215, -70), scene);
  camera.fov = 0.5;
  const outside = createStationExteriors(scene, {
    pieces: stationKitPieces(kit, { hullLod: 1 }),
    glassFadeMs: 0,
  });
  const pose = {
    id: "k",
    planId: "keystone",
    planRevision: 3,
    x: 0,
    y: 0,
    heading: 0,
  };
  const show = (height: number) => {
    camera.position.y = height;
    camera.computeWorldMatrix();
    outside.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
    const triangles = (part: string) =>
      scene.meshes.reduce(
        (sum, m) =>
          sum +
          (m.name.startsWith("station-exterior:pad-" + part) && m.isEnabled()
            ? m.getTotalIndices() / 3
            : 0),
        0,
      );
    return [triangles("approach"), triangles("front")];
  };
  try {
    const close = show(120),
      approach = show(215);
    expect(close[0]).toBe(0);
    expect(approach[1]).toBe(0);
    expect(approach[0]).toBeGreaterThan(0);
    expect(approach[0]).toBeLessThan(close[1]! / 2);
    expect(show(190)).toEqual(approach);
    outside.setOpenRoofs("k", new Set(["pad-bay-P1"]));
    expect(show(215)).toEqual(close);
    outside.setOpenRoofs("k", new Set());
    expect(show(190)).toEqual(close);
    expect(show(215)).toEqual(approach);
  } finally {
    engine.dispose();
  }
});
