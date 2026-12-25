import { expect, it, vi } from "vitest";
import { createDeckInUse } from "./deck-in-use";

it("puts a guest's new rooms on the deck after the owner moved furniture (#493)", () => {
  const deck = createDeckInUse<string>(),
    rooms = { drop: vi.fn() };
  deck.show("wren");
  deck.furnishingsMoved();
  // Never parked for another visit, but still the deck the new rooms belong to.
  expect(deck.untouched).toBeUndefined();
  expect(deck.receive(rooms, true)).toBe("wren");
  expect(rooms.drop).not.toHaveBeenCalled();
});

it("throws rooms away that come after the guest left or was shown newer ones", () => {
  const deck = createDeckInUse<string>(),
    late = { drop: vi.fn() },
    old = { drop: vi.fn() };
  deck.show("wren");
  expect(deck.receive(old, false)).toBeUndefined();
  deck.leave();
  expect(deck.receive(late, true)).toBeUndefined();
  expect([old.drop, late.drop].map((f) => f.mock.calls.length)).toEqual([1, 1]);
});
