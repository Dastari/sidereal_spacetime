import { expect, test, vi } from "vitest";
// Replace only the server host boundary; builders are the real SDK builders.
vi.mock("spacetimedb/server", async () => {
  const { t } = await import("spacetimedb");
  return {
    t,
    table: () => ({}),
    SenderError: class extends Error {},
    Range: class {},
  };
});
import { explorationProjection } from "./exploration-tables";
import { appearanceProjection } from "./appearance";
import { identityLinkProjection } from "./auth";
import {
  combatActionProjection,
  combatProjection,
  impactProjection,
} from "./combat";
import {
  grantProjection,
  draftProjection,
  blueprintProjection,
} from "./construction";
import {
  instanceProjection,
  deckProjection,
  locationProjection,
} from "./construction-instances";
import { doorProjection } from "./construction-doors";
import { nativePressureProjection } from "./construction-native-pressure";
import {
  traversalProjection,
  traversalLinkProjection,
} from "./construction-traversal";
import {
  stateProjection,
  itemProjection,
  containerProjection,
  hotbarProjection,
} from "./inventory";
import {
  groundItemProjection,
  visibleSharedGroundItemProjection,
} from "./inventory-operations";
import { constructionSeatProjection } from "./construction-interactions";
import {
  scopedCargoContainerProjection,
  scopedCargoItemProjection,
  scopedCarriedRevisionProjection,
  shipInventoryGrantProjection,
} from "./scoped-inventory-tables";
import { interactionProjection } from "./interactions";
import { crewPresentationProjection } from "./crew-presentation";
import { rosterEquipmentProjection } from "./roster-equipment";
import { shipCargoContainerProjection } from "./cargo-containers-tables";
import { shipAtmosphereProjection } from "./compartment-pressure-tables";
import { voxelDamageProjection } from "./ship-voxel-damage";
import {
  ownTractorBeamLinkProjection,
  visibleTractorBeamLinkProjection,
} from "./tractor-beam-tables";
import {
  visibleSalvageContainerProjection,
  visibleSalvageItemProjection,
} from "./salvage-tables";
import { shipMountSlotProjection } from "./ship-mounts-tables";
import {
  shipServiceFeedthroughProjection,
  shipServiceRouteProjection,
} from "./ship-service-routes-tables";
import {
  stationConveyorLaneProjection,
  stationConveyorParcelProjection,
} from "./station-conveyor-tables";

// Use the real pinned SDK row metadata: a plain t.object erases these keys.
// Keys here are unique within an admitted sender's projected row set.
const projections = [
  [explorationProjection, "key"],
  [appearanceProjection, "characterId"],
  [identityLinkProjection, "id"],
  [combatProjection, "characterId"],
  [impactProjection, "characterId"],
  [combatActionProjection, "characterId"],
  [grantProjection, "id"],
  [draftProjection, "id"],
  [blueprintProjection, "id"],
  [instanceProjection, "id"],
  [deckProjection, "id"],
  [locationProjection, "characterId"],
  [doorProjection, "id"],
  [nativePressureProjection, "doorId"],
  [traversalProjection, "characterId"],
  [traversalLinkProjection, "id"],
  [stateProjection, "pocketsId"],
  [itemProjection, "id"],
  [containerProjection, "id"],
  [hotbarProjection, "slot"],
  [groundItemProjection, "id"],
  [visibleSharedGroundItemProjection, "id"],
  [interactionProjection, "id"],
  [constructionSeatProjection, "characterId"],
  [scopedCargoContainerProjection, "id"],
  [scopedCargoItemProjection, "id"],
  [scopedCarriedRevisionProjection, "id"],
  [shipInventoryGrantProjection, "id"],
  [crewPresentationProjection, "characterId"],
  [rosterEquipmentProjection, "characterId"],
  [shipCargoContainerProjection, "id"],
  [shipAtmosphereProjection, "id"],
  [voxelDamageProjection, "id"],
  [ownTractorBeamLinkProjection, "characterId"],
  [visibleTractorBeamLinkProjection, "characterId"],
  [visibleSalvageContainerProjection, "id"],
  [visibleSalvageItemProjection, "id"],
  [shipMountSlotProjection, "key"],
  [shipServiceRouteProjection, "key"],
  [shipServiceFeedthroughProjection, "key"],
  [stationConveyorLaneProjection, "id"],
  [stationConveyorParcelProjection, "id"],
] as const;

test("every handcrafted client view retains exactly one stable SDK row key", () => {
  for (const [projection, expected] of projections) {
    const keys = Object.entries(projection.row)
      .filter(([, column]) => column.columnMetadata.isPrimaryKey === true)
      .map(([name]) => name);
    expect(keys).toEqual([expected]);
  }
});
