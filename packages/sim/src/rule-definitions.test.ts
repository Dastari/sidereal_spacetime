import { describe, expect, test } from "vitest";
import { DIALOGUES } from "@sidereal/content/stories/dialogues";
import { QUESTS } from "@sidereal/content/stories/quests";
import type { StepQuest } from "@sidereal/scripting/rules";
import { validateDefinition } from "./content-definitions";
import { REPEATABLE_QUEST_MAX_CREDITS_PER_HOUR } from "./rule-definitions";

const baseQuest = (over: Partial<StepQuest> = {}): StepQuest => ({
  name: "Errand",
  summary: "Walk to {place:keystone.atrium}.",
  giver: "keystone.general",
  level: 1,
  steps: [
    { id: "go", kind: "visit", place: "keystone.atrium", text: "Go there" },
  ],
  reward: { credits: 50 },
  ...over,
});

describe("rule definitions and anti-money-loop validation", () => {
  test("every authored quest and dialogue passes validation", () => {
    for (const [id, quest] of Object.entries(QUESTS)) {
      const checked = validateDefinition("quest", id, quest);
      expect(checked.ok ? [] : checked.issues, id).toEqual([]);
    }
    for (const [id, dialogue] of Object.entries(DIALOGUES)) {
      const checked = validateDefinition("dialogue", id, dialogue);
      expect(checked.ok ? [] : checked.issues, id).toEqual([]);
    }
  });

  test("rejects repeatable quests that create credit or shop-arbitrage loops", () => {
    // Exceeds hourly payout cap (1000 cr / 10 min = 6000 cr/h > 600 cr/h).
    const fastLoop = validateDefinition(
      "quest",
      "fast-loop",
      baseQuest({ repeatMinutes: 10, reward: { credits: 1000 } }),
    );
    expect(fastLoop.ok).toBe(false);
    expect(fastLoop.ok ? [] : fastLoop.issues).toMatchObject([
      {
        path: "reward",
        message: expect.stringContaining(
          String(REPEATABLE_QUEST_MAX_CREDITS_PER_HOUR),
        ),
      },
    ]);

    // Repeatable bring quest paying more than the shop cost of 1 medkit (base 45 cr).
    const bringLoop = validateDefinition(
      "quest",
      "bring-loop",
      baseQuest({
        repeatMinutes: 60,
        steps: [
          {
            id: "bring",
            kind: "bring",
            item: "medkit",
            count: 1,
            text: "Bring a medkit",
          },
        ],
        reward: { credits: 100 },
      }),
    );
    expect(bringLoop.ok).toBe(false);
    expect(bringLoop.ok ? [] : bringLoop.issues).toMatchObject([
      { path: "reward", message: expect.stringMatching(/shop cost/) },
    ]);

    // Unless it has to be cut out of a rock first: then nobody hands in what they bought.
    const mined = (item: string, count: number) =>
      validateDefinition(
        "quest",
        "mined",
        baseQuest({
          repeatMinutes: 60,
          steps: [
            { id: "cut", kind: "deed", deed: "mine", item, count, text: "Cut" },
            {
              ...{ id: "bring", kind: "bring", item: "water-ice" },
              ...{ count: 10, text: "Bring" },
            },
          ],
          reward: { credits: 240 },
        }),
      ).ok;
    expect(mined("water-ice", 10)).toBe(true);
    expect(mined("water-ice", 9)).toBe(false);
    expect(mined("iron-ore", 10)).toBe(false);

    // Repeatable buy quest paying more than the unrecoverable buy-sell cost.
    const buyLoop = validateDefinition(
      "quest",
      "buy-loop",
      baseQuest({
        repeatMinutes: 60,
        steps: [
          {
            id: "buy",
            kind: "buy",
            item: "drink-water",
            count: 1,
            text: "Buy water",
          },
        ],
        reward: { credits: 200 },
      }),
    );
    expect(buyLoop.ok).toBe(false);
    expect(buyLoop.ok ? [] : buyLoop.issues).toMatchObject([
      { path: "reward", message: expect.stringMatching(/unrecoverable/) },
    ]);

    // Modest repeatable errand stays allowed.
    const modest = validateDefinition(
      "quest",
      "modest",
      baseQuest({ repeatMinutes: 10, reward: { credits: 5 } }),
    );
    expect(modest.ok).toBe(true);
  });
});
