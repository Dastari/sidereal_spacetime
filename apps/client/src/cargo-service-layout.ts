import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import {
  validateCargoGridPlacement,
  validateCargoTransfer,
  type CargoTransferContainerState,
  type CargoTransferItemState,
  type DeckCargoGridBounds,
  type PlacedCargoFootprint,
} from "@sidereal/sim/cargo-containers";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import {
  prefabWalkFrame,
  prefabToShipMetres,
} from "@sidereal/sim/prefab-construction";
import { shipToPlanMetres } from "@sidereal/sim/prefab-deck-objects";
import { prefabShipOf } from "./prefab-objects";

type Deck = { id: string; elevation: number };

type Grid = Omit<CargoTransferContainerState, "items">;
type Item = Pick<
  CargoTransferItemState,
  "id" | "definitionId" | "quantity" | "x" | "y" | "rotated"
> & { containerId: string };

// Predict cell conflicts, stack limits and visible item mass only. Nested
// mass, permissions and final admission remain with the reducer.
export function cargoTransferPreview(
  source: Grid,
  destination: Grid,
  items: readonly Item[],
  request: {
    itemId: string;
    quantity: number;
    x: number;
    y: number;
    rotated: boolean;
  },
) {
  const from: CargoTransferItemState[] = [],
    to: CargoTransferItemState[] = [];
  for (const item of items) {
    if (item.id !== request.itemId && item.containerId !== destination.id)
      continue;
    const def = itemDefinitionOf(item);
    // A stale or unavailable definition cannot disprove the server's stack.
    if (!def || item.quantity > (def.maxStack ?? 1)) return;
    const target = item.containerId === destination.id ? to : from;
    target.push({
      ...item,
      width: def.width,
      height: def.height,
      unitMassKg: def.massKg,
      maxStack: def.maxStack,
    });
  }
  return validateCargoTransfer({
    source: { ...source, items: from },
    destination: { ...destination, items: to },
    itemId: request.itemId,
    quantity: request.quantity,
    ...(request.x >= 0
      ? {
          targetX: request.x,
          targetY: request.y,
          targetRotated: request.rotated,
        }
      : {}),
  });
}

// Mirror deckCargoGridBounds for previews only. All submitted coordinates
// stay in the room grid. Only the actor's position needs conversion.
export function cargoLayout(documentJson?: string, furnishingsJson?: string) {
  const binding = prefabShipOf(documentJson, furnishingsJson);
  const prefab = binding?.doc;
  const toShip = prefab && prefabToShipMetres(prefab);
  let frame: ReturnType<typeof prefabWalkFrame> | undefined;
  const toPlan = prefab && shipToPlanMetres(prefab);
  return {
    actorCell(x: number, y: number) {
      const [u, v] = toPlan ? toPlan([x, y]) : [x, y];
      return { x: Math.floor(u), y: Math.floor(v) };
    },
    // Score suggestions only. The accepted collision frame, other crew,
    // door apertures and final reachability checks belong to the reducer.
    clearance(
      deck: Deck,
      localX: number,
      localY: number,
      width: number,
      height: number,
    ) {
      if (!binding || !toShip || !toPlan || deck.elevation !== 0) return;
      frame ??= prefabWalkFrame(
        binding.doc,
        binding.catalog,
        binding.furnishings,
      );
      const floor = frame;
      const [u, v] = toPlan([localX, localY]);
      return (x: number, y: number) => {
        if (
          u >= x - 0.3 &&
          u <= x + width + 0.3 &&
          v >= y - 0.3 &&
          v <= y + height + 0.3
        )
          return false;
        // Probe each half-cell so long fittings cannot straddle a wall
        // solely because their centre lies in clear floor space.
        for (let i = 0.25; i < width; i += 0.5)
          for (let j = 0.25; j < height; j += 0.5)
            if (
              !canOccupyDeck(
                floor,
                {
                  shipId: floor.shipId,
                  deckId: floor.deckId,
                  position: toShip([x + i, y + j]),
                },
                0.245,
              )
            )
              return false;
        return true;
      };
    },
    bounds(deck: Deck): DeckCargoGridBounds {
      const index = Math.max(0, Math.round(deck.elevation / 3));
      const rooms = prefab?.rooms ?? [];
      const local = rooms.filter((r) => r.deck === index);
      const pool = local.length ? local : rooms;
      if (!pool.length) return { minX: 0, minY: 0, maxX: 16, maxY: 16 };
      return {
        minX: Math.floor(Math.min(...pool.map((r) => r.rect[0]))),
        minY: Math.floor(Math.min(...pool.map((r) => r.rect[1]))),
        maxX: Math.ceil(Math.max(...pool.map((r) => r.rect[2]))),
        maxY: Math.ceil(Math.max(...pool.map((r) => r.rect[3]))),
      };
    },
  };
}

// A nearby, unoccupied proposal, never a guarantee of reach or server approval.
export function suggestCargoCell(
  at: { x: number; y: number },
  deckId: string,
  sizeClass: string,
  quarterTurns: number,
  bounds: DeckCargoGridBounds,
  existing: readonly PlacedCargoFootprint[],
  containerId?: string,
  clear?: (x: number, y: number) => boolean,
) {
  const x0 = Math.max(bounds.minX, Math.min(at.x, bounds.maxX - 1));
  const y0 = Math.max(bounds.minY, Math.min(at.y, bounds.maxY - 1));
  let best: { x: number; y: number } | undefined,
    distance = Infinity;
  for (let x = x0 - 5; x <= x0 + 5; x++) {
    for (let y = y0 - 5; y <= y0 + 5; y++) {
      const d = (x - x0) ** 2 + (y - y0) ** 2;
      if (
        d >= distance ||
        !validateCargoGridPlacement({
          x,
          y,
          deckId,
          sizeClass,
          quarterTurns,
          bounds,
          existing,
          containerId,
        }).ok ||
        (clear && !clear(x, y))
      )
        continue;
      best = { x, y };
      distance = d;
    }
  }
  return best;
}
