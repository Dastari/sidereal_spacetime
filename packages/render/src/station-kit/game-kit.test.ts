/** What the game loads first for a player inside is enough for all they see. */
import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { compileStation } from "@sidereal/sim/station-structure";
import { expect, it } from "vitest";
import { createStationMaterials } from "../station/materials";
import { createStationPieces } from "../station/pieces";
import { createStationRoom } from "../station/room-mesh";
import { STATION_INSIDE_URLS, STATION_KIT_URLS } from "./game-kit";
import { createStationKit, readStationKitFile } from "./kit-file";
import { stationKitPieces } from "./kit-pieces";

const runtime = new URL("../../../../assets/runtime/", import.meta.url);
const load = (urls: readonly string[]) =>
  createStationKit(
    urls.flatMap((url) =>
      readStationKitFile(
        Uint8Array.from(
          readFileSync(new URL(url.replace("/assets/", ""), runtime)),
        ).buffer,
      ),
    ),
  );

it("draws every room of Keystone without the files of the outside", () => {
  const kit = load(STATION_INSIDE_URLS),
    missing = new Set<string>();
  // Only the names matter here, so nothing is drawn.
  const pieces = createStationPieces(
    stationKitPieces({
      ...kit,
      stamp: (_, id) => void (kit.has(id) || missing.add(id)),
    }),
  );
  const engine = new NullEngine(),
    scene = new Scene(engine),
    station = compileStation(plan),
    materials = createStationMaterials(scene, plan),
    parent = new TransformNode("station", scene);
  for (const id of station.rooms.keys())
    createStationRoom(scene, parent, station, id, pieces, materials);
  expect([...missing]).toEqual([]);
  engine.dispose();
});

it("has everything at the berths in the same files", () => {
  const inside = load(STATION_INSIDE_URLS);
  const berths = load(STATION_KIT_URLS)
    .ids()
    .filter((id) => /^(dock|joint)\.|^leaf\.airlock/.test(id));
  expect(berths).not.toEqual([]);
  expect(berths.filter((id) => !inside.has(id))).toEqual([]);
});
