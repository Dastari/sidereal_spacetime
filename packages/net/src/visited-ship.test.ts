import { expect, test } from "vitest";
import { splitVisitorDocument } from "@sidereal/sim/visitor-document";
import { constructionInstances } from "./visited-ship";

const plan = {
  layout: {
    rooms: ["a", "b"].map((id) => ({
      id: `room-${id}`,
      name: id,
      tileIds: [],
    })),
    tiles: [],
  },
  prefab: {
    document: {
      rooms: [0, 4].map((x, i) => ({
        id: "ab"[i],
        label: "ab"[i],
        type: "lounge",
        deck: 0,
        rect: [x, 0, x + 4, 4],
      })),
      mounts: [
        { id: "bed", attach: "interior", at: [1, 1] },
        { id: "safe", attach: "interior", at: [5, 1] },
      ],
    },
  },
};
test("rooms seen on a visit stay known until it ends, and only news makes a new plan", () => {
  const json = JSON.stringify(plan),
    { shellJson, rooms } = splitVisitorDocument(json)!;
  const ship = { id: "s", revision: 1n, documentJson: shellJson } as never,
    room = (i: number, furnishings?: object) =>
      ({
        instanceId: "s",
        instanceRevision: 1n,
        roomId: rooms[i].roomId,
        contentJson: JSON.stringify({ pieces: rooms[i].pieces, furnishings }),
      }) as never;
  let ships = [ship],
    seen = [] as never[];
  const db = {
      ownConstructionInstances: { iter: () => ships },
      ownInteriorRooms: { iter: () => seen },
    },
    now = () => constructionInstances(db)[0];
  expect(now()).toBe(ship);
  seen = [room(0)];
  const first = now();
  expect(first.documentJson).toContain("bed");
  expect(first.documentJson).not.toContain("safe");
  expect(now()).toBe(first);
  seen = [room(1, { safe: { dx: 1 } })];
  const both = now();
  expect(both.documentJson).toBe(json);
  expect(both.furnishingRevision > first.furnishingRevision).toBe(true);
  // The door shuts: the room was seen and does not vanish.
  seen = [];
  expect(now()).toBe(both);
  ships = [];
  expect(constructionInstances(db)).toEqual([]);
  ships = [ship];
  expect(now()).toBe(ship);
});
