import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { expect, it } from "vitest";
import { stationRoomStates } from "./station-room-states";

it("marks a room on the map as the sign at its door does", () => {
  const plan = KEYSTONE_PLAN,
    doors = plan.doors
      .filter(({ a, b, kind }) => kind !== "window" && [a, b].includes("eva"))
      .map(({ id }) => id),
    states = (row: { level: string; danger?: string[]; closed?: string[][] }) =>
      Object.fromEntries(
        [
          ...stationRoomStates(
            {
              level: row.level,
              danger: row.danger ?? [],
              closed: (row.closed ?? []).map(([place, why]) => ({
                place: place!,
                why: why!,
              })),
            },
            plan,
          )!,
        ].map(([id, { label }]) => [id, label]),
      );
  expect(stationRoomStates(undefined, plan)).toBeUndefined();
  expect(states({ level: "normal" })).toEqual({});
  // The worst is shown, alone.
  expect(
    states({
      level: "alert",
      danger: ["guns"],
      closed: [
        ["guns", "closed"],
        ["food", "no-power"],
      ],
    }),
  ).toEqual({ guns: "Danger", food: "No power" });
  // Locked only when no other door leads there.
  expect(doors.length).toBeGreaterThan(1);
  expect(states({ level: "notice", closed: [[doors[0]!, "locked"]] })).toEqual(
    {},
  );
  expect(
    states({ level: "notice", closed: doors.map((id) => [id, "locked"]) }),
  ).toMatchObject({ eva: "Locked" });
});
