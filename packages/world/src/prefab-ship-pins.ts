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
      containerName: "Suit locker",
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
      containerName: "Suit locker",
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
      containerName: "Suit locker",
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
    "5730c205c78f43b1424bfdd66ad3809bef78ac2d2016553aab971b6dc9302bd2",
  flightDefinitionSha256:
    "8b1957a393ba87f75bbfea94c4efbf488447f715f98944136dc58b5d9c36eb32",
  description: "Lumen (Aurelian scout, size S, plan r3)",
  // The suit locker in the airlock. All others stay empty.
  issueStock: [
    {
      socketKey: "lock/cabin.locker.suit",
      containerName: "Suit locker",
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
    "5d30838aa7fc4f15b0df0be701a68f0e14e152d424f7a4765dea8ee07b0251eb",
  flightDefinitionSha256:
    "41ad90f2055239e599be8fd971fb53176db9c001be5071fcad05e812b8ea3b61",
  description: "Curlew (Federation shuttle, size S, plan r3)",
  issueStock: [
    {
      socketKey: "lock/shipyard.equipment.wall-locker",
      containerName: "Suit locker",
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
    "70663bc2f13863f5ffc85df7dc56b4777464db45acba7518c6729c454fd267c3",
  flightDefinitionSha256:
    "4f6ec3ae2869804714b2b54a68b576dff7a2ddf0f801fb344aaa4a1da4b9f1da",
  description: "Teal (Orion Crest courier, size S, plan r3)",
  issueStock: [
    {
      socketKey: "lock/cabin.locker.suit",
      containerName: "Suit locker",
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
    "d77b298634634c7fa41ca4b7977d7ada727bdde649659186ad4a8ea43e533662",
  flightDefinitionSha256:
    "a6f2580268ce830b0efdc4529c293d30783cbad2cd41fb5b0e0527bd3cac2346",
  description: "Wayfarer (Orion Crest explorer, size M, plan r3)",
  // The first locker of the suit bay. All others stay empty.
  issueStock: [
    {
      socketKey: "suit/cabin.locker.suit",
      containerName: "Suit locker",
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
    "a9de1782a5108b622f7bca363d2af7f6b31b47c91018ae3ca504384d9a55f81e",
  flightDefinitionSha256:
    "a6d732e40281cbfdabd7eacd99888cb2f94dec77fee14160a988812933045cca",
  description: "High Pad (Riftjack missile ship, size M, plan r5)",
  // The locker in the boarding lock. All others stay empty.
  issueStock: [
    {
      socketKey: "lock/shipyard.equipment.wall-locker",
      containerName: "Suit locker",
      kit: "eva-suit",
    },
  ],
  issueEmptyStorage: true,
};

const planPin = (
  prefabId: string,
  blueprintSha256: string,
  flightDefinitionSha256: string,
  description: string,
  /** The first locker by the airlock. */
  suitLocker: string,
): PinnedPrefabShip => ({
  prefabId,
  catalogRevision: "ship-components-v1@4",
  blueprintSha256,
  flightDefinitionSha256,
  description,
  issueStock: [
    {
      socketKey: suitLocker,
      containerName: "Suit locker",
      kit: "eva-suit",
    },
  ],
  issueEmptyStorage: true,
});
/**
 * The other ships with a new plan (#886), only issued by an operator. Each comes with one space suit
 * and is empty otherwise. A change of a plan: see `AU_LUMEN_PIN`.
 */
export const SHIP_PLAN_PINS: readonly PinnedPrefabShip[] = [
  planPin(
    "fed.s.petrel-plan",
    "dc3cc7558c89dca08aaa18d225bb5ee71aaddd7f550bb53cbb4779d49a73199c",
    "46751bee8e9f9ad730ef00bcec01e34df230fbdde594f351afafed0c1cbb3bca",
    "Petrel (Orion Crest survey cutter, size S, plan r5)",
    "lock/cabin.locker.suit",
  ),
  planPin(
    "rj.s.jackal-plan",
    "38bcecc09a957a78969f81907d0e816bffe08c7f200ac6498999b6e051c72e6e",
    "d12982a18e8312d1f882e5a7a682d9822783f57885bea76e9f94379a623f6656",
    "Snaffler (Riftjack cutter, size S, plan r4)",
    "hold/shipyard.equipment.wall-locker",
  ),
  planPin(
    "cw.s.patrol-plan",
    "64a387967a0086623fcb388a3913b0da451e16996b7853a671ae31664e3d6de3",
    "7e6f25fdaa7bda749e8ed8e1383ad5ea152676b55cf3e4323d6418fe623798c2",
    "Tipstaff (Common Watch patrol, size S, plan r3)",
    "lock/cabin.locker.suit",
  ),
  planPin(
    "fed.m.crest-plan",
    "2308b30a7e6ec7068a8f827fd294cf7cf8fd5d72c029691496a678b615aae8a7",
    "8f9922d677c9a4ae4cc3d66c65b566dd9c9b5834d8b617be0e9e207a796c3cbf",
    "Sand Key (Orion Crest corvette, size M, plan r6)",
    "lock/cabin.locker.suit",
  ),
  planPin(
    "cw.m.cutter-plan",
    "50e8121808c9abe74b873e47cada6b2fc6fdb57dc2b5f07ead194cd632e40d2c",
    "21d89d563b9410d3e675015bf45ba6bc661f68626f96ec6127a76d853fba1025",
    "Long Watch (Common Watch cutter, size M, plan r6)",
    "lock/cabin.locker.suit",
  ),
  planPin(
    "fed.m.heron-plan",
    "4e90d79556c3dcbe08e3a28efdc80dd69f45e4d7dcec77857c1f31f623347442",
    "61e725420da2790539cff5535e943e15cf9a3170977ce400a359104a56dd5c22",
    "Heron (Orion Crest medical tender, size M, plan r5)",
    "bay/cabin.locker.suit",
  ),
  planPin(
    "au.m.crescent-plan",
    "b26ed0820f39ed6356d9ed7102115739a6c57c28b330ec14cc939e53ae1019a5",
    "4a560e4243c0a90e53db4ef44affad9e83c2d14f224c851eb87b8af95c6c1d6b",
    "Crescent (Aurelian envoy, size M, plan r4)",
    "suit/cabin.locker.suit",
  ),
  planPin(
    "ind.m.mule-plan",
    "69b76500784873bc473764a4b421c2999f688ee52124742c418670b375f7310e",
    "b59897dacaca9a8bcfa50352a8e8f2f6bcf848b6892034ffffead5a9c4db7767",
    "Rinsey (Frontier Guilds mining hauler, size M, plan r7)",
    "suit/cabin.locker.suit",
  ),
  planPin(
    "cry.m.shard-plan",
    "ced80df3f036b05a466549a4a361cd9fa2141479903bb296c33fa5ee8911ea61",
    "7d40b3daeff1a8dbd5b5d433efeca286f20d0393a93dbcbe805c2e76f53f0d2e",
    "Dulcian (Vitreous Choir envoy, size M, plan r5)",
    "lock/cabin.locker.suit",
  ),
  planPin(
    "fed.l.kestrel-plan",
    "043147037a38521b9964d0e447a74ec6e6ff0d3041b9eb3ad565899616d408e8",
    "72355c0e2cd7a610158944a776a7305232ca35a349f5e5f533eba1d919279517",
    "Lapwing (Orion Crest patrol frigate, size L, plan r5)",
    "lock/cabin.locker.suit",
  ),
  planPin(
    "fed.l.albatross-plan",
    "560259c5b108b43a387530f92b57a290a7792ea44161fa3ad6d2f2efa4cccd78",
    "4bb4c8722e4081d409d54348129f63a1326d503de3d36d401726a23226386619",
    "Albatross (Orion Crest freighter, size L, plan r5)",
    "suit/cabin.locker.suit",
  ),
  planPin(
    "fed.l.bastion-plan",
    "5a4fc64219582528b27e9813c0a21f01ed84d63639db727072d95f523190158f",
    "3e78a0d1b2ce584eebf86f53d61f6496638930527ef59bae7bd1e4f7929909b0",
    "Minots (Orion Crest frigate, size L, plan r4)",
    "lock/cabin.locker.suit",
  ),
  planPin(
    "rj.l.maw-plan",
    "0890d3c52e18ca05130f626f25c84a38d7b31aafbfeb1c21cd8c659d3d39547e",
    "48342ae5abb0d6d54f075b094ea632396129e6b862e96661c6f917de01f933f5",
    "Maw (Riftjack carrier raider, size L, plan r4)",
    "muster/cabin.locker.suit",
  ),
  planPin(
    "au.l.cathedral-plan",
    "b2791b25e9369d64595d100cbaeca48efb8636eb04a4baa9552c6d6d52478846",
    "0f396830e2f2dd7c398871ae793893985864248dfda5302751af3483e571a5c9",
    "Cathedral (Aurelian capital envoy, size L, plan r5)",
    "suit/cabin.locker.suit",
  ),
  // The shuttles of the other factions (#1036).
  planPin(
    "au.s.shuttle-plan",
    "4a349bfc3285c0fc9e91859d942f131e5e0670c0601efdca777a5ee28aecb6bc",
    "9807aa47a0b1dfa2d60cd28ec4c77b03187a5c804eba1bdfb73d90d1f225ae86",
    "Ligong (Aurelian shuttle, size S, plan r2)",
    "lock/shipyard.equipment.wall-locker",
  ),
  planPin(
    "rj.s.shuttle-plan",
    "50cace4364be2b58c745f628d7b801b4491911579b42dea0e5705980c7103f9f",
    "95dccb2e4703cfd81b7a1d4ea246455c120e16e6ff3290d7e038dc0055ea8749",
    "Cloy (Riftjack shuttle, size S, plan r3)",
    "lock/shipyard.equipment.wall-locker",
  ),
  planPin(
    "cw.s.shuttle-plan",
    "cd90dc39a503cf5371196b6391ddc8a0d6cc61cc1bf454974eafe0d5005588bf",
    "602f98755bcd54853339485d09e1613f898b8e997e185d275320687722654fff",
    "Provost (Common Watch shuttle, size S, plan r3)",
    "lock/shipyard.equipment.wall-locker",
  ),
  planPin(
    "ind.s.shuttle-plan",
    "cdf805b879cfbffb5fa6e91ecd05b74bba41a2f4a3af9e5686cff6c2f8a3bb43",
    "aae8ae99cc585c0b17afedce8b3a3906c9640093ad8b97379f9314466c72d2ea",
    "Telfer (Frontier Guilds shuttle, size S, plan r3)",
    "lock/shipyard.equipment.wall-locker",
  ),
  planPin(
    "cry.s.shuttle-plan",
    "fa112d8e7047a6ce6d0e45311a6dbd761b7a0c7da325f39e3c12b0d27be3070e",
    "809fefa04d93b27b5d622b8b373e56dfceee1f41eb669ab05d8a7fd5c2d08256",
    "Quint (Vitreous Choir shuttle, size S, plan r2)",
    "lock/shipyard.equipment.wall-locker",
  ),
  // The snub fighters (#434). They have no locker: the pilot comes aboard in a space suit.
  {
    prefabId: "fed.xs.fighter-plan",
    catalogRevision: "ship-components-v1@4",
    blueprintSha256:
      "b0429ba17331f86a5426b6e8908e4f4278fcc79bd86b81a0fd091ef69243c614",
    flightDefinitionSha256:
      "ddd0c3113b7b817be3bddbafc071209717b6a325447d4a71f387b2d2c1f0eceb",
    description: "Vireo (Orion Crest snub fighter, size XS, plan r2)",
  },
  {
    prefabId: "rj.xs.fighter-plan",
    catalogRevision: "ship-components-v1@4",
    blueprintSha256:
      "9fe6d9773e67e9fde2a434f2b7d12453ac0ab51a2707f41c47e2de2c8ae21c75",
    flightDefinitionSha256:
      "223ec808a2032d8111d7db566d55b2549719a1eabe1dc8cadc0b9b4fd15da93c",
    description: "Galloper (Riftjack snub fighter, size XS, plan r2)",
  },
  {
    prefabId: "au.xs.fighter-plan",
    catalogRevision: "ship-components-v1@4",
    blueprintSha256:
      "3229e165d671e0ac956f9ac99d0f6274ac49d11dcc00b16b03beb80d5569d899",
    flightDefinitionSha256:
      "a43c1c22b3c446f68a99acf32ef6982067cf83fed27dc23d88e5537b11c3bec2",
    description: "Elnath (Aurelian snub fighter, size XS, plan r2)",
  },
  {
    prefabId: "cw.xs.fighter-plan",
    catalogRevision: "ship-components-v1@4",
    blueprintSha256:
      "beb2ca15e7132c29b1be57e5947c069e2cd02513c1e7a7d0da0368c2048e4855",
    flightDefinitionSha256:
      "c17a4eac602ed82a3b3cde46fdf15622afbadd06892a0d93b67450acc10c5ecd",
    description: "Fifer (Common Watch snub fighter, size XS, plan r2)",
  },
  {
    prefabId: "ind.xs.fighter-plan",
    catalogRevision: "ship-components-v1@4",
    blueprintSha256:
      "8cad78896edecbf629cfe4f4b8eebb893ba7082fea26e36b3ad9c92058ac8ecd",
    flightDefinitionSha256:
      "4d2e360ab7c1f285c712a665fd09bcb49d8e31b9f71dec0a492fc5c42b244d3a",
    description: "Geevor (Frontier Guilds snub fighter, size XS, plan r2)",
  },
  {
    prefabId: "cry.xs.fighter-plan",
    catalogRevision: "ship-components-v1@4",
    blueprintSha256:
      "683c50cba09ddf3ca4733e8fd671e5fe3728537d8d2822e7125afef04b70165a",
    flightDefinitionSha256:
      "2ec418f91f77f2f6bb84ebbc0be1a85fe465c3628acdcb136168c6725173e867",
    description: "Gemshorn (Vitreous Choir snub fighter, size XS, plan r2)",
  },
];

/**
 * The first revision of the plans that got a cargo grid on 2026-12-25 (#1241). Ships already issued
 * keep it until an operator upgrades them. The plans are in `fixtures/<id>-r1.prefab.json`.
 */
export const SHIP_PLAN_R1_PINS: readonly PinnedPrefabShip[] = [
  planPin(
    "fed.m.heron-plan",
    "ba422d173c582c6f8d310b0e138e41020a1b521386af7650dccef89d0097dc15",
    "9b8fbf857046d2aea4a40f2a635afe173c196b17a1223efa2a9746f007f09691",
    "Heron (Orion Crest medical tender, size M, plan r1)",
    "bay/cabin.locker.suit",
  ),
  planPin(
    "au.s.lumen-plan",
    "72575ed96e0945c0c4195af93eca7bb69fd2d92db193844d4eae0a4169a4d36a",
    "d5daa8e0fe1fa22188000d793ded9b3277a670c8100e7aa1514432bae96927f3",
    "Lumen (Aurelian scout, size S, plan r1)",
    "lock/cabin.locker.suit",
  ),
  planPin(
    "cry.m.shard-plan",
    "945ffbb5f9d961a39bfa9d1574df75d33788fa106bb599e26fe8a7adfcfc267c",
    "d4e74c6b2e0b3c5fe3827220c354bda84ffd1b7a0a6f71a96cd81694c60b3649",
    "Dulcian (Vitreous Choir envoy, size M, plan r1)",
    "lock/cabin.locker.suit",
  ),
  planPin(
    "fed.s.petrel-plan",
    "63420adf214d8cdcc8fe91fc83664b250e193a263d764a71ec359374732d3a47",
    "c6e508a1291898598bc303d9d7eafd3557b4914192263b4d60efbcd020bf8c39",
    "Petrel (Orion Crest survey cutter, size S, plan r1)",
    "lock/cabin.locker.suit",
  ),
  planPin(
    "au.m.crescent-plan",
    "0d431b7f8b6339f7b91d894f812ffcd960a58e621a129fa7fe1ac9d959d62210",
    "4c8e600ef841aab64320df5ce046a028ae70f89058ce2ad3a12942ed0a0b2473",
    "Crescent (Aurelian envoy, size M, plan r1)",
    "suit/cabin.locker.suit",
  ),
  planPin(
    "cw.m.cutter-plan",
    "dba92b4ffde30a58ce649aa7fdad0a93e372f65c6cce09f32c73babd7bc3d273",
    "48dae2b5b95be6303ce0c0aaa87872b01714a8c41970a88b805977faecdcb22e",
    "Long Watch (Common Watch cutter, size M, plan r1)",
    "lock/cabin.locker.suit",
  ),
];

/** The designs that ships are built to today. Each comes with one empty crate (`first-crate.ts`); the
 * designs before them are only kept for the ships that exist. */
export const CURRENT_SHIP_PINS: readonly PinnedPrefabShip[] = [
  FED_WREN_PLAN_PIN,
  FED_SHUTTLE_PIN,
  FED_WAYFARER_PLAN_PIN,
  RJ_MARAUDER_PLAN_PIN,
  AU_LUMEN_PIN,
  ...SHIP_PLAN_PINS,
];

const planBefore = (
  prefabId: string,
  blueprintSha256: string,
  flightDefinitionSha256: string,
  description: string,
): PinnedPrefabShip => ({
  ...CURRENT_SHIP_PINS.find((pin) => pin.prefabId === prefabId)!,
  ...{ blueprintSha256, flightDefinitionSha256, description },
});
/**
 * The last revision of the plans that had magazines and missile racks. Weapons hold their rounds
 * themselves and load from the cargo grid (owner, 2026-12-25), so that room went to something else.
 * Ships already issued keep theirs until an operator upgrades them. The plans are in
 * `fixtures/<id>-r<revision>.prefab.json`. The Petrel had none; its bench was a computer.
 */
export const SHIP_PLAN_MAGAZINE_PINS: readonly PinnedPrefabShip[] = [
  planBefore(
    "fed.s.petrel-plan",
    "f8880525ac9ffe150b5d224487138f3224b1825ed579c7b54f4d600d09e10c76",
    "c6e508a1291898598bc303d9d7eafd3557b4914192263b4d60efbcd020bf8c39",
    "Petrel (Orion Crest survey cutter, size S, plan r2)",
  ),
  planBefore(
    "au.l.cathedral-plan",
    "605e50c25e9cc04a9dfa861fedca5b68992e61670e38437d29f6406d7730b5bf",
    "556592a0c761d8ccd8ed61fb4b9dda3c1e558364e7d69065ac1e6b3199645092",
    "Cathedral (Aurelian capital envoy, size L, plan r1)",
  ),
  planBefore(
    "au.m.crescent-plan",
    "302ffeaed891b33540ac225d73b80f8a941084db61577274267f297782f312eb",
    "4c8e600ef841aab64320df5ce046a028ae70f89058ce2ad3a12942ed0a0b2473",
    "Crescent (Aurelian envoy, size M, plan r2)",
  ),
  planBefore(
    "cw.m.cutter-plan",
    "2d0b066b2f26177521607405eceddb513b05f43ae50edaeba7f53797a821a83e",
    "48dae2b5b95be6303ce0c0aaa87872b01714a8c41970a88b805977faecdcb22e",
    "Long Watch (Common Watch cutter, size M, plan r2)",
  ),
  planBefore(
    "cw.s.patrol-plan",
    "6cb20dfd84a3be2d7834c64962e33e7f0019795d93ab037e49b0ab81c7f4042a",
    "124aff527ff662a07d3310e893afc81786a72ee854557ac36d20a8f96be9b3f9",
    "Tipstaff (Common Watch patrol, size S, plan r1)",
  ),
  planBefore(
    "cw.s.shuttle-plan",
    "27fb86dcbe82d680e0dbc46dfe374f036d765fbfeb29b0c3c532a36d2322fc81",
    "ac880c7c28d63df1923a16ceaba20a74c480818df7c7069c4ac62ec25bf96f81",
    "Provost (Common Watch shuttle, size S, plan r1)",
  ),
  planBefore(
    "fed.l.albatross-plan",
    "567a56011fb9d71f36b385777d16212a104de6acd0cf2c7781495d56cfd0561f",
    "253f7aa02e2645f6285eb7489692b3c5aacefde797bce3f510f996b5e961deb8",
    "Albatross (Orion Crest freighter, size L, plan r1)",
  ),
  planBefore(
    "fed.l.bastion-plan",
    "28272102bd8446e37e69c2b8dec2a21b208ce100d27ec17252ed496eaa5ec774",
    "5b3f256c32b905d9268d81f2f6bd320a7033a5d75ba2c004a24e979f47f2d90d",
    "Minots (Orion Crest frigate, size L, plan r1)",
  ),
  planBefore(
    "fed.l.kestrel-plan",
    "8e47f125b4dea2f1ff1d572d54db0c511ab62b3508b1905677911d4c9e577305",
    "3685e9a3926535a2bfeec2c2408d196bec839d4810f2dd08dd3ed734a76ba30f",
    "Lapwing (Orion Crest patrol frigate, size L, plan r1)",
  ),
  planBefore(
    "fed.m.crest-plan",
    "49bbc727f32d35ee097a5f5362c123ba768bf7284cd7bc1a6b435f640bbe2ed8",
    "880bff05e579b73809075dc97b6655de71982d7caf1ea9a33258c668d2ab4829",
    "Sand Key (Orion Crest corvette, size M, plan r1)",
  ),
  planBefore(
    "fed.m.heron-plan",
    "43265befc40fdcfdf29f24fa5316fb7d2b3c1aa7899d4a3d9a1de43546e4abb9",
    "f5758a7ed5fd142b0e62930582d7fff51fa4b5be7ed81c223ddeb5b738dda2c3",
    "Heron (Orion Crest medical tender, size M, plan r2)",
  ),
  planBefore(
    "fed.m.wayfarer-plan",
    "80393120c216a9e6eda312eb27d57c54acbaa23c168bc9ed82c9a0febff789ba",
    "c08ec42b310bff85d5e9b8fc86042c43298d08426e885864c771be004e55be7e",
    "Wayfarer (Orion Crest explorer, size M, plan r1)",
  ),
  planBefore(
    "fed.s.shuttle-plan",
    "2ad7d41116aa1483b62b0f8c9e11d2608876045fec811b1b29034a38a3e50ddb",
    "ed9c3c970011564b56502304702afe299da56c95036853e81b0018ea8b83ace3",
    "Curlew (Federation shuttle, size S, plan r1)",
  ),
  planBefore(
    "fed.s.wren-plan",
    "0ed65e9b408f4dc52de08a6aacdb44042c60a6822e0c8be720123e56f2364c5b",
    "07a8501620af7d25122e85af5bc5a15f6664c9db7c9f9054b30a9d57ca1e0246",
    "Teal (Orion Crest courier, size S, plan r1)",
  ),
  planBefore(
    "ind.m.mule-plan",
    "4b9c0a698d787febd99367fe132a334d189ab6b25f0c62f3ead278f03381651e",
    "3cea34ad839ddb133344fd17fb490dd3f910d4493105e0e0b0ec3855fc5346d8",
    "Rinsey (Frontier Guilds mining hauler, size M, plan r1)",
  ),
  planBefore(
    "ind.s.shuttle-plan",
    "0a6261f091569d697feca4c0936e7988ba82dd4c6c9d8767b52c2c698300089d",
    "08212f447463f9464d3a78a51579ea27d77520e96d72441a80d407e0ebe4e11c",
    "Telfer (Frontier Guilds shuttle, size S, plan r1)",
  ),
  planBefore(
    "rj.l.maw-plan",
    "0f116b3cbbc34dc663583e720d63db7cf4d81353f6aec8a9f3762a36fd7c2165",
    "68246b569d860d54d8c1001cc42e6602795f29403687be65fd6818de499e83b1",
    "Maw (Riftjack carrier raider, size L, plan r1)",
  ),
  planBefore(
    "rj.m.marauder-plan",
    "7a6882a1b7596295b83849e9aa2905d96afc68801087f9e90e104c10e5dcca50",
    "754de5cb90907b6a90420b690bf19f0804224be757467d45b5609b3f82e9ea3a",
    "High Pad (Riftjack missile ship, size M, plan r1)",
  ),
  planBefore(
    "rj.s.jackal-plan",
    "1552980dc01f17e57c2f876d47c6a5b48c76f189b45b8b09bcae8c924cdcc2be",
    "8bd4f4e88b4bb96f7f373f776bcacf30499bffa815a87fa3cc791a676529085b",
    "Snaffler (Riftjack cutter, size S, plan r1)",
  ),
  planBefore(
    "rj.s.shuttle-plan",
    "2e9eff36068a1188e455597c6197e9553587605581adfc01c7a3da4a3d290c75",
    "dfdce8efd0cb44e7ed5781ddd7962525df14e5ebce224e394a190b2f8fc5f607",
    "Cloy (Riftjack shuttle, size S, plan r1)",
  ),
];

/** The plans of release 47 in which a bunk or a seat was closed in. */
export const SHIP_PLAN_CLOSED_SEAT_PINS: readonly PinnedPrefabShip[] = [
  planBefore(
    "cw.m.cutter-plan",
    "e721d1a6868ca75d586f437253c4a78d8bd9d2189bdac6f713e6a51cc38d363c",
    "5bff802fd34e55883a3a04e9e7b6e56a499bffdbd7904d343a1f020982b3da3b",
    "Long Watch (Common Watch cutter, size M, plan r3)",
  ),
  planBefore(
    "ind.m.mule-plan",
    "325eb56df151dd9bd8b1605e751d8d02daea22901d7821da678b571a62f5bb0b",
    "e84555694cbd7eb067f6de1032cfda48d3289452f4a11eb5a20ad07df4ea5f65",
    "Rinsey (Frontier Guilds mining hauler, size M, plan r2)",
  ),
];

/** The plans before they got front lights and a spot light (#1717), and three of them a drone bay (#1241). Ships already issued keep theirs until an
 * operator upgrades them. */
export const SHIP_PLAN_UNLIT_PINS: readonly PinnedPrefabShip[] = [
  planBefore(
    "au.l.cathedral-plan",
    "d125b2e92c22003ad4ef0dd3b04eadd3d0a9ef3e7b407213dd0016ee92038494",
    "368efcc8b8ffa76079254d7998b9af9bfe7e0e9f81a02b3c934eab197ff1e43f",
    "Cathedral (Aurelian capital envoy, size L, plan r2)",
  ),
  planBefore(
    "au.m.crescent-plan",
    "68601013c14a69f79ab39096b14cb9b4c0567d1c03ce0deff5cb468d7b3fad8e",
    "df38ee3ea95d722b64a1e1b913fb2d3039c9c4564ed704473223ebb900673172",
    "Crescent (Aurelian envoy, size M, plan r3)",
  ),
  planBefore(
    "au.s.lumen-plan",
    "d4d2021e254e2821344f4ee0d15fa54b9d1533d9b3ef13c21ae0aef06b2e60df",
    "d5daa8e0fe1fa22188000d793ded9b3277a670c8100e7aa1514432bae96927f3",
    "Lumen (Aurelian scout, size S, plan r2)",
  ),
  planBefore(
    "au.s.shuttle-plan",
    "2711f5b6a2905f5a5f7c2145965017fe0d1c3c44112295d1d945eed179d0bea0",
    "0e5f1e1abe9d8ca03eac6da3c6b1099f75e6acb9e320f05a70370098b1636d3e",
    "Ligong (Aurelian shuttle, size S, plan r1)",
  ),
  planBefore(
    "au.xs.fighter-plan",
    "2dc4a18031a74d370b366dd55a1e0134daf74f406dbec3fdfc350e2895620f07",
    "f269acc53144a3f8ad86a272081ab43f19492ab4b374db0c6795474752a87bdd",
    "Elnath (Aurelian snub fighter, size XS, plan r1)",
  ),
  planBefore(
    "cry.m.shard-plan",
    "c2a4293ac9c8978235a334f224da13d9ac557643c04042450d53c110be030655",
    "968526aac514c773099c427667f0c80b3935ac1b65d3d50855de89ba9cd7843c",
    "Dulcian (Vitreous Choir envoy, size M, plan r2)",
  ),
  planBefore(
    "cry.s.shuttle-plan",
    "706db7714057389a7c42ffade27de38449707ff78c5805ebbad1630f75547408",
    "75cd17010c79536daf64558ee40da849c2f03caf73299fb0f92ddc4917611b1f",
    "Quint (Vitreous Choir shuttle, size S, plan r1)",
  ),
  planBefore(
    "cry.xs.fighter-plan",
    "f73399478f24cd3146d813556aa70ef22c53e76e01d8d51c127098e35b2de66e",
    "8b8d0b4c5f96b766995f023e501932a95e64e259d82ae9d290618fb378924548",
    "Gemshorn (Vitreous Choir snub fighter, size XS, plan r1)",
  ),
  planBefore(
    "cw.m.cutter-plan",
    "33a73acdd8beb5b78e51db8216f7f9f0d6506cd6c38569c1cb85c5d20e404209",
    "5bff802fd34e55883a3a04e9e7b6e56a499bffdbd7904d343a1f020982b3da3b",
    "Long Watch (Common Watch cutter, size M, plan r4)",
  ),
  planBefore(
    "cw.s.patrol-plan",
    "232d6011b9ab7843950272fff498cee6368b2c01038493bd6715495f8b77f3d4",
    "2c4785c7dd5e19414fc5d3eb286e063a7a8061ecbf143a710986232f430cdc45",
    "Tipstaff (Common Watch patrol, size S, plan r2)",
  ),
  planBefore(
    "cw.s.shuttle-plan",
    "410c66953ffb41302a711a32b0c193f282966843f95325aea47f4422788e5ff5",
    "80ae6989bdc4ef59c659ce49cd441db1064219f5b553b98ee57cba1e3d08d7f3",
    "Provost (Common Watch shuttle, size S, plan r2)",
  ),
  planBefore(
    "cw.xs.fighter-plan",
    "693e13dbd68cb103c73cee7d721961cbdaa72b4196e0038a167fcb1911f858bd",
    "b148d357d1f9a9c93aee7469bf06bbe58a39d20b5591651215d7daae922ee941",
    "Fifer (Common Watch snub fighter, size XS, plan r1)",
  ),
  planBefore(
    "fed.l.albatross-plan",
    "866cec4a2008b546c008d4fc9ceaa302ae158977ddac161bcc33ea12b507b1b6",
    "135480ed36759ec3a650cc4070ba13c723df5d53165e7495d3e7b14dcef491bf",
    "Albatross (Orion Crest freighter, size L, plan r2)",
  ),
  planBefore(
    "fed.l.bastion-plan",
    "1edd92dc922f390413ac4fbef35eab0fff7becf777b24738f6f81a9ed2bb31ce",
    "1ec2d9f7656464fe348707519e26ada13540efa424a59589b16a439045e7e8e7",
    "Minots (Orion Crest frigate, size L, plan r2)",
  ),
  planBefore(
    "fed.l.kestrel-plan",
    "61708fbd4454f372a4abae13c95b18f19acad11a5bd64992462cf9be6f3de72d",
    "65dd6ba84e546bb6aabc944c46f76c5fb5a81c08773252cb0c5dc60ef0291e5d",
    "Lapwing (Orion Crest patrol frigate, size L, plan r2)",
  ),
  planBefore(
    "fed.m.crest-plan",
    "6fd665d94ade84beb46e11f319263a29aaf03e8450c0c47cc0539181b433caf7",
    "a53304208084bd9f4e5e6c5e17140b14baadb09a91fd7dd730f60837c5a1ed3e",
    "Sand Key (Orion Crest corvette, size M, plan r2)",
  ),
  planBefore(
    "fed.m.heron-plan",
    "bba103295f7eb820ab4aa1926f16156b8f7b8c3b092ed734c4903bc57c008c34",
    "9b8fbf857046d2aea4a40f2a635afe173c196b17a1223efa2a9746f007f09691",
    "Heron (Orion Crest medical tender, size M, plan r3)",
  ),
  planBefore(
    "fed.m.wayfarer-plan",
    "df897d8be804bd159f178f8da8d19f8eb40a050fc4c786ca299ee930f2c9e8bc",
    "ddccacc4872dfff5d2785c7bd3dce4bf265da8b91a14d27ff10287ffd4dd8846",
    "Wayfarer (Orion Crest explorer, size M, plan r2)",
  ),
  planBefore(
    "fed.s.petrel-plan",
    "1730a1c9421a43b322456b2e5f3dc51eeac6b8d97976ba1bc0684f3ac6b3bbcf",
    "c6e508a1291898598bc303d9d7eafd3557b4914192263b4d60efbcd020bf8c39",
    "Petrel (Orion Crest survey cutter, size S, plan r3)",
  ),
  planBefore(
    "fed.s.shuttle-plan",
    "a3465eea3476655af97b5a0c0cb4a665ce163ba64c2f46d258635c1ca008165c",
    "cd0c3264fae92981a818bbf3cd6e04db49dd67fb641607b658dfebf941ad598b",
    "Curlew (Federation shuttle, size S, plan r2)",
  ),
  planBefore(
    "fed.s.wren-plan",
    "6150fc70c154afa428dd9b0607f17aacba23d6d29fbc9aa1a34fe802bb8d04cb",
    "951f1e051b8ebde8ef8a6bb749ad7e71b588f5638c0426ceffd6f580bc825306",
    "Teal (Orion Crest courier, size S, plan r2)",
  ),
  planBefore(
    "fed.xs.fighter-plan",
    "3869f7c53ae167c6a7a5fa3075f1ed3d351734ca8df184e87e6618d15ab1fdae",
    "e3b8f85092e9769b7aba6db999a81bc99c28649a7ceac72e96df7bb914a31e69",
    "Vireo (Orion Crest snub fighter, size XS, plan r1)",
  ),
  planBefore(
    "ind.m.mule-plan",
    "cb0f98da54aaa25fab5be60fb1c03f7697138b22e58b3a8472a16ed35b9978fd",
    "e84555694cbd7eb067f6de1032cfda48d3289452f4a11eb5a20ad07df4ea5f65",
    "Rinsey (Frontier Guilds mining hauler, size M, plan r3)",
  ),
  planBefore(
    "ind.s.shuttle-plan",
    "1a9c33b5f3037c0adea17639c0f630690d682f5a609f09136075510805755e8d",
    "124fba704a9b5cfa36bd3c59963013d9c8993511385693573d4180d24948a95a",
    "Telfer (Frontier Guilds shuttle, size S, plan r2)",
  ),
  planBefore(
    "ind.xs.fighter-plan",
    "9566f847af70c7b25e579deb0102ee4a0210e4322cfd2b6c294a533d2f8730d7",
    "799e5f31be7568df4f02fedcf63f9f157a42de8667772b2aeb085e3630cc2557",
    "Geevor (Frontier Guilds snub fighter, size XS, plan r1)",
  ),
  planBefore(
    "rj.l.maw-plan",
    "ed6123fdcf49051fd60dc5cbce891d236ddf4a04e2b0eb171531539f7864a652",
    "581eea292670aa842c213e5e3cb9f8166a6287a953fe203830f3fedf0db3ca6a",
    "Maw (Riftjack carrier raider, size L, plan r2)",
  ),
  planBefore(
    "rj.m.marauder-plan",
    "67a21f41d774ff77b612c19242b6287a883964f77b4fdb87cf3fab365dbc7b10",
    "97bab9b2433db8638ece68fbf932a62fef50ffb455854339306a5d5ba242867c",
    "High Pad (Riftjack missile ship, size M, plan r2)",
  ),
  planBefore(
    "rj.s.jackal-plan",
    "29d70488802c9240da4a8908bdf2291dce255f3faaeffbc5bfe6c7f0f473af49",
    "c34d7fb2fc6ede3986c6c89e3c525f65efb920077608d5db8eda97ab4a4a84f6",
    "Snaffler (Riftjack cutter, size S, plan r2)",
  ),
  planBefore(
    "rj.s.shuttle-plan",
    "eb008b6280ecbbbe90c0be2e9ba6503acfb5012131beb7e4f161581b6f907eb3",
    "3767df1bf1a4b22995edd6c96e4bdaad3cc865ecce76ad47521cf76e7cd85b1e",
    "Cloy (Riftjack shuttle, size S, plan r2)",
  ),
  planBefore(
    "rj.xs.fighter-plan",
    "264c6c58533b39ff14fa5e874cd48e7c4ca6329ed640dbf5fe160a5e3f95a50d",
    "36f7aaf5aa1dd5a5005a6401a8d00833dc2a46c3ad3233d25d62c0158e01a1fb",
    "Galloper (Riftjack snub fighter, size XS, plan r1)",
  ),
];

/** The plans before they got a shield, and the Shard before its emitter had a generator (#1881). Ships already
 * issued keep theirs until an operator upgrades them. */
export const SHIP_PLAN_UNSHIELDED_PINS: readonly PinnedPrefabShip[] = [
  planBefore(
    "fed.m.crest-plan",
    "1c35ac5681862edd4be399006fbf8b996f9c6dc586cecd51f3a1a3650c9e3863",
    "e76189fd21236a6d8557e9975af0863092620b843e3bdb59cd093d242e016646",
    "Sand Key (Orion Crest corvette, size M, plan r3)",
  ),
  planBefore(
    "cw.m.cutter-plan",
    "8f67962f6436f135906d6ccabe9cf9f35c32b0d46d1e65c325b86988667e3527",
    "f30fa79f44ea0e0b243782f74407ab73f4579688efe9ab7b6dc61db70dd0e8ea",
    "Long Watch (Common Watch cutter, size M, plan r5)",
  ),
  planBefore(
    "ind.m.mule-plan",
    "3d28319a131765638bab52b0875808bc875eb96565b9da7a3c3e88008b9fb07b",
    "db8f4f50fb106c7ae777a2ff43c7207b6a64e63d24dff24d9989b3016e761be9",
    "Rinsey (Frontier Guilds mining hauler, size M, plan r4)",
  ),
  planBefore(
    "rj.m.marauder-plan",
    "a5e14fe797e1983e8a35058a2c0463d94401eb156330c6da98401da3e39cd5aa",
    "4dd2269addce5b1068acf0298be0016ead15a6fd0468fee7e5b79e47b6226f77",
    "High Pad (Riftjack missile ship, size M, plan r3)",
  ),
  planBefore(
    "fed.l.albatross-plan",
    "840c4d6db8f75170cc5587c5ddb621848b718cfc1d157eead3d8ef7cc31ec8d1",
    "aa6e56f5b42426b6a7a769118a17d49d506523ef31c21397a520e61fe8328b72",
    "Albatross (Orion Crest freighter, size L, plan r3)",
  ),
  planBefore(
    "cry.m.shard-plan",
    "310d722ac13f3e974ae529864fa7efcc6f03f4b3fa6114f4b9449328bb9bed7e",
    "e6f8a4f334c3fb2d1e882a4d2fc870e0354bea7c43bcf91b80874d0ec5b1074f",
    "Dulcian (Vitreous Choir envoy, size M, plan r3)",
  ),
];

/** The plans whose workrooms, sickbays and locks were half empty (#2466). */
export const SHIP_PLAN_BARE_ROOM_PINS: readonly PinnedPrefabShip[] = [
  planBefore(
    "fed.m.crest-plan",
    "b2bc28b2d97527971d0accc5e4fb570cd06379162bbaa33a7dca0b70ff74a3ed",
    "8f9922d677c9a4ae4cc3d66c65b566dd9c9b5834d8b617be0e9e207a796c3cbf",
    "Sand Key (Orion Crest corvette, size M, plan r4)",
  ),
  planBefore(
    "fed.l.kestrel-plan",
    "0ffc4702be0a51c0f46b04361a0a40df30f38cf32a334c657eedb79c62b355b5",
    "72355c0e2cd7a610158944a776a7305232ca35a349f5e5f533eba1d919279517",
    "Lapwing (Orion Crest patrol frigate, size L, plan r3)",
  ),
  planBefore(
    "ind.m.mule-plan",
    "2eab38f5d5482a45488084d0e4d1436ed3571648117c3cc10fea8f568bced8a1",
    "b59897dacaca9a8bcfa50352a8e8f2f6bcf848b6892034ffffead5a9c4db7767",
    "Rinsey (Frontier Guilds mining hauler, size M, plan r5)",
  ),
  planBefore(
    "fed.m.heron-plan",
    "6be622b83982b23d831370d8c8b0ed9246dccb87476821d250b3dcb1e320f9f1",
    "61e725420da2790539cff5535e943e15cf9a3170977ce400a359104a56dd5c22",
    "Heron (Orion Crest medical tender, size M, plan r4)",
  ),
  planBefore(
    "cry.m.shard-plan",
    "27d8495be3bc85a9b450b14c409fc0f6c819539d1eab7985b51a7843d152954f",
    "7d40b3daeff1a8dbd5b5d433efeca286f20d0393a93dbcbe805c2e76f53f0d2e",
    "Dulcian (Vitreous Choir envoy, size M, plan r4)",
  ),
  planBefore(
    "au.l.cathedral-plan",
    "341bea2f5f146e8738cabc9eae022b967e18670232eb96078c6a664a643a5d7f",
    "0f396830e2f2dd7c398871ae793893985864248dfda5302751af3483e571a5c9",
    "Cathedral (Aurelian capital envoy, size L, plan r3)",
  ),
  planBefore(
    "fed.s.petrel-plan",
    "77706441eb14a6c785315aada1ebd27177b6d5bfca38bad098be9ff97f357c77",
    "46751bee8e9f9ad730ef00bcec01e34df230fbdde594f351afafed0c1cbb3bca",
    "Petrel (Orion Crest survey cutter, size S, plan r4)",
  ),
  planBefore(
    "rj.s.jackal-plan",
    "5a7f18ea9cb7f33d76a023a1484484e376168fb4e75e2b6fd52ea51f720aa179",
    "d12982a18e8312d1f882e5a7a682d9822783f57885bea76e9f94379a623f6656",
    "Snaffler (Riftjack cutter, size S, plan r3)",
  ),
];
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
  ...SHIP_PLAN_PINS,
];

/** A design from before the ships of today. It is registered for the ships of it that still fly, and
 * no new ship begins with it. */
export const isEarlierPlan = (prefabId: string) =>
  REGISTERED_PREFAB_PINS.some((pin) => pin.prefabId === prefabId) &&
  !CURRENT_SHIP_PINS.some((pin) => pin.prefabId === prefabId);

export const ALBATROSS_R4_PIN = planBefore(
  "fed.l.albatross-plan",
  "b68f2d69f849ee0afd6985503f3742fff11941027c1db9f25eb44a3b059eace4",
  "df85a9c9031e08b4539151da72be35fbd50e09d02526860c7a4094b43a243307",
  "Albatross (Orion Crest freighter, size L, plan r4)",
);

/**
 * Earlier pinned revisions that `operator_upgrade_prefab_ship` may replace in place with the
 * registered pin of the same prefab (containers, items and the ship id are kept).
 */
/** The last revisions that carried fixed `cargo.standard.medium` furniture crates (#3135). */
export const SHIP_PLAN_FIXED_CRATE_PINS: readonly PinnedPrefabShip[] = [
  planBefore(
    "fed.l.bastion-plan",
    "00575a3a68589f7a25cfcf0297d88f9a57f590074d553285c8f008e1dced008d",
    "3e78a0d1b2ce584eebf86f53d61f6496638930527ef59bae7bd1e4f7929909b0",
    "Minots (Orion Crest frigate, size L, plan r3)",
  ),
  planBefore(
    "au.l.cathedral-plan",
    "dbf6217c91386ae77fd9864bb7432bb9fdc8d06668b539d0d19a743563ba9add",
    "0f396830e2f2dd7c398871ae793893985864248dfda5302751af3483e571a5c9",
    "Cathedral (Aurelian capital envoy, size L, plan r4)",
  ),
  planBefore(
    "fed.m.crest-plan",
    "798b2cf44aa541f45ac5efe0c823d3195c475514a5ec3c7171cc7fd81cefcbf3",
    "8f9922d677c9a4ae4cc3d66c65b566dd9c9b5834d8b617be0e9e207a796c3cbf",
    "Sand Key (Orion Crest corvette, size M, plan r5)",
  ),
  planBefore(
    "fed.l.kestrel-plan",
    "12fbf64dc6a1465c31f69a7c5ef9ddb3dddfae16224eb5340fd764c3a66f649d",
    "72355c0e2cd7a610158944a776a7305232ca35a349f5e5f533eba1d919279517",
    "Lapwing (Orion Crest patrol frigate, size L, plan r4)",
  ),
  planBefore(
    "rj.m.marauder-plan",
    "ff111d74f441209f4294ca1e404c1b469e36c58fd6a944ad483064afb5853e1c",
    "a6d732e40281cbfdabd7eacd99888cb2f94dec77fee14160a988812933045cca",
    "High Pad (Riftjack missile ship, size M, plan r4)",
  ),
  planBefore(
    "rj.l.maw-plan",
    "805befe60d1568c78baf7c3827074b3b7421026db09fbc2c49dadd54f0d0330b",
    "48342ae5abb0d6d54f075b094ea632396129e6b862e96661c6f917de01f933f5",
    "Maw (Riftjack carrier raider, size L, plan r3)",
  ),
  planBefore(
    "ind.m.mule-plan",
    "bfb7e38d8cc52a30cf432154966a825d2462bc2bb35ed0fdf57c82d264b98d28",
    "b59897dacaca9a8bcfa50352a8e8f2f6bcf848b6892034ffffead5a9c4db7767",
    "Rinsey (Frontier Guilds mining hauler, size M, plan r6)",
  ),
];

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
  ...SHIP_PLAN_R1_PINS,
  ...SHIP_PLAN_MAGAZINE_PINS,
  ...SHIP_PLAN_CLOSED_SEAT_PINS,
  ...SHIP_PLAN_UNLIT_PINS,
  ...SHIP_PLAN_UNSHIELDED_PINS,
  ...SHIP_PLAN_BARE_ROOM_PINS,
  ALBATROSS_R4_PIN,
  ...SHIP_PLAN_FIXED_CRATE_PINS,
];
