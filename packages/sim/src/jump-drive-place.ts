/**
 * Where the jump drive of a large ship and its quantum fuel tank stand (#248). A plan that has a drive says
 * so itself. For a drive fitted afterwards, the same rule finds the same free place for everybody: whole
 * tiles in one room, clear of machines, doors and marked cargo, with a tile to stand on before the console.
 * Plan metres: +X fore, +Y port.
 */
import {
  deckApproachZones,
  deriveInterior,
  planRectsOverlap,
  placeMount,
  volumeGeometry,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabDeckBlockers } from "./prefab-deck-objects";

type Rect = [number, number, number, number];
/** The way its front looks: port, aft, starboard or fore. */
export type JumpPartFacing = "port" | "aft" | "starboard" | "fore";
export interface JumpPartPlace {
  readonly at: readonly [number, number];
  readonly facing: JumpPartFacing;
}
export interface JumpDrivePlace {
  readonly size: "lg" | "xl";
  readonly drive: JumpPartPlace;
  readonly tank?: JumpPartPlace;
}

const CELLS = { lg: [3, 4], xl: [4, 5] } as const;
/** The parts end this far inside their tiles. */
const GAP_M = 0.125;
const TANK = { medium: [2, 1], large: [2, 2] } as const;
const FACINGS = ["fore", "port", "aft", "starboard"] as const;
/** Best rooms first. Bedrooms, the bridge and the like never get a drive. */
const ROOMS = ["engineering", "cargo", "workshop", "armory"];

export function jumpDrivePlace(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  tank: keyof typeof TANK = "large",
): JumpDrivePlace | undefined {
  if (doc.sizeClass !== "L" && doc.sizeClass !== "XL") return;
  const size = doc.sizeClass === "XL" ? "xl" : "lg";
  const interior = deriveInterior(doc, 0, catalog);
  const roomOf = new Map(
    interior.floors
      .filter((f) => !f.partial)
      .map((f) => [`${f.cell[0]},${f.cell[1]}`, f.room]),
  );
  const zones = deckApproachZones(
    interior.doors,
    interior.station?.at ?? null,
    (x, y) => roomOf.has(`${Math.floor(x)},${Math.floor(y)}`),
  ).map(({ rect }) => rect);
  const machines = prefabDeckBlockers(doc, catalog).map(({ rect }) => rect),
    taken = [...machines, ...zones];
  const pads = doc.rooms.flatMap(({ cargoGrid }) =>
    cargoGrid ? [cargoGrid] : [],
  );
  const free = (rect: Rect, room: string, solid: readonly Rect[]) => {
    for (let x = rect[0]; x < rect[2]; x++)
      for (let y = rect[1]; y < rect[3]; y++)
        if (roomOf.get(`${x},${y}`) !== room) return false;
    return !solid.some((r) => planRectsOverlap(rect, r, GAP_M));
  };
  const rooms = doc.rooms
    .filter((r) => r.deck === 0 && ROOMS.includes(r.type))
    .sort((a, b) => ROOMS.indexOf(a.type) - ROOMS.indexOf(b.type));
  const places = (
    [w, d]: readonly [number, number],
    walk: number,
    solid: readonly Rect[],
  ) => {
    const found: (JumpPartPlace & { rect: Rect })[] = [];
    for (const room of rooms)
      for (const { cell, room: id } of interior.floors) {
        if (id !== room.id) continue;
        for (const facing of FACINGS) {
          const along = facing === "fore" || facing === "aft",
            [x, y] = cell,
            rect: Rect = [x, y, x + (along ? d : w), y + (along ? w : d)],
            front: Rect = [
              facing === "aft" ? x - walk : x,
              facing === "starboard" ? y - walk : y,
              rect[2] + (facing === "fore" ? walk : 0),
              rect[3] + (facing === "port" ? walk : 0),
            ];
          if (free(rect, id, solid) && free(front, id, machines))
            found.push({
              at: [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2],
              facing,
              rect,
            });
        }
      }
    return found;
  };
  /** The tank stands as near to the drive as it can, so that its pipe is short. */
  const nearest = (drive: { at: readonly [number, number]; rect: Rect }) => {
    let best: JumpPartPlace | undefined,
      bestM = Infinity;
    for (const spot of tanks) {
      const m = Math.hypot(spot.at[0] - drive.at[0], spot.at[1] - drive.at[1]);
      if (m < bestM - 1e-6 && !planRectsOverlap(spot.rect, drive.rect)) {
        bestM = m;
        best = spot;
      }
    }
    return { best, m: bestM };
  };
  const tanks = places(TANK[tank], 0, [...taken, ...pads]);
  const own = doc.mounts.find((m) => m.component.startsWith("warp-drive."));
  let drive: (JumpPartPlace & { rect: Rect }) | undefined;
  if (own) {
    const place = placeMount(
      own,
      catalog.get(own.component),
      doc.volumes.map(volumeGeometry),
      doc,
    );
    drive = {
      at: place.anchor,
      facing: FACINGS[place.quarterTurns],
      rect: place.rect,
    };
  }
  if (!drive) {
    let choice = places(CELLS[size], 1, [...taken, ...pads]);
    if (!choice.length) choice = places(CELLS[size], 1, taken);
    let bestM = Infinity;
    for (const place of choice) {
      const { m } = nearest(place);
      if (!drive || m < bestM - 1e-6) {
        drive = place;
        bestM = m;
      }
    }
  }
  if (!drive) return;
  const { best } = nearest(drive);
  return {
    size,
    drive: { at: drive.at, facing: drive.facing },
    ...(best && { tank: { at: best.at, facing: best.facing } }),
  };
}
