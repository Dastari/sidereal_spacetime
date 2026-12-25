import type { CargoInventoryReader } from "./scoped-inventory";
import type { CargoCarrierReadContext } from "./construction-cargo-carriers";
import { isMachineBox } from "@sidereal/sim/machine-box";
import { cargoCarrierAccessPoint } from "@sidereal/sim/cargo-carrier-access";
import {
  requireSecuredCargoAssembly,
  type SecuredCargoAssembly,
} from "@sidereal/sim/cargo-carrier-assembly";
import {
  CARGO_STANDING_OFFSET_M,
  cargoContainerSpec,
  cargoFootprintForRotation,
  hasClearCargoApproachToFootprint,
  hasClearDeckSightline,
  pointToPolygonDistance,
  projectCargoFootprintToShipLocal,
  verticallyDisjointCargoObstacleIds,
} from "@sidereal/sim/cargo-containers";
import { SCOPED_INVENTORY_LIMITS } from "@sidereal/sim/scoped-inventory";
import { isRackContainer } from "@sidereal/sim/station-racks";
import {
  canOccupyDeck,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import { instancePrefabOrigin } from "./construction-doors";

/** A long island is reached all around; where from is checked in full later. */
const RACK_SPAN_M = 4;

function nearestClearCargoApproach(
  frame: DeckCollisionFrame,
  projected: {
    readonly centreM: readonly [number, number];
    readonly polygonM: readonly (readonly [number, number])[];
    readonly approachesM: readonly (readonly [number, number])[];
  },
  actorPos: readonly [number, number],
  supportHeightM: number,
  disjointIds: () => readonly string[],
): readonly [number, number, number] | undefined {
  if (
    pointToPolygonDistance(actorPos, projected.polygonM) >
    SCOPED_INVENTORY_LIMITS.reachM + 1e-6
  ) {
    return undefined;
  }
  // Nearest first, and the first clear one is the answer: the checks against walls and other crates
  // cost far more than the distance.
  const near = projected.approachesM
    .map(([x, y]) => ({
      x,
      y,
      dist: Math.hypot(actorPos[0] - x, actorPos[1] - y),
    }))
    .filter((a) => a.dist <= SCOPED_INVENTORY_LIMITS.reachM + 1e-6)
    .sort((a, b) => a.dist - b.dist);
  if (!near.length) return undefined;
  const disjointObstacleIds = disjointIds();
  const clear = near.find(
    ({ x, y }) =>
      canOccupyDeck(
        frame,
        { shipId: frame.shipId, deckId: frame.deckId, position: [x, y] },
        0.3,
      ) &&
      hasClearCargoApproachToFootprint(
        frame,
        [x, y],
        projected.centreM,
        disjointObstacleIds,
      ) &&
      hasClearDeckSightline(frame, [actorPos[0], actorPos[1]], [x, y]),
  );
  return clear && [clear.x, clear.y, supportHeightM];
}

/** One read of a ship's plan for all its crates; the row carries the whole plan text. */
function prefabOrigins(
  ctx: CargoCarrierReadContext,
  preloaded?: { id: string; documentJson?: string } | null,
) {
  const origins = new Map<string, readonly [number, number] | undefined>();
  if (preloaded) {
    origins.set(
      preloaded.id,
      instancePrefabOrigin(
        preloaded as Parameters<typeof instancePrefabOrigin>[0],
      ),
    );
  }
  return (shipId: string) => {
    if (!origins.has(shipId)) {
      const instance = ctx.db.constructionInstance?.id.find(shipId);
      origins.set(
        shipId,
        instance ? instancePrefabOrigin(instance) : undefined,
      );
    }
    return origins.get(shipId);
  };
}
const FOOTPRINT_CACHE = new Map<
  string,
  {
    spec: NonNullable<ReturnType<typeof cargoContainerSpec>>;
    projected: ReturnType<typeof projectCargoFootprintToShipLocal>;
  }
>();

function cargoFootprint(
  row: {
    shipId: string;
    sizeClass: string;
    x: number;
    y: number;
    quarterTurns: number;
  },
  originOf: ReturnType<typeof prefabOrigins>,
) {
  const origin = originOf(row.shipId);
  const key = `${row.sizeClass}|${row.x}|${row.y}|${row.quarterTurns}|${origin?.[0] ?? ""}|${origin?.[1] ?? ""}`;
  const cached = FOOTPRINT_CACHE.get(key);
  if (cached) return cached;
  const spec = cargoContainerSpec(row.sizeClass),
    size = spec && cargoFootprintForRotation(spec, row.quarterTurns);
  if (!spec || !size) return;
  const projected = projectCargoFootprintToShipLocal({
    x: row.x,
    y: row.y,
    width: size.width,
    height: size.height,
    quarterTurns: row.quarterTurns,
    prefabOriginM: origin,
  });
  const entry = { spec, projected };
  if (FOOTPRINT_CACHE.size >= 512) FOOTPRINT_CACHE.clear();
  FOOTPRINT_CACHE.set(key, entry);
  return entry;
}

/**
 * Tells which roots are certainly out of reach, by distance alone, before a view reads anything
 * else about them. It only ever skips what the full check refuses: an approach counts only while
 * the footprint is within reach, and without one the access point is the middle of the crate.
 */
export function cargoOutOfReach(
  ctx: CargoCarrierReadContext,
  actor: { localX: number; localY: number },
  preloadedInstance?: { id: string; documentJson?: string } | null,
) {
  const originOf = prefabOrigins(ctx, preloadedInstance),
    from: [number, number] = [actor.localX, actor.localY],
    reachM = SCOPED_INVENTORY_LIMITS.reachM + 1e-6;
  return (root: {
    containerId: string;
    instanceId: string;
    deckId: string;
    accessX: number;
    accessY: number;
  }): boolean => {
    // Any side of a machine will do, so its middle says little.
    if (isMachineBox(root.containerId)) return false;
    // A crate on a carrier has its own access rules.
    if (ctx.db.constructionCargoAssembly.containerId.find(root.containerId))
      return false;
    const row = ctx.db.shipCargoContainer?.id?.find(root.containerId);
    if (!row)
      return (
        Math.hypot(root.accessX - from[0], root.accessY - from[1]) >
        (isRackContainer(root.containerId) ? reachM + RACK_SPAN_M : reachM)
      );
    if (row.shipId !== root.instanceId || row.deckId !== root.deckId)
      return false;
    const footprint = cargoFootprint(row, originOf);
    return (
      !!footprint &&
      pointToPolygonDistance(from, footprint.projected.polygonM) > reachM
    );
  };
}

/** Derived approach only, never a stored transform or an access grant. Normal
 * non-carrier roots retain their original access rules and metadata verbatim. */
export function withCargoCarrierApproaches(
  ctx: CargoCarrierReadContext,
  reader: CargoInventoryReader,
  preloadedInstance?: { id: string; documentJson?: string } | null,
): CargoInventoryReader {
  const originOf = prefabOrigins(ctx, preloadedInstance);
  const shipCrates = new Map<
    string,
    readonly {
      id: string;
      deckId: string;
      sizeClass: string;
      x: number;
      y: number;
      quarterTurns: number;
      baseZM?: number;
    }[]
  >();
  return {
    ...reader,
    containersForRoot: function* (root) {
      const raw = ctx.db.constructionCargoAssembly.containerId.find(root),
        p = raw && ctx.db.constructionCargoPlacement.containerId.find(root);
      const actor = reader.actor();
      const geometry = p && reader.geometry(p.instanceId, p.deckId);
      let point: readonly [number, number, number] | undefined;
      if (raw && p && actor && geometry) {
        const assembly = raw as SecuredCargoAssembly;
        requireSecuredCargoAssembly(assembly);
        if (
          p.instanceId !== assembly.instanceId ||
          p.deckId !== assembly.deckId ||
          p.containerId !== assembly.containerId
        )
          throw Error("Carrier access binding mismatch");
        point = cargoCarrierAccessPoint(
          assembly,
          [p.originX, p.originY, p.originZ],
          p.quarterTurns,
          geometry.frame,
          [actor.localX, actor.localY],
        );
      } else if (!raw && actor && ctx.db.shipCargoContainer?.id) {
        const cargoRow = ctx.db.shipCargoContainer.id.find(root);
        if (cargoRow) {
          const cargoGeometry = reader.geometry(
            cargoRow.shipId,
            cargoRow.deckId,
          );
          const footprint = cargoGeometry && cargoFootprint(cargoRow, originOf);
          if (cargoGeometry && footprint) {
            const { spec, projected } = footprint;
            const deck = ctx.db.constructionDeck?.id.find(cargoRow.deckId);
            const supportZ =
              cargoGeometry.supportHeightAt?.(
                projected.centreM[0],
                projected.centreM[1],
              ) ??
              (deck
                ? deck.elevation + CARGO_STANDING_OFFSET_M
                : cargoGeometry.frame.elevationM + CARGO_STANDING_OFFSET_M);
            // Asked only for a crate near the actor.
            const disjointIds = () => {
              let existing = shipCrates.get(cargoRow.shipId);
              if (!existing) {
                existing = [
                  ...(ctx.db.shipCargoContainer?.by_ship?.filter(
                    cargoRow.shipId,
                  ) ?? [cargoRow]),
                ];
                shipCrates.set(cargoRow.shipId, existing);
              }
              return verticallyDisjointCargoObstacleIds({
                containerId: cargoRow.id,
                deckId: cargoRow.deckId,
                baseZM: cargoRow.baseZM ?? 0,
                heightM: spec.heightM,
                existing: existing.filter((c) => c.deckId === cargoRow.deckId),
              });
            };
            point =
              nearestClearCargoApproach(
                cargoGeometry.frame,
                projected,
                [actor.localX, actor.localY],
                supportZ,
                disjointIds,
              ) ??
              ([projected.centreM[0], projected.centreM[1], supportZ] as const);
          }
        }
      }
      for (const c of reader.containersForRoot(root)) {
        if (
          point &&
          c.id === root &&
          !c.parentItemId &&
          c.scope?.kind === "instance"
        ) {
          if (
            raw &&
            p &&
            (c.scope.instanceId !== p.instanceId ||
              c.scope.deckId !== p.deckId ||
              c.scope.placedObjectId !== raw.placedObjectId)
          )
            throw Error("Carrier root access scope mismatch");
          yield { ...c, scope: { ...c.scope, accessPointM: point } };
        } else yield c;
      }
    },
  };
}
