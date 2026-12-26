/**
 * What a ship can do, in the few numbers by which a player chooses one. The Ship Hall shows them for
 * the ships of the yard and for the player's own, so that two ships can be held against each other.
 */
import type { BlueprintSizeClassId } from "@sidereal/content/construction-grammar";
import {
  prefabStats,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
  volumeGeometry,
} from "@sidereal/content/ship-prefab";
import { buildRooms, createBuildSite, roomFits } from "./factory-build";
import type { StationPoint } from "@sidereal/content/station-plan";
import { driveCruiseSpeed } from "./flight-definition";
import { prefabWalkFrame } from "./prefab-construction";

/** What of a production line has room in the hold: all of it, one machine worked by hand, nothing. */
export type LineRoom = ReturnType<typeof roomFits>;
export interface ShipFacts {
  readonly size: BlueprintSizeClassId;
  readonly lengthM: number;
  readonly beamM: number;
  /** The hull from above in metres. */
  readonly outline: readonly (readonly [number, number])[];
  readonly beds: number;
  readonly cargoM2: number;
  /** Guns that are built in. */
  readonly guns: number;
  readonly accelerationMs2: number;
  readonly cruiseMs: number;
  readonly massKg: number;
  /** Not worked out for a ship of a player: trying every place takes a tenth of a second. */
  readonly line?: LineRoom;
}
/** The smallest machine and the way around it need more floor than this (m²). */
const LEAST_LINE_M2 = 25;

/** The best that fits into one of its cargo rooms while they are empty. */
export function lineRoom(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): LineRoom {
  const rooms = buildRooms(doc, catalog).filter(
    (r) => (r.x1 - r.x0) * (r.y1 - r.y0) > LEAST_LINE_M2 && r.doors.length,
  );
  if (!rooms.length) return "nothing";
  const frame = prefabWalkFrame(doc, catalog, {});
  let best: LineRoom = "nothing";
  for (const room of rooms) {
    const door = room.doors[0]!,
      builder: StationPoint = [
        (door.x0 + door.x1) / 2,
        (door.y0 + door.y1) / 2,
      ],
      fits = roomFits(
        createBuildSite({
          ...{ room, frame, builder, people: [builder], things: [] },
        }),
      );
    if (fits === "line") return fits;
    if (fits === "smelter") best = fits;
  }
  return best;
}

const known = new WeakMap<ShipPrefabDocumentV1, ShipFacts>();
/** Worked out once for each design. */
export function shipFacts(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): ShipFacts {
  const before = known.get(doc);
  if (before) return before;
  const stats = prefabStats(doc, catalog),
    hull = doc.volumes.find((v) => v.kind === "hull" && !v.deck),
    drives = doc.mounts.filter(
      (m) =>
        m.attach === "face" &&
        m.normal === "aft" &&
        catalog.get(m.component)?.thrustN,
    );
  const facts: ShipFacts = {
    ...{ size: doc.sizeClass, lengthM: stats.lengthM, beamM: stats.beamM },
    outline: hull ? (volumeGeometry(hull).outline?.outer ?? []) : [],
    // One is the pilot, who needs no bed for a short way.
    beds: stats.crew > 1 ? stats.crew : 0,
    cargoM2: stats.cargoCells,
    guns: stats.mountsByCategory.weapon ?? 0,
    accelerationMs2: stats.accelerationMs2,
    cruiseMs: Math.max(0, ...drives.map((m) => driveCruiseSpeed(m.component))),
    massKg: stats.massKg,
  };
  known.set(doc, facts);
  return facts;
}

const lines = new WeakMap<ShipPrefabDocumentV1, ShipFacts>();
/** With what fits of a production line, for the few designs that are for sale. */
export function shipFactsAndLine(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): ShipFacts {
  let facts = lines.get(doc);
  if (!facts)
    lines.set(
      doc,
      (facts = { ...shipFacts(doc, catalog), line: lineRoom(doc, catalog) }),
    );
  return facts;
}
