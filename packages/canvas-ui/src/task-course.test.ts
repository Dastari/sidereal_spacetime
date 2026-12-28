import { expect, it } from "vitest";
import { taskToFlyTo } from "./task-course";

it("flies to the mark of the job only when nothing else was chosen and it is far", () => {
  const objective = { x: 0, y: 12_600 },
    nav = {
      ...{ scope: "a", characterId: "a", systemId: "s" },
      ...{ canPilot: true, active: false },
    },
    state = { objective, tactical: nav, x: 0, y: 0 };
  expect(taskToFlyTo(state)).toEqual(objective);
  expect(taskToFlyTo({ ...state, y: 12_000 })).toBeUndefined();
  for (const more of [
    { canPilot: false },
    { active: true },
    { waypoint: { x: 5, y: 5 } },
  ])
    expect(
      taskToFlyTo({ ...state, tactical: { ...nav, ...more } }),
    ).toBeUndefined();
  expect(taskToFlyTo({ ...state, objective: undefined })).toBeUndefined();
});
