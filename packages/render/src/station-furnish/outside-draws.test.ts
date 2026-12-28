import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Node } from "@babylonjs/core/node";
import { Scene } from "@babylonjs/core/scene";
import { STATION_PLANS } from "@sidereal/content/station-plan";
import { readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { createStationExteriors } from "../station/exterior";
import { createStationKit } from "../station-kit/kit-file";
import { stationKitPieces } from "../station-kit/kit-pieces";
import { readRuntimeKit, stationFurnishTestKit } from "./furnish-test-kit";
import { stationFurnishPiecesOf } from "./game-furnish";

const FOLDER = "station/kit-r001",
  kit = createStationKit(
    readdirSync(
      new URL(`../../../../assets/runtime/${FOLDER}`, import.meta.url),
    )
      .filter((name) => name.endsWith(".glb"))
      .flatMap((name) => readRuntimeKit(`/assets/${FOLDER}/${name}`)),
  ),
  pieces = {
    ...stationKitPieces(kit, { hullLod: 1 }),
    ...stationFurnishPiecesOf(stationFurnishTestKit()),
  };

/** Its draws and corners of triangles, from so many metres above. */
function cost(id: string, revision: number, height: number) {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera("c", new Vector3(0, height, 0), scene),
    pose = { id, planId: id, planRevision: revision, x: 0, y: 0, heading: 0 },
    outside = createStationExteriors(scene, { pieces, glassFadeMs: 0 });
  scene.render();
  const isFar = () =>
    !!scene.getMeshByName("station-exterior:far")?.isEnabled(false);
  // The far version is measured from the near one, for a while in each picture.
  for (let i = 0; i < 4000 && (i < 3 || (height > 1000 && !isFar())); i++)
    outside.update([pose], pose, undefined, camera, 1080);
  const root = outside.root(id)!,
    shown = root.getChildMeshes().filter((mesh) => {
      for (let node: Node | null = mesh; node && node !== root;)
        if (!node.isEnabled(false)) return false;
        else node = node.parent;
      return mesh.getTotalIndices() > 0;
    }),
    out = {
      draws: shown.length,
      corners: shown.reduce((sum, mesh) => sum + mesh.getTotalIndices(), 0),
    };
  scene.dispose();
  engine.dispose();
  return out;
}

// Keystone was 85 draws from anywhere outside, and the largest station in a rock 52 (#766).
it.each(STATION_PLANS.map(({ id, revision }) => [id, revision] as const))(
  "%s is few draws from outside, and next to nothing from afar",
  (id, revision) => {
    expect(cost(id, revision, 500).draws).toBeLessThanOrEqual(42);
    const far = cost(id, revision, 5000);
    expect(far.draws).toBeLessThanOrEqual(3);
    expect(far.corners).toBeLessThan(150_000);
  },
  60_000,
);
