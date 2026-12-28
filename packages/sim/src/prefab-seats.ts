import {
  effectiveWayfarerObjects,
  transformFurnishingPoint,
  type FurnishingOverrides,
} from "@sidereal/content/wayfarer-furnishings";
import {
  isWayfarerGameplay,
  WAYFARER_GAMEPLAY_OBJECTS,
  WAYFARER_BED_OBJECTS,
} from "@sidereal/content/wayfarer-authored-gameplay";
import { cabinPiece } from "@sidereal/content/cabin-furniture";
import {
  deriveInterior,
  sharedShipPrefab,
  type ShipPrefabDocumentV1,
  type PrefabComponentCatalog,
} from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import {
  prefabShipObjects,
  prefabComponentDefinition,
} from "./prefab-deck-objects";
import { prefabCabinSeats } from "./cabin-seats";
import { prefabToShipMetres, prefabWalkFrame } from "./prefab-construction";
import {
  canOccupyDeck,
  sweepDeckCircle,
  type DeckCollisionFrame,
} from "./construction-collision";

export interface PrefabSeatDefinition {
  placementId: string;
  assetId: string;
  name: string;
  kind: "seat";
  x: number;
  y: number;
  approachX: number;
  approachY: number;
  seatX: number;
  seatY: number;
  obstacleId: string;
  facing: number;
  /** Lower mattress top relative to its authored floor. */
  supportHeight: number;
  /** A bed is lain on: the middle of the body, which way its feet point, and how
   * far from there the edge is that one gets in over. */
  lie?: { x: number; y: number; facing: number; edge: number };
  /** A sofa is sat on: from the place to its front edge and to its backrest. So is the edge of a
   * bed, bent forward where there is a bunk above. */
  sofa?: {
    front: number;
    back: number;
    under?: boolean;
    /** Where the feet go on a high stool. */
    rest?: { height: number; ahead: number };
  };
  /** Placements that need a cushion of this one: never taken together. */
  shares?: readonly string[];
}
/** Way of looking for a direction in ship metres: 0 is fore, counter-clockwise. */
const facingOf = (x: number, y: number) => Math.atan2(-x, y);
/** Every bed the fleet draws has its pillow at -X and is got into from +Y (model metres). Heights
 * of the mattress above the deck as they are drawn: a bed is made smaller to fit its place. The
 * body lies a little towards the feet, so that hair and helmets clear the headboard. */
const TOWARDS_FEET = 0.08;
const BEDS = {
  /** A bunk of its own mount. */
  mount: { height: 0.48, edge: 0.47 },
  /** A bunk dressed into quarters. */
  bunk: { height: 0.39, edge: 0.38 },
  medical: { height: 0.49, edge: 0.48 },
  wayfarerBunk: { height: 0.5, edge: 0.48 },
  wayfarerSingle: { height: 0.53, edge: 0.53 },
};
const normals = {
  fore: [1, 0],
  aft: [-1, 0],
  port: [0, 1],
  starboard: [0, -1],
} as const;
/** Actual lower bed edge: sit facing into the aisle. No authority or mutable state. */
export function prefabBedSeats(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  furnishings: FurnishingOverrides = {},
): PrefabSeatDefinition[] {
  if (isWayfarerGameplay(doc))
    return WAYFARER_BED_OBJECTS.filter((id) => !furnishings[id]?.deleted).map(
      (id) => {
        const o = WAYFARER_GAMEPLAY_OBJECTS.find((row) => row.object === id)!;
        const drawn =
          BEDS[id.includes("single") ? "wayfarerSingle" : "wayfarerBunk"];
        const cx = (o.min[0] + o.max[0]) / 2,
          cy = (o.min[1] + o.max[1]) / 2;
        const effective = effectiveWayfarerObjects(furnishings).find(
          (row) => row.object === id,
        )!;
        const seat = transformFurnishingPoint(
          o,
          [cx, o.max[1] - 0.1],
          furnishings[id],
        );
        const approach = transformFurnishingPoint(
          o,
          [cx, o.max[1] + 0.45],
          furnishings[id],
        );
        return {
          placementId: `prefab:socket:${id}`,
          assetId: "shipyard.equipment.crew-bunk",
          name: id.includes("single") ? "Crew bed" : "Crew bunk",
          kind: "seat" as const,
          x: -(effective.min[1] + effective.max[1]) / 2,
          y: (effective.min[0] + effective.max[0]) / 2,
          seatX: -seat[1],
          seatY: seat[0],
          approachX: -approach[1],
          approachY: approach[0],
          obstacleId: `prefab-socket:${id}`,
          facing: Math.PI / 2 + (furnishings[id]?.yaw ?? 0),
          supportHeight: drawn.height,
          lie: (() => {
            const yaw = furnishings[id]?.yaw ?? 0,
              [mx, my] = transformFurnishingPoint(
                o,
                [cx + TOWARDS_FEET, cy],
                furnishings[id],
              );
            // Plan +X is fore, so the feet point fore.
            return {
              x: -my,
              y: mx,
              facing: facingOf(-Math.sin(yaw), Math.cos(yaw)),
              edge: drawn.edge,
            };
          })(),
        };
      },
    );
  const sockets = deriveInterior(doc, 0, catalog).sockets;
  const toShip = prefabToShipMetres(doc);
  return prefabShipObjects(doc, catalog).flatMap((o) => {
    const def = o.componentId
      ? prefabComponentDefinition(o.componentId, catalog.revision)
      : undefined;
    const bed =
      o.designId === "shipyard.equipment.crew-bunk" ||
      o.designId === "shipyard.equipment.medical-bed" ||
      def?.kind === "crew-bunk";
    if (!bed) return [];
    const drawn =
      BEDS[
        o.designId?.endsWith("medical-bed")
          ? "medical"
          : o.designId
            ? "bunk"
            : "mount"
      ];
    const cx = (o.min[0] + o.max[0]) / 2,
      cy = (o.min[1] + o.max[1]) / 2;
    const socket = sockets.find(
      (s) =>
        s.designId === o.designId &&
        Math.hypot(s.at[0] + s.size[0] / 2 - cx, s.at[1] + s.size[1] / 2 - cy) <
          1e-6,
    );
    const mount = doc.mounts.find((m) => `mount:${m.id}` === o.id);
    // Mounted interior bunk access side is component +Y (plan +X), rotated with its mount.
    const n = normals[socket?.facing ?? mount?.normal ?? "fore"];
    const half =
      (Math.abs(n[0]) * (o.max[0] - o.min[0])) / 2 +
      (Math.abs(n[1]) * (o.max[1] - o.min[1])) / 2;
    const [x, y] = toShip([cx, cy]);
    const [seatX, seatY] = toShip([
      cx + n[0] * (half + 0.1875),
      cy + n[1] * (half + 0.1875),
    ]);
    const [approachX, approachY] = toShip([
      cx + n[0] * (half + 0.45),
      cy + n[1] * (half + 0.45),
    ]);
    return [
      {
        placementId: `prefab:${o.id}`,
        assetId: o.designId ?? o.componentId!,
        name:
          def?.name ??
          (o.designId?.endsWith("medical-bed") ? "Medical bed" : "Crew bunk"),
        kind: "seat" as const,
        x,
        y,
        seatX,
        seatY,
        approachX,
        approachY,
        obstacleId: `prefab-${o.id}`,
        facing: Math.atan2(n[1], n[0]),
        supportHeight: drawn.height,
        lie: (() => {
          // Model +Y is the way out, so the pillow is a quarter turn to its left.
          const head = [-n[1], n[0]] as const;
          const [mx, my] = toShip([
            cx - head[0] * TOWARDS_FEET,
            cy - head[1] * TOWARDS_FEET,
          ]);
          return {
            x: mx,
            y: my,
            facing: facingOf(head[1], -head[0]),
            edge: drawn.edge,
          };
        })(),
      },
    ];
  });
}
/** Along the bed from its middle, and from its edge to the hips. */
const EDGE_PLACES = [
    ["edge-1", -0.42],
    ["edge-2", 0.42],
  ] as const,
  EDGE_FRONT = 0.17,
  STAND_APART = 0.31;
/** Two places to sit on the free edge of every bed; whoever lies there takes both. The bed keeps
 * the id it had, for lying. */
export function prefabBedEdgeSeats(
  beds: readonly PrefabSeatDefinition[],
  frame?: DeckCollisionFrame,
): PrefabSeatDefinition[] {
  return beds.flatMap((bed) => {
    const { lie } = bed;
    if (!lie) return [];
    const along = [-Math.sin(lie.facing), Math.cos(lie.facing)] as const,
      // Out of the bed: across its length, to where one comes from.
      left = [-along[1], along[0]] as const,
      side =
        left[0] * (bed.approachX - bed.x) + left[1] * (bed.approachY - bed.y) <
        0
          ? -1
          : 1,
      pair = (stand = 0, sit = 0, inset = 0, closer = 0) =>
        EDGE_PLACES.map(([place, offset]) => {
          const by = offset + sit,
            out = lie.edge - EDGE_FRONT - inset,
            step = Math.sign(offset) * STAND_APART + stand;
          const x = bed.x + left[0] * side * out + along[0] * by,
            y = bed.y + left[1] * side * out + along[1] * by;
          return {
            ...bed,
            placementId: `${bed.placementId}:${place}`,
            x,
            y,
            seatX: x,
            seatY: y,
            // Side by side, so that both can get up, and near the middle, away from what
            // stands at either end.
            approachX:
              bed.approachX + along[0] * step - left[0] * side * closer,
            approachY:
              bed.approachY + along[1] * step - left[1] * side * closer,
            facing: facingOf(left[0] * side, left[1] * side),
            lie: undefined,
            sofa: {
              front: EDGE_FRONT,
              back: 1,
              under: !/medical|single/i.test(bed.name + bed.placementId),
            },
            shares: [bed.placementId],
          };
        });
    const standard = pair();
    if (!frame || !bed.placementId.startsWith("prefab:mount:")) return standard;
    const blocked = standard.findIndex(
      (seat) => !qualifyPrefabBed(frame, seat),
    );
    if (blocked < 0) return standard;
    // Keep two distinct ways out. Where a locker takes one end of the aisle,
    // move both standing places towards the clear end. Only in a tight corner
    // do the sitters also have to slide along the mattress or sit further back.
    const away = blocked === 0 ? 1 : -1;
    for (const [stand, sit, inset, closer] of [
      [STAND_APART, 0, 0, 0],
      [0.45, 0.25, 0, 0.1],
      [0.35, 0.28, 0.1, 0.14],
    ] as const) {
      const shifted = pair(stand * away, sit * away, inset, closer);
      if (shifted.every((seat) => qualifyPrefabBed(frame, seat)))
        return shifted;
    }
    return standard;
  });
}
const SOFA = "shipyard.equipment.lounge-sofa";
/** Places on the two sofa models, in metres of the model: it looks to +Y. */
const SOFA_PLACES = {
  /** Straight, three cushions, 2.5 x 0.875 m. */
  straight: [-0.75, 0, 0.75].map((x) => ({
    x,
    y: 0.1,
    front: 0.34,
    back: 0.25,
  })),
  /** With a corner: two places on the long side and one on the end. A table
   * stands before the long side, so all are reached past the end. */
  corner: [
    { x: 0.68, y: 0.42, front: 0.38, back: 1 },
    { x: -0.05, y: -0.24, front: 0.36, back: 0.3 },
    { x: -0.62, y: -0.24, front: 0.36, back: 0.3 },
  ],
};
/** Across the sofa, where one comes to a corner sofa from. */
const CORNER_WAY_IN = 0.8,
  SOFA_HEIGHT_M = 0.32,
  SOFA_NAME = "Lounge sofa";
/** Every place on the sofas of a ship. The first keeps the id of the sofa itself. */
export function prefabSofaSeats(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  furnishings: FurnishingOverrides = {},
): PrefabSeatDefinition[] {
  const id = (base: string, i: number) => (i ? `${base}:${i + 1}` : base);
  if (isWayfarerGameplay(doc)) {
    const object = "Lounge_sofa_l",
      o = WAYFARER_GAMEPLAY_OBJECTS.find((row) => row.object === object),
      state = furnishings[object];
    if (!o || state?.deleted) return [];
    const cx = (o.min[0] + o.max[0]) / 2,
      cy = (o.min[1] + o.max[1]) / 2,
      at = (x: number, y: number) => {
        const [px, py] = transformFurnishingPoint(o, [cx + x, cy + y], state);
        return [-py, px] as const;
      };
    return SOFA_PLACES.corner.map((place, i) => {
      const [seatX, seatY] = at(place.x, place.y),
        [approachX, approachY] = at(CORNER_WAY_IN, o.max[1] - cy + 0.4);
      return {
        placementId: id(`prefab:socket:${object}`, i),
        assetId: SOFA,
        name: SOFA_NAME,
        kind: "seat" as const,
        x: seatX,
        y: seatY,
        seatX,
        seatY,
        approachX,
        approachY,
        obstacleId: `prefab-socket:${object}`,
        facing: Math.PI / 2 + (state?.yaw ?? 0),
        supportHeight: SOFA_HEIGHT_M,
        sofa: place,
      };
    });
  }
  const sockets = deriveInterior(doc, 0, catalog).sockets,
    toShip = prefabToShipMetres(doc);
  return prefabShipObjects(doc, catalog).flatMap((o) => {
    if (o.designId !== SOFA) return [];
    const cx = (o.min[0] + o.max[0]) / 2,
      cy = (o.min[1] + o.max[1]) / 2;
    const n =
      normals[
        sockets.find(
          (s) =>
            s.designId === o.designId &&
            Math.hypot(
              s.at[0] + s.size[0] / 2 - cx,
              s.at[1] + s.size[1] / 2 - cy,
            ) < 1e-6,
        )?.facing ?? "fore"
      ];
    // Model +Y is `n`, model +X a quarter turn to its right.
    const at = (x: number, y: number) =>
      toShip([cx + n[1] * x + n[0] * y, cy - n[0] * x + n[1] * y]);
    const depth = n[0] ? o.max[0] - o.min[0] : o.max[1] - o.min[1];
    const corner = depth > 1;
    return SOFA_PLACES[corner ? "corner" : "straight"].map((place, i) => {
      const [seatX, seatY] = at(place.x, place.y),
        [approachX, approachY] = at(
          corner ? CORNER_WAY_IN : place.x,
          depth / 2 + 0.4,
        );
      return {
        placementId: id(`prefab:${o.id}`, i),
        assetId: SOFA,
        name: SOFA_NAME,
        kind: "seat" as const,
        x: seatX,
        y: seatY,
        seatX,
        seatY,
        approachX,
        approachY,
        obstacleId: `prefab-${o.id}`,
        facing: Math.atan2(n[1], n[0]),
        supportHeight: SOFA_HEIGHT_M,
        sofa: place,
      };
    });
  });
}
export function prefabSeatsOfDocument(
  json: string,
  furnishings: FurnishingOverrides = {},
): PrefabSeatDefinition[] {
  const binding = (
    JSON.parse(json) as { prefab?: { document?: unknown; catalog?: string } }
  ).prefab;
  if (!binding?.catalog) return [];
  // The same plan object for all ships that carry it: what its rooms are is remembered by it.
  const doc = sharedShipPrefab(binding.document, binding.catalog),
    catalog = prefabComponentCatalogFor(binding.catalog);
  return prefabSeats(doc, catalog, furnishings);
}
/** Every place to sit or lie on in a ship. */
export function prefabSeats(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  furnishings: FurnishingOverrides = {},
  /** Existing deck-zero collision for this exact plan, catalogue and furnishings. */
  frame?: DeckCollisionFrame,
): PrefabSeatDefinition[] {
  const beds = prefabBedSeats(doc, catalog, furnishings);
  return [
    ...beds.map((bed) => ({
      ...bed,
      shares: EDGE_PLACES.map(([place]) => `${bed.placementId}:${place}`),
    })),
    ...prefabBedEdgeSeats(
      beds,
      beds.some((b) => b.placementId.startsWith("prefab:mount:"))
        ? (frame ?? prefabWalkFrame(doc, catalog, furnishings))
        : undefined,
    ),
    ...prefabSofaSeats(doc, catalog, furnishings),
    ...prefabCabinSeats(doc, catalog, prefabBedEdgeSeats),
  ];
}
/** The edge of a bed is a place of its own beside it, `<bed>:edge-1`. */
export const bedOf = (placementId: string) =>
  placementId.replace(/:edge-\d+$/, "");
/** The pose of a place in a ship: beds are lain in, their edges and all else sat on. */
export const shipSeatPose = (row: { placementId: string; assetId: string }) =>
  (/bunk|bed/i.test(row.assetId) || cabinPiece(row.assetId)?.lie) &&
  bedOf(row.placementId) === row.placementId
    ? "lie"
    : "sit";
/** Only the exact own bed/sofa collider parts are exempt for seat transitions. Other geometry stays solid. */
export function prefabBedTransitionFrame(
  frame: DeckCollisionFrame,
  obstacleId: string,
): DeckCollisionFrame {
  const matches = (id: string) =>
    id === obstacleId || id.startsWith(`${obstacleId}:`);
  const own = frame.obstacles.filter((o) => matches(o.id));
  if (own.length === 0) throw Error("Exact current bed collider required");
  const segments = new Set(
    own.flatMap((o) =>
      o.vertices.map((_, i) => `obstacle:${JSON.stringify([o.id, i])}`),
    ),
  );
  return {
    ...frame,
    obstacles: frame.obstacles.filter((o) => !matches(o.id)),
    segments: frame.segments.filter((s) => !segments.has(s.id)),
  };
}
const qualifiedBeds = new WeakMap<
  DeckCollisionFrame,
  WeakMap<PrefabSeatDefinition, boolean>
>();
/** Whether one gets from the floor into this place. The answer belongs to the frame and the place, and
 * whoever walks aboard asks it for every seat at every step, so it is worked out once (#616). */
export function qualifyPrefabBed(
  frame: DeckCollisionFrame,
  bed: PrefabSeatDefinition,
): boolean {
  let beds = qualifiedBeds.get(frame);
  if (!beds) qualifiedBeds.set(frame, (beds = new WeakMap()));
  let free = beds.get(bed);
  if (free === undefined) beds.set(bed, (free = getsIntoBed(frame, bed)));
  return free;
}
function getsIntoBed(
  frame: DeckCollisionFrame,
  bed: PrefabSeatDefinition,
): boolean {
  const loc = (x: number, y: number) => ({
    shipId: frame.shipId,
    deckId: frame.deckId,
    position: [x, y] as [number, number],
  });
  if (!canOccupyDeck(frame, loc(bed.approachX, bed.approachY), 0.3))
    return false;
  try {
    const transition = prefabBedTransitionFrame(frame, bed.obstacleId);
    if (!canOccupyDeck(transition, loc(bed.seatX, bed.seatY), 0.3))
      return false;
    const swept = sweepDeckCircle(
      transition,
      loc(bed.approachX, bed.approachY),
      [bed.seatX - bed.approachX, bed.seatY - bed.approachY],
      0.3,
    );
    return (
      Math.hypot(swept.position[0] - bed.seatX, swept.position[1] - bed.seatY) <
      1e-5
    );
  } catch {
    return false;
  }
}

/** The longest way round something to a seat that still counts as beside it. */
const WAY_ROUND_M = 3.5;
/** Whether one gets to a seat with a few steps: straight, or with one or two turns, round the seat
 * itself or what stands before it. Never through a wall or a shut door. */
export function walksToSeat(
  frame: DeckCollisionFrame,
  from: readonly [number, number],
  to: readonly [number, number],
  obstacleId?: string,
): boolean {
  type Spot = readonly [number, number];
  const loc = ([x, y]: Spot) => ({
      shipId: frame.shipId,
      deckId: frame.deckId,
      position: [x, y] as [number, number],
    }),
    free = (at: Spot) => canOccupyDeck(frame, loc(at), 0.3),
    far = (a: Spot, b: Spot) => Math.hypot(a[0] - b[0], a[1] - b[1]),
    straight = (a: Spot, b: Spot) =>
      far(
        sweepDeckCircle(frame, loc(a), [b[0] - a[0], b[1] - a[1]], 0.3)
          .position,
        b,
      ) < 1e-5,
    own = obstacleId
      ? frame.obstacles
          .filter(
            ({ id }) => id === obstacleId || id.startsWith(`${obstacleId}:`),
          )
          .flatMap(({ vertices }) => vertices)
      : [],
    beside = (axis: 0 | 1) => {
      const all = own.map((at) => at[axis]);
      return own.length
        ? [Math.min(...all) - 0.32, Math.max(...all) + 0.32]
        : [];
    },
    corners = beside(0).flatMap((x) => beside(1).map((y): Spot => [x, y]));
  const walks = (at: Spot, left: number, turns: number): boolean =>
    straight(at, to) ||
    (turns > 0 &&
      ([[at[0], to[1]], [to[0], at[1]], ...corners] as Spot[]).some((turn) => {
        const step = far(at, turn);
        return (
          step > 1e-3 &&
          step + far(turn, to) <= left &&
          free(turn) &&
          straight(at, turn) &&
          walks(turn, left - step, turns - 1)
        );
      }));
  return free(from) && walks(from, WAY_ROUND_M, 2);
}
