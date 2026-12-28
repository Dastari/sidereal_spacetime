import { afterEach, expect, it, vi } from "vitest";
import { nameText } from "../kit/display/text";
import { kitFixture } from "../kit/test-fixture";
import { drawQuestOffer, questOfferHeight } from "./quest-card";
import type { QuestOfferView } from "./view";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("shows the whole name of a quest: a long one gets its own line, with the level under it", () => {
  const kit = kitFixture(1600, 900),
    at = new Map<string, number>(),
    offer = (name: string): QuestOfferView => ({
      name,
      level: 1,
      repeat: "every 15 min",
      summary: "Fly.",
      steps: ["Fly"],
      reward: { money: [], items: [] },
    }),
    long = offer("Patrol around the station"),
    short = offer("Patrol");
  kit.ui.ctx.fillText = (text: string, _x: number, y: number) =>
    void at.set(text, y);
  for (const q of [long, short]) {
    at.clear();
    kit.ui.draw = () =>
      drawQuestOffer(kit.ui, "offer", { x: 0, y: 0, w: 300, h: 400 }, q);
    kit.paint();
    expect([...at.keys()]).toContain(nameText(q.name));
    const level = [...at.keys()].find((t) => t.startsWith("Level 1"))!;
    expect(at.get(level)! - at.get(nameText(q.name))! > 12).toBe(q === long);
  }
  expect(questOfferHeight(kit.ui, long, 300)).toBeGreaterThan(
    questOfferHeight(kit.ui, short, 300),
  );
});
it("says what Chits are where they are first offered, and nothing about credits (#2528)", () => {
  const kit = kitFixture(390, 844),
    seen: string[] = [];
  kit.ui.ctx.fillText = (text: string) => void seen.push(text);
  const height = (money: QuestOfferView["reward"]["money"]) => {
    const quest: QuestOfferView = {
      ...{ name: "Patrol", level: 1, summary: "Fly.", steps: ["Fly"] },
      reward: { money, items: [] },
    };
    seen.length = 0;
    kit.ui.draw = () =>
      drawQuestOffer(kit.ui, "offer", { x: 0, y: 0, w: 300, h: 400 }, quest);
    kit.paint();
    return questOfferHeight(kit.ui, quest, 300);
  };
  const plain = height([{ currency: "credits", amount: 300 }]);
  expect(seen.join(" ")).not.toContain("thanks of");
  const chits = height([{ currency: "chits:federation", amount: 15 }]);
  expect(seen.join(" ")).toContain("Chits are the thanks of Orion Crest");
  expect(chits).toBeGreaterThan(plain);
});
