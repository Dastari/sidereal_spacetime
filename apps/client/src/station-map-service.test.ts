import { expect, it, vi } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import {
  openStationMap,
  stationRoomHere,
  stationWayTo,
} from "./station-map-service";

const station = {
  stationId: "s",
  planId: plan.id,
  planRevision: plan.revision,
};
const kiosks = plan.fixtures.filter(({ kind }) => kind === "map-kiosk");
const beside = (id: string) => {
  const { at, room } = kiosks.find((kiosk) => kiosk.id === id)!;
  const { deck } = plan.rooms.find((r) => r.id === room)!;
  return { station, deck, x: at[0], y: at[1] - 1.4 };
};

it("lights the way from where the player stands to the room asked for", () => {
  const spot = beside(kiosks[0]!.id);
  const guide = stationWayTo(spot, "atrium")!;
  expect(guide.legs[0]!.room).toBe(stationRoomHere(spot));
  expect(guide.legs.length).toBeGreaterThan(1);
  expect(stationWayTo(spot, "nowhere")).toBeUndefined();
  expect(stationRoomHere(undefined)).toBeUndefined();
});

it("has no map without a place to show", () => {
  const host = {
    guiding: () => undefined,
    guide: vi.fn(),
    close: vi.fn(),
    reducedMotion: () => true,
  };
  const spot = beside(kiosks[0]!.id);
  expect(openStationMap({ ...host, spot: () => spot })).toBeDefined();
  expect(
    openStationMap({ ...host, spot: () => ({ ...spot, x: -500 }) }),
  ).toBeUndefined();
});
