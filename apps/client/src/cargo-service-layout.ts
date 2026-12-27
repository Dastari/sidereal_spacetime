import { nameText } from "@sidereal/canvas-ui/kit";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import { freightPaintKey } from "@sidereal/content/freight-paint";
import {
  CARGO_GRID_STEP_M,
  CARGO_STANDING_OFFSET_M,
  projectCargoFootprintToShipLocal,
  validateCargoDeckPlacement,
  validateCargoGridPlacement,
  validateCargoTransfer,
  type CargoTransferContainerState,
  type CargoTransferItemState,
  type DeckCargoGridBounds,
  type PlacedCargoFootprint,
} from "@sidereal/sim/cargo-containers";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { entryStandingRoom, prefabEvaModel } from "@sidereal/sim/eva";
import {
  planDeckOf,
  roomNameAt,
  standsOnCargoGrid,
} from "@sidereal/sim/grid-storage";
import { prefabWalkFrame } from "@sidereal/sim/prefab-construction";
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
  const origin = prefab && prefabOrigin(prefab);
  let lastKey = "",
    lastValid = false;
  let frame: ReturnType<typeof prefabWalkFrame> | undefined,
    doors: ReturnType<typeof entryStandingRoom>[] | undefined;
  const toPlan = prefab && shipToPlanMetres(prefab);
  return {
    isPrefab: Boolean(prefab),
    tallHold: prefab?.rooms.some((r) => r.tallHold),
    origin,
    toPlan,
    /** This place lies on a cargo grid of the ship (#1241). */
    onGrid: (
      deck: { elevation: number } | undefined,
      crate: Parameters<typeof standsOnCargoGrid>[2],
    ) =>
      !!prefab && standsOnCargoGrid(prefab, planDeckOf(deck?.elevation), crate),
    /** The room this place of the deck is in. */
    roomAt: (
      deck: { elevation: number } | undefined,
      { x, y }: { x: number; y: number },
    ) => {
      const room =
        prefab && roomNameAt(prefab, planDeckOf(deck?.elevation), [x, y]);
      return room && nameText(room);
    },
    paintKey: freightPaintKey(prefab?.theme),
    actorCell(x: number, y: number) {
      const [u, v] = toPlan ? toPlan([x, y]) : [x, y];
      return { x: Math.floor(u), y: Math.floor(v) };
    },
    // Use the same footprint projection and collision rules on the local
    // prefab. Other crew, doors and live access stay server-authoritative.
    clearance(
      deck: Deck,
      localX: number,
      localY: number,
      width: number,
      height: number,
      quarterTurns = 0,
    ) {
      if (!binding || !origin || deck.elevation !== 0) return;
      frame ??= prefabWalkFrame(
        binding.doc,
        binding.catalog,
        binding.furnishings,
      );
      doors ??= prefabEvaModel(binding.doc, binding.catalog).entries.map(
        entryStandingRoom,
      );
      const floor = frame;
      return (x: number, y: number) => {
        // One result per immutable layout avoids polygon clipping on each
        // redraw. Include the actor because a step can invalidate the cell.
        const key = [
          deck.id,
          localX,
          localY,
          x,
          y,
          width,
          height,
          quarterTurns,
        ].join("|");
        if (key === lastKey) return lastValid;
        const footprint = projectCargoFootprintToShipLocal({
          x,
          y,
          width,
          height,
          quarterTurns,
          prefabOriginM: origin,
        });
        lastValid = validateCargoDeckPlacement({
          ...footprint,
          frame: floor,
          supportHeightM: deck.elevation + CARGO_STANDING_OFFSET_M,
          crewPositionsM: [[localX, localY]],
          protectedSegments: doors,
        }).ok;
        lastKey = key;
        return lastValid;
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
  deckClearHeightM?: number,
) {
  const x0 = Math.max(bounds.minX, Math.min(at.x, bounds.maxX - 1));
  const y0 = Math.max(bounds.minY, Math.min(at.y, bounds.maxY - 1));
  let best: { x: number; y: number } | undefined,
    distance = Infinity;
  for (let x = x0 - 5; x <= x0 + 5; x += CARGO_GRID_STEP_M) {
    for (let y = y0 - 5; y <= y0 + 5; y += CARGO_GRID_STEP_M) {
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
          deckClearHeightM,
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
