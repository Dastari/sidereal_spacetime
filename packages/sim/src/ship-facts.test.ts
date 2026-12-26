import { expect, it } from "vitest";
import { HULL_PLAN_SHIPS, type HullPlanId } from "@sidereal/content/hull-plans";
import { prefabById } from "@sidereal/content/prefabs";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  bridgeStampId,
  SHIP_STARTS,
  shipStart,
} from "@sidereal/content/ship-starts";
import { shipRoomStamp } from "@sidereal/content/ship-room-stamps";
import { YARD_SHIPS } from "@sidereal/content/yard-ships";
import { firstCrate } from "./first-crate";
import { standsOnCargoGrid } from "./grid-storage";
import { lineRoom, shipFactsAndLine } from "./ship-facts";
import { editVessel, NEW_SHIP_PROFILE } from "./vessel-edit";

it("the hull plans promise what the ships of their size have", () => {
  const catalog = defaultPrefabComponentCatalog(),
    all = [...new Set([...YARD_SHIPS, ...SHIP_STARTS])]
      .map((id) => prefabById(id)!)
      .filter(
        ({ faction }) => faction !== prefabById("rj.s.jackal-plan")!.faction,
      )
      .map((doc) => shipFactsAndLine(doc, catalog));
  const rank = ["nothing", "smelter", "line"] as const;
  for (const size of ["XS", "S", "M", "L", "XL"] satisfies HullPlanId[]) {
    const ships = all.filter((s) => s.size === size),
      span = (key: "beds" | "cargoM2" | "guns") => [
        Math.min(...ships.map((s) => s[key])),
        Math.max(...ships.map((s) => s[key])),
      ];
    expect(HULL_PLAN_SHIPS[size], size).toEqual(
      ships.length
        ? {
            ...{ beds: span("beds"), cargoM2: span("cargoM2") },
            ...{ guns: span("guns") },
            cruiseMs: Math.max(...ships.map((s) => s.cruiseMs)),
            line: rank[Math.max(...ships.map((s) => rank.indexOf(s.line!)))],
          }
        : undefined,
    );
  }
});

it("the large hold of the builder has room for a line in every bare hull of size M", () => {
  const catalog = defaultPrefabComponentCatalog();
  for (const id of SHIP_STARTS) {
    const hull = shipStart(id)!,
      bridge = shipRoomStamp(bridgeStampId(id))!;
    if (hull.sizeClass !== "M") continue;
    const line = (() => {
      const [bx, by] = bridge.bow!.at;
      for (let dx = 1; dx <= 9; dx++)
        for (let dy = -3; dy <= 3; dy++) {
          const ship = editVessel(
            hull,
            [
              { do: "room-stamp", id: "b", stamp: bridge.id, at: [bx, by] },
              {
                ...{ do: "room-stamp", id: "h", stamp: "room.cargo.l" },
                at: [bx - dx, by + dy],
              },
            ],
            { catalog, profile: NEW_SHIP_PROFILE },
          );
          if (!ship.ok) continue;
          // Crates count anywhere in it, beside the machines, and still do behind a new wall.
          const [x, y] = [bx - dx, by + dy],
            crate = { sizeClass: "cargo-crate-small", quarterTurns: 0 },
            counts = (doc: ShipPrefabDocumentV1) =>
              [0.5, 6.5].map((v) =>
                standsOnCargoGrid(doc, 0, { ...crate, x: x + 4.5, y: y + v }),
              );
          expect(counts(ship.document)).toEqual([true, true]);
          expect(firstCrate(ship.document)).toBeUndefined();
          const parted = editVessel(
            ship.document,
            [
              {
                ...{ do: "room-part", id: "h", newId: "h2" },
                ...{ a: [x, y + 4], b: [x + 6, y + 4], door: [x + 2.5, y + 4] },
              },
            ],
            { catalog, profile: NEW_SHIP_PROFILE },
          );
          if (!parted.ok) throw Error(parted.problems[0]!.text);
          expect(counts(parted.document)).toEqual([true, true]);
          return lineRoom(ship.document, catalog);
        }
      return;
    })();
    expect(line, id).toBe("line");
  }
});
