import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { expect, it } from "vitest";
import { stationFloor } from "./station-floor-signs";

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
