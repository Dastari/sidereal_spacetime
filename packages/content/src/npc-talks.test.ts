import { expect, it } from "vitest";
import { NPC_TALKS, pairTalk, readNpcTalks, TALK_SLOT_MS } from "./npc-talks";
import { STATION_POSTS } from "./station-posts";

const pair = ["keystone.b", "keystone.a"] as const;

it("has several talks for everybody with a mate", () => {
  for (const { trade, mate } of STATION_POSTS)
    if (mate)
      expect(
        NPC_TALKS.filter((talk) => talk.trade === trade).length,
      ).toBeGreaterThanOrEqual(4);
});

it("gives a pair the same talk whoever asks and whenever in the same time", () => {
  let some = 0;
  const said: string[] = [];
  for (let slot = 0; slot < 60; slot++) {
    const from = slot * TALK_SLOT_MS,
      talk = pairTalk(pair, "watch", from + 5);
    expect(pairTalk([pair[1], pair[0]], "watch", from + 69_000)).toEqual(talk);
    if (!talk) continue;
    some++;
    said.push(talk.talk.id);
    expect(talk.atMs).toBeGreaterThanOrEqual(from);
    // It ends before the next one can begin.
    expect(talk.atMs).toBeLessThan(from + TALK_SLOT_MS / 2);
  }
  expect(some).toBeGreaterThan(30);
  expect(some).toBeLessThan(58);
  expect(new Set(said).size).toBeGreaterThanOrEqual(5);
  for (let i = 1; i < said.length; i++) expect(said[i]).not.toBe(said[i - 1]);
});

it("names the talk that is wrong", () => {
  const read = (talk: object) => () =>
    readNpcTalks({
      talks: [{ id: "a", trade: "dock", lines: ["x", "y"], ...talk }],
    });
  expect(read({})).not.toThrow();
  expect(read({ trade: "king" })).toThrow("npc talk a");
  expect(read({ lines: ["alone"] })).toThrow("npc talk a");
  expect(read({ lines: ["x", "y".repeat(81)] })).toThrow("npc talk a");
});
