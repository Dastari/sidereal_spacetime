import { expect, test } from "vitest";
import * as worldModule from "./index";
import { MOMENTARY, SHIP_STATE_TABLES } from "./ship-removal";
import { PRESERVED_MAP_TABLES, WIPED_SHIP_TABLES } from "./ship-wipe";

/** Tables that name a ship and yet stay when it is removed, and why that is right. */
const STAYS: Readonly<Record<string, readonly string[]>> = {
  "a receipt or a record of what was done": [
    "compartmentVentReceipt",
    "constructionFlightReceipt",
    "constructionStairAudit",
    "constructionTraversalAudit",
    "contentDefinitionUsage",
    "editReceipt",
    "personalStarterReceipt",
    "shipBuild",
    "shipJumpDriveReceipt",
    "shipVoxelRepairReceipt",
    "wayfarerRefitReceipt",
    "worldJoinReceipt",
  ],
  "of a person, and says where they are now": [
    "areaReady",
    "character",
    "characterCargoReach",
    "characterPlace",
    "characterSight",
    "combatAction",
    "combatImpact",
    "crewDeed",
    "crewLook",
    "crewSpot",
    "crewStance",
    "crewWork",
    "evaTetherLink",
    "explorationCursor",
    "identityLink",
    "stationVisit",
    "tractorBeamLink",
  ],
  "of a storage, which is removed by its container": [
    "inventoryContainer",
    "inventoryContainerScope",
    "inventoryContainerSlotPolicy",
  ],
  "of a station or a place in space": [
    "defensePlatform",
    "defensePlatformBerth",
    "pirateBase",
    "salvageContainer",
    "stationAttacker",
    "stationBeamJob",
    "stationBerthClaim",
    "stationCargoRelease",
    "stationCaution",
    "stationConveyorBinding",
    "stationConveyorParcelItem",
    "stationFreightOrigin",
    "stationInstance",
    "stationVisitorAdmission",
    "transitGateState",
  ],
  "ended by the world step": [
    "shipDockingBoardingRequest",
    "shipDockingLink",
    "shipMiningBeam",
    "shipMiningNotice",
    // Launch and interception queues drain on the next step. Removing them could
    // cancel an already fired missile or bring back one that was shot down.
    "shipMissileDue",
    "shipMissileFlight",
    "shipOrdnanceDown",
    "shipOrdnanceImpact",
    "shipSystemsClock",
    "shipTransit",
  ],
};

test("every table that names a ship says what happens to it when the ship goes", () => {
  const { tables } = worldModule.default.schemaType,
    named = Object.entries(tables)
      .filter(([, { columns }]) =>
        Object.keys(columns).some((c) => /ship|instance|craft/i.test(c)),
      )
      .map(([name]) => name),
    stays = Object.values(STAYS).flat(),
    listed = new Set<string>([
      ...WIPED_SHIP_TABLES,
      ...SHIP_STATE_TABLES,
      ...MOMENTARY,
      ...PRESERVED_MAP_TABLES,
      ...stays,
    ]);
  // A new table belongs in one of the first three lists, or above with its reason.
  expect(named.filter((name) => !listed.has(name))).toEqual([]);
  // Nothing stays by a line that names no table any more, or that another list contradicts.
  expect(stays.filter((name) => !(name in tables))).toEqual([]);
  const removed = new Set<string>([
    ...WIPED_SHIP_TABLES,
    ...SHIP_STATE_TABLES,
    ...MOMENTARY,
  ]);
  expect(stays.filter((name) => removed.has(name))).toEqual([]);
});
