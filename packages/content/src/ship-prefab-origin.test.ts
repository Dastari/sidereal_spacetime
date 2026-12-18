import { expect, it } from "vitest";
import { PREFAB_SHIPS } from "./prefabs";
import { prefabOrigin, type ShipPrefabDocumentV1 } from "./ship-prefab";
import { isWayfarerGameplay } from "./wayfarer-authored-gameplay";
import { placedTileSize } from "./construction-grammar";

// Independent extent reference for all authored hulls, including mixed heights.
function reference(doc: ShipPrefabDocumentV1) {
  if (isWayfarerGameplay(doc)) return [0, 0];
  const deck = doc.volumes.filter((v) => v.deck === 0);
  const xs: number[] = [],
    ys: number[] = [];
  for (const volume of deck.length ? deck : doc.volumes) {
    for (const t of volume.tiles) {
      const [w, h] = placedTileSize(t);
      xs.push(t.x, t.x + w);
      ys.push(t.y, t.y + h);
    }
  }
  return xs.length
    ? [
        (Math.min(...xs) + Math.max(...xs)) / 2,
        (Math.min(...ys) + Math.max(...ys)) / 2,
      ]
    : [0, 0];
}
it("keeps all stock mount and scanner origins in the original ship frame", () => {
  for (const ship of PREFAB_SHIPS)
    expect(prefabOrigin(ship), ship.id).toEqual(reference(ship));
});
it("tracks edited tiles and rotated extents, ignoring upper decks until deck zero is removed", () => {
  const ship = structuredClone(
    PREFAB_SHIPS.find((s) => s.id === "fed.l.bastion")!,
  );
  const deck = ship.volumes[0];
  const tile = deck.tiles[0];
  deck.tiles = [tile];
  const upper = structuredClone(deck);
  upper.deck = 1;
  upper.tiles[0].x += 100;
  ship.volumes = [deck, upper];
  expect(prefabOrigin(ship)).toEqual(reference(ship));
  tile.rot = 1;
  tile.x -= 23;
  tile.y += 13;
  expect(prefabOrigin(ship)).toEqual(reference(ship));
  deck.tiles = [];
  expect(prefabOrigin(ship)).toEqual([0, 0]);
  ship.volumes = [upper];
  expect(prefabOrigin(ship)).toEqual(reference(ship));
});
