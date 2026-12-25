import { describe, expect, it } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import {
  deckApproachZones,
  deriveInterior,
  planRectsOverlap,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  jumpDriveDeckObstacles,
  jumpDriveFootprints,
  jumpDrivePlace,
  pointBlockedByJumpDriveObstacles,
  type JumpPartPlace,
} from "./jump-drive-place";
import {
  canOccupyDeck,
  compileDeckCollision,
  resolveDeckCollision,
} from "./construction-collision";
import { withLines } from "./factory-line-designs";
import { prefabConstructionDocument } from "./prefab-construction";
import { planRectToShip, prefabDeckBlockers } from "./prefab-deck-objects";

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
    expect(jumpDriveDeckObstacles(small, catalog)).toEqual([]);
  });

  it("blocks walking through fitted drive and tank on deck 0 and leaves deck 1 clear", () => {
    const bastion = PREFAB_SHIPS.find(({ id }) => id === "fed.l.bastion")!;
    const doc = prefabConstructionDocument(bastion, catalog);
    const deckId = doc.layout.playableDeckId;
    const base = resolveDeckCollision(
      compileDeckCollision(doc.layout, deckId, {
        shipId: doc.layout.id,
        perimeterHalfWidthM: 0,
        partitionHalfWidthM: 0,
      }),
      [],
    );
    const fp = jumpDriveFootprints(bastion, catalog, "large")!;
    const obstacles = jumpDriveDeckObstacles(bastion, catalog, "large", 0);
    expect(obstacles.map((o) => o.id)).toEqual([
      "jump-drive:drive",
      "jump-drive:tank",
    ]);
    expect(jumpDriveDeckObstacles(bastion, catalog, "large", 1)).toEqual([]);

    const withDrive = withLines(base, obstacles);
    const centre = (r: readonly [number, number, number, number]) => {
      const verts = planRectToShip(bastion, r);
      return [
        (verts[0][0] + verts[2][0]) / 2,
        (verts[0][1] + verts[2][1]) / 2,
      ] as [number, number];
    };
    for (const part of [fp.drive, fp.tank!]) {
      const p = centre(part);
      expect(
        canOccupyDeck(
          base,
          { shipId: doc.layout.id, deckId, position: p },
          0.3,
        ),
      ).toBe(true);
      expect(
        canOccupyDeck(
          withDrive,
          { shipId: doc.layout.id, deckId, position: p },
          0.3,
        ),
      ).toBe(false);
      expect(pointBlockedByJumpDriveObstacles(p, 0.3, obstacles)).toBe(true);
    }

    // Console approach tile in front of the drive remains walkable.
    const place = jumpDrivePlace(bastion, catalog, "large")!;
    const [dx, dy] =
      place.drive.facing === "fore"
        ? [2.5, 0]
        : place.drive.facing === "aft"
          ? [-2.5, 0]
          : place.drive.facing === "port"
            ? [0, 2.5]
            : [0, -2.5];
    const [ax, ay] = [place.drive.at[0] + dx, place.drive.at[1] + dy];
    const approach = planRectToShip(bastion, [ax, ay, ax, ay])[0];
    expect(
      canOccupyDeck(
        withDrive,
        { shipId: doc.layout.id, deckId, position: approach },
        0.3,
      ),
    ).toBe(true);
    expect(pointBlockedByJumpDriveObstacles(approach, 0.3, obstacles)).toBe(
      false,
    );
  });
});
