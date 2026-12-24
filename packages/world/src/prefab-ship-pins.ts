/**
 * Pinned identities of the prefab ships registered on the live authority. Pure data
 * (no server imports) so operator scripts and smokes can read the same values.
 * `prefab-ship-spawners.test.ts` asserts every pin equals the current derivation.
 */
import { FEDERATION_FLEET_PINS } from "./faction-fleet-pins";
export interface PinnedPrefabShip {
  readonly prefabId: string;
  /** `${SHIP_COMPONENT_CATALOG_ID}@${SHIP_COMPONENT_CATALOG_REVISION}`. */
  readonly catalogRevision: string;
  /** sha256 of the canonical prefab construction document (the instance blueprint). */
  readonly blueprintSha256: string;
  /** flightDefinitionCatalogHash of the prefab physical catalog (binding definitionSha256). */
  readonly flightDefinitionSha256: string;
  readonly description: string;
  /**
   * Storage the spawner stocks when it issues a NEW ship of this pin (starter onboarding and
   * operator assignment; never in-place upgrades): each entry binds a container to the storage
   * socket and fills it with the named `CREW_WARDROBE_KITS` kit, in the issuing transaction.
   */
  readonly issueStock?: readonly PrefabIssueStock[];
  /** Bind all authored storage sockets to new empty, collision-qualified inventories. */
  readonly issueEmptyStorage?: boolean;
}

export interface PrefabIssueStock {
  /** Storage socket key (`prefabCargoSockets`). */
  readonly socketKey: string;
  readonly containerName: string;
  /** `CREW_WARDROBE_KITS` id. */
  readonly kit: string;
}

/** Wren r8 suit locker: the storage socket of its hand-placed `suit-locker` fixture. */
export const WREN_SUIT_LOCKER_SOCKET = "hold/shipyard.equipment.wall-locker";

/**
 * Wren revision 10 (#242): flat walkable modular bridge deck without sloped bow bands, using the
 * wraparound `canopy-bow` outline grammar matching Crest. Opens eight full forward floor cells,
 * advances the helm console to `[9.5, 3]` (station `[10, 3.5]`, occupying the derived pilot-seat
 * slot with no duplicate chair), and keeps the forward bow `command-console`, port `bridge-bank`,
 * ship logic, and existing cargo placements clear. Existing r9 instances stay pinned until an
 * explicit `operator_upgrade_prefab_ship` upgrade.
 */
export const FED_WREN_PIN: PinnedPrefabShip = {
  prefabId: "fed.s.wren",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "e46c6f084df45ebb18dd9f734a0784a95392ee9833db6d4a0f96c65800126c71",
  flightDefinitionSha256:
    "8d0678f0d6dc34db2e13964028d4803dc7b753b577254c8be127ad9480c38d9b",
  description: "Teal (Orion Crest courier, size S, prefab r10)",
  issueStock: [
    {
      socketKey: WREN_SUIT_LOCKER_SOCKET,
      containerName: "EVA suit locker",
      kit: "eva-suit",
    },
  ],
};

/**
 * Wren revision 9 (2026-09-30, S4-2 prerequisite): r8 plus a small black-start battery in the
 * engine room, retaining the legacy sloped bow profile. Frozen in
 * `fixtures/fed-s-wren-r9.prefab.json`; existing r9 instances keep these pins until
 * `operator_upgrade_prefab_ship` moves them to r10 (`FED_WREN_PIN`).
 */
export const FED_WREN_R9_PIN: PinnedPrefabShip = {
  prefabId: "fed.s.wren",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "d7edc7f62636b1d2a780bdd30eac67bff16cf8527db7d66c426a8cc42be0c3d2",
  flightDefinitionSha256:
    "b61f8dc0937e33254aea67f9f7db1debed2112c17eff4b5d5f24aa20b52761e8",
  description: "Teal (Orion Crest courier, size S, prefab r9)",
  issueStock: [
    {
      socketKey: WREN_SUIT_LOCKER_SOCKET,
      containerName: "EVA suit locker",
      kit: "eva-suit",
    },
  ],
};

/**
 * Wren revision 8 (2026-09-29, SUIT-LOCKER): r7 plus a dedicated EVA suit locker (a wall locker
 * storage socket, `WREN_SUIT_LOCKER_SOCKET`) in the airlock chamber beside the inside airlock
 * button. Flight and catalogue unchanged from r7. New Wrens are issued with the `eva-suit` kit in
 * the locker (EVA still needs the suit on: no suit, no vacuum). New assignments and in-place
 * upgrades (the upgrade adds the empty socket; `scripts/ship_cargo.py` stocks it).
 * Frozen in fixtures/fed-s-wren-r8.prefab.json; upgrades now target r9.
 */
export const FED_WREN_R8_PIN: PinnedPrefabShip = {
  prefabId: "fed.s.wren",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "52fcc23ea095e10bdd516dd4a9afeb6ae83635e38aa47266ffb7f944ba36f695",
  flightDefinitionSha256:
    "b996952862e4ee89fcd9f16df6280742bf69731c48e2152b9b5a5137ea1f00ff",
  description: "Teal (Orion Crest courier, size S, prefab r8)",
  issueStock: [
    {
      socketKey: WREN_SUIT_LOCKER_SOCKET,
      containerName: "EVA suit locker",
      kit: "eva-suit",
    },
  ],
};

/**
 * Wren revision 7 (2026-09-29, EVA milestone 2): r6 geometry, flight and catalogue @4; the hold
 * becomes the airlock chamber (its hall door is a sealed airlock door) and the prefab carries ship
 * logic: an airlock controller interlocking the hold door and the starboard hatch, and three wall
 * buttons (inside the hold, outside on the hull, in the hall). Wiki `Systems/Ship Logic`.
 * Registered until r8; existing instances keep these pins until `operator_upgrade_prefab_ship`
 * moves them to FED_WREN_PIN. `fixtures/fed-s-wren-r7.prefab.json` is its canonical document.
 */
export const FED_WREN_R7_PIN: PinnedPrefabShip = {
  prefabId: "fed.s.wren",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "340c45977ec43ef461982de3efdbe9fff9e255f6222ed97eb7140f9c6832a12e",
  flightDefinitionSha256:
    "b996952862e4ee89fcd9f16df6280742bf69731c48e2152b9b5a5137ea1f00ff",
  description:
    "Teal (Orion Crest courier, size S, prefab r7; legacy live instances)",
};

/**
 * Wren revision 6 (2026-09-29, FLIGHT-IFCS): fly-by-wire handling earned by real thrusters. Four
 * quad RCS blocks at the nose and stern corners (catalogue revision 4: nozzles exhaust clear of the
 * hull and act at their exits), three small thrust blocks on the centreline, the r5 roof weapons and
 * sensor, plus a coolant pump and a small ballistic magazine so the ship-systems budget closes
 * (S4-1 catalogue rules). Registered until r7; existing instances keep these pins until
 * `operator_upgrade_prefab_ship` moves them to FED_WREN_PIN. `fixtures/fed-s-wren-r6.prefab.json` is
 * its canonical document.
 */
export const FED_WREN_R6_PIN: PinnedPrefabShip = {
  prefabId: "fed.s.wren",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "9e243122dcea41e4ff4eb988a509303de177adeb58e1e17ef2a5bcb5a2a98e84",
  flightDefinitionSha256:
    "b996952862e4ee89fcd9f16df6280742bf69731c48e2152b9b5a5137ea1f00ff",
  description:
    "Teal (Orion Crest courier, size S, prefab r6; legacy live instances)",
};

/**
 * Wren revision 5 (2026-09-29, SHIP-MOUNTS) as assigned on the live authority until r6: weapons
 * and the basic sensor dish on roof mount tiles, engines aft only, RCS only at the wing tips,
 * catalog revision 3. No longer registered as a spawner; existing instances keep these pins until
 * `operator_upgrade_prefab_ship` moves them to FED_WREN_PIN. `fixtures/fed-s-wren-r5.prefab.json`
 * is its canonical document.
 */
export const FED_WREN_R5_PIN: PinnedPrefabShip = {
  prefabId: "fed.s.wren",
  catalogRevision: "ship-components-v1@3",
  blueprintSha256:
    "c080b1397fd61b4609d4b8459239111aaed3bd398f868975ae2702418ad71eaf",
  flightDefinitionSha256:
    "c6d252e906de0d8fad479e156a8ca512f0ac58500f4d7a0f3d888c13902a447d",
  description:
    "Teal (Orion Crest courier, size S, prefab r5; legacy live instances)",
};

/**
 * Wren revision 4 (2026-09-28) as assigned on the live authority until r5/r6: 12 x 7 m hull, four
 * small thrust blocks, side cannons and a bare roof autocannon, catalog revision 2. No longer
 * registered as a spawner; existing instances keep these pins until `operator_upgrade_prefab_ship`
 * moves them to FED_WREN_PIN. `fixtures/fed-s-wren-r4.prefab.json` is its canonical document.
 */
export const FED_WREN_R4_PIN: PinnedPrefabShip = {
  prefabId: "fed.s.wren",
  catalogRevision: "ship-components-v1@2",
  blueprintSha256:
    "0089333b29356307be44ef7f54157d7827e3e34303cdb8c0f70fca3d26961803",
  flightDefinitionSha256:
    "384559d4e2ac88ee6cc7fcff834b60a3f16bc043b178a80b4d78ca7aa5652100",
  description:
    "Teal (Orion Crest courier, size S, prefab r4; legacy live instances)",
};

/**
 * Wren revision 3 as assigned on the live authority from 2026-09-28 until r4: four small ion
 * drives on the 11 x 6 m hull, catalog revision 2. No longer registered as a spawner; existing
 * instances keep these pins until `operator_upgrade_prefab_ship` moves them to FED_WREN_PIN.
 * `fixtures/fed-s-wren-r3.prefab.json` is its canonical prefab document.
 */
export const FED_WREN_R3_PIN: PinnedPrefabShip = {
  prefabId: "fed.s.wren",
  catalogRevision: "ship-components-v1@2",
  blueprintSha256:
    "5b0ac95b51ced9dd8077b69c619188fc0f2b4e2967db22d45d23c54929ac5804",
  flightDefinitionSha256:
    "f3fa61c6256a8193fd8bb521bfb854eef15fa86e5f3ac0e6301d3f93e23459c5",
  description:
    "Teal (Orion Crest courier, size S, prefab r3; legacy live instances)",
};

/**
 * Wren revision 2 (first release) as spawned on the live authority before 2026-09-28: two medium
 * ion drives, catalog revision 1. No longer registered as a spawner; existing instances keep these
 * pins (the legacy catalog stays buildable) until an operator upgrades them to FED_WREN_PIN.
 * `fixtures/fed-s-wren-r2.prefab.json` is its canonical prefab document.
 */
export const FED_WREN_R2_PIN: PinnedPrefabShip = {
  prefabId: "fed.s.wren",
  catalogRevision: "ship-components-v1@1",
  blueprintSha256:
    "f693083b4ade23264d54e57aebe5533e7aeb6f0848dcd5b12c788fff6ad6a4b8",
  flightDefinitionSha256:
    "60d43ff225304c62c6a8ba0139220eb191452a6ff374ff918d73fe1c34196db4",
  description:
    "Teal (Orion Crest courier, size S, prefab r2; legacy live instances)",
};

/** Owner-selected authored Wayfarer r1, explicitly issued or used for targeted replacement. */
export const FED_WAYFARER_R1_PIN: PinnedPrefabShip = {
  prefabId: "fed.m.wayfarer",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "49e5898ceaafb12c5361250440515562f5e6202d0c7a6d4f4405f2419ade90fa",
  flightDefinitionSha256:
    "7d87c73d43ebf00afda0f9b4344ea0a7abd7eba1fc65883ceebab2d6d41073a0",
  description: "Wayfarer (Orion Crest explorer, authored prefab r1)",
  issueEmptyStorage: true,
};

/** Native access profile2; existing profile1 ships require an explicit preserving upgrade. */
export const FED_WAYFARER_R2_PIN: PinnedPrefabShip = {
  ...FED_WAYFARER_R1_PIN,
  blueprintSha256:
    "d3842793440a6738fee6c416c2e3f61a2c7591d397ece428cf1f66e06b504d54",
  flightDefinitionSha256:
    "0e0ac47fcf9447fbe9ad6415903dfb6b0344783556daa075f32c1338fa2ed1b7",
  description: "Wayfarer (Orion Crest explorer, authored access profile2)",
};

/** Native hull tiles with traversable force fields; prior instances use the explicit upgrade. */
export const FED_WAYFARER_PIN: PinnedPrefabShip = {
  ...FED_WAYFARER_R2_PIN,
  blueprintSha256:
    "f84138e71550216a08c949ad95359e0874b268db35317351986194bdb2d319cf",
  flightDefinitionSha256:
    "f33c6ceaadb5f0bccdb9acf015f6d9663d6505f61709af35de7d748e6667f6a0",
  description: "Wayfarer (Orion Crest explorer, hull-access profile3)",
};

/** Marauder revision 4: hold and cargo door without controls. */
export const RJ_MARAUDER_R4_PIN: PinnedPrefabShip = {
  prefabId: "rj.m.marauder",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "a886243d92058eaf27369153365cde59fed4362cb14f4a73976fb64958004bba",
  flightDefinitionSha256:
    "596f91b428958967c9e5e354f506b22138b7c7b30a0a430d771df4b55233eb1e",
  description: "High Pad (Riftjack missile ship, size M, prefab r4)",
};

/**
 * Marauder revision 5 (#527): the cargo door and the airlock work, with the hold as the cargo lock.
 * Ships of revision 4 keep their pins until an explicit `operator_upgrade_prefab_ship`.
 */
export const RJ_MARAUDER_PIN: PinnedPrefabShip = {
  prefabId: "rj.m.marauder",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "b83d886bc34ebb38a65475b9efbc2cf07d27a8d89c3d7665d8fcb3cb72935438",
  flightDefinitionSha256:
    "0aaee6dee1b538fc4df0b3960a55989c3b36d0f5fbcb1c628ae6a88838f50d5b",
  description: "High Pad (Riftjack missile ship, size M, prefab r5)",
};

/** Existing paired generator/emitter build, available for explicit operator issue. */
export const FED_BASTION_PIN: PinnedPrefabShip = {
  prefabId: "fed.l.bastion",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "b3e6c9babed3522d3bc8837e01f63104fc6210de37ef4a64750401c4f445aee9",
  flightDefinitionSha256:
    "349b1d4d24f9188f0f29c60cf37306cb4a2406aca77ad2e077ee8d071e10c057",
  description: "Minots (Orion Crest shielded frigate, size L)",
};

/**
 * The new Lumen, only issued by an operator (#509, #886). A change of the plan needs a new
 * `revision` there and a new pin here; this one then moves to `PREFAB_UPGRADE_SOURCES`, with the old
 * plan in `fixtures/`, so that ships already issued keep theirs until an explicit upgrade.
 */
export const AU_LUMEN_PIN: PinnedPrefabShip = {
  prefabId: "au.s.lumen-plan",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "b7e18d15a5ffa6ef74c1e1dadece27180d26ad7af4c5bd83290cd2cc9a39ef8f",
  flightDefinitionSha256:
    "d5daa8e0fe1fa22188000d793ded9b3277a670c8100e7aa1514432bae96927f3",
  description: "Lumen (Aurelian scout, size S, plan r1)",
  // The locker beside the airlock. The one in the cabin stays empty.
  issueStock: [
    {
      socketKey: "entry/shipyard.equipment.wall-locker",
      containerName: "EVA suit locker",
      kit: "eva-suit",
    },
  ],
  issueEmptyStorage: true,
};

/**
 * The shuttle (#948), only issued by an operator: no price, no shop, no starter. A change of the
 * plan needs a new `revision` there and a new pin here; this one then moves to
 * `PREFAB_UPGRADE_SOURCES`, with the old plan in `fixtures/`.
 */
export const FED_SHUTTLE_PIN: PinnedPrefabShip = {
  prefabId: "fed.s.shuttle-plan",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "cb2b732dba2d5f028bbaed7ac4fd042a22f03381ad76d9a9626e2479c2e435b4",
  flightDefinitionSha256:
    "ed9c3c970011564b56502304702afe299da56c95036853e81b0018ea8b83ace3",
  description: "Curlew (Federation shuttle, size S, plan r1)",
  issueStock: [
    {
      socketKey: "lock/shipyard.equipment.wall-locker",
      containerName: "EVA suit locker",
      kit: "eva-suit",
    },
  ],
};

/**
 * The Wren every new captain starts in since 2026-12-24 (#886). A change of the plan needs a new
 * `revision` there and a new pin here; this one then moves to `PREFAB_UPGRADE_SOURCES`, with the old
 * plan in `fixtures/`.
 */
export const FED_WREN_PLAN_PIN: PinnedPrefabShip = {
  prefabId: "fed.s.wren-plan",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "0ed65e9b408f4dc52de08a6aacdb44042c60a6822e0c8be720123e56f2364c5b",
  flightDefinitionSha256:
    "07a8501620af7d25122e85af5bc5a15f6664c9db7c9f9054b30a9d57ca1e0246",
  description: "Teal (Orion Crest courier, size S, plan r1)",
  issueStock: [
    {
      socketKey: "lock/cabin.locker.suit",
      containerName: "EVA suit locker",
      kit: "eva-suit",
    },
  ],
  // The two lockers in the cabin.
  issueEmptyStorage: true,
};

/** The new Wayfarer (#886), only issued by an operator. A change of the plan: see `AU_LUMEN_PIN`. */
export const FED_WAYFARER_PLAN_PIN: PinnedPrefabShip = {
  prefabId: "fed.m.wayfarer-plan",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "4096f74c5e57fad04ac54261c01f03ad24acae94593c4f454bb5fac98939bedd",
  flightDefinitionSha256:
    "c08ec42b310bff85d5e9b8fc86042c43298d08426e885864c771be004e55be7e",
  description: "Wayfarer (Orion Crest explorer, size M, plan r1)",
  // The first locker of the suit bay. All others stay empty.
  issueStock: [
    {
      socketKey: "suit/cabin.locker.suit",
      containerName: "EVA suit locker",
      kit: "eva-suit",
    },
  ],
  issueEmptyStorage: true,
};

/** The new Marauder (#886), only issued by an operator. A change of the plan: see `AU_LUMEN_PIN`. */
export const RJ_MARAUDER_PLAN_PIN: PinnedPrefabShip = {
  prefabId: "rj.m.marauder-plan",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "942d790d9361c331f6581f57cf856161ff4a4e524c7af8bb754f5cb9480ef8c4",
  flightDefinitionSha256:
    "754de5cb90907b6a90420b690bf19f0804224be757467d45b5609b3f82e9ea3a",
  description: "High Pad (Riftjack missile ship, size M, plan r1)",
  // The locker in the hall, right behind the boarding lock. All others stay empty.
  issueStock: [
    {
      socketKey: "hall/shipyard.equipment.wall-locker#2",
      containerName: "EVA suit locker",
      kit: "eva-suit",
    },
  ],
  issueEmptyStorage: true,
};

/** Explicit range refit only. Regular Bastion issue and upgrades still target r5. */
export const FED_BASTION_REPAIR_PIN: PinnedPrefabShip = {
  ...FED_BASTION_PIN,
  blueprintSha256:
    "f4c5061ebee565a060df4686c47867c3c6821756a94617358948ab5d2008fbbb",
  flightDefinitionSha256:
    "7a19625394e8b323851a3f7f2c8af102c7c6a048e2cd48eacbf5d6c041b6e638",
  description: "Minots with a four-cradle roof repair bay (r6)",
};

/** Original starboard pod and unconnected airlock. Upgrade explicitly in place. */
export const FED_BASTION_R4_PIN: PinnedPrefabShip = {
  ...FED_BASTION_PIN,
  flightDefinitionSha256:
    "3b814dd21915a0b73f875720aed42a2af59415213e1f1e47e3f3fd629338e57f",
  blueprintSha256:
    "8c1f556643c6e5eac9422acf5e40a4a85d07a937b75d501d5cf82cecc7df38c1",
  description: "Minots (Orion Crest shielded frigate, size L, prefab r4)",
};

/** Dedicated range installation only. Never register as a player ship spawner. */
export const FED_SENTINEL_PIN: PinnedPrefabShip = {
  prefabId: "fed.s.sentinel",
  catalogRevision: "ship-components-v1@4",
  blueprintSha256:
    "4b87642ee787050521e56ae89c291d7ca18cf58a23a5f6475d45244e442b7361",
  flightDefinitionSha256:
    "0acec6cb61dbc099fc0b1a012f6946943d4e4819c00842028845e76b8a158bbe",
  description: "Nore (Orion Crest uncrewed gun platform, size S)",
};

export const REGISTERED_PREFAB_PINS: readonly PinnedPrefabShip[] = [
  FED_WREN_PLAN_PIN,
  // Retired: no new captain gets it. It stays here until no ship of it flies, so that those can
  // still be upgraded and replaced.
  FED_WREN_PIN,
  FED_WAYFARER_PIN,
  ...FEDERATION_FLEET_PINS,
  RJ_MARAUDER_PIN,
  FED_BASTION_PIN,
  AU_LUMEN_PIN,
  FED_SHUTTLE_PIN,
  FED_WAYFARER_PLAN_PIN,
  RJ_MARAUDER_PLAN_PIN,
];

/**
 * Earlier pinned revisions that `operator_upgrade_prefab_ship` may replace in place with the
 * registered pin of the same prefab (containers, items and the ship id are kept).
 */
export const PREFAB_UPGRADE_SOURCES: readonly PinnedPrefabShip[] = [
  FED_BASTION_R4_PIN,
  RJ_MARAUDER_R4_PIN,
  FED_WAYFARER_R1_PIN,
  FED_WAYFARER_R2_PIN,
  FED_WREN_R2_PIN,
  FED_WREN_R3_PIN,
  FED_WREN_R4_PIN,
  FED_WREN_R5_PIN,
  FED_WREN_R6_PIN,
  FED_WREN_R7_PIN,
  FED_WREN_R8_PIN,
  FED_WREN_R9_PIN,
];
