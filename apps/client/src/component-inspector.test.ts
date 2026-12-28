import { prefabById } from "@sidereal/content/prefabs";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { expect, it } from "vitest";
import {
  componentDirectory,
  type ComponentReadings,
} from "./component-inspector";
import { shipParts } from "./part-places";
import { nearestRoom } from "./ship-repair-fit";

const doc = prefabById("fed.s.wren-plan")!,
  catalogRevision = "ship-components-v1@4";
const [ox, oy] = prefabOrigin(doc);
const shipPoint = (x: number, y: number) => ({ x: oy - y, y: x - ox });
const quiet: ComponentReadings = {
  ...{ thrust: new Map(), slots: [], routes: [], devices: [] },
  ...{ damage: [], logic: [], cargo: [], off: new Set(), short: {} },
};
const fitted = (id: string) => ({
  objectId: "mount:" + id,
  componentId: doc.mounts.find((m) => m.id === id)!.component,
});
const list = (more: Partial<ComponentReadings> = {}) => {
  const rows = componentDirectory({ doc, catalogRevision }, "ship", {
    ...quiet,
    ...more,
  });
  return {
    rows,
    status: (id: string) => rows.find((r) => r.id === "mount:" + id)?.status,
  };
};

it("says of each part whether it works, and why not", () => {
  expect(list().status("reactor")).toBe("Works");
  const hit = { shipId: "ship", performance: 0.6, state: "damaged" };
  const { status } = list({
    off: new Set(["mount:battery"]),
    short: { "mount:life": 0, "mount:helm": 0.4 },
    damage: [
      { ...hit, ...fitted("reactor") },
      // Mended again: nothing to say.
      { ...hit, performance: 1, state: "pristine", ...fitted("core") },
    ],
  });
  expect(status("battery")).toBe("Switched off");
  expect(status("life")).toBe("No power");
  expect(status("helm")).toBe("Gets 40% of its power");
  expect(status("reactor")).toBe("Damaged, works at 60%");
  expect(status("core")).toBe("Works");
  // Without the grid nobody knows whether it runs.
  expect(list({ short: undefined }).status("reactor")).toBe("Undamaged");
});

it("names parts by what and where they are, never by an id, and no two alike", () => {
  const { rows } = list({
    routes: [
      {
        ...{ shipId: "ship", networkKind: "power", severed: false },
        ...{ fromNodeId: "mount:reactor", toNodeId: "mount:helm" },
      },
    ],
  });
  const reactor = rows.find((r) => r.id === "mount:reactor")!;
  expect(reactor.place).toBe("Machine room");
  expect(reactor.links).toEqual(["Power ↔ Navigation console SM, bridge"]);
  const ids = [...doc.mounts, ...doc.logic!.devices]
    .map(({ id }) => id)
    // "reactor" is a word too; the others are unmistakable.
    .filter((id) => id.includes("-"));
  const words = rows.flatMap((r) => [r.place ?? "", ...r.details, ...r.links]);
  for (const id of ids)
    expect(words.filter((text) => text.includes(id))).toEqual([]);
  const parts = [...shipParts(doc, catalogRevision).values()].map(
    ({ name, place }) => `${name}, ${place}`,
  );
  expect(new Set(parts).size).toBe(parts.length);
});

it("finds the room that a place in the ship lies in", () => {
  for (const room of doc.rooms) {
    const [x0, y0, x1, y1] = room.rect,
      at = shipPoint((x0 + x1) / 2, (y0 + y1) / 2);
    expect(nearestRoom(at.x, at.y, room.deck, doc)?.id).toBe(room.id);
  }
});
