import { npcsOf } from "@sidereal/content/npcs";
import { stationShop } from "@sidereal/content/station-shops";
import { expect, test } from "vitest";
import {
  canGoOnTalking,
  canStartTalk,
  npcPlaces,
  TALK_LEAVE_M,
  TALK_START_M,
} from "./npc-places";
import { stationStructure } from "./station-structure";

const station = stationStructure("keystone", 3)!,
  places = npcPlaces(station);
const before = (id: string, metres: number) => {
  const npc = places.get(id)!,
    x = npc.x + (npc.faces[0] - npc.x) * metres,
    y = npc.y + (npc.faces[1] - npc.y) * metres;
  return { deck: npc.deck, x, y, room: station.roomAt(npc.deck, x, y)?.id };
};

test("everybody who works in an open shop stands in one of its rooms", () => {
  for (const { id, at } of npcsOf("keystone")) {
    const npc = places.get(id);
    if (!at.shopId || stationShop(at.shopId, "keystone")!.closed) continue;
    expect(npc, id).toBeDefined();
    // Somebody at the counter is close enough, and sees who is there.
    const spot = before(id, 1.8);
    expect(canStartTalk(npc!, spot), id).toBe(true);
  }
});
test("guards and dock staff are talked with where they stand, visitors not at all", () => {
  const guard = places.get("keystone.crew-checkpoint")!;
  expect(guard.shopId).toBeUndefined();
  expect(canStartTalk(guard, before(guard.id, 1.2))).toBe(true);
  expect(canStartTalk(guard, before(guard.id, 5))).toBe(false);
  expect(places.has("keystone.visitor-atrium")).toBe(false);
});
test("voice range is centred on the person and stops at walls, room limits and deck changes", () => {
  const npc = places.get("keystone.freight")!;
  const behind = before(npc.id, -1);
  expect(behind.room).toBe("exchange");
  expect(canStartTalk(npc, behind)).toBe(true);
  const deck = station.decks.get(npc.deck)!;
  const decks = new Map(station.decks);
  decks.set(npc.deck, {
    ...deck,
    walls: [
      ...deck.walls,
      {
        ...deck.walls[0]!,
        kind: "wall",
        a: [npc.x - 1, npc.y + 0.5],
        b: [npc.x + 1, npc.y + 0.5],
      },
    ],
  });
  const separated = npcPlaces({ ...station, decks }).get(npc.id)!;
  for (const may of [canStartTalk, canGoOnTalking]) {
    expect(may(npc, before(npc.id, 3))).toBe(true);
    expect(may(npc, { ...behind, deck: npc.deck + 1 })).toBe(false);
    expect(may(npc, { ...behind, room: "elsewhere" })).toBe(false);
    expect(may(separated, behind)).toBe(false);
  }
});
test("walking away ends a conversation even at another part of a long bar", () => {
  const npc = places.get("keystone.zenith-bar")!;
  const [x, y] = npc.desks[3]!;
  const far = {
    x,
    y,
    deck: npc.deck,
    room: station.roomAt(npc.deck, x, y)?.id,
  };
  expect(canStartTalk(npc, far)).toBe(false);
  expect(canGoOnTalking(npc, far)).toBe(false);
  const step = before(npc.id, TALK_START_M + 0.2);
  expect(canStartTalk(npc, step)).toBe(false);
  expect(canGoOnTalking(npc, step)).toBe(true);
  expect(canGoOnTalking(npc, before(npc.id, TALK_LEAVE_M + 0.1))).toBe(false);
});
