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

it("measures every wrapped objective and keeps the last line inside the scroll extent", () => {
  const kit = kitFixture(320, 568),
    words: string[] = [],
    q: QuestOfferView = {
      name: "Patrol around the station and the wharf",
      level: 3,
      steps: [
        "Go to the freight counter beside the first landing pad and ask the clerk for the signed delivery form",
      ],
      summary: "Return to the quartermaster.",
      reward: {
        money: [{ currency: "credits", amount: 450 }],
        experience: 120,
        items: [],
      },
    };
  let bottom = 0;
  kit.ui.ctx.fillText = (line, _x, y) => {
    words.push(line);
    bottom = Math.max(bottom, y);
  };
  const w = 204;
  kit.ui.draw = () =>
    drawQuestOffer(kit.ui, "offer", { x: 0, y: 0, w, h: 0 }, q);
  kit.paint();
  expect(words.join(" ")).toContain(q.steps[0]);
  expect(words).toContain("120 XP");
  expect(questOfferHeight(kit.ui, q, w)).toBeGreaterThan(bottom);
  expect(questOfferHeight(kit.ui, q, w)).toBeGreaterThan(
    questOfferHeight(kit.ui, q, 540),
  );
});
