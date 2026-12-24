import { expect, it } from "vitest";
import { KEYSTONE_FURNISH } from "./station-furnish";
import { KEYSTONE_PLAN } from "./station-plan";
import {
  readStationThingId,
  stationFixtureKind,
  stationPieceRows,
  stationThingId,
  stationThingText,
  stationThingTexts,
} from "./station-things";

const missing = (
  family: Parameters<typeof stationThingText>[0],
  kinds: Iterable<string>,
) => [...new Set(kinds)].filter((kind) => !stationThingText(family, kind));

it("has a name and words for every sort of thing on Keystone", () => {
  expect(
    missing(
      "piece",
      Object.values(KEYSTONE_FURNISH.rooms).flatMap((rows) =>
        rows.map(([kind]) => kind),
      ),
    ),
  ).toEqual([]);
  expect(
    missing(
      "fixture",
      KEYSTONE_PLAN.fixtures.map((f) =>
        stationFixtureKind({ ...f, heightM: f.size?.[2] }),
      ),
    ),
  ).toEqual([]);
  expect(
    missing("door", [
      ...KEYSTONE_PLAN.doors.map(({ kind }) => kind),
      "joint",
      "berth",
    ]),
  ).toEqual([]);
  expect(
    missing(
      "link",
      KEYSTONE_PLAN.links.map(({ kind }) => kind),
    ),
  ).toEqual([]);
  expect(
    missing("drone", ["scout", "trooper", "shield", "sniper", "brute"]),
  ).toEqual([]);
});

it("keeps the words short and gives nothing away", () => {
  for (const { name, sort, about } of stationThingTexts()) {
    expect(name.length, name).toBeLessThanOrEqual(24);
    expect(sort.length, name).toBeLessThanOrEqual(20);
    expect(about.length, name).toBeLessThanOrEqual(90);
    expect(about, name).toMatch(/^[A-Z].*\.$/);
    expect(`${name} ${sort} ${about}`).not.toMatch(
      /covert|contraband|hidden|smuggl/i,
    );
  }
});

it("names furniture as seats and goods do, and reads its own ids", () => {
  const rows = stationPieceRows(KEYSTONE_FURNISH, "arrivals");
  expect(new Set(rows.map(({ id }) => id)).size).toBe(rows.length);
  const second = rows.filter(({ row }) => row[0] === "locker.row.2")[1]!;
  expect(second.id).toBe("arrivals/locker.row.2-2");
  expect(readStationThingId(stationThingId("piece", second.id))).toEqual({
    sort: "piece",
    id: second.id,
  });
  for (const other of [undefined, "", "prefab:x", "station:", "station:no:x"])
    expect(readStationThingId(other)).toBeUndefined();
  expect(stationPieceRows(KEYSTONE_FURNISH, "constructor")).toEqual([]);
});
