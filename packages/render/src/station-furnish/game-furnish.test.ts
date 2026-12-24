/** A room of a station waits for the files with its own furniture, and only for those. */
import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { compileStation } from "@sidereal/sim/station-structure";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { expect, it, vi } from "vitest";
import { createStationGeometry } from "../station/geometry";
import { createStationMaterials } from "../station/materials";
import { createStationPieces } from "../station/pieces";
import { createStationRoom } from "../station/room-mesh";
import { readRuntimeKit, stationFurnishTestKit } from "./furnish-test-kit";
import { stationFurnishPaintSets } from "./furnish";
import {
  STATION_FURNISH_URLS,
  createStationFurnishLoader,
  stationFurnishFiles,
  stationFurnishPiecesOf,
} from "./game-furnish";
import pieceFiles from "./piece-files.json";

const runtime = new URL("../../../../assets/runtime/", import.meta.url);
const read = async (url: string) =>
  Uint8Array.from(readFileSync(new URL(url.replace("/assets/", ""), runtime)))
    .buffer;
const station = compileStation(KEYSTONE_PLAN, KEYSTONE_FURNISH);

it("lists for each file the pieces that are in it", () => {
  for (const url of STATION_FURNISH_URLS) {
    const group = /furnish-r005\/(.*)\.glb$/.exec(url)?.[1];
    if (group)
      expect(
        readRuntimeKit(url)
          .map(({ id }) => id)
          .sort(),
        group,
      ).toEqual(pieceFiles[group as keyof typeof pieceFiles]);
  }
});

it("names for each room exactly the files it is drawn from", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    parent = new TransformNode("station", scene),
    materials = createStationMaterials(
      scene,
      KEYSTONE_PLAN,
      stationFurnishPaintSets(),
    ),
    kit = stationFurnishTestKit(),
    fileOf = new Map(
      STATION_FURNISH_URLS.flatMap((url) =>
        readRuntimeKit(url).map(({ id }) => [id, url] as const),
      ),
    );
  let stamped = new Set<string>();
  const pieces = createStationPieces(
    stationFurnishPiecesOf({
      ...kit,
      stamp: (_, id) => void stamped.add(fileOf.get(id)!),
    }),
  );
  for (const id of station.rooms.keys()) {
    stamped = new Set();
    const room = createStationRoom(
      scene,
      parent,
      station,
      id,
      pieces,
      materials,
    );
    // Small goods are drawn only for somebody who stands near them.
    for (const at of station.rooms.get(id)!.polygon)
      room?.furniture.update(at, true, Infinity);
    expect([...stationFurnishFiles(station, id)].sort(), id).toEqual(
      [...stamped].sort(),
    );
  }
  engine.dispose();
});

it("asks once for each file, and goes on without one that cannot be had", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const [first, second] = STATION_FURNISH_URLS as [string, string],
    asked: string[] = [];
  const loader = createStationFurnishLoader((url) => {
    asked.push(url);
    return url === second ? Promise.reject(new Error("gone")) : read(url);
  });
  expect(loader.ready([first, second])).toBe(false);
  expect(loader.ready([first, second])).toBe(false);
  expect(asked).toEqual([first, second]);
  await loader.load([first]);
  await vi.waitFor(() => expect(loader.ready([first, second])).toBe(true));
  expect(loader.kit.has("armoury.crate")).toBe(true);

  // Its fixtures are plain boxes, and loose furniture is left out.
  const { dress, fixture } = stationFurnishPiecesOf(loader.kit),
    drawn = (draw: (to: ReturnType<typeof createStationGeometry>) => void) => {
      const to = createStationGeometry(0);
      draw(to);
      return to.triangles;
    },
    spec = { id: "x", size: [1, 1, 1] as [number, number, number] };
  expect(
    drawn((to) => fixture["map-kiosk"]!(to, { ...spec, kind: "map-kiosk" })),
  ).toBeGreaterThan(0);
  expect(
    drawn((to) => dress!(to, to, { row: ["planter.round", 0, 0, 0, 0] })),
  ).toBe(0);
  vi.restoreAllMocks();
});
