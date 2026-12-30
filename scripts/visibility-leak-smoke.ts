import { sharedPane } from "./surface-damage-smoke";
import type { visitorRoomsSmoke } from "./visitor-rooms-smoke";
import { SHIP_ROLES } from "../packages/sim/src/passenger-admission";
/**
 * Visibility leak smoke (wiki `Architecture/Visibility and Interest Management`, hard rules 2 and
 * 6), run by scripts/smoke.ts against the isolated -smoke database over real websockets.
 *
 * An observer (B) whose ship is parked 50 m from the owner's ship (A) subscribes to EVERY public
 * view of the module. It must see A's exterior (pose, published hull id) through the exterior
 * views only, with exact column allowlists, and no row of any view may carry an identifier of A's
 * interior: A's character (crew position inside), deck, instance, containers, items, fittings or
 * stations. Direct subscriptions to the private base tables behind those views are rejected.
 */
import { spatialCell } from "../packages/sim/src/spatial-cells";
import { createConnectionResources } from "../packages/net/src/connection-resources";
import { crewSight } from "../packages/net/src/crew-sight";
import assert from "node:assert/strict";
import { operatorSql } from "./smoke-operator";
import type { ownerSql } from "./lifecycle-smoke";
import { DbConnection, tables } from "../packages/net/src/generated";
import { prefabExteriorAssetId } from "../packages/sim/src/ship-exterior";
import { STARTER_PREFAB, STARTER_CATALOG } from "./native-starter-smoke";
import { shipLogicModel } from "../packages/sim/src/ship-logic-model";

/** Public views allowed to name another player's ship, with their exact columns. */
const MOTION_COLUMNS = [
  "cellX",
  "cellY",
  "heading",
  "omega",
  "serverTick",
  "shipId",
  "systemId",
  "vx",
  "vy",
  "x",
  "y",
];
const MISSILE_COLUMNS = [
  ...["component", "id", "launchedMicros", "mountId", "payload", "sequence"],
  ...["shipId", "systemId", "updatedMicros", "variant", "vx", "vy", "x", "y"],
];
const IMPACT_COLUMNS = [
  ...["hit", "id", "impactMicros", "mountId", "payload", "radiusM"],
  ...["sequence", "shipId", "systemId", "x", "y"],
];
const SHOT_COLUMNS = [
  ...["activatedMicros", "barrelMask", "component", "distanceM", "hit", "key"],
  ...["localHeading", "mountId", "sequence", "shipId"],
];
const SHIELD_HIT_COLUMNS = [
  ...["absorbed", "activatedMicros", "key", "kind", "localX", "localY"],
  ...["offsetM", "sector", "sequence", "shipId", "strength"],
];
const EXHAUST_COLUMNS = ["levels", "redline", "shipId", "sources"];
const EXTERIOR_VIEWS: Record<string, readonly string[]> = {
  visibleShipMotion: MOTION_COLUMNS,
  ownFlightCalls: ["credits", "kind", "reachM", "seconds", "shipId", "since"],
  visibleSensorPings: [
    "holdSeconds",
    "id",
    "rangeM",
    "shipId",
    "speedMs",
    "startMicros",
    "systemId",
    "x",
    "y",
  ],
  nearShipMotion: MOTION_COLUMNS,
  nearShipExhaust: EXHAUST_COLUMNS,
  visibleShipDescriptions: [
    "appearanceRevision",
    "displayName",
    "publishedExteriorAssetId",
    "shipId",
  ],
  visibleShipSystemEffects: ["power", "shipId"],
  visibleSurfaceDamage: [
    "deckId",
    "id",
    "marks",
    "panes",
    "roomId",
    "shipId",
    "side",
  ],
  visibleShipWounds: ["shipId", "wounds"],
  nearShipWounds: ["shipId", "wounds"],
  nearMissiles: MISSILE_COLUMNS,
  nearOrdnanceImpacts: IMPACT_COLUMNS,
  nearShipShots: SHOT_COLUMNS,
  nearShieldImpacts: SHIELD_HIT_COLUMNS,
  ownShipOrdnance: ["id", "shipId"],
  visibleShipExhaust: EXHAUST_COLUMNS,
  visibleShipLamps: ["front", "out", "shipId", "spot"],
  visibleShipLampAims: ["heading", "shipId"],
  visibleActuatorExhaust: ["key", "redline", "shipId", "sourceId", "throttle"],
  visibleShipLightning: [
    "caught",
    "hitMicros",
    "localX",
    "localY",
    "result",
    "seed",
    "shipId",
    "startMicros",
    "x",
    "y",
  ],
  visibleShipLogic: [
    "deviceId",
    "endsMicros",
    "key",
    "kind",
    "light",
    "open",
    "pressedMicros",
    "shipId",
    "state",
  ],
};
/** They take a pass and answer nothing without one: `areaPassSmoke`. */
export const PASS_VIEWS = [
  "areaShipMotion",
  "areaShipExhaust",
  "areaMissiles",
  "areaOrdnanceImpacts",
  "areaShipShots",
  "areaShieldImpacts",
  "areaShipWounds",
  "roomCrew",
  "roomLooks",
  "roomActions",
  "roomEffects",
  "roomDrones",
];
/** Every view that can be asked for as it is. */
export const PLAIN_VIEWS = (
  Object.keys(tables) as (keyof typeof tables)[]
).filter((key) => !PASS_VIEWS.includes(key));
/** Blueprint-derived flight source ids (never fitting UUIDs). */
const PREFAB_SOURCE = /^mount-[A-Za-z0-9][A-Za-z0-9._-]*(#[A-Za-z0-9._-]+)?$/;
/** Private base tables behind the interior and exterior views; never directly subscribable. */
const PRIVATE_TABLES = [
  "ship_arrival",
  "ship_arrival_rocks",
  "merchant_captain",
  "captain_memory",
  "faction_purse",
  "character_background",
  "chat_line",
  "chat_writer",
  "station_beam_job",
  "station_cargo_release",
  "station_crate",
  "own_station",
  "station_attack_report",
  "station_found",
  "player_limit",
  "player_line_state",
  "slow_steps",
  "player_place",
  "waiting_proof",
  "character_fact",
  "character_lead",
  "active_reading",
  "active_hearing",
  "ship",
  "character",
  "construction_instance",
  "construction_instance_head",
  "construction_deck",
  "construction_location",
  "game_ship_access",
  "player_trade",
  "trade_decline",
  "trade_notice",
  "trade_record",
  "inventory_item",
  "inventory_container",
  "ship_world_motion",
  "ship_service_route",
  "ship_service_route_receipt",
  "ship_service_feedthrough",
  "ship_component_damage",
  "ship_voxel_damage",
  "hand_repair",
  "ship_repair_bay",
  "lock_session",
  "lock_circuit",
  "area_warning",
  "station_standing",
  "lock_focus",
  "lock_restock",
  "lock_taking",
  "lock_work",
  "lock_wear",
  "broken_lock",
  "access_card",
  "access_pass",
  "property_lock",
  "station_camera_watch",
  "witness_report",
  "ship_witness",
  "giant_asteroid",
  "giant_asteroid_plan",
  "giant_discovery",
  "station_state",
  "supply_stock",
  "pirate_base",
  "station_delivery",
  "character_job",
  "station_screen_pick",
  "station_screen_watch",
  "station_screen_room",
  "ship_place",
  "ship_rock_ahead",
  "space_contacts",
  "ship_vicinity",
  "view_mark",
  "system_visit",
  "world_system",
  "transit_gate_structure",
  "station_outlook",
  "character_station_map",
  "station_sight",
  "station_crane",
  "factory_crane",
  "station_crane_orders",
  "scanner_mark_key",
  "salvage_door",
  "salvage_intake",
  "ship_sensor_ping",
  "ship_sensor_returns",
  "ship_sensor_window",
  "lasting_secret",
  "area_pass_switch",
  "crew_pass_switch",
  "crew_ready",
  "roster_arrival",
  "crew_pass_group",
  "crew_spot",
  "crew_spot_room",
  "station_seen",
  "watch_signal_state",
  "ship_area",
  "area_ready",
  "asteroid_rock_state",
  "asteroid_rock_piece",
  "ship_power_level",
  "ship_burner_shown",
  "ship_burner_meter",
  "ship_fuel_shown",
  "ship_fuel_meter",
  "ship_power_meter",
  "ship_ping_charge",
  "room_fire",
  "surface_damage",
  "hull_marks_shown",
  "fire_spray",
  "ship_instruments",
  "ship_reactor_start",
  "ship_tanks_shown",
  "ship_jets_shown",
  "ship_engines_shown",
  "ship_plumes",
  "scanner_sight",
  "ship_motion",
  "world_step",
  "ship_run",
  "ship_running",
  "ship_running_dark",
  "ship_lamps",
  "ship_lamp_aim",
  "ship_lamp_wish",
  "ship_cover",
  "ship_screen",
  "screen_use",
  "character_struck",
  "ship_charge",
  "ship_running_order",
  "construction_flight_fitting",
  "station",
  "ship_logic_state",
  "ship_logic_timer",
  "ship_missile_flight",
  // X-2 pinned definitions: pins are per item; definitions are served through the public view.
  "inventory_item_pin",
  "content_definition",
];
/** X-2 `published_item_definitions`: public game content by design, exact columns. */
const PUBLISHED_ITEM_DEFINITION_COLUMNS = [
  "definitionId",
  "definitionRef",
  "kind",
  "payloadJson",
  "revision",
  "sha256",
  "status",
];
const ITEM_PIN_COLUMNS = [
  "definitionId",
  "itemId",
  "itemRevision",
  "weaponRevision",
];

type Sql = ReturnType<typeof ownerSql>;
type Db = Record<
  string,
  { iter(): Iterable<Record<string, unknown>> } | undefined
>;
const json = (v: unknown) =>
  JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));

/** Identifier-like strings in every `own_*` row a connection holds. */
function ownIdentifiers(c: DbConnection): Set<string> {
  const db = c.db as unknown as Db;
  const out = new Set<string>();
  for (const key of Object.keys(tables)) {
    if (!key.startsWith("own")) continue;
    for (const row of db[key]?.iter() ?? [])
      for (const [column, value] of Object.entries(row))
        if (
          typeof value === "string" &&
          value.length >= 8 &&
          (column === "id" ||
            /Id$/.test(column) ||
            /^[0-9a-f-]{32,}$/i.test(value))
        )
          out.add(value);
  }
  return out;
}

/**
 * X-2 `published_item_definitions` is public by design: exact columns, only published or retired
 * item/weapon revisions. `own_item_definition_pins` holds only the observer's own items and what
 * lies in the crates of its own ship, near or far, never the owner's (or anyone else's) pins. The
 * tables say where an item lies, not another view.
 */
function checkItemDefinitionViews(
  spy: DbConnection,
  observer: DbConnection,
  owner: DbConnection,
  sql: Sql,
) {
  const published = [...spy.db.publishedItemDefinitions.iter()];
  for (const row of published) {
    assert.deepEqual(
      Object.keys(row).sort(),
      PUBLISHED_ITEM_DEFINITION_COLUMNS,
      "published_item_definitions exposes only its public columns",
    );
    assert(
      row.status === "published" || row.status === "retired",
      `published_item_definitions: no draft rows (${row.status})`,
    );
    assert(
      (row.kind === "item" || row.kind === "weapon") &&
        row.definitionRef.startsWith(`${row.kind}:`),
      `published_item_definitions: item and weapon definitions only (${row.definitionRef})`,
    );
  }
  const observerShips = [...observer.db.ownShips.iter()].map((ship) => ship.id);
  assert.equal(observerShips.length, 1, "the observer has one ship");
  const observerRoots = new Set(
    sql(
      ["container_id"],
      `inventory_container_scope WHERE instance_id = '${observerShips[0]}'`,
    ).map((row) => String(row.container_id)),
  );
  const observerItems = new Set([
    ...[...observer.db.ownInventoryItems.iter()].map((i) => i.id),
    ...sql(["item_id", "root_container_id"], "inventory_item_membership")
      .filter((row) => observerRoots.has(String(row.root_container_id)))
      .map((row) => String(row.item_id)),
  ]);
  const ownerItems = new Set(
    [...owner.db.ownInventoryItems.iter()].map((i) => i.id),
  );
  assert(ownerItems.size > 0, "the owner holds items whose pins could leak");
  const pins = [...spy.db.ownItemDefinitionPins.iter()];
  for (const pin of pins) {
    assert.deepEqual(
      Object.keys(pin).sort(),
      ITEM_PIN_COLUMNS,
      "own_item_definition_pins exposes only its columns",
    );
    assert(
      observerItems.has(pin.itemId) && !ownerItems.has(pin.itemId),
      `own_item_definition_pins: only the observer's own pins (${pin.itemId})`,
    );
  }
  return { published, pins };
}

/**
 * X-2 pass after the item-definition smoke has published revisions and pinned other players'
 * items: a fresh observer session sees public definitions and its own pins only.
 */
export async function itemDefinitionLeakSmoke(options: {
  host: string;
  database: string;
  owner: DbConnection;
  observer: DbConnection;
  observerToken: string;
  /** Reads any table, as the database owner. */
  sql: Sql;
  wait: (fn: () => boolean, label: string) => Promise<void>;
}) {
  let applied = false;
  const spy = DbConnection.builder()
    .withUri(options.host)
    .withDatabaseName(options.database)
    .withToken(options.observerToken)
    .onConnect((c) => {
      c.subscriptionBuilder()
        .onApplied(() => (applied = true))
        .subscribe([
          tables.publishedItemDefinitions,
          tables.ownItemDefinitionPins,
        ]);
    })
    .build();
  try {
    await options.wait(() => applied, "observer subscribed to X-2 views");
    const { published, pins } = checkItemDefinitionViews(
      spy,
      options.observer,
      options.owner,
      options.sql,
    );
    assert(published.length > 0, "published item definitions are public");
    return {
      publishedItemDefinitions: published.length,
      observerItemPins: pins.length,
    };
  } finally {
    spy.disconnect();
  }
}

export async function visibilityLeakSmoke(options: {
  host: string;
  database: string;
  /** The owner whose interior must not leak (A). */
  owner: DbConnection;
  /** The observer's own connection (B), used to exclude identifiers both legitimately share. */
  observer: DbConnection;
  observerToken: string;
  /** Reads any table, as the database owner. */
  sql: Sql;
  wait: (fn: () => boolean, label: string) => Promise<void>;
}) {
  const { owner, observer, wait } = options;
  const ownShip = [...owner.db.ownShips.iter()][0]!;
  const actor = [...owner.db.ownCharacters.iter()][0]!;
  const biography = {
    characterId: actor.id,
    story: "medic",
    faction: "riftjack",
    operationId: "smoke-background",
  };
  await owner.reducers.chooseBackground(biography);
  await owner.reducers.chooseBackground(biography);
  await wait(
    () =>
      [...owner.db.ownBackground.iter()].some(
        (row) => row.characterId === actor.id && row.story === biography.story,
      ),
    "owner sees chosen biography",
  );
  const [own] = observer.db.ownBackground.iter();
  assert(
    own && own.characterId !== actor.id && !own.story && !own.faction,
    "another character's background stays private",
  );
  await assert.rejects(observer.reducers.chooseBackground(biography));
  const access = [...owner.db.ownGameShipAccess.iter()].find(
    (a) => a.shipId === ownShip.id,
  );
  assert(access, "the owner's prefab ship has game-ship access");
  assert(
    ![...observer.db.ownLockPanel.iter()].some((row) =>
      row.target.includes(ownShip.id),
    ),
    "foreign locks do not leave the server",
  );
  const shared = ownIdentifiers(observer);
  const secrets = [...ownIdentifiers(owner)].filter(
    (v) => v !== ownShip.id && !shared.has(v),
  );
  // The owner's interior identifiers the observer must never receive.
  for (const required of [actor.id, access.deckId])
    assert(
      secrets.includes(required),
      `interior identifier tracked: ${required}`,
    );
  assert(
    secrets.length >= 4,
    `owner interior identifiers collected (${secrets.length})`,
  );

  // A separate observer session subscribed to every public view of the module.
  let applied = false;
  let failure: string | undefined;
  const spy = DbConnection.builder()
    .withUri(options.host)
    .withDatabaseName(options.database)
    .withToken(options.observerToken)
    .onConnect((c) => {
      c.subscriptionBuilder()
        .onApplied(() => (applied = true))
        .onError((ctx) => (failure = String(ctx.event ?? "error")))
        .subscribe(PLAIN_VIEWS.map((key) => tables[key]) as never);
    })
    .build();
  try {
    await wait(() => applied || !!failure, "observer subscribed to every view");
    assert(!failure, `every public view is subscribable: ${failure}`);
    assert.equal(
      spy.db.ownFlightCalls.count(),
      0n,
      "no radio traffic from outside the observer's contacts",
    );
    assert.equal(
      spy.db.visibleBusyScreens.count(),
      0n,
      "a remote observer receives no screen activity",
    );
    assert(
      ![...spy.db.ownGiantDiscoveries.iter()].some(
        (row) => row.characterId === actor.id,
      ),
      "a survey fix stays with the character who saw it",
    );
    assert(
      ![...spy.db.ownShipCargoContainers.iter()].some(
        (c) => c.shipId === ownShip.id,
      ),
      "another ship's cargo and hold crane trips stay private",
    );
    assert.equal(
      [...spy.db.ownPlayerPlace.iter()].length,
      0,
      "an admitted observer sees no waiting places",
    );
    assert.deepEqual(
      [...spy.db.ownStarSystems.iter()].map((row) => [
        ...[row.id, row.visited],
        Object.keys(row).sort().join(),
      ]),
      [
        [
          [...spy.db.ownWorldAdmission.iter()][0]?.systemId,
          true,
          "bodiesJson,id,law,name,radiusM,star,visited,x,y",
        ],
      ],
      "the chart of the stars holds only the system where the observer is",
    );
    assert.equal(
      spy.db.ownStarLanes.count(),
      0n,
      "no lane is told to somebody who knows no gate",
    );
    const db = spy.db as unknown as Db;
    await wait(
      () =>
        !!spy.db.visibleShipMotion.shipId.find(ownShip.id) &&
        !!spy.db.visibleShipDescriptions.shipId.find(ownShip.id),
      "the owner's ship exterior is perceived",
    );
    assert(
      ![...spy.db.ownShipInstruments.iter()].some(
        (row) => row.shipId === ownShip.id,
      ),
      "seeing the exhaust grants no access to the ship's instruments",
    );
    // Exterior visible: pose and published hull, exact columns.
    const motion = spy.db.visibleShipMotion.shipId.find(ownShip.id)!;
    assert(
      Math.hypot(motion.x - ownShip.x, motion.y - ownShip.y) < 5,
      "exterior pose matches the owner's ship",
    );
    const description = spy.db.visibleShipDescriptions.shipId.find(ownShip.id)!;
    assert.equal(
      description.publishedExteriorAssetId,
      prefabExteriorAssetId(STARTER_PREFAB.id),
      "the hull is named by its published prefab exterior",
    );
    assert(description.appearanceRevision > 0n, "prefab revision named");
    // Rows AND columns: every view, every row.
    const checked: Record<string, number> = {};
    for (const key of Object.keys(tables)) {
      const rows = [...(db[key]?.iter() ?? [])];
      checked[key] = rows.length;
      for (const row of rows) {
        const text = json(row);
        for (const secret of secrets)
          assert(
            !text.includes(secret),
            `${key} leaks an interior identifier of another player's ship: ${text}`,
          );
        if (!text.includes(ownShip.id)) continue;
        const columns = EXTERIOR_VIEWS[key];
        assert(
          columns,
          `${key} names another player's ship outside the exterior views: ${text}`,
        );
        assert.deepEqual(
          Object.keys(row).sort(),
          [...columns],
          `${key} exposes only its exterior columns`,
        );
        if (key === "visibleShipLogic") {
          const model = shipLogicModel(STARTER_PREFAB, STARTER_CATALOG)!;
          const publicDoor = model.doors.some(
            (door) => door.exterior && door.deviceId === row.deviceId,
          );
          const publicButton = model.panels.some(
            (panel) =>
              panel.side === "exterior" && panel.deviceId === row.deviceId,
          );
          assert(
            (publicDoor && row.kind === "door") ||
              (publicButton && row.kind === "button"),
            "only immutable exterior slots, never inner doors/buttons/controllers",
          );
          assert.equal(
            row.key,
            `${ownShip.id}/${row.deviceId}`,
            "public device key contains only the ship and immutable exterior slot",
          );
          assert.equal(row.endsMicros, 0n, "private cycle timer is redacted");
          assert.equal(
            row.pressedMicros,
            0n,
            "private press timer is redacted",
          );
          if (publicButton)
            assert.equal(
              row.state,
              row.light,
              "button exposes only its public light",
            );
        }
      }
    }
    assert.equal(
      checked.visibleCaptains,
      0,
      "No captain locations away from a station",
    );
    for (const key of [
      "currentInteriorCrew",
      "visibleCrewPresentation",
      "visibleEvaBodies",
    ])
      assert(
        ![...(db[key]?.iter() ?? [])].some((r) => json(r).includes(actor.id)),
        `${key}: no crew body from inside another player's ship`,
      );
    // Interior logic is occupied-ship-only; nearby exterior slots were strictly
    // qualified above. Suit state remains the observer's own only.
    const observerShip = [...observer.db.ownShips.iter()][0]!.id;
    const observerActor = [...observer.db.ownCharacters.iter()][0]!.id;
    assert(
      [...spy.db.ownSensorPing.iter()].every(
        (row) => row.shipId === observerShip,
      ),
      "only the pilot sees scanner readiness",
    );
    assert.equal(
      spy.db.visibleSensorPings.count(),
      0n,
      "no pulse before a pilot sends it",
    );
    await assert.rejects(observer.reducers.sensorPing({ shipId: ownShip.id }));
    const logic = [...spy.db.visibleShipLogic.iter()];
    assert(
      logic.every((r) => r.shipId === observerShip || r.shipId === ownShip.id),
      "visible_ship_logic: occupied interior or qualified nearby exterior only",
    );
    assert(
      [...spy.db.ownEvaSuit.iter()].every(
        (r) => r.characterId === observerActor,
      ),
      "own_eva_suit: only the observer's own suit",
    );
    assert(
      [...spy.db.ownIncomingMissiles.iter()].every(
        (r) => r.shipId === observerShip,
      ),
      "own_incoming_missiles: only the observer's own ship",
    );
    // #1786: from aboard, wrecks in space are seen, not what is in them.
    assert(
      [...spy.db.visibleSalvageContainers.iter()].every(
        (row) =>
          (row.kind === "ore_chunk" && !row.shipId) ||
          (!row.oreRock && !row.looseKg),
      ),
      "visible_salvage_containers: never disclose the mass or origin of enclosed cargo",
    );
    const aboard = new Set(
      [...spy.db.visibleSalvageContainers.iter()]
        .filter((r) => r.shipId === observerShip)
        .map((r) => r.id),
    );
    assert(
      [...spy.db.visibleSalvageItems.iter()].every((r) =>
        aboard.has(r.salvageId),
      ),
      "visible_salvage_items: only what lies on the observer's own deck",
    );
    // X-2 pinned definitions: published content public, pins own-only.
    const { published, pins } = checkItemDefinitionViews(
      spy,
      observer,
      owner,
      options.sql,
    );
    // Different decks in different ships. Radio fences both preceding private lines.
    const chat = async (channel: string, body: string, target = "") => {
      await owner.reducers.sendChat({ channel, body, target, replyTo: "" });
      await new Promise((resolve) => setTimeout(resolve, 550));
    };
    const { localX, localY } = [...owner.db.ownCharacters.iter()].find(
      (row) => row.id === actor.id,
    )!;
    await owner.reducers.setCrewWork({
      ...{ kind: "type", x: localX, y: localY, heightM: 1 },
    });
    await chat("say", "nearby");
    await chat("ship", "aboard {skill:brace}");
    await chat("radio", "calling");
    await wait(
      () => [...spy.db.ownChat.iter()].some((r) => r.channel === "radio"),
      "radio in range",
    );
    assert(
      ![...spy.db.visibleCrewWork.iter()].some(
        (row) => row.characterId === actor.id,
      ),
      "visible_crew_work: no hands at work inside another player's ship",
    );
    assert.equal(
      spy.db.visibleCrewCarry.count(),
      0n,
      "visible_crew_carry: no loads inside another player's ship",
    );
    const received = [...spy.db.ownChat.iter()];
    assert.equal(received.length, 1);
    assert.deepEqual(received[0], {
      id: received[0]!.id,
      channel: "radio",
      name: actor.name,
      body: "calling",
      speaker: "",
      sentMicros: received[0]!.sentMicros,
      own: false,
    });
    await observer.reducers.sendChat({
      channel: "ignore",
      target: actor.name,
      body: "",
      replyTo: "",
    });
    await chat("radio", "ignored {skill:brace}");
    await chat(
      "whisper",
      "ignored",
      [...observer.db.ownCharacters.iter()][0]!.name,
    );
    await wait(
      () => [...spy.db.ownChat.iter()].some((r) => r.channel === "system"),
      "ignore set",
    );
    assert(
      ![...spy.db.ownChat.iter()].some((r) => r.body.startsWith("ignored")),
    );
    assert.equal(
      spy.db.ownChatLinks.count(),
      0n,
      "private and ignored links stay private",
    );
    // A private attack report predates login. The observer is subscribed to
    // every view. Removing ownership must end delivery even with the report left.
    const write = (query: string) =>
      operatorSql(options.host, options.database, query);
    // A visitor can follow the incoming load just through the threshold.
    // Its crate, the item and the pilot's reason for waiting stay private.
    const pile = crypto.randomUUID(),
      item = crypto.randomUUID();
    const here = { x: motion.x + 25, y: motion.y },
      cell = spatialCell(here);
    const payload = JSON.stringify({
      shipId: ownShip.id,
      mountId: "tractor",
      kind: "beam",
      doorId: "hold-outer",
      phase: "inside",
      points: [3, 2, 1, 0].map((x, s) => ({ x, y: 0, h: 1, s })),
    });
    const load = () => spy.db.visibleSalvageContainers.id.find(pile);
    try {
      write(
        `INSERT INTO inventory_item (id, character_id, definition_id, container_id, equipment_slot, x, y, rotated, quantity, grade) VALUES ('${item}', '', 'medkit', '${pile}', '', 0, 0, false, 1, 1)`,
      );
      write(
        `INSERT INTO salvage_container (id,kind,source_id,source_name,system_id,ship_id,deck_id,x,y,cell_x,cell_y,container_id,expires_micros,revision,theme,debris) VALUES ('${pile}','loot_crate','','Smoke','${motion.systemId}','','',${here.x},${here.y},${cell.cellX},${cell.cellY},'${pile}',${(Date.now() + 600000) * 1000},1,'','')`,
      );
      write(
        `INSERT INTO salvage_intake (salvage_id,ship_id,revision,character_id,door_id,start_micros,end_micros,path,notice,transfer) VALUES ('${pile}','${ownShip.id}',1,'${actor.id}','hold-outer',1,2,'${payload}','Seal suits','')`,
      );
      await wait(() => !!load()?.pullPath, "visitor sees the tow");
      assert.equal(load()!.pullNotice, "");
      assert.equal(JSON.parse(load()!.pullPath).points.length, 3);
      assert(
        ![...spy.db.visibleSalvageItems.iter()].some((row) => row.id === item),
      );
      write(
        `UPDATE salvage_container SET x=500000, cell_x=500000 WHERE id='${pile}'`,
      );
      await wait(() => !load(), "leaving sight removes the tow");
    } finally {
      write(`DELETE FROM salvage_intake WHERE salvage_id='${pile}'`);
      write(`DELETE FROM salvage_container WHERE id='${pile}'`);
      write(`DELETE FROM inventory_item WHERE id='${item}'`);
    }
    // Same open subscription throughout. A visible ship does not give the
    // observer its exact pulse origin if it emitted far out of sight.
    const erasePing = () =>
      write(`DELETE FROM ship_sensor_ping WHERE ship_id = '${ownShip.id}'`);
    const sendAt = (x: number) => {
      const at = BigInt(Date.now()) * 1000n;
      write(
        `INSERT INTO ship_sensor_ping (ship_id, id, system_id, x, y, start_micros, range_m, speed_ms, hold_seconds, loud_range_m, ready_micros, active, due_micros) VALUES ('${ownShip.id}', 'smoke-ping', '${motion.systemId}', ${x}, ${motion.y}, ${at}, 3000, 1500, 4, 6000, ${at + 12000000n}, true, ${at + 6000000n})`,
      );
    };
    try {
      sendAt(motion.x);
      await wait(
        () => !!spy.db.visibleSensorPings.shipId.find(ownShip.id),
        "nearby observer sees the wave",
      );
      assert.deepEqual(
        Object.keys(spy.db.visibleSensorPings.shipId.find(ownShip.id)!).sort(),
        EXTERIOR_VIEWS.visibleSensorPings,
      );
      assert(!spy.db.ownSensorPing.shipId.find(ownShip.id));
      erasePing();
      await wait(
        () => spy.db.visibleSensorPings.count() === 0n,
        "the wave ends",
      );
      sendAt(motion.x + 1800);
      // Fence the preceding write on this same subscription. The reader
      // must receive the refusal without acquiring the player's slot.
      await assert.rejects(
        spy.reducers.readStationAttack({ id: "no-such-report" }),
        /Account already playing/,
      );
      assert.equal(
        spy.db.visibleSensorPings.count(),
        0n,
        "a distant emission stays anonymous",
      );
    } finally {
      erasePing();
    }
    const notices = owner
      .subscriptionBuilder()
      .subscribe([tables.ownPlayerTrade]);
    try {
      write(
        `INSERT INTO trade_notice (character_id, id, message) VALUES ('${actor.id}', 'private-trade', 'Trade declined.')`,
      );
      await wait(
        () => owner.db.ownPlayerTrade.count() === 1n,
        "trade result for participant",
      );
      assert.equal(spy.db.ownPlayerTrade.count(), 0n);
      await owner.reducers.updatePlayerTrade({
        id: "private-trade",
        action: "dismiss",
        amount: 0n,
        itemId: "",
        revision: 0n,
      });
      await wait(
        () => owner.db.ownPlayerTrade.count() === 0n,
        "dismissal ends delivery",
      );
      assert.equal(spy.db.ownPlayerTrade.count(), 0n);
    } finally {
      notices.unsubscribe();
    }
    const station = "smoke-report-station";
    write(
      `INSERT INTO own_station (ship_id, character_id, owner_name, sold_by, created_micros, pad_reserve_spent) VALUES ('${station}', '${actor.id}', 'Owner', 'yard', 1, false)`,
    );
    const report = (at: number) =>
      write(
        `INSERT INTO station_attack_report (id, ship_id, character_id, started_micros) VALUES ('report-${at}', '${station}', '${actor.id}', ${at})`,
      );
    report(2);
    const subscription = owner
      .subscriptionBuilder()
      .subscribe([tables.ownStationAttacks]);
    try {
      await wait(
        () => owner.db.ownStationAttacks.count() === 1n,
        "past station attack for owner",
      );
      assert.deepEqual(
        [...owner.db.ownStationAttacks.iter()],
        [{ id: "report-2", shipId: station, startedMicros: 2n }],
      );
      assert.equal(spy.db.ownStationAttacks.count(), 0n);
      write(`DELETE FROM own_station WHERE ship_id = '${station}'`);
      await wait(
        () => owner.db.ownStationAttacks.count() === 0n,
        "former owner loses station reports",
      );
      report(3);
      // The reducer reply also fences the preceding updates on this connection.
      await owner.reducers.readStationAttack({ id: "report-3" });
      assert.equal(owner.db.ownStationAttacks.count(), 0n);
      assert.equal(spy.db.ownStationAttacks.count(), 0n);
    } finally {
      subscription.unsubscribe();
      write(`DELETE FROM station_attack_report WHERE ship_id = '${station}'`);
      write(`DELETE FROM own_station WHERE ship_id = '${station}'`);
    }
    assert.equal(
      spy.db.ownArrivalScenery.count(),
      0n,
      "A nearby ship has no right to see a destination",
    );
    // Private base tables stay unreachable.
    const rejected: string[] = [];
    for (const name of PRIVATE_TABLES) {
      let denied = false;
      spy
        .subscriptionBuilder()
        .onError(() => (denied = true))
        .subscribe(`SELECT * FROM ${name}`);
      await wait(() => denied, `private table ${name} rejected`);
      rejected.push(name);
    }
    return {
      views: Object.keys(checked).length,
      rows: Object.values(checked).reduce((a, b) => a + b, 0),
      interiorIdentifiersTracked: secrets.length,
      ownShipLogicRows: logic.filter((row) => row.shipId === observerShip)
        .length,
      exteriorShipLogicRows: logic.filter((row) => row.shipId !== observerShip)
        .length,
      publishedItemDefinitions: published.length,
      observerItemPins: pins.length,
      exterior: {
        publishedExteriorAssetId: description.publishedExteriorAssetId,
        appearanceRevision: description.appearanceRevision.toString(),
      },
      privateTablesRejected: rejected,
    };
  } finally {
    spy.disconnect();
  }
}

/**
 * Remote plumes: while the owner (A) flies, the observer (B) receives A's firing thrusters through
 * `visible_actuator_exhaust` only: exact columns, blueprint source ids, coarse throttle, and no
 * fitting UUID or other interior identifier. Start before A thrusts; `finish` after.
 */
export async function watchRemoteExhaust(options: {
  host: string;
  database: string;
  owner: DbConnection;
  observer: DbConnection;
  observerToken: string;
  wait: (fn: () => boolean, label: string) => Promise<void>;
}) {
  const { owner, observer, wait } = options;
  const shipId = [...owner.db.ownShips.iter()][0]!.id;
  const shared = ownIdentifiers(observer);
  const secrets = [...ownIdentifiers(owner)].filter(
    (v) => v !== shipId && !shared.has(v),
  );
  const seen: Record<string, unknown>[] = [];
  let applied = false;
  const watcher = DbConnection.builder()
    .withUri(options.host)
    .withDatabaseName(options.database)
    .withToken(options.observerToken)
    .onConnect((c) => {
      const record = (_ctx: unknown, row: Record<string, unknown>) =>
        seen.push({ ...row });
      c.db.visibleShipExhaust.onInsert(record as never);
      c.db.visibleShipExhaust.onUpdate(((
        _ctx: unknown,
        _old: unknown,
        row: Record<string, unknown>,
      ) => seen.push({ ...row })) as never);
      c.subscriptionBuilder()
        .onApplied(() => (applied = true))
        .subscribe([tables.visibleShipExhaust]);
    })
    .build();
  await wait(() => applied, "observer subscribed to remote exhaust");
  return {
    async finish() {
      try {
        const theirs = seen.filter((r) => r.shipId === shipId);
        assert(
          theirs.length > 0,
          "the observer saw the owner's thrusters fire",
        );
        for (const row of seen) {
          assert.deepEqual(
            Object.keys(row).sort(),
            EXTERIOR_VIEWS.visibleShipExhaust,
            "visible_ship_exhaust exposes only its exterior columns",
          );
          const sources = row.sources as string[],
            levels = [...(row.levels as Iterable<number>)];
          assert(
            sources.length && sources.length === levels.length,
            "every firing jet has a level",
          );
          for (const source of sources)
            assert(
              PREFAB_SOURCE.test(source),
              `blueprint source id, never a fitting UUID: ${json(row)}`,
            );
          assert(
            levels.every((l) => Number.isInteger(l) && l >= 1 && l <= 8),
            `coarse throttle: ${levels}`,
          );
          const text = json(row);
          for (const secret of secrets)
            assert(!text.includes(secret), `exhaust leaks ${secret}`);
        }
        return {
          rowsSeen: seen.length,
          ownerJets: [...new Set(theirs.map((r) => String(r.sourceId)))].sort(),
        };
      } finally {
        watcher.disconnect();
      }
    },
  };
}

/**
 * Area passes (#1787): with them on, the observer (B) gets a pass for each area around its ship, and
 * the area views answer each of them with the ships of that area only. A made-up or altered pass, and
 * every pass once they are off again, opens nothing.
 */
export async function areaPassSmoke(options: {
  host: string;
  database: string;
  owner: DbConnection;
  observer: DbConnection;
  turn(on: boolean): void;
  write(query: string): string;
  wait: (fn: () => boolean, label: string) => Promise<void>;
}) {
  const { host, database, owner, observer, wait } = options;
  const shipId = [...owner.db.ownShips.iter()][0]!.id;
  const shared = ownIdentifiers(observer);
  const secrets = [...ownIdentifiers(owner)].filter(
    (v) => v !== shipId && !shared.has(v),
  );
  /** Everything a stranger without a character gets for one pass. */
  let retained: DbConnection | undefined;
  const open = async (pass: string, keep = false) => {
    let applied = false,
      failure = "";
    const c = DbConnection.builder()
      .withUri(host)
      .withDatabaseName(database)
      .onConnect((c) => {
        c.subscriptionBuilder()
          .onApplied(() => (applied = true))
          .onError((ctx) => (failure = String(ctx.event ?? "error")))
          .subscribe([
            `SELECT * FROM area_ship_motion('${pass}')`,
            `SELECT * FROM area_ship_exhaust('${pass}')`,
            `SELECT * FROM area_missiles('${pass}')`,
            `SELECT * FROM area_ordnance_impacts('${pass}')`,
            `SELECT * FROM area_ship_shots('${pass}')`,
            `SELECT * FROM area_shield_impacts('${pass}')`,
            `SELECT * FROM area_ship_wounds('${pass}')`,
          ]);
      })
      .build();
    try {
      await wait(() => applied || !!failure, "a pass is answered");
      assert(!failure, `no pass makes a view fail: ${failure}`);
      const motion = [...c.db.areaShipMotion.iter()],
        exhaust = [...c.db.areaShipExhaust.iter()],
        flying = [...c.db.areaMissiles.iter()],
        bursts = [...c.db.areaOrdnanceImpacts.iter()],
        shots = [...c.db.areaShipShots.iter()],
        wounds = [...c.db.areaShipWounds.iter()];
      for (const row of [...flying, ...bursts])
        assert(
          !row.shipId && !row.mountId && !row.sequence,
          "a shared missile or burst names nobody",
        );
      for (const [rows, columns] of [
        [motion, MOTION_COLUMNS],
        [exhaust, EXHAUST_COLUMNS],
        [flying, MISSILE_COLUMNS],
        [bursts, IMPACT_COLUMNS],
        [shots, SHOT_COLUMNS],
        [[...c.db.areaShieldImpacts.iter()], SHIELD_HIT_COLUMNS],
        [wounds, ["shipId", "wounds"]],
      ] as const)
        for (const row of rows) {
          assert.deepEqual(Object.keys(row).sort(), columns);
          const text = json(row);
          for (const secret of secrets)
            assert(!text.includes(secret), `an area view leaks ${secret}`);
        }
      if (keep) retained = c;
      return {
        ...{ motion, exhaust, shots, wounds },
        fight: flying.length + bursts.length + shots.length + wounds.length,
      };
    } finally {
      if (retained !== c) c.disconnect();
    }
  };
  let ready = false;
  const views = observer
    .subscriptionBuilder()
    .onApplied(() => (ready = true))
    .subscribe([
      tables.nearShipMotion,
      tables.ownAreaPasses,
      tables.ownWorldAdmission,
    ]);
  await wait(() => ready, "the observer asks for passes");
  assert.equal(observer.db.ownAreaPasses.count(), 0n, "passes are off");
  assert(observer.db.nearShipMotion.shipId.find(shipId), "the old way");
  options.write(
    `INSERT INTO ship_wound (ship_id, wounds) VALUES ('${shipId}', '|leak')`,
  );
  options.write(
    `INSERT INTO ship_trace_told (key, ship_id, mount_id, sequence, activated_micros, local_heading, distance_m, hit) VALUES ('${shipId}/leak', '${shipId}', 'leak', 1, 1, 0.5, 5.5, true)`,
  );
  options.turn(true);
  try {
    await wait(
      () =>
        observer.db.ownAreaPasses.count() === 25n &&
        !!observer.db.nearShipMotion.shipId.find(shipId),
      "passes for the areas around, and everything as before beside them",
    );
    const passes = [...observer.db.ownAreaPasses.iter()],
      { since, area: middle } = passes[12]!,
      [cellX, cellY] = middle.split("/").slice(-2).map(BigInt) as [
        bigint,
        bigint,
      ];
    for (const wrong of [
      { since: since + 1n, cellX, cellY },
      { since, cellX: cellX + 2n, cellY },
    ])
      await assert.rejects(observer.reducers.sayAreasReady(wrong));
    assert(observer.db.nearShipMotion.count() > 0n, "not these areas");
    await observer.reducers.sayAreasReady({ since, cellX, cellY });
    await wait(
      () => observer.db.nearShipMotion.count() === 0n,
      "nothing beside the passes once the page has its areas",
    );
    const at = owner.db.visibleShipMotion.shipId.find(shipId)!,
      cell = (row: { systemId: string; x: number; y: number }) =>
        `${row.systemId}/${Math.floor(row.x / 200)}/${Math.floor(row.y / 200)}`,
      theirs = passes.find(({ area }) => area === cell(at)),
      empty = passes.find(({ area }) => area !== cell(at));
    assert(theirs && empty, "there is a pass for the area of the other ship");
    const seen = await open(theirs.pass, true);
    assert(
      seen.motion.some((row) => row.shipId === shipId),
      "a pass shows the ship in its area",
    );
    assert(
      seen.motion.every((row) => cell(row) === theirs.area),
      "and nothing outside of it",
    );
    assert.deepEqual(
      [seen.wounds, seen.shots.map((row) => row.key)],
      [[{ shipId, wounds: "|leak" }], [`${shipId}/leak`]],
      "with its last shot and its wounds",
    );
    for (const { pass, area } of [empty, passes.at(-1)!])
      assert(
        (await open(pass)).motion.every((row) => cell(row) === area),
        "every pass shows its own area only",
      );
    assert.equal((await open(empty.pass)).fight, 0, "no fight elsewhere");
    const parts = theirs.pass.split("/"),
      signature = parts.at(-1)!;
    for (const forged of [
      "made up",
      [...parts.slice(0, -1), "0".repeat(64)].join("/"),
      // The signature of another area.
      [...empty.pass.split("/").slice(0, -1), signature].join("/"),
      [...parts.slice(0, -2), "1", signature].join("/"),
    ]) {
      const { motion, exhaust, fight } = await open(forged);
      assert.equal(
        motion.length + exhaust.length + fight,
        0,
        `forged: ${forged}`,
      );
    }
    options.turn(false);
    await wait(
      () =>
        retained?.db.areaShipMotion.count() === 0n &&
        retained.db.areaShipExhaust.count() === 0n &&
        retained.db.areaShipShots.count() === 0n &&
        retained.db.areaShipWounds.count() === 0n &&
        observer.db.ownAreaPasses.count() === 0n &&
        !!observer.db.nearShipMotion.shipId.find(shipId),
      "without passes the server shows everything itself",
    );
    assert.equal(
      (await open(theirs.pass)).motion.length,
      0,
      "a pass from then",
    );
    return { passes: passes.length, shipsInArea: seen.motion.length };
  } finally {
    retained?.disconnect();
    views.unsubscribe();
    for (const table of ["ship_wound", "ship_trace_told"])
      options.write(`DELETE FROM ${table} WHERE ship_id = '${shipId}'`);
  }
}

/** `own_station_state` (#1816): told to those on the station, without who caused it, until they leave. */
export async function stationStateLeakSmoke(
  staff: DbConnection,
  visitor: DbConnection,
  stranger: DbConnection,
  wait: (fn: () => boolean, label: string) => Promise<void>,
) {
  const { stationId } = [...staff.db.ownStationVisit.iter()][0]!,
    row = (c: DbConnection) => [...c.db.ownStationState.iter()][0],
    shut = (open: boolean) =>
      staff.reducers.setStationShopOpen({
        ...{ stationId, shopId: "general" },
        open,
      });
  // Shared aboard by design. No subscription is replaced on the way home.
  const clear = (c: DbConnection) =>
    !c.db.visibleStationSections.count() &&
    !c.db.visibleStationBatteries.count() &&
    !c.db.visibleStationMachines.count() &&
    !c.db.visibleWatchingCameras.count() &&
    !c.db.visibleBrokenCameras.count() &&
    !c.db.visibleDrones.count() &&
    ![...c.db.visibleSalvageContainers.iter()].some(
      (r) => r.shipId === stationId,
    ) &&
    ![...c.db.visibleTractorBeamLinks.iter()].some(
      (r) => r.shipId === stationId,
    );
  assert(
    clear(stranger),
    "no station equipment or activity on a stranger's ship",
  );
  // The panel exercise has just restored mains. Healthy sections have no
  // exception rows, but these two reports must survive until departure.
  assert(visitor.db.visibleStationMachines.count() > 0n);
  assert(visitor.db.visibleStationBatteries.count() > 0n);
  await shut(false);
  for (const c of [staff, visitor])
    await wait(() => row(c)?.level === "notice", "the panels tell of a shop");
  assert.deepEqual(
    Object.keys(row(visitor)!).sort(),
    ["before", "closed", "danger", "drill", "level", "sinceMs", "stationId"],
    "own_station_state exposes only its columns",
  );
  assert.equal(
    stranger.db.ownStationRooms.count(),
    0n,
    "no layout from another station",
  );
  assert.equal(stranger.db.ownStationState.count(), 0n, "nothing elsewhere");
  return {
    /** After they have left, while the shop is still shut. */
    async left() {
      for (const c of [staff, visitor])
        await wait(
          () =>
            c.db.ownStationState.count() === 0n &&
            c.db.ownStationRooms.count() === 0n &&
            clear(c),
          "whoever left the station is told no more",
        );
      await wait(
        () => visitor.db.visibleStationDeliveries.count() === 0n,
        "leaving the station ends shop dispatch reports",
      );
      await shut(true);
    },
  };
}

/** Keep one raw subscription alive while the other visitor walks out. The
 * old key must lose all its rows without any cooperation from the client. */
export async function crewPassSmoke(
  walker: DbConnection,
  watcher: DbConnection,
  stranger: DbConnection,
  wait: (fn: () => boolean, label: string) => Promise<void>,
  turn: (on: boolean) => void,
) {
  const passes = (c: DbConnection) => [...c.db.ownCrewPass.iter()];
  const raw = walker.db.currentInteriorCrew;
  const resources = createConnectionResources();
  const joined = crewSight(walker)!;
  joined.start(resources);
  const ask = async (c: DbConnection, queries: string[]) => {
    let applied = false;
    const handle = c
      .subscriptionBuilder()
      .onApplied(() => {
        applied = true;
      })
      .subscribe(queries);
    await wait(() => applied, "crew subscription answered");
    return handle;
  };
  const own = await ask(watcher, ["SELECT * FROM own_crew_pass"]);
  // Shared from the start, without a word from the operator, and off and on again.
  await wait(() => passes(watcher).length === 1, "a room is shared by itself");
  turn(false);
  await wait(
    () => passes(watcher).length === 0 && raw.count() === 2n,
    "sharing is off",
  );
  turn(true);
  await wait(
    () => joined.ready && passes(watcher).length === 1 && raw.count() === 0n,
    "both in shared Wharf",
  );
  // The pass of the one who will leave, in the hands of the one who stays.
  const { pass } = passes(walker)[0]!;
  const lists = [
      "room_crew",
      "room_looks",
      "room_actions",
      "room_effects",
      "room_drones",
    ],
    query = (key: string) =>
      lists.map(
        (list) => `SELECT * FROM ${list}('${key.replaceAll("'", "''")}')`,
      ),
    told = ({ db }: DbConnection) =>
      db.roomCrew.count() +
      db.roomLooks.count() +
      db.roomActions.count() +
      db.roomEffects.count() +
      db.roomDrones.count();
  const stale = await ask(watcher, query(pass));
  assert.equal(watcher.db.roomCrew.count(), 2n);
  assert.equal(watcher.db.roomLooks.count(), 2n);
  // The page of the walker shows the look of the other, and never their own.
  assert.equal(walker.db.visibleCrewPresentation.count(), 1n);
  assert.equal(walker.db.currentInteriorCrew.count(), 2n);
  const wrong = await ask(stranger, [
    "SELECT * FROM own_crew_pass",
    ...query("bad"),
    ...query(pass.replace("wharf", "eva")),
  ]);
  assert.equal(stranger.db.ownCrewPass.count(), 0n);
  assert.equal(told(stranger), 0n);
  await assert.rejects(stranger.reducers.sayCrewReady({ pass }));
  return {
    async closed() {
      await wait(
        () =>
          told(watcher) === 0n &&
          passes(watcher).length === 1 &&
          passes(watcher)[0]!.pass !== pass,
        "old subscription lost the entire room",
      );
      assert.equal(told(stranger), 0n);
      stale.unsubscribe();
    },
    async finish() {
      turn(false);
      await wait(
        () =>
          raw.count() === 2n &&
          told(walker) === 0n &&
          passes(watcher).length === 0,
        "crew fallback restored",
      );
      assert.equal(walker.db.currentInteriorCrew.count(), 2n);
      assert.equal(walker.db.visibleCrewPresentation.count(), 1n);
      // The rest of the smoke plays as the game does.
      turn(true);
      own.unsubscribe();
      wrong.unsubscribe();
      // Keep the joined table listening until the station smoke disconnects.
      return () => resources.dispose();
    },
  };
}

/** Keep an all-views subscription open through both downgrades. Use an owner
 * authored route id that would reveal equipment even with both ends blank. */
export async function visitorRepairSmoke(
  host: DbConnection,
  spy: DbConnection,
  shipId: string,
  fixture: Parameters<typeof visitorRoomsSmoke>[0],
) {
  const { write, wait } = fixture;
  const actor = [...spy.db.ownCharacters.iter()][0]!;
  const deckId = [...spy.db.ownConstructionLocation.iter()][0]!.deckId;
  const marker = "private-equipment-" + crypto.randomUUID();
  const cut = JSON.stringify({ deckId, x: actor.localX, y: actor.localY });
  write(
    `INSERT INTO ship_service_route (key, ship_id, route_id, deck_id, network_kind, from_node_id, to_node_id, waypoints_json, severed, severed_by_cell_json, revision) VALUES ('${shipId}/${marker}', '${shipId}', '${marker}', '${deckId}', 'power', 'mount:${marker}', 'mount:unknown', '[[0,0],[1,0]]', true, '${cut}', 1)`,
  );
  const rows = () =>
    [...spy.db.ownShipServiceRoutes.iter()].filter((r) => r.shipId === shipId);
  const named = () =>
    PLAIN_VIEWS.filter((key) =>
      json([...(spy.db as unknown as Db)[key]!.iter()]).includes(marker),
    );
  const ref = () => rows().find((r) => r.severedByCellJson === cut);
  await wait(() => !!ref(), "guest sees local cut");
  assert.deepEqual(named(), []);
  const repair = ref()!;
  assert.equal(
    repair.fromNodeId + repair.toNodeId + repair.waypointsJson,
    "[]",
  );
  assert.match(repair.routeId, /^cut-[0-9a-f]{32}$/);
  const share = (allow: boolean, expectedRevision: bigint) =>
    host.reducers.setShipInventoryGrant({
      shipId,
      granteeId: actor.id,
      allow,
      durationSeconds: 600,
      expectedRevision,
      operationId: crypto.randomUUID(),
    });
  await share(true, 0n);
  await wait(() => ref()?.routeId === marker, "crew can read both ends");
  await share(false, 1n);
  await wait(
    () => ref()?.routeId === repair.routeId,
    "guest loses crew details without resubscribing",
  );
  assert.deepEqual(named(), []);
  // A passenger should gain only the named station data and lose it
  // immediately on the same subscription, while still aboard (#3001).
  const pass = () =>
    [...spy.db.ownPassengerGrants.iter()].find((g) => g.shipId === shipId)!;
  const helm = () =>
    [...spy.db.ownStations.iter()].some((s) => s.shipId === shipId);
  const guns = () =>
    [...spy.db.ownShipWeapons.iter()].some((s) => s.shipId === shipId);
  const rights = async (rights: number) => {
    const g = pass();
    await host.reducers.setShipRights({
      shipId,
      granteeId: actor.id,
      grantId: g.id,
      expectedRevision: g.revision,
      rights,
      oneVisit: true,
      endWithOwner: false,
      operationId: crypto.randomUUID(),
    });
    await wait(
      () => pass()?.revision === g.revision + 1n,
      "changed rights arrived",
    );
  };
  assert(!helm() && !guns());
  await rights(SHIP_ROLES.Pilot);
  await wait(helm, "pilot reads helm");
  assert(!guns());
  await rights(SHIP_ROLES.Gunner);
  await wait(() => !helm() && guns(), "gunner loses helm and reads guns");
  await rights(SHIP_ROLES.Guest);
  await wait(() => !helm() && !guns(), "guest loses both");
  const afterLeaving = await sharedPane(host, spy, fixture);
  const grant = pass();
  await host.reducers.revokeShipPassenger({
    grantId: grant.id,
    expectedRevision: grant.revision,
    operationId: crypto.randomUUID(),
  });
  await wait(
    () =>
      ![...spy.db.ownInteriorRooms.iter()].some(
        (r) => r.instanceId === shipId,
      ) && !rows().length,
    "leave ends room and cut access",
  );
  await afterLeaving();
  write(
    `UPDATE ship_service_route SET revision = 2 WHERE key = '${shipId}/${marker}'`,
  );
  await assert.rejects(
    spy.reducers.claimInputControl({}),
    /Account already playing/,
  );
  assert.deepEqual(named(), []);
  for (const key of [
    "ownShipMountSlots",
    "ownShipServiceRoutes",
    "ownShipServiceFeedthroughs",
    "ownShipComponentDamage",
    "ownShipVoxelDamage",
    "ownRepairBays",
    "ownShipPowerDevices",
    "ownShipSwitches",
    "visiblePlacedGear",
    "visibleFireScene",
    "ownInteriorRooms",
  ] as const)
    assert(
      ![...(spy.db as unknown as Db)[key]!.iter()].some((r) =>
        json(r).includes(shipId),
      ),
      key + " after passenger revocation",
    );
}

/** Exercise the publisher as well as the materialised views. The fixture
 * changes only the text in one room. It adds no doors or obstacles to the walk. */
export async function publishVisibilityStation(
  c: DbConnection,
  operator: (name: string, ...args: string[]) => void,
  planId: string,
) {
  const draftId = crypto.randomUUID();
  const marker = "Visit " + draftId.slice(0, 8);
  const grant = (revoke: boolean) => {
    for (const capability of ["developer.inspect", "developer.design"])
      operator(
        "operator_set_developer_grant",
        JSON.stringify(crypto.randomUUID()),
        JSON.stringify(c.identity!.toHexString()),
        JSON.stringify(capability),
        "18446744073709551615",
        String(revoke),
      );
  };
  const change = (expectedRevision: bigint, change: object) =>
    c.reducers.developerDraftChange({
      draftId,
      operationId: crypto.randomUUID(),
      expectedRevision,
      changeJson: JSON.stringify(change),
    });
  grant(false);
  try {
    await change(0n, {
      do: "open",
      kind: "station",
      name: "Visitor check",
      design: planId,
    });
    await change(1n, {
      do: "edit",
      commands: [{ do: "set-room", id: "wharf", patch: { name: marker } }],
    });
    await change(2n, { do: "publish" });
  } finally {
    grant(true);
  }
  const ref = { planId, planRevision: 1000001 };
  return {
    revision: ref.planRevision,
    async shell(visitor: DbConnection, stranger: DbConnection) {
      const layout = await visitor.procedures.publishedStationPlan(ref);
      assert(
        layout.length > 0 && !layout.includes(marker),
        "the visitor shell has no room text",
      );
      assert.equal(
        await stranger.procedures.publishedStationPlan(ref),
        "",
        "no shell before the station is known",
      );
    },
    seesWharf(visitor: DbConnection) {
      return [...visitor.db.ownStationRooms.iter()].some(
        (r) => r.roomId === "wharf" && r.contentJson.includes(marker),
      );
    },
  };
}

/** These rows come from real station guns in the defence smoke. The second
 * pilot first sees no station, gets permission, then flies out of visual
 * range while still entitled to the station's route and berth reports. */
export async function stationGunVisibility(
  shipId: string,
  stationId: string,
  close: DbConnection,
  other: DbConnection,
  allow: (yes: boolean) => void,
  write: (query: string) => string,
  wait: (fn: () => boolean, label: string) => Promise<void>,
) {
  const key = "station:" + stationId,
    barrels = (c: DbConnection) =>
      [...c.db.visibleShipBarrels.iter()].filter((b) => b.shipId === key),
    traces = (c: DbConnection) =>
      [...c.db.visibleShipMountTraces.iter()].filter((b) => b.shipId === key),
    impacts = (c: DbConnection) =>
      [...c.db.visibleShieldImpacts.iter()].filter((b) =>
        b.shipId.startsWith(key + "/"),
      ),
    quiet = () =>
      !barrels(other).length && !traces(other).length && !impacts(other).length,
    motion = () => other.db.visibleShipMotion.shipId.find(shipId)!;
  await wait(
    () => barrels(close).length > 0,
    "barrels of the station in sight",
  );
  assert(quiet(), "a nearby stranger receives no station weapons");
  allow(true);
  try {
    await wait(
      () => barrels(other).length > 0,
      "the new tester sees the station guns",
    );
    const x = motion().x + 20000;
    write(
      `UPDATE ship_world_motion SET x=${x}, cell_x=${spatialCell({ x, y: motion().y }).cellX}, vx=0, vy=0, motion_id=0 WHERE ship_id='${shipId}'`,
    );
    await wait(
      () => Math.abs(motion().x - x) < 1 && quiet(),
      "a known station out of sight sends no shots, barrel changes or shield hits",
    );
    assert(other.db.visibleStations.stationId.find(stationId));
    assert(barrels(close).length > 0, "the barrels are still there");
  } finally {
    allow(false);
  }
  await wait(
    () => !other.db.visibleStations.stationId.find(stationId),
    "revoking tester access hides the station again",
  );
}

/** An action on the way to the Wharf belongs to the deck it was taken on. */
export async function crewActionSmoke(
  walker: DbConnection,
  watcher: DbConnection,
  wait: (fn: () => boolean, label: string) => Promise<void>,
) {
  const { aimAndFire } = await import("./smoke-phase");
  let applied = 0;
  const own = walker
    .subscriptionBuilder()
    .onApplied(() => applied++)
    .subscribe([tables.ownCombatAction]);
  const other = watcher
    .subscriptionBuilder()
    .onApplied(() => applied++)
    .subscribe([tables.ownCombatAction, tables.visibleCombatActions]);
  const id = [...walker.db.ownCharacters.iter()][0]!.id;
  await walker.reducers.claimStarterKit({});
  const gun = () =>
    [...walker.db.ownInventoryItems.iter()].find(
      (i) => i.definitionId === "compact-pistol",
    );
  await wait(() => applied === 2 && !!gun(), "starter pistol aboard");
  const itemId = gun()!.id;
  await walker.reducers.equipInventoryItem({
    itemId,
    expectedRevision: [...walker.db.ownInventoryState.iter()][0]!.revision,
    operationId: crypto.randomUUID(),
  });
  const combat = () => [...walker.db.ownCombat.iter()][0];
  await wait(
    () => combat()?.weaponItemId === itemId,
    "starter pistol equipped",
  );
  await aimAndFire(walker, 0.25, {
    itemId,
    expectedRevision: combat()!.revision,
    operationId: crypto.randomUUID(),
  });
  await walker.reducers.setCombatAim({ active: false, angle: 0 });
  const shot = () => walker.db.ownCombatAction.characterId.find(id);
  await wait(() => !!shot()?.shotSequence, "shot on the home deck");
  assert.ok(
    shot()!.deckId && shot()!.shotMicros && shot()!.pointsJson !== "[]",
  );
  assert.equal(watcher.db.ownCombatAction.count(), 0n);
  assert.ok(!watcher.db.visibleCombatActions.characterId.find(id));
  return async () => {
    for (const list of [
      watcher.db.visibleCombatActions,
      watcher.db.roomActions,
    ]) {
      const action = () =>
        [...list.iter()].find((row) => row.characterId === id);
      await wait(() => !!action(), "crew action on the Wharf");
      const row = action()!;
      assert.ok(
        !row.deckId &&
          !row.shotSequence &&
          !row.shotMicros &&
          !row.originX &&
          !row.originY &&
          row.pointsJson === "[]" &&
          !row.landX &&
          !row.landY &&
          !row.detonateMicros &&
          !row.blastRadiusM,
        "only current deck actions",
      );
    }
    own.unsubscribe();
    other.unsubscribe();
  };
}
