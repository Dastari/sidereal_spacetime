import type { NpcReaction } from "@sidereal/content/npcs";
import { expect, it } from "vitest";
import { createMind } from "./mind";

/** Twenty customers one after the other: they come, look around, buy and go. */
function day(reaction?: NpcReaction) {
  const mind = createMind({
    ...{ id: "x.shop", manner: "bored", trade: "goods", counterM: 0.6 },
    reaction,
  });
  const said: string[] = [],
    moods = new Set<string>();
  let looked = 0,
    near = 0,
    gestures = 0;
  for (let guest = 0; guest < 20; guest++)
    for (let t = 0; t < 120; t += 0.1) {
      const act = mind.step(0.1, {
        people:
          t < 60
            ? [{ id: "guest-" + guest, ahead: t < 3 ? 4 : 2, right: 0 }]
            : [],
        busy: false,
        ...(Math.abs(t - 30) < 0.05 ? { bought: "guest-" + guest } : {}),
      });
      const wish = mind.wish();
      if (wish) said.push(wish);
      if (t > 1 && t < 25) {
        near++;
        moods.add(act.mood);
        if (act.look?.ahead === 2 && !act.look.right) looked++;
        if (act.gesture) gestures++;
      }
    }
  const count = (on: string) => said.filter((s) => s === on).length;
  return { said, count, moods, gestures, looked: looked / near };
}

it("meets players as friendly, wary or silent, whatever the manner", () => {
  const plain = day(),
    friendly = day("friendly"),
    wary = day("wary"),
    silent = day("silent");
  // Everybody is greeted, and nobody has to buy for a smile.
  expect(friendly.count("greet")).toBe(20);
  expect(plain.count("greet")).toBeLessThan(18);
  expect(friendly.moods).toContain("friendly");
  // Hardly a word, no wave, and eyes that do not leave the guest.
  expect(wary.count("greet")).toBeLessThan(plain.count("greet"));
  expect(wary.gestures).toBe(0);
  expect(wary.moods).toContain("annoyed");
  expect(wary.looked).toBeGreaterThan(plain.looked);
  expect(silent.said).toEqual([]);
});
