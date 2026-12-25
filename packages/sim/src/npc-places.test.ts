import { npcsOf } from "@sidereal/content/npcs";
import { stationShop } from "@sidereal/content/station-shops";
import { expect, test } from "vitest";
import {
  canGoOnTalking,
  canStartTalk,
  npcPlaces,
  TALK_LEAVE_M,
} from "./npc-places";
import { stationStructure } from "./station-structure";

const station = stationStructure("keystone", 1)!,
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
test("a talk begins where the goods are sold and may go on a step further away", () => {
  for (const { id } of npcsOf("keystone")) {
    const npc = places.get(id);
    if (!npc) continue;
    for (const [x, y] of npc.desks) {
      const room = station.roomAt(npc.deck, x, y)?.id;
      expect(canStartTalk(npc, { deck: npc.deck, x, y, room }), id).toBe(true);
    }
    expect(canGoOnTalking(npc, { ...before(id, 1), deck: npc.deck + 1 })).toBe(
      false,
    );
    expect(canStartTalk(npc, { ...before(id, 1), room: "elsewhere" })).toBe(
      false,
    );
  }
  // Straight ahead of somebody at a short counter.
  const id = "keystone.orion-quartermaster",
    npc = places.get(id)!,
    ends = (may: typeof canStartTalk) => {
      let metres = 1;
      while (may(npc, before(id, metres))) metres += 0.05;
      return metres;
    };
  expect(ends(canGoOnTalking)).toBeGreaterThan(TALK_LEAVE_M);
  expect(ends(canGoOnTalking)).toBeGreaterThan(ends(canStartTalk) + 0.3);
  expect(ends(canGoOnTalking)).toBeLessThan(6);
});
