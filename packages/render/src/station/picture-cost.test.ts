/** What a look around a station costs: a budget of draws for one busy place of each. */
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import {
  KEYSTONE_PLAN,
  NELCYNDA_PLAN,
  TUMBE_PLAN,
} from "@sidereal/content/station-plan";
import { expect, it } from "vitest";
import { RPG_BETA } from "../camera";
import {
  stationFurnishDress,
  stationFurnishFixtures,
} from "../station-furnish/furnish";
import {
  readRuntimeKit,
  stationFurnishTestKit,
} from "../station-furnish/furnish-test-kit";
import { STATION_KIT_URLS } from "../station-kit/game-kit";
import { createStationKit } from "../station-kit/kit-file";
import { stationKitPieces } from "../station-kit/kit-pieces";
import { stationKitFaction } from "../station-kit/paints";
import { createStationView } from "./station-view";

const kit = createStationKit(STATION_KIT_URLS.flatMap(readRuntimeKit)),
  furnish = stationFurnishTestKit();

/** `draws` for the station itself, without people, signs and screens; `listed` is every object
 * in the scene. Whoever needs more raises the number here on purpose. */
it.each([
  {
    ...{ name: "the bar of Nelcynda", plan: NELCYNDA_PLAN, x: 17, y: 13 },
    ...{ draws: 35, listed: 80 },
  },
  {
    ...{ name: "the Atrium", plan: KEYSTONE_PLAN, x: 134, y: 80 },
    ...{ draws: 84, listed: 190 },
  },
  {
    ...{ name: "the common of Tumbe", plan: TUMBE_PLAN, x: 17.5, y: 10 },
    ...{ draws: 17, listed: 35 },
  },
])("$name keeps its budget of draws", ({ plan, x, y, draws, listed }) => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const view = createStationView(
    scene,
    new TransformNode("station", scene),
    { id: plan.id, planId: plan.id, planRevision: plan.revision },
    {
      pieces: {
        ...stationKitPieces(kit, { faction: stationKitFaction(undefined) }),
        dress: stationFurnishDress(furnish),
        fixture: stationFurnishFixtures(furnish),
      },
    },
  );
  const deck = 2,
    up = view.station.decks.get(deck)!.elevationM + 1,
    at = new Vector3(x, up, -y),
    camera = new ArcRotateCamera("player", Math.PI / 2, RPG_BETA, 1, at, scene);
  // As high as the game's own camera over somebody who walks.
  camera.radius = 12 / Math.tan(camera.fov / 2);
  camera.maxZ = 200;
  const people = [{ deck, x, y }];
  view.update({
    ...{ deck, player: [x, y], toCamera: [0, -1], people },
    dt: Infinity,
  });
  scene.render();
  const active = scene.getActiveMeshes(),
    // All leaves of one kind of door are one draw.
    drawn = new Set(
      active.data
        .slice(0, active.length)
        .map((mesh) =>
          mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh,
        ),
    );
  expect(drawn.size).toBeLessThanOrEqual(draws);
  // What was merged is out of the lists that every picture walks through.
  expect(scene.meshes.length).toBeLessThanOrEqual(listed);
  engine.dispose();
});
