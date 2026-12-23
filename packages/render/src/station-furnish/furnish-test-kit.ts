/** For tests: the files that the game loads for the furniture of a station, read from disk. */
import { readFileSync } from "node:fs";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import { stationFurnishRow } from "./furnish";
import { STATION_FURNISH_URLS } from "./game-furnish";

const runtime = new URL("../../../../assets/runtime/", import.meta.url);
export const readRuntimeKit = (url: string) =>
  readStationKitFile(
    Uint8Array.from(readFileSync(new URL(url.replace("/assets/", ""), runtime)))
      .buffer,
  );
export const stationFurnishTestKit = () =>
  createStationKit(
    STATION_FURNISH_URLS.flatMap(readRuntimeKit),
    stationFurnishRow,
  );
