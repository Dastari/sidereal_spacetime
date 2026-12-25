import { expect, it } from "vitest";
import {
  KEYSTONE_PAD_PLAN,
  KEYSTONE_PLAN,
  stationPlanErrors,
} from "@sidereal/content/station-plan";
import { stationPartsChange } from "./station-parts-change";
import { compileStation, stationStructure } from "./station-structure";

const live = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
  pads = stationStructure(KEYSTONE_PAD_PLAN.id, KEYSTONE_PAD_PLAN.revision)!;

it("builds the landing pads onto Keystone and leaves all of it as it is", () => {
  const change = stationPartsChange(live, pads)!;
  expect(change.gone).toEqual({ rooms: [], links: [], berths: [] });
  expect(change.built.map(({ id }) => id)).toContain("own-hangar-P1");
  // And back.
  const undo = stationPartsChange(pads, live)!;
  expect(undo.built).toEqual([]);
  expect(undo.gone.berths.map(({ id }) => id)).toEqual(["P1", "P2"]);
});

it("is something else when a part that stays changes, or its doorway closes", () => {
  const like = (change: Partial<typeof KEYSTONE_PLAN>) =>
      stationPartsChange(
        live,
        compileStation(
          { ...KEYSTONE_PLAN, revision: 3, baseRevision: 1, ...change },
          live.furnish,
        ),
      ),
    { rooms, doors } = KEYSTONE_PLAN;
  expect(like({})).toBeDefined();
  expect(
    like({ rooms: rooms.map((r, i) => (i ? r : { ...r, name: "Other" })) }),
  ).toBeUndefined();
  // One that nobody needs to get about.
  const without = doors
    .map(({ id }) => ({ doors: doors.filter((d) => d.id !== id) }))
    .find((less) => !stationPlanErrors({ ...KEYSTONE_PLAN, ...less }).length)!;
  expect(like(without)).toBeUndefined();
});
