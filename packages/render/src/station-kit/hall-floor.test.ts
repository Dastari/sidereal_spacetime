import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { CompiledStationRoom } from "@sidereal/sim/station-structure";
import type { StationSink } from "../station/geometry";
import { stationHallFloor, stationRoomStyle } from "../station/layout";
import { createStationKit, readStationKitFile } from "./kit-file";
import { stationKitPieces } from "./kit-pieces";

it("lays channels where machines or fighters use the hall, not where people sit", () => {
  const file = readFileSync(
      new URL(
        "../../../../assets/runtime/station/kit-r001/structure.glb",
        import.meta.url,
      ),
    ),
    kit = createStationKit(
      readStationKitFile(
        file.buffer.slice(
          file.byteOffset,
          file.byteOffset + file.byteLength,
        ) as ArrayBuffer,
      ),
    );
  /** Gratings of the channels in the floor of a room of 24 by 24 m. */
  const channels = (id: string, district: string) => {
    let laid = 0;
    const room = { kind: "room", district } as CompiledStationRoom;
    const sink = { at: () => sink } as unknown as StationSink;
    stationKitPieces({
      ...kit,
      stamp: (_, piece) => {
        if (/^floor\.(grate|glass)\.run/.test(piece)) laid++;
      },
    }).floor(sink, {
      w: 24,
      d: 24,
      bay: false,
      style: stationRoomStyle(room),
      hall: stationHallFloor(id, room),
    });
    return laid;
  };
  expect(channels("factory", "works")).toBeGreaterThan(
    channels("mess", "freight"),
  );
  expect(channels("arena", "port")).toBeGreaterThan(channels("atrium", "port"));
});
