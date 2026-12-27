import { STATION_PIECES } from "@sidereal/content/station-furnish-pieces";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { expect, it } from "vitest";
import { stationFloor } from "./station-floor-signs";
import { PINNED_STATION_PLANS } from "./station-structure";

it("paints a keep-clear band only where goods pass or a door can kill (#775)", () => {
  const doors = new Map(KEYSTONE_PLAN.doors.map(({ id, kind }) => [id, kind])),
    kinds = new Set(
      stationFloor(KEYSTONE_PLAN).bands.flatMap(({ id }) => {
        const kind = doors.get(id.slice(0, id.lastIndexOf("/")));
        return kind ? [kind] : [];
      }),
    );
  expect([...kinds].sort()).toEqual(["airlock", "blast", "cargo"]);
});

it("points to the open side of the lift, not at its wall (#1551)", () => {
  // Without its lines on the floor the atrium needs a word for it.
  const sign = stationFloor({ ...KEYSTONE_PLAN, routes: [] }).prints.find(
    ({ id }) => id === "way/atrium/l1-lift-2/2/control",
  )!;
  // The lift opens to the east; the sign lies south of it and is read looking north.
  expect([sign.facing, sign.arrow]).toEqual([0, 1]);
});

it("lays no carpet over a sign on the floor", () => {
  const covered = PINNED_STATION_PLANS.filter((s) => s.furnish).flatMap(
    ({ plan, furnish }) =>
      stationFloor(plan, furnish).prints.flatMap((print) => {
        const half = [print.width, print.depth].map((m) => m / 2 + print.field);
        if (print.facing % 2) half.reverse();
        return (furnish!.rooms[print.room] ?? [])
          .filter(([piece, x, y, , turn]) => {
            if (!piece.startsWith("rug.")) return false;
            const [, , , w, d] = STATION_PIECES.get(piece)!.bounds;
            const [rx, ry] = turn % 180 ? [d, w] : [w, d];
            return (
              Math.abs(x - print.at[0]) < rx + half[0]! &&
              Math.abs(y - print.at[1]) < ry + half[1]!
            );
          })
          .map(([piece]) => `${plan.id}/${print.id}: ${piece}`);
      }),
  );
  expect(covered).toEqual([]);
});
