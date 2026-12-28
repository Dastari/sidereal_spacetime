import { STATION_PLANS } from "@sidereal/content/station-plan";
import { stationStructure } from "@sidereal/sim/station-structure";
import { expect, it } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { createStationKit, type StationKit } from "../station-kit/kit-file";
import { createStationExteriors } from "../station/exterior";
import { createStationRoom } from "../station/room-mesh";
import { createStationMaterials } from "../station/materials";
import { createStationPieces } from "../station/pieces";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { stationFurnishRow } from "./furnish";
import { readRuntimeKit } from "./furnish-test-kit";
import {
  STATION_FURNISH_URLS,
  stationFurnishFilesOf,
  stationFurnishPiecesOf,
} from "./game-furnish";
import files from "./piece-files.json";

const pieceFiles: Record<string, string[] | undefined> = files,
  groupOf = (url: string) => /([^/]+)\.glb$/.exec(url)![1]!;

const fileOf = new Map(
  STATION_FURNISH_URLS.flatMap((url) =>
    readRuntimeKit(url).map(({ id }) => [id, url] as const),
  ),
);
/** Every piece is known; `used` hears which were asked for. */
const recording = (used: Set<string>): StationKit => {
  const kit = createStationKit(
    STATION_FURNISH_URLS.flatMap(readRuntimeKit),
    stationFurnishRow,
  );
  const hear = (id: string) => {
    if (fileOf.has(id)) used.add(fileOf.get(id)!);
  };
  return {
    ...kit,
    has: (id) => (hear(id), kit.has(id)),
    piece: (id) => (hear(id), kit.piece(id)),
    stamp: (sink, id, ...rest) => (hear(id), kit.stamp(sink, id, ...rest)),
  };
};

/** A piece that is not on the list is missing for good in a room drawn before its file is there. */
it("knows the file of every piece", () => {
  const unlisted = STATION_FURNISH_URLS.filter((url) =>
    url.includes("/furnish-"),
  ).flatMap((url) =>
    readRuntimeKit(url)
      .map(({ id }) => id)
      .filter((id) => !pieceFiles[groupOf(url)]?.includes(id)),
  );
  expect(unlisted).toEqual([]);
});
it("waits for the files that a station uses in its rooms and outside, and for no others (#2435)", () => {
  for (const { id, revision } of STATION_PLANS) {
    const station = stationStructure(id, revision)!,
      files = stationFurnishFilesOf(station),
      used = new Set<string>(),
      engine = new NullEngine(),
      scene = new Scene(engine),
      set = stationFurnishPiecesOf(recording(used)),
      pose = { id, planId: id, planRevision: revision, x: 0, y: 0, heading: 0 };
    let here = false;
    const outside = createStationExteriors(scene, {
        pieces: set,
        ready: () => here,
      }),
      camera = new FreeCamera("c", new Vector3(0, 200, 0), scene),
      show = () => outside.update([pose], pose, undefined, camera, 720);
    show();
    expect(outside.root(id)).toBeUndefined();
    here = true;
    show();
    expect(outside.root(id)!.isEnabled()).toBe(true);
    const root = new TransformNode("rooms", scene),
      pieces = createStationPieces(set),
      materials = createStationMaterials(scene, station.plan);
    for (const room of station.rooms.keys())
      createStationRoom(scene, root, station, room, pieces, materials, true);
    expect([...used].filter((url) => !files.includes(url))).toEqual([]);
    expect(files.length).toBeLessThan(STATION_FURNISH_URLS.length);
    engine.dispose();
  }
}, 120_000);
