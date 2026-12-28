import {
  NPC_MANNERS,
  NPC_TRADES,
  type NpcReaction,
} from "@sidereal/content/npcs";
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

it("talks with the hands, and guards look round before they tell the others", () => {
  const nobody = { people: [], busy: false };
  const talker = (manner: "cheerful" | "bored") => {
    let hands = 0;
    for (let i = 0; i < 40; i++) {
      const mind = createMind({
        ...{ id: "talker-" + i, manner, trade: "goods" as const },
      });
      mind.step(0.1, nobody);
      mind.speak(3);
      if (mind.step(0.1, nobody).job === "explain") hands++;
    }
    return hands;
  };
  expect(talker("cheerful")).toBeGreaterThan(talker("bored"));
  expect(talker("bored")).toBeGreaterThan(0);

  const guard = createMind({ id: "guard", manner: "brisk", trade: "watch" });
  const jobs: string[] = [];
  for (let t = 0; t < 20; t += 0.1) {
    const { job } = guard.step(0.1, {
      ...nobody,
      alarm: { ahead: 4, right: 1, fresh: t < 1 },
    });
    if (job !== jobs.at(-1)) jobs.push(job);
  }
  expect(jobs.indexOf("peer")).toBeGreaterThanOrEqual(0);
  expect(jobs[jobs.indexOf("peer") + 1]).toBe("radio");
});

it("always finds something to do, on a chair too", () => {
  for (const trade of NPC_TRADES)
    for (const manner of NPC_MANNERS)
      for (const seated of [false, true]) {
        const mind = createMind({ id: trade + manner, manner, trade, seated });
        for (let t = 0; t < 60; t += 0.1)
          expect(mind.step(0.1, { people: [], busy: false }).job).toBeTruthy();
      }
});

it("two of the same trade do not all do the same three things", () => {
  const jobsOf = (id: string, trade: "watch" | "visitor") => {
    const mind = createMind({ id, manner: "dry", trade }),
      jobs = new Set<string>();
    for (let t = 0; t < 900; t += 0.1)
      jobs.add(mind.step(0.1, { people: [], busy: false }).job);
    return jobs;
  };
  for (const trade of ["watch", "visitor"] as const) {
    const all = Array.from({ length: 8 }, (_, i) => jobsOf("p" + i, trade));
    for (const jobs of all) expect(jobs.size).toBeGreaterThanOrEqual(6);
    expect(new Set(all.map((jobs) => [...jobs].sort().join())).size).toBe(8);
    expect(new Set(all.flatMap((jobs) => [...jobs])).size).toBeGreaterThan(10);
  }
});
