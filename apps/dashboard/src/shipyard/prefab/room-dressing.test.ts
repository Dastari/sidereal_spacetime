import { it, expect } from "vitest";
import {
  blankShipPrefab,
  ROOM_DRESSING_SEED_MAX,
  readShipPrefab,
} from "@sidereal/content/ship-prefab";
import { copyDraftDeck, mergeDeck, projectDeck } from "./deck-draft";
import { applyCommand, createHistory, redo, undo } from "./history";
import { nextVariation, setRoomDressing } from "./room-dressing";

const base = blankShipPrefab("test.s.draft", "Draft");
it("keeps zero, bare and automatic distinct on overlapping decks and through undo", () => {
  const stacked = copyDraftDeck(base, 0);
  const deck = projectDeck(stacked, 1);
  const id = deck.rooms[0].id;
  const locked = setRoomDressing(deck, id, 0);
  const edited = mergeDeck(stacked, 1, { doc: locked }).doc;
  const state = applyCommand(createHistory(stacked), "Lock", edited);
  expect(undo(state).present).toBe(stacked);
  const restored = readShipPrefab(
    JSON.parse(JSON.stringify(redo(undo(state)).present)),
  );
  expect(projectDeck(restored, 0).rooms[0]).not.toHaveProperty("dressingSeed");
  expect(projectDeck(restored, 1).rooms[0].dressingSeed).toBe(0);
  const bare = setRoomDressing(locked, id, null);
  expect(bare.rooms[0].dressingSeed).toBeNull();
  expect(setRoomDressing(bare, id, undefined)).toEqual(deck);
  expect(setRoomDressing(bare, id, null)).toBe(bare);
  expect(setRoomDressing(bare, "unknown", 0)).toBe(bare);
});
it("keeps layout variations inside the server range", () => {
  expect(nextVariation(ROOM_DRESSING_SEED_MAX)).toBe(0);
  expect(nextVariation(0)).toBe(1);
  for (const seed of [-1, 0.5, NaN, ROOM_DRESSING_SEED_MAX + 1])
    expect(() => setRoomDressing(base, base.rooms[0].id, seed)).toThrow(/seed/);
});
