import type { CargoInventoryReader } from "./scoped-inventory";
import type { CargoCarrierReadContext } from "./construction-cargo-carriers";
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
import {
  canOccupyDeck,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import { prefabOrigin, readShipPrefab } from "@sidereal/content/ship-prefab";

function nearestClearCargoApproach(
  frame: DeckCollisionFrame,
  projected: {
    readonly centreM: readonly [number, number];
    readonly polygonM: readonly (readonly [number, number])[];
    readonly approachesM: readonly (readonly [number, number])[];
  },
  actorPos: readonly [number, number],
  supportHeightM: number,
  disjointObstacleIds: readonly string[],
): readonly [number, number, number] | undefined {
  if (
    pointToPolygonDistance(actorPos, projected.polygonM) >
    SCOPED_INVENTORY_LIMITS.reachM + 1e-6
  ) {
    return undefined;
  }
  let best: readonly [number, number, number] | undefined;
  let bestDist = Infinity;
  for (const [ax, ay] of projected.approachesM) {
    if (
      !canOccupyDeck(
        frame,
        { shipId: frame.shipId, deckId: frame.deckId, position: [ax, ay] },
        0.3,
      )
    )
      continue;
    if (
      !hasClearCargoApproachToFootprint(
        frame,
        [ax, ay],
        projected.centreM,
        disjointObstacleIds,
      )
    )
      continue;
    if (!hasClearDeckSightline(frame, [actorPos[0], actorPos[1]], [ax, ay]))
      continue;
    const dist = Math.hypot(actorPos[0] - ax, actorPos[1] - ay);
    if (dist > SCOPED_INVENTORY_LIMITS.reachM + 1e-6) continue;
    if (dist < bestDist) {
      bestDist = dist;
      best = [ax, ay, supportHeightM];
    }
  }
  return best;
}

/** Derived approach only, never a stored transform or an access grant. Normal
 * non-carrier roots retain their original access rules and metadata verbatim. */
export function withCargoCarrierApproaches(
  ctx: CargoCarrierReadContext,
  reader: CargoInventoryReader,
): CargoInventoryReader {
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
          const spec = cargoContainerSpec(cargoRow.sizeClass);
          const size =
            spec && cargoFootprintForRotation(spec, cargoRow.quarterTurns);
          if (cargoGeometry && spec && size) {
            let originM: readonly [number, number] | undefined;
            const instance = ctx.db.constructionInstance?.id.find(
              cargoRow.shipId,
            );
            if (instance) {
              try {
                const parsed = JSON.parse(instance.documentJson) as {
                  prefab?: { document?: unknown };
                };
                if (parsed.prefab?.document)
                  originM = prefabOrigin(
                    readShipPrefab(parsed.prefab.document),
                  );
              } catch {
                originM = undefined;
              }
            }
            const projected = projectCargoFootprintToShipLocal({
              x: cargoRow.x,
              y: cargoRow.y,
              width: size.width,
              height: size.height,
              quarterTurns: cargoRow.quarterTurns,
              prefabOriginM: originM,
            });
            const deck = ctx.db.constructionDeck?.id.find(cargoRow.deckId);
            const supportZ =
              cargoGeometry.supportHeightAt?.(
                projected.centreM[0],
                projected.centreM[1],
              ) ??
              (deck
                ? deck.elevation + CARGO_STANDING_OFFSET_M
                : cargoGeometry.frame.elevationM + CARGO_STANDING_OFFSET_M);
            const existingOnDeck = [
              ...(ctx.db.shipCargoContainer.by_ship?.filter(
                cargoRow.shipId,
              ) ?? [cargoRow]),
            ].filter((c) => c.deckId === cargoRow.deckId);
            const disjointIds = verticallyDisjointCargoObstacleIds({
              containerId: cargoRow.id,
              deckId: cargoRow.deckId,
              baseZM: cargoRow.baseZM ?? 0,
              heightM: spec.heightM,
              existing: existingOnDeck,
            });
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
