import { every } from "@sidereal/content/test-every";
import { expect, it } from "vitest";
import {
  stationHangars,
  type StationRoom,
} from "@sidereal/content/station-plan";
import {
  middle,
  stationGuide,
  stationWays,
} from "@sidereal/content/station-wayfinding";
import { PINNED_STATION_PLANS } from "./station-structure";

const place = (room: StationRoom) => ({
  wing: room.wing,
  deck: room.deck,
  room: room.id,
  at: middle(room.rect),
});

it("lights a way or none between any two places of each pinned station", () =>
  every(
    PINNED_STATION_PLANS.map(
      ({ plan }) => [plan.id, plan.revision, plan] as const,
    ),
    (_, __, plan) => {
      const destinations = [...plan.rooms.map(({ id }) => id), "no such room"];
      const hangars = stationHangars(plan),
        wrong: string[] = [];
      for (const who of ["public", "staff"] as const) {
        const ways = stationWays(plan, who);
        for (const from of plan.rooms)
          for (const to of destinations) {
            const guide = stationGuide(ways, place(from), to);
            if (!guide?.legs.length) continue;
            const last = guide.legs.at(-1)!;
            if (
              !guide.legs.every(
                ({ room, points }) =>
                  ways.walked.has(room) && points.flat().every(Number.isFinite),
              ) ||
              (hangars.has(to) && last.room !== to)
            )
              wrong.push(`${who}: ${from.id} > ${to}`);
          }
        // From its own passage a crew finds the way back to its ship.
        for (const door of plan.doors) {
          const [hangar, passage] = hangars.has(door.a)
            ? [door.a, door.b]
            : [door.b, door.a];
          const from = plan.rooms.find(({ id }) => id === passage);
          if (!hangars.has(hangar) || !from || !ways.walked.has(passage))
            continue;
          const legs = stationGuide(ways, place(from), hangar)?.legs;
          if (legs?.at(-1)?.room !== hangar) wrong.push(`no way to ${hangar}`);
        }
      }
      expect(wrong).toEqual([]);
    },
  ));
