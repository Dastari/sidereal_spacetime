import { describe, expect, it } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import {
  deckApproachZones,
  deriveInterior,
  planRectsOverlap,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { jumpDrivePlace, type JumpPartPlace } from "./jump-drive-place";
import { prefabDeckBlockers } from "./prefab-deck-objects";

const catalog = defaultPrefabComponentCatalog();
type Rect = [number, number, number, number];
const covers = ({ at, facing }: JumpPartPlace, w: number, d: number): Rect => {
  const [x, y] = facing === "fore" || facing === "aft" ? [d, w] : [w, d];
  return [at[0] - x / 2, at[1] - y / 2, at[0] + x / 2, at[1] + y / 2];
};
describe("the place of a jump drive that is fitted afterwards", () => {
  const large = PREFAB_SHIPS.filter(({ sizeClass }) =>
    ["L", "XL"].includes(sizeClass),
  );
  it("is found in every large ship, with the tank in the same room", () => {
    expect(large.length).toBeGreaterThan(3);
    for (const ship of large) {
      const place = jumpDrivePlace(ship, catalog)!,
        // The models end an eighth of a metre inside their tiles.
        drive = covers(place.drive, 2.75, 3.75),
        tank = covers(place.tank!, 1.75, 1.75),
        interior = deriveInterior(ship, 0, catalog),
        rooms = new Map(interior.floors.map((f) => [f.cell.join(), f.room])),
        roomAt = ([x, y]: readonly number[]) =>
          rooms.get([Math.floor(x!), Math.floor(y!)].join());
      expect(roomAt(place.tank!.at), ship.id).toBe(roomAt(place.drive.at));
      expect(planRectsOverlap(drive, tank), ship.id).toBe(false);
      const taken = [
        ...prefabDeckBlockers(ship, catalog),
        ...deckApproachZones(
          interior.doors,
          interior.station?.at ?? null,
          (x, y) => !!roomAt([x, y]),
        ),
      ];
      for (const { rect } of taken)
        for (const part of [drive, tank])
          expect(planRectsOverlap(part, rect), ship.id).toBe(false);
    }
  });
  it("does not exist in a small ship", () => {
    const small = PREFAB_SHIPS.find(({ sizeClass }) => sizeClass === "S")!;
    expect(jumpDrivePlace(small, catalog)).toBeUndefined();
  });
});
