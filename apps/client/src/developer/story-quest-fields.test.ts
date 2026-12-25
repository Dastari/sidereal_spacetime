import { expect, test } from "vitest";
import type { PropertyField, PropertyGroup } from "@sidereal/canvas-ui/kit";
import { QUESTS } from "@sidereal/content/stories/quests";
import type {
  Condition,
  QuestStep,
  StepQuest,
} from "@sidereal/scripting/rules";
import {
  conditionFields,
  createQuestTryout,
  PLAYER_PRESETS,
  validateStory,
} from "./story-model";
import { questTermGroups, stepTermFields } from "./story-quest-fields";

const ok = () => undefined;
const fill = (fields: readonly PropertyField[], id: string, value: unknown) => {
  const field = fields.find((one) => one.id === id);
  if (!field || !("onChange" in field)) throw new Error(`No field ${id}`);
  (field.onChange as (v: unknown) => void)(value);
};
const all = (groups: readonly PropertyGroup[]) =>
  groups.flatMap(({ fields }) => fields);

test("time, failure and lent things of a shipped job can be written without code", () => {
  const wanted = QUESTS["hot-noodles"] as StepQuest;
  const { gives, minutes, fails, ...bare } = wanted;
  let quest: StepQuest = bare;
  const press = (id: string, value: unknown) =>
    fill(all(questTermGroups(quest, ok, (next) => (quest = next))), id, value);
  press("quest-minutes", String(minutes));
  for (const why of fails ?? []) press(`quest-fails-${why}`, true);
  press("quest-gives-many", gives!.length);
  gives!.forEach(({ item, count }, i) => {
    press(`quest-gives-${i}-item`, item);
    press(`quest-gives-${i}-count`, count);
  });
  expect(quest).toEqual(wanted);
  expect(validateStory("quest", quest)).toEqual([]);
  press("quest-minutes", "");
  press("quest-gives-many", 0);
  expect(quest).not.toHaveProperty("minutes");
  expect(quest).not.toHaveProperty("gives");
});
test("the first job of a new character can be written without code", () => {
  const wanted = QUESTS["first-job"] as StepQuest;
  const { begins, ends, ...bare } = wanted;
  let quest: StepQuest = bare;
  for (const id of ["quest-begins", "quest-ends"])
    fill(all(questTermGroups(quest, ok, (next) => (quest = next))), id, true);
  expect(quest).toEqual({ ...bare, begins, ends });
});
test("a step says how long to stay, what it takes and where its marker leads", () => {
  let step: QuestStep = {
    id: "mend",
    kind: "visit",
    place: "keystone.refinery",
    text: "Close the leak",
  };
  const press = (id: string, value: unknown) =>
    fill(
      stepTermFields(step, 0, ok, (next) => (step = next)),
      id,
      value,
    );
  press("step-0-seconds", "20");
  press("step-0-takes", true);
  press("step-0-takes-item", "patch-kit");
  expect(step).toMatchObject({
    seconds: 20,
    takes: { item: "patch-kit", count: 1 },
  });
  step = {
    id: "fly",
    kind: "until",
    when: { is: "at-helm" },
    leads: "helm",
    text: "Dock",
  };
  press("step-0-leads", "station:keystone");
  expect(step).toMatchObject({ leads: "station:keystone" });
});
test("a condition holds several rooms, and keeps them", () => {
  let when: Condition = { is: "in-room", rooms: ["arena", "range"] };
  const press = (id: string, value: unknown) =>
    fill(
      conditionFields({
        prefix: "w",
        condition: when,
        issues: [],
        path: "when",
        onChange: (next) => (when = next!),
      }),
      id,
      value,
    );
  press("w-rooms-count", 3);
  press("w-rooms-2", "atrium");
  expect(when).toEqual({ is: "in-room", rooms: ["arena", "range", "atrium"] });
});
test("the try-out also goes wrong, and starts again", () => {
  const preset = PLAYER_PRESETS.find(({ id }) => id === "tester")!,
    sim = createQuestTryout(QUESTS["hot-noodles"]!, preset);
  expect(sim.fails).toEqual([]);
  sim.take();
  sim.fail();
  expect(sim.state).toBe("failed");
  sim.take();
  expect(sim.state).toBe("active");
});
