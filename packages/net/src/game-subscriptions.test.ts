import { expect, it } from "vitest";
import { gameViewKeys, GAME_VIEW_KEYS } from "./game-subscriptions";
import { tables } from "./generated";
it("keeps the complete production actor baseline and conditional review view", () => {
  expect(GAME_VIEW_KEYS).toContain("visibleGroundItems");
  expect(GAME_VIEW_KEYS).toContain("ownActiveCharacter");
  expect(GAME_VIEW_KEYS).toContain("ownShipCargoContainers");
  expect(GAME_VIEW_KEYS).toContain("ownReachableCargoSlotPolicies");
  expect(GAME_VIEW_KEYS).toContain("ownShipAtmosphere");
  expect(GAME_VIEW_KEYS).not.toContain("ownGroundItems");
  expect(GAME_VIEW_KEYS).toContain("visibleShipMountTraces");
  expect(GAME_VIEW_KEYS).toContain("visibleShipBarrels");
  expect(GAME_VIEW_KEYS).toContain("visibleShipRailCharges");
  expect(GAME_VIEW_KEYS).toContain("ownAfterburner");
  expect(GAME_VIEW_KEYS).toContain("ownShipDefense");
  expect(GAME_VIEW_KEYS).toContain("ownShipRearm");
  expect(GAME_VIEW_KEYS).toContain("ownRearmStation");
  expect(GAME_VIEW_KEYS).toContain("ownShipWeapons");
  expect(GAME_VIEW_KEYS).toContain("ownMissileLock");
  expect(GAME_VIEW_KEYS).toContain("ownIncomingMissiles");
  expect(GAME_VIEW_KEYS).toContain("visibleMissiles");
  expect(GAME_VIEW_KEYS).toContain("visibleOrdnanceImpacts");
  expect(GAME_VIEW_KEYS).toContain("visibleShipTubes");
  expect(GAME_VIEW_KEYS).toContain("visibleShieldImpacts");
  expect(GAME_VIEW_KEYS).toContain("ownFactions");
  expect(GAME_VIEW_KEYS).toContain("ownScannerContacts");
  expect(GAME_VIEW_KEYS).toContain("ownShipShields");
  expect(GAME_VIEW_KEYS).toContain("ownShipPropellant");
  expect(GAME_VIEW_KEYS).toContain("ownShipMountSlots");
  expect(GAME_VIEW_KEYS).toContain("ownSimulationStats");
  expect(GAME_VIEW_KEYS).toContain("ownShipTanks");
  expect(GAME_VIEW_KEYS).toContain("ownSupercruise");
  expect(GAME_VIEW_KEYS).toContain("ownExposure");
  expect(GAME_VIEW_KEYS).toContain("ownShipSwitches");
  expect(GAME_VIEW_KEYS).toContain("ownShipRunningDark");
  expect(GAME_VIEW_KEYS).toContain("visibleShipsRunningDark");
  expect(GAME_VIEW_KEYS).toContain("visibleShipCovers");
  expect(GAME_VIEW_KEYS).toContain("ownRepairBays");
  expect(GAME_VIEW_KEYS).toContain("ownHullPlans");
  expect(GAME_VIEW_KEYS).toContain("ownStruck");
  expect(GAME_VIEW_KEYS).toContain("ownMedkitUse");
  expect(GAME_VIEW_KEYS).toContain("visibleMedkitUse");
  for (const key of [
    "ownProgress",
    "ownSkills",
    "ownTalents",
    "ownAbilities",
    "visibleAbilityCues",
  ])
    expect(GAME_VIEW_KEYS).toContain(key);
  expect(GAME_VIEW_KEYS).toContain("visibleStationBerths");
  expect(GAME_VIEW_KEYS).toContain("ownStationBerth");
  expect(GAME_VIEW_KEYS).toContain("visibleStationCargo");
  expect(GAME_VIEW_KEYS).toContain("ownStationCargo");
  expect(GAME_VIEW_KEYS).toContain("ownShipGravity");
  expect(GAME_VIEW_KEYS).toContain("ownInteriorVisibility");
  expect(GAME_VIEW_KEYS).toContain("visibleDrones");
  expect(GAME_VIEW_KEYS).toContain("arenaBoard");
  expect(GAME_VIEW_KEYS).toContain("visibleFactoryLines");
  expect(GAME_VIEW_KEYS).toContain("ownTestItems");
  expect(GAME_VIEW_KEYS).toContain("visibleRackSlots");
  for (const key of ["visibleStationDoors", "visibleStationLifts"])
    expect(GAME_VIEW_KEYS).toContain(key);
  expect(GAME_VIEW_KEYS).toContain("visibleStationGates");
  expect(GAME_VIEW_KEYS).toContain("visibleStationHatches");
  for (const key of [
    "ownCharacterWallet",
    "visibleStationShops",
    "visibleShopShelves",
    "ownResaleOffers",
    "ownCargoResaleOffers",
    "ownBulkOffers",
    "visibleStationOrders",
    "visibleStationHauls",
    "visibleSecondHand",
    "visibleYardShips",
    "ownYardOffers",
    "visibleStationPurse",
    "visibleStationDeliveries",
    "visibleTradeNews",
    "ownStationFreight",
    "ownCurrencies",
    "ownCurrencyChanges",
    "ownJobs",
    "ownReactions",
    "ownStationAlarm",
    "ownStationMaps",
    "ownStationState",
    "visibleCaptains",
    "ownDialogue",
    "ownScene",
    "ownQuests",
    "ownQuestPast",
    "ownStationWork",
    "ownKnowledge",
    "ownLeads",
    "ownReading",
    "ownHearing",
    "visibleCrewStance",
    "ownContrabandOffers",
    "ownLawCase",
    "ownSubstanceState",
    "visibleTractorBeamLinks",
    "ownShipInventoryGrants",
    "ownShipVoxelDamage",
  ])
    expect(GAME_VIEW_KEYS).toContain(key);
  expect(GAME_VIEW_KEYS.length).toBeGreaterThan(0);
  expect(new Set(GAME_VIEW_KEYS).size).toBe(GAME_VIEW_KEYS.length);
  for (const key of gameViewKeys()) expect(tables[key]).toBeDefined();
  expect(gameViewKeys()).toContain("ownFlightBearings");
  expect(gameViewKeys()).not.toContain("ownScannerPlot");
  expect(gameViewKeys()).not.toContain("ownScannerHistory");
  expect(gameViewKeys()).not.toContain("ownConstructionGrants");
  const review = gameViewKeys(true);
  expect(review.length).toBe(GAME_VIEW_KEYS.length + 1);
  expect(GAME_VIEW_KEYS).toEqual(
    expect.arrayContaining([
      "ownShipDockingLinks",
      "ownDockedBoardingRequests",
      "visibleShipDockingLinks",
      "ownEvaTetherLinks",
      "visibleEvaTetherLinks",
    ]),
  );
  expect(review.filter((k) => k !== "ownConstructionGrants")).toEqual(
    gameViewKeys(),
  );
  expect(review.indexOf("ownConstructionGrants")).toBe(
    review.indexOf("ownIdentityLinks") - 1,
  );
  expect(gameViewKeys()).not.toContain("ownWorldAdmission");
});
