import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { STATION_PLANS } from "@sidereal/content/station-plan";
import { stationStructure } from "@sidereal/sim/station-structure";
import { every } from "@sidereal/content/test-every";
import { fetchJumpFiles } from "./entry-files";
import {
  stationFurnishFilesOf,
  stationFurnishOutside,
} from "./station-furnish/game-furnish";

const bytesOf = (url: string) =>
  Uint8Array.from(readFileSync(url.replace("/assets/", "assets/runtime/")))
    .buffer;

it("has the furniture of every station before the end of a jump, asked for once", async () => {
  const fetched = vi.fn(async (url: string) => ({
    ok: true,
    arrayBuffer: async () => bytesOf(url),
  }));
  vi.stubGlobal("fetch", fetched);
  fetchJumpFiles();
  const once = fetched.mock.calls.length;
  await vi.waitFor(() =>
    every(STATION_PLANS, ({ id, revision }) => {
      const station = stationStructure(id, revision)!;
      expect(stationFurnishFilesOf(station).length).toBeGreaterThan(0);
      expect(stationFurnishOutside.ready(station)).toBe(true);
    }),
  );
  fetchJumpFiles();
  expect(fetched).toHaveBeenCalledTimes(once);
});
