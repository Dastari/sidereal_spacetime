import { describe, expect, it } from "vitest";
import { interiorScopeFor } from "./interior-scope";

const row = (over = {}) => ({
  characterId: "me",
  instanceId: "ship",
  deckId: "deck-0",
  mode: "visitor_scoped",
  visibleRoomIdsJson: '["room-hall","room-hold"]',
  ...over,
});
const input = {
  rows: [row()],
  characterId: "me",
  visit: { instanceId: "ship", deckId: "deck-0" },
  ownedVesselId: undefined,
  guest: true,
};
const place = { instanceId: "ship", deckId: "deck-0" };

describe("rooms a client may draw", () => {
  it("passes on the server's list aboard somebody else's ship", () => {
    expect(interiorScopeFor(input)).toEqual({
      ...place,
      visibleRooms: ["room-hall", "room-hold"],
    });
  });

  it("never limits an owned ship", () => {
    expect(
      interiorScopeFor({ ...input, ownedVesselId: "ship" }),
    ).toBeUndefined();
    expect(
      interiorScopeFor({ ...input, rows: [row({ mode: "owner_full" })] }),
    ).toBeUndefined();
  });

  it("opens only the own room for a guest until the answer arrives", () => {
    // After a reconnect, and while the row still names the ship just left.
    for (const rows of [
      [],
      [row({ instanceId: "old" })],
      [row({ deckId: "deck-1" })],
      [row({ characterId: "other" })],
    ])
      expect(interiorScopeFor({ ...input, rows })).toEqual(place);
  });

  it("leaves places without any answer or guest visit as they are", () => {
    expect(
      interiorScopeFor({ ...input, rows: [], guest: false }),
    ).toBeUndefined();
    expect(interiorScopeFor({ ...input, visit: undefined })).toBeUndefined();
  });

  it("reads a broken list as no answer", () => {
    expect(
      interiorScopeFor({
        ...input,
        rows: [row({ visibleRoomIdsJson: "{" })],
      }),
    ).toEqual({ ...place, visibleRooms: [] });
  });
});
