import type { FurnishingOverrides } from "@sidereal/content/wayfarer-furnishings";
import type {
  ShipPrefabDocumentV1,
  PrefabComponentCatalog,
} from "@sidereal/content/ship-prefab";
import { G, TEXEL } from "@sidereal/content/construction-grammar";
import { PILOT_CHAIR, prefabOrigin } from "@sidereal/content/ship-prefab";
import {
  CREW_STUDY_SCALE,
  CREW_STUDY_SEATED_PELVIS_UNDERSIDE_M,
  CREW_STUDY_SEATED_PELVIS_REAR_M,
  CREW_STUDY_PILOT_CHAIR,
} from "@sidereal/content/crew-study";
import type { DeckCollisionFrame } from "@sidereal/sim/construction-collision";
import { prefabSeats } from "@sidereal/sim/prefab-seats";
import { stationBedSide, stationSeatAt } from "@sidereal/sim/station-seats";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { SEATING_STANDARD, seatHasPackRoom } from "@sidereal/content/seating";
import type { VoxelCrewUse } from "./crew-use";

/** How a sitting or lying body is drawn. Presentation only. */
export interface SeatContact {
  lift: number;
  lean: number;
  footSupport: number;
  forward?: number;
  footForward?: number;
  /** The common seated or lying pose; the numbers above are for the helm's chair. */
  use?: VoxelCrewUse;
  /** Where the body is drawn, when that is not its own place: in a ship's bed. */
  at?: { x: number; y: number };
}
export type SeatPresentation = SeatContact & { facing: number };
/** A cushion higher than the pose allows gives way under the sitter. */
const CUSHION_GIVES_M = 0.05,
  SOFT_SEAT_M = 0.42;
/** `contact` for a body that sits in the common pose. */
const using = (
  use: VoxelCrewUse,
  facing: number,
  at?: { x: number; y: number },
): SeatPresentation => ({
  facing,
  lift: 0,
  lean: 0,
  footSupport: 0,
  use,
  ...(at && { at }),
});
/** The seat of a station under a person who sits at this place. */
export function stationSeatPresentation(
  station: CompiledStation | undefined,
  deck: number,
  x: number,
  y: number,
): SeatPresentation | undefined {
  const seat = station && stationSeatAt(station, deck, x, y);
  if (!seat) return undefined;
  const { spec, heightM: height, facing } = seat;
  if (spec.pose === "lie")
    return using(
      {
        kind: "bed",
        height,
        edge: spec.edge ?? 0.4,
        side: spec.entry === "foot" ? 0 : stationBedSide(station, seat),
      },
      facing,
    );
  return using(
    {
      kind: "bench",
      height,
      behind: -(spec.front ?? 0),
      backrest: !seatHasPackRoom(spec),
      rest: spec.rest,
      under: spec.under,
    },
    facing,
  );
}
import { dressShip } from "@sidereal/sim/ship-dresser";

const FACING_TURNS = { fore: 0, port: 1, aft: 2, starboard: 3 } as const;

type CachedChair = {
  x: number;
  y: number;
  presentation: {
    facing: number;
    lift: number;
    lean: number;
    footSupport: number;
    forward?: number;
    footForward?: number;
  };
};

type CachedSeatEntry = {
  catalog: PrefabComponentCatalog;
  furnishings: FurnishingOverrides | undefined;
  seats: ReturnType<typeof prefabSeats>;
  chairs: CachedChair[];
};

const seatLayoutCache = new WeakMap<ShipPrefabDocumentV1, CachedSeatEntry[]>();

type SeatLayout = {
  doc: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
  furnishings?: FurnishingOverrides;
  frame?: DeckCollisionFrame;
};
function seatLayoutFor(ship: SeatLayout): CachedSeatEntry {
  let entries = seatLayoutCache.get(ship.doc);
  if (entries) {
    const hit = entries.find(
      (entry) =>
        entry.catalog === ship.catalog &&
        entry.furnishings === ship.furnishings,
    );
    if (hit) return hit;
  } else {
    entries = [];
    seatLayoutCache.set(ship.doc, entries);
  }
  const chairs: CachedChair[] = [];
  if (!ship.doc.authoredGameplay) {
    // Reuse dressShip output if another furnishing variant of the same (doc, catalog) is cached.
    const sameCatalog = entries.find((entry) => entry.catalog === ship.catalog);
    if (sameCatalog) {
      chairs.push(...sameCatalog.chairs);
    } else {
      const underside = CREW_STUDY_SEATED_PELVIS_UNDERSIDE_M * CREW_STUDY_SCALE;
      const [ox, oy] = prefabOrigin(ship.doc);
      const dressed = dressShip(ship.doc, { catalog: ship.catalog });
      // The chair that stands in front of the console, or else the one drawn in its place.
      const placed = dressed.objects.filter(
        (o) => o.fixture && o.designId === PILOT_CHAIR,
      );
      const drawn = placed.length
        ? placed.map((o) => ({
            rect: [
              o.at[0],
              o.at[1],
              o.at[0] + o.size[0],
              o.at[1] + o.size[1],
            ] as const,
            anchor: [o.at[0] + o.size[0] / 2, o.at[1] + o.size[1] / 2] as const,
            anchorZ: G.deck.floorTopTexels,
            z: [0, o.heightTexels] as const,
            quarterTurns: FACING_TURNS[o.facing],
          }))
        : dressed.components
            .filter(
              (c) =>
                c.component === "console.navigation.sm" &&
                c.placement.mount.attach === "interior",
            )
            .map((c) => c.placement);
      for (const p of drawn) {
        const width = p.rect[2] - p.rect[0],
          depth = p.rect[3] - p.rect[1];
        // Same source-preserving envelope fit as fittedObjectMatrix in the actual authored renderer.
        const scale = Math.min(
          1,
          (p.quarterTurns % 2 ? width : depth) / CREW_STUDY_PILOT_CHAIR.width,
          (p.quarterTurns % 2 ? depth : width) / CREW_STUDY_PILOT_CHAIR.depth,
          ((p.z[1] - p.z[0]) * TEXEL) / CREW_STUDY_PILOT_CHAIR.height,
        );
        const supportHeight =
          p.anchorZ * TEXEL +
          CREW_STUDY_PILOT_CHAIR.cushionTop * scale -
          G.deck.floorTopTexels * TEXEL;
        chairs.push({
          x: -(p.anchor[1] - oy),
          y: p.anchor[0] - ox,
          presentation: {
            facing: (p.quarterTurns * Math.PI) / 2,
            lift: supportHeight - underside,
            lean: 0,
            footSupport: CREW_STUDY_PILOT_CHAIR.footBaseTop * scale,
            footForward: CREW_STUDY_PILOT_CHAIR.footBaseForward * scale,
            forward: Math.max(
              0,
              CREW_STUDY_SEATED_PELVIS_REAR_M * CREW_STUDY_SCALE -
                CREW_STUDY_PILOT_CHAIR.cushionRear * scale,
            ),
          },
        });
      }
    }
  }
  const created: CachedSeatEntry = {
    catalog: ship.catalog,
    furnishings: ship.furnishings,
    seats: prefabSeats(ship.doc, ship.catalog, ship.furnishings, ship.frame),
    chairs,
  };
  if (entries.length >= 8) entries.shift();
  entries.push(created);
  return created;
}

/** Render-facing only. Seat metadata comes from the viewer's current admitted prefab document;
 * actor position and seated status still come from private server views. */
export function prefabSeatPresentation(
  ship: SeatLayout | undefined,
  x: number,
  y: number,
): SeatPresentation | undefined {
  if (!ship) return undefined;
  const cached = seatLayoutFor(ship);
  const seat = cached.seats.find(
    (place) => Math.hypot(place.seatX - x, place.seatY - y) < 1e-4,
  );
  if (seat?.lie) {
    const { lie } = seat;
    // Left of the way the feet point, or right of it.
    const left =
      -Math.cos(lie.facing) * (x - lie.x) - Math.sin(lie.facing) * (y - lie.y);
    return using(
      {
        kind: "bed",
        height: seat.supportHeight,
        edge: lie.edge,
        side: left < 0 ? -1 : 1,
      },
      lie.facing,
      lie,
    );
  }
  if (seat?.sofa)
    return using(
      {
        kind: "bench",
        height:
          seat.sofa.rest ||
          seat.supportHeight <= SEATING_STANDARD.sit.heightRange[1]
            ? seat.supportHeight
            : Math.min(seat.supportHeight - CUSHION_GIVES_M, SOFT_SEAT_M),
        rest: seat.sofa.rest,
        behind: -seat.sofa.front,
        backrest: !seatHasPackRoom(seat.sofa),
        under: seat.sofa.under,
      },
      seat.facing,
    );
  // Legacy authored Wayfarer has its own integrated command station, not this native chair.
  if (ship.doc.authoredGameplay) return undefined;
  const chair = cached.chairs.find((c) => Math.hypot(c.x - x, c.y - y) < 1e-4);
  return chair ? { ...chair.presentation } : undefined;
}
