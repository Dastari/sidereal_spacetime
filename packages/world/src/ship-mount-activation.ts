import { releaseIntake } from "./salvage-intake";
import { atShipConsole, mayAboard } from "./ship-crew-access";
import { consumeInputControl } from "./input-control";
import { clearPulseSlot, fittedDevices } from "./ship-running";
import {
  chargeBankStatusFor,
  prefabPowerReady,
  railChargeFundedJ,
  syncRailBankMeter,
} from "./ship-power";
import { noteShot, shotOf } from "./ship-shots-told";
import { powerSignal } from "./shown-figures";
import { HIDDEN_SIGNAL, hiddenFrom, roughly } from "./hidden-places";
import { shipPart } from "./ship-parts-kept";
import { ammoBoxes, fireRounds, weaponLoad } from "./ship-ammo-stores";
import { ammoCapacity, ammoStore } from "@sidereal/sim/ship-ammo-store";
import {
  shipAmmoItemId,
  shipAmmoName,
} from "@sidereal/content/ship-ammunition";
import { fieldRocksForShot } from "./asteroid-fields";
import { giantsIn, isInside, sightPastGiants } from "./giant-asteroids";
import { gunPowerLack, mountedDraw } from "@sidereal/sim/mount-draw";
import { isBackdrop } from "@sidereal/content/shared-system";
import { activeCharacterFor, activeCharacterListFor } from "./active-character";
import {
  addComponentSignature,
  hullSignature,
  resolveSignal,
  gravityRangeM,
} from "@sidereal/sim/sensor-signature";
import {
  componentGrade,
  SIGNATURE_GRADES,
} from "@sidereal/content/component-grades";
import { scannerDisposition, stationDisposition } from "./faction-relations";
import { scannerMarks } from "./scanner-marks";
import { areaRulesReader } from "./zones";
import { addPingEchoes } from "./sensor-ping-plot";
import { signalsFor } from "./scanner-signals";
import {
  Range,
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  prefabMountArcs,
  sideGunArc,
  volumeGeometry,
  type PrefabMountArc,
} from "@sidereal/content/ship-prefab";
import {
  arcAllows,
  mountArc,
  mountTileAccepts,
} from "@sidereal/content/ship-mount-tiles";
import {
  SHARED_SYSTEM_MAX_TOTAL_SHIPS,
  SOLAR_SYSTEM_BODY_LIMIT,
} from "@sidereal/content/shared-system";
import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import {
  mountReceiptKey,
  mountSlotKey,
  validateComponentForMountFrame,
} from "@sidereal/sim/ship-mounts";
import {
  castEvaHullBeam,
  shipToWorld,
  worldToShip,
  type ShipPose,
} from "@sidereal/sim/eva";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { GUN_PLATFORM, platformAim } from "@sidereal/sim/gun-platform";
import { shootRock } from "./rock-shots";
import {
  applyShipStrike,
  keepLastShot,
  lastShotOf,
  readState,
  save,
  type State,
} from "./ship-strike";
import { findHitShipSalvageDrone } from "./ship-salvage-drone";
import {
  applyStationStrike,
  isStationContact,
  noteStationHit,
  stationContacts,
} from "./station-defence";
import { mountDisabled } from "./ship-shields";
import {
  flightsIn,
  ownOrdnance,
  shootDown,
  spawnMissiles,
  visibleMissiles,
  type Payload,
} from "./missile-flight";
import {
  exposedPart,
  canTraverseMount,
  HEAVY_AUTOCANNONS,
  impactedMount,
  interceptOrdnance,
  weaponCycle,
  remainingWeaponHeat,
  CHARGE_HEARTBEAT_TTL_MS,
  fireControlArc,
  MISSILE_VARIANTS,
  mountDamageFactor,
  type MissileVariant,
  mountTraceRange,
  traceMount as traceToScenery,
  scanBearing,
  mountOrigin,
  turnMount,
  type Contact,
} from "@sidereal/sim/ship-defense";
import type world from "./index";
import { passageShot } from "./pirate-passage";
import { isDead, isShipDestroyed, shipHullPercent } from "./combat-damage";
import { isOwnStation } from "./own-station";
import { isShipLost } from "./ship-lost";
import {
  canConsumeConstructionPilot,
  canRecordConstructionPilot,
} from "./construction-pilot-authority";
import {
  classifyPilotIntentRejection,
  DAMAGE_UPDATE_ERROR,
  HELM_BROKEN_ERROR,
  LATE_COMMAND_ERROR,
  NO_FUEL_ERROR,
  STALE_SHIP_POWER_ERROR,
} from "./pilot-intent-guard";
import {
  visibleShipIds,
  visibleShipMotion,
  visibleBodyMotion,
} from "./shared-world-views";
import { wakeShipPower } from "./ship-rest";
import { currentShipPower } from "./ship-power";
import { POWER_HELP, SHIP_WITHOUT_POWER } from "@sidereal/sim/power-help";
import { periodStarts } from "./world-clock";
import { shipSystemsAvailabilityOf } from "./ship-systems";
import { shipPrefabBinding, type ShipPrefabBinding } from "./ship-logic";
import { isShipLockedInTransit } from "./transit-gate";
import { ownGameShipAccess } from "./game-ship-access-authority";
import { shipsActivelyDocked } from "./eva-docking";
import { ABILITY_RULES } from "@sidereal/content/progression";
import {
  UMBRELLA,
  effectsOf,
  lockBroken,
  overcharged,
  pushedParts,
} from "./ability-state";
import {
  rememberedIntelSight,
  rememberedSight,
  saveSight,
  type BodySightTarget,
} from "./scanner-sight";
import { drivesOf } from "./ship-running";
import {
  isRunningDark,
  leaveDark,
  signatureInTheDark,
  weaponsAreCold,
} from "./ship-running-dark";
import { shipMotionOf, shipMotionsIn, type ShipMotionRow } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

const NEVER = 0xffffffffffffffffn;
const UNKNOWN = {
  faction: "Unknown",
  hostile: false,
  atWar: false,
  platform: false,
};
const PERIOD = 200_000n;
const MAX_DUE = 24;
const PLATFORM_PREFAB = "fed.s.sentinel";
/** Accepted without a discharge. The shot still needs its own command. */
const RAIL_STARTED = "Charging";
type Duty = "fly" | "guns" | "mine" | "cargo";
function consoleReady(ctx: Context, id: string, shipId: string, right: Duty) {
  const actor = ctx.db.character.id.find(id);
  return (
    !!actor?.connected &&
    actor.shipId === shipId &&
    atShipConsole(
      { db: ctx.db, sender: actor.owner },
      id,
      shipId,
      right,
      ctx.timestamp.microsSinceUnixEpoch,
    ) &&
    !isDead(ctx, id) &&
    prefabPowerReady(ctx, shipId) &&
    (ctx.sender.isEqual(ctx.databaseIdentity) ||
      (!!ctx.connectionId &&
        ctx.db.inputControl.characterId.find(id)?.connectionId ===
          ctx.connectionId.toHexString())) &&
    consumeInputControl(ctx, id)
  );
}

function stillAtGuns(ctx: Context, shipId: string, id: string) {
  const actor = ctx.db.character.id.find(id);
  if (!actor?.connected || actor.shipId !== shipId) return false;
  return ctx.db.station.shipId.find(shipId)?.occupantId === id
    ? mayAboard(
        { db: ctx.db, sender: actor.owner },
        id,
        shipId,
        "guns",
        ctx.timestamp.microsSinceUnixEpoch,
      ) && canConsumeConstructionPilot(ctx, id)
    : consoleReady(ctx, id, shipId, "guns");
}

export function pilot(ctx: Context, shipId: string, right: Duty = "fly") {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    seat = ctx.db.station.shipId.find(shipId);
  if (
    !actor?.connected ||
    actor.shipId !== shipId ||
    !seat?.operational ||
    ctx.db.defensePlatform?.shipId.find(shipId) ||
    ctx.db.evaBody.characterId.find(actor.id) ||
    ctx.db.stationVisitorAdmission.characterId.find(actor.id) ||
    !ctx.db.constructionFlightBinding.shipId.find(shipId) ||
    isShipLockedInTransit(ctx.db, shipId)
  )
    throw new SenderError(
      right === "guns"
        ? "You may not use the guns of this ship"
        : "Active pilot required",
    );
  if (
    seat.occupantId !== actor.id &&
    consoleReady(ctx, actor.id, shipId, right)
  )
    return actor;
  if (
    !mayAboard(ctx, actor.id, shipId, right, ctx.timestamp.microsSinceUnixEpoch)
  )
    throw new SenderError(
      right === "guns"
        ? "You may not use the guns of this ship"
        : "Ship permission required",
    );
  if (seat.occupantId !== actor.id)
    throw new SenderError(
      right === "guns" ? "Sit down to use the guns" : "Active pilot required",
    );
  if (!canRecordConstructionPilot(ctx, actor.id)) {
    const reason = classifyPilotIntentRejection(ctx, actor.id);
    if (reason === "stale-power") throw new SenderError(STALE_SHIP_POWER_ERROR);
    if (reason === "damage-update") throw new SenderError(DAMAGE_UPDATE_ERROR);
    if (reason === "late-command") throw new SenderError(LATE_COMMAND_ERROR);
    if (reason === "no-fuel") throw new SenderError(NO_FUEL_ERROR);
    if (reason === "broken-helm") throw new SenderError(HELM_BROKEN_ERROR);
    throw new SenderError("Current pilot control required");
  }
  return actor;
}

// Binding identity changes on every new prefab revision. Always read slot
// overrides, since refitting does not require a new prefab revision.
type MountSlots = Map<
  string,
  { frameKind: string; componentDefinitionId: string; socketedItemId: string }
>;
type Armament = ReturnType<typeof deriveArmament>;
const stockArmaments = new WeakMap<ShipPrefabBinding, Armament>();
const refitted = new WeakMap<
  ShipPrefabBinding,
  { slots: string; rig: Armament }
>();
export function readShipArmament(ctx: Pick<ReadContext, "db">, shipId: string) {
  const binding = shipPrefabBinding(ctx.db, shipId);
  if (!binding) return;
  const slots: MountSlots = new Map();
  for (const slot of ctx.db.shipMountSlot.by_ship.filter(shipId)) {
    const { mountId, frameKind, componentDefinitionId, socketedItemId } = slot;
    slots.set(mountId, { frameKind, componentDefinitionId, socketedItemId });
  }
  if (!slots.size) {
    const stock = stockArmaments.get(binding) ?? deriveArmament(binding, slots);
    stockArmaments.set(binding, stock);
    return stock;
  }
  const key = JSON.stringify([...slots]),
    known = refitted.get(binding);
  if (known?.slots === key) return known.rig;
  const rig = deriveArmament(binding, slots);
  refitted.set(binding, { slots: key, rig });
  return rig;
}

function deriveArmament(
  { shipId, doc, catalog }: ShipPrefabBinding,
  slots: Readonly<MountSlots>,
) {
  const definitions = shipComponentCatalogFor(catalog.revision);
  const items = new Map(definitions.components.map((c) => [c.id, c]));
  const fittings = new Map(
    doc.mounts.map((m) => {
      const slot = slots.get(m.id);
      if (!slot) return [m.id, items.get(m.component)] as const;
      const fit =
        slot.socketedItemId &&
        validateComponentForMountFrame(
          slot.frameKind,
          slot.componentDefinitionId,
          definitions,
        );
      return [
        m.id,
        fit &&
        fit.ok &&
        fit.componentDefinitionId === slot.componentDefinitionId
          ? fit.component
          : undefined,
      ] as const;
    }),
  );
  const installed = (id: string) => fittings.get(id);
  // The tile supplies geometry. A replacement must fit that actual tile and
  // uses its own arc, slew rate and range, never the original weapon's.
  const geoms = doc.volumes.map(volumeGeometry);
  const roof = prefabMountArcs(doc, catalog).filter((arc) => arc.tile);
  // The gun that is fitted counts, not the part the design came with.
  const sides = doc.mounts.flatMap((m) => {
    const id = slots.has(m.id) ? installed(m.id)?.id : m.component;
    return sideGunArc(doc, m, id ? catalog.get(id) : undefined, geoms) ?? [];
  });
  const arcs = roof.map((arc) => {
    const slot = slots.get(arc.mount);
    if (!slot)
      return {
        ...arc,
        ...fireControlArc(doc.id, arc.mount, arc, arc.component),
      };
    const item = installed(arc.mount);
    const tile = doc.mountTiles?.find((t) => t.id === arc.tile);
    const spec = item && catalog.get(item.id);
    if (
      !item ||
      !tile ||
      !slot.frameKind.startsWith(`roof.${tile.kind}.`) ||
      !spec?.attach.includes("top") ||
      !mountTileAccepts(tile.kind, tile.size, arc.linked, item.sizeClass)
    )
      return { ...arc, rangeM: 0 };
    return {
      ...arc,
      ...fireControlArc(
        doc.id,
        arc.mount,
        mountArc(tile.kind, tile.size, tile.facing, spec),
        item.id,
      ),
      component: item.id,
      category: spec.category,
      rangeM: spec.rangeM ?? 0,
    };
  });
  return {
    shipId,
    doc,
    catalog,
    mounts: doc.mounts,
    definitions,
    arcs: [...arcs, ...sides],
    installed,
  };
}

export function loadRig(ctx: Context, shipId: string) {
  const binding = readShipArmament(ctx, shipId);
  const power = currentShipPower(ctx, shipId);
  const availability = shipSystemsAvailabilityOf(ctx, shipId, "combat");
  if (!binding || !power?.corePowered || !availability) return;
  const supply = JSON.parse(power.supplyJson);
  function ready(id: string) {
    const key = "mount:" + id,
      a = availability![key];
    if (ctx.db.shipComponentDamage?.id.find(shipId + "|" + key)?.hp === 0)
      return false;
    return supply[key] >= 1 && a?.power >= 1 && a.performance > 0 && a.fuel > 0;
  }
  /** Words for a large gun that has too little power. */
  function lack(id: string) {
    const drawn = mountedDraw(binding!.doc, id),
      gun = drawn && binding!.installed(id);
    if (!gun) return undefined;
    return gunPowerLack(
      gun.power.activeKw + drawn.activeKw,
      power!.generationW / 1000,
      Math.min(
        supply["mount:" + id] ?? 0,
        availability!["mount:" + id]?.power ?? 0,
      ),
    );
  }
  // Cool Hands: the guns of whoever sits at the helm hit in full further out, also those that fire by themselves.
  const { gunRange } = effectsOf(ctx.db, occupantOf(ctx, shipId)),
    arcs =
      gunRange === 1
        ? binding.arcs
        : binding.arcs.map((arc) => {
            const weapon = binding.installed(arc.mount)?.weapon;
            return weapon && weapon.class !== "missile"
              ? { ...arc, reach: gunRange }
              : arc;
          });
  return { ...binding, arcs, ready, lack };
}
/** Why this device of a ship gets no power now and what helps, if it gets none. */
export function mountWithoutPower(
  ctx: Context,
  shipId: string,
  id: string,
  name: string,
) {
  if (mountDisabled(ctx, shipId, id))
    return `The ${name} was knocked out. It comes back in a moment`;
  if (loadRig(ctx, shipId)?.ready(id)) return undefined;
  return currentShipPower(ctx, shipId)?.corePowered
    ? `The ${name} gets too little power. Open Systems to see what it lacks`
    : `${SHIP_WITHOUT_POWER}. ${POWER_HELP}`;
}
type Rig = NonNullable<ReturnType<typeof loadRig>>;
/** What fires: a ship with its prefab, or a battery of a station, whose mounts
 * carry their own place. */
export type WeaponRig = Pick<
  Rig,
  "shipId" | "definitions" | "installed" | "ready"
> & {
  doc?: Rig["doc"];
  mounts: readonly { id: string }[];
  lack?: Rig["lack"];
};
/** What a weapon without places of its own fires from: the magazines of a ship that has no goods
 * aboard, or, where there are none, a store of a few loads. Spent mass is kept by socket and shared by
 * linked mounts, so toggling automation, changing seats and reconnecting cannot refill it. */
const LOADS_ABOARD = 4;
type Ammo = Rig["definitions"]["ammoTypes"][number];
function ledgerFeeds(
  rig: Pick<WeaponRig, "installed" | "mounts">,
  id: string,
  ammo: Ammo,
) {
  const of = (
    feeds: (
      mag: NonNullable<ReturnType<Rig["installed"]>>["magazine"],
    ) => boolean,
  ) =>
    rig.mounts.flatMap((m) => {
      const mag = rig.installed(m.id)?.magazine;
      return mag && feeds(mag)
        ? [{ id: m.id, grams: Math.floor(1000 * mag.capacityKg) }]
        : [];
    });
  const magazines = of(
    (mag) =>
      mag!.ammoClass === ammo.ammoClass && mag!.ammoTypes.includes(ammo.id),
  );
  if (magazines.length) return magazines;
  const store = ammoStore(rig.installed(id)!);
  // A ship with other magazines was made to go without these rounds.
  return store && !of(() => true).length
    ? [
        {
          id,
          grams: Math.floor(
            1000 *
              ammo.massKgPerRound *
              LOADS_ABOARD *
              ammoCapacity(store, shipAmmoItemId(ammo.id)),
          ),
        },
      ]
    : [];
}
const spentGramsOf = (db: ReadContext["db"], shipId: string, id: string) =>
  Number(db.shipReserve.key.find(mountSlotKey(shipId, id))?.spentGrams ?? 0n);

/** Explain why `reserve()` could not supply a burst (#439). */
function burstUnavailableReason(
  ctx: Context,
  rig: WeaponRig,
  id: string,
  rounds: number,
) {
  const weapon = rig.installed(id)?.weapon;
  const ammo =
    weapon?.ammoType &&
    rig.definitions.ammoTypes.find((a) => a.id === weapon.ammoType);
  if (!ammo) return "Magazine unavailable";
  const load = weaponLoad(ctx.db, rig, ammoBoxes(ctx.db, rig.shipId), id);
  let left = load?.left ?? 0;
  if (!load) {
    const feeds = ledgerFeeds(rig, id, ammo).filter(
      (m) => rig.ready(m.id) && !mountDisabled(ctx, rig.shipId, m.id),
    );
    if (!feeds.length) return "Magazine unavailable";
    // One burst comes from one magazine.
    for (const m of feeds)
      left = Math.max(
        left,
        Math.floor(
          (m.grams - spentGramsOf(ctx.db, rig.shipId, m.id)) /
            Math.max(1, Math.round(1000 * ammo.massKgPerRound)),
        ),
      );
  }
  if (left > 0) return `Reloading: ${left} of ${rounds} rounds`;
  // It works, and there is nothing in it.
  return weapon.class === "missile"
    ? `${ammo.ammoClass === "torpedo" ? "Torpedo" : "Missile"} launcher empty`
    : `No ${shipAmmoName(ammo.id)} rounds left`;
}

function reserve(
  ctx: Context,
  rig: WeaponRig,
  id: string,
  rounds: number,
):
  | {
      shotsLeft: number;
      /** Fewer than asked for: a launcher fires what is in its tubes. */
      rounds?: number;
      commit: () => void;
    }
  | undefined {
  const weapon = rig.installed(id)?.weapon;
  if (!weapon) return;
  const ammo = rig.definitions.ammoTypes.find((a) => a.id === weapon.ammoType);
  // A missile-class salvo cannot use the energy-weapon path or a gun feed.
  if (
    weapon.class === "missile" &&
    ammo?.ammoClass !== "missile" &&
    ammo?.ammoClass !== "torpedo"
  )
    return;
  if (!weapon.ammoType) return { shotsLeft: -1, commit: () => {} };
  if (!ammo) return;
  const { db } = ctx,
    { shipId } = rig,
    grams = Math.ceil(1000 * ammo.massKgPerRound * rounds);
  if (grams <= 0) return;
  // An operator grant attaches to this pilot and hull only, and spends nothing.
  const test = db.shipAmmoTest.shipId.find(shipId);
  const free =
    !!test?.enabled &&
    !!test.characterId &&
    test.characterId === db.station.shipId.find(shipId)?.occupantId;
  const boxes = ammoBoxes(db, shipId),
    load = weaponLoad(db, rig, boxes, id);
  if (load) {
    if (free && rounds <= load.capacity)
      return { shotsLeft: -1, commit: () => {} };
    const n = weapon.class === "missile" ? Math.min(load.left, rounds) : rounds;
    if (!n || n > load.left) return;
    return {
      shotsLeft: Math.floor((load.left - n) / rounds),
      rounds: n,
      commit: () => fireRounds(ctx, rig, id, boxes.get(id)!, n),
    };
  }
  for (const m of ledgerFeeds(rig, id, ammo)) {
    if (!rig.ready(m.id) || mountDisabled(ctx, shipId, m.id)) continue;
    if (free && grams <= m.grams) return { shotsLeft: -1, commit: () => {} };
    const key = mountSlotKey(shipId, m.id),
      prev = db.shipReserve.key.find(key),
      spentGrams = (prev?.spentGrams ?? 0n) + BigInt(grams),
      available = m.grams - Number(spentGrams);
    if (available < 0) continue;
    return {
      shotsLeft: Math.floor(available / grams),
      commit() {
        const next = { key, spentGrams };
        if (prev) db.shipReserve.key.update(next);
        else db.shipReserve.insert(next);
        const ledger = db.shipAmmoSpent;
        const typeKey = JSON.stringify([key, ammo.id]);
        const spent = ledger.key.find(typeKey);
        if (spent)
          ledger.key.update({ ...spent, grams: spent.grams + BigInt(grams) });
        else
          ledger.insert({
            key: typeKey,
            slot: key,
            ammoType: ammo.id,
            grams: BigInt(grams),
          });
      },
    };
  }
  return undefined;
}
/** What a shot meets first: a hull, a heavenly body or a rock on just this line. */
function traceMount(
  ctx: Context,
  source: ShipPose & { systemId: string },
  doc: Parameters<typeof traceToScenery>[1],
  arc: Parameters<typeof traceToScenery>[2],
  heading: number,
  { contacts, scenery }: Pick<NonNullable<Field>, "contacts" | "scenery">,
  variant?: MissileVariant,
) {
  const [x, y] = shipToWorld(source, mountOrigin(doc, arc)),
    range = mountTraceRange(arc, variant),
    angle = source.heading + heading,
    rocks = fieldRocksForShot(
      ctx.db,
      source.systemId,
      { x, y },
      { x: x - Math.sin(angle) * range, y: y + Math.cos(angle) * range },
    );
  return traceToScenery(
    source,
    doc,
    arc,
    heading,
    contacts,
    rocks.length ? [...scenery, ...rocks] : scenery,
    variant,
  );
}
function contactsFor(ctx: Context, rig: Pick<Rig, "shipId">, actorId: string) {
  const actor = ctx.db.character.id.find(actorId);
  if (!actor) return;
  const observer = { db: ctx.db, sender: actor.owner };
  const ships = visibleShipMotion(observer);
  const source = ships.find((s) => s.shipId === rig.shipId);
  if (!source) return;
  const contacts: Contact[] = [];
  for (const s of ships) {
    if (s.shipId === rig.shipId || s.systemId !== source.systemId) continue;
    const other = shipPrefabBinding(ctx.db, s.shipId);
    if (other) contacts.push({ ...s, hull: other.eva });
  }
  contacts.push(...stationContacts(ctx, source.systemId, actor.owner, source));
  const scenery = visibleBodyMotion(observer).flatMap((b) => {
    if (b.systemId !== source.systemId) return [];
    const body = ctx.db.systemBody.id.find(b.bodyId);
    return body && !isBackdrop(body.kind)
      ? [{ ...b, id: b.bodyId, radius: body.radius }]
      : [];
  });
  return { source, contacts, scenery };
}
/** Called Shot (#471): the part on the outside of the first ship in sight along this heading. */
export function partInSight(
  ctx: Context,
  shipId: string,
  actorId: string,
  heading: number,
) {
  const field = contactsFor(ctx, { shipId }, actorId);
  if (!field) return undefined;
  const { source, contacts } = field,
    at: [number, number] = [source.x, source.y];
  let first:
    { shipId: string; local: [number, number]; far: number } | undefined;
  for (const contact of contacts) {
    if (isStationContact(contact.shipId)) continue;
    const hit = castEvaHullBeam(
      contact.hull,
      contact,
      at,
      -(source.heading + heading),
      first?.far ?? SPACE_DISCOVERY_RADIUS_METERS,
    );
    if (hit)
      first = {
        shipId: contact.shipId,
        local: worldToShip(contact, hit.point),
        far: hit.distanceM,
      };
  }
  const other = first && shipPrefabBinding(ctx.db, first.shipId);
  if (!other) return undefined;
  const objectId = impactedMount(
    other.doc,
    prefabShipObjects(other.doc, other.catalog).filter(
      (o) => o.attach !== "interior",
    ),
    first!.local,
    new Set(
      [...ctx.db.shipComponentDamage.by_ship.filter(first!.shipId)]
        .filter((d) => d.hp <= 0)
        .map((d) => d.objectId),
    ),
  );
  return objectId ? { shipId: first!.shipId, objectId } : undefined;
}
type Look = NonNullable<ReturnType<typeof contactsFor>>;
/** Where the shot starts, and what it can meet. */
type Source = ShipPose & { shipId: string; systemId: string };
type Field = (Omit<Look, "source"> & { source: Source }) | undefined;

type RailCharge = NonNullable<
  ReturnType<Context["db"]["shipRailCharge"]["key"]["find"]>
>;
const occupantOf = (ctx: Context, shipId: string) =>
  ctx.db.station.shipId.find(shipId)?.occupantId ?? "";
function dissipated(row: RailCharge): RailCharge {
  return {
    ...row,
    active: false,
    pilotId: "",
    dueMicros: NEVER,
    deviceId: "",
    requiredJ: 0,
    fundedJ: 0,
    heatFactor: 1,
  };
}
function cancelRailCharge(
  ctx: Context,
  row: RailCharge,
  recentRequests?: string[],
) {
  if (row.deviceId) clearPulseSlot(ctx.db, row.shipId, row.deviceId);
  const next = dissipated(row);
  if (recentRequests) next.recentRequests = recentRequests;
  ctx.db.shipRailCharge.key.update(next);
  syncRailBankMeter(ctx, row.shipId);
}

// Charge belongs to the gunner and installed weapon that began it.
// Heartbeat expiry, power, control, disconnect, cruise, refit or lost bank cancels
// safely without firing and keeps all spent energy and accumulated heat.
export function stepRailCharges(ctx: Context) {
  const { db } = ctx;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const due: RailCharge[] = [];
  for (const row of db.shipRailCharge.by_due.filter(
    new Range(null, { tag: "included", value: now }),
  )) {
    due.push(row);
    if (due.length >= MAX_DUE) break;
  }
  for (const row of due) {
    const { shipId, mountId, pilotId } = row;
    const rig = loadRig(ctx, shipId);
    const installedDevice = fittedDevices(db, shipId).find(
      (d) => d.mountId === "mount:" + mountId,
    );
    const fundedJ = railChargeFundedJ(db, shipId, row);
    const needsFunding =
      (row.requiredJ ?? 0) > 0 && fundedJ + 1e-3 < (row.requiredJ ?? 0);
    const bankOk =
      !needsFunding ||
      chargeBankStatusFor(ctx, shipId).byMount.get(mountId)?.connected !==
        false;
    const held =
      row.active &&
      now < row.expiresMicros &&
      (!row.deviceId ||
        !installedDevice ||
        installedDevice.id === row.deviceId) &&
      (pilotId || !occupantOf(ctx, shipId)) &&
      (!pilotId ||
        (!!db.character.id.find(pilotId)?.connected &&
          !isDead(ctx, pilotId) &&
          !db.input.characterId.find(pilotId)?.sprint &&
          stillAtGuns(ctx, shipId, pilotId))) &&
      db.shipTransit?.shipId.find(shipId)?.reason !== "" &&
      !isShipLockedInTransit(db, shipId) &&
      !isShipDestroyed(ctx, shipId) &&
      rig?.installed(mountId)?.id === row.component &&
      rig.ready(mountId) &&
      !mountDisabled(ctx, shipId, mountId) &&
      bankOk;
    if (held) db.shipRailCharge.key.update({ ...row, dueMicros: now + PERIOD });
    else cancelRailCharge(ctx, row);
  }
}

export const visibleShipTubes = (ctx: ReadContext) =>
  shipsShotFrom(ctx).flatMap((id) => [
    ...ctx.db.shipLoadedTubes.by_ship.filter(id),
  ]);
export function visibleShipRailCharges(ctx: ReadContext) {
  return shipsShotFrom(ctx).flatMap((id) =>
    [...ctx.db.shipRailCharge.by_ship.filter(id)].flatMap((row) => {
      if (!row.active) return [];
      const { key, shipId, mountId, component, sequence } = row;
      const { localHeading, startedMicros, readyMicros } = row;
      return [
        {
          key,
          shipId,
          mountId,
          component,
          sequence,
          localHeading,
          startedMicros,
          readyMicros,
        },
      ];
    }),
  );
}

type LastShot = Pick<State, "shotsLeft" | "lastDamage">;
type ChargeAction = "legacy" | "begin" | "release";
/** Undefined: the shot went off. Otherwise why it did not. */
export function resolve(
  ctx: Context,
  rig: WeaponRig,
  last: LastShot,
  arc: PrefabMountArc,
  getField: () => Field,
  heading: number,
  request: string,
  target?: string,
  variant: MissileVariant = "standard",
  payload?: Payload,
  aimM?: number,
  operator = occupantOf(ctx, rig.shipId),
  chargeAction: ChargeAction = "legacy",
) {
  const { shipId } = rig,
    mountId = arc.mount;
  const component = rig.installed(mountId);
  const weapon = component?.weapon;
  if (!weapon || arc.category !== "weapon" || !(arc.rangeM > 0))
    return "Incompatible mount";
  if (!Number.isFinite(heading) || !arcAllows(arc, heading))
    return "Outside firing arc";
  if (payload && weapon.class !== "missile") return "Missile launcher required";
  if (weaponsAreCold(ctx.db, shipId, ctx.timestamp.microsSinceUnixEpoch))
    return "Weapons are cold";
  const over = overcharged(ctx.db, shipId);
  if (over === "locked") return "Guns are locked";
  if (mountDisabled(ctx, shipId, mountId)) return "Mount unavailable";
  if (!rig.ready(mountId)) return rig.lack?.(mountId) ?? "Mount unavailable";
  const key = mountSlotKey(shipId, mountId);
  const events = ctx.db.shipMountActivation;
  const prior = events.key.find(key);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const cycles = ctx.db.shipWeaponCycle;
  const cycle = cycles.key.find(key);
  const shot = weaponCycle(
    component,
    cycle?.mode,
    cycle?.nextBarrel,
    coolantRatio(ctx.db, shipId),
  );
  // Overcharge: only guns fire faster. Heat, energy and ammunition cost the same for every shot.
  const interval =
    (BigInt(shot.cooldownMs) * 1000n) /
    (over === "fast" && weapon.class !== "missile"
      ? BigInt(ABILITY_RULES.overRate)
      : 1n);
  // The previous shot owns its cooldown even across a mode switch.
  const deadline =
    cycle?.nextFireMicros || (prior ? prior.activatedMicros + interval : 0n);
  const chargeMicros = BigInt(shot.chargeMs) * 1000n;
  const isHoldCharge =
    !!rig.doc && chargeMicros > 0n && shot.energyPerShotJ > 0;
  const chargingMsg =
    component.kind === "laser-cannon" ? "Laser charging" : "Rail charging";
  const installedDevice = isHoldCharge
    ? fittedDevices(ctx.db, shipId).find(
        (d) => d.mountId === "mount:" + mountId,
      )
    : undefined;
  const chargeDeviceId = installedDevice?.id ?? "";
  const bank = isHoldCharge ? ctx.db.shipRailCharge.key.find(key) : undefined;
  const charged =
    !!bank?.active &&
    bank.component === component.id &&
    bank.pilotId === operator &&
    (!bank.deviceId || !chargeDeviceId || bank.deviceId === chargeDeviceId) &&
    now < bank.expiresMicros;
  if (isHoldCharge) {
    if (chargeAction === "begin" && charged) return chargingMsg;
    if (chargeAction === "release" && !charged) return "Charge expired";
    if (charged) {
      const fundedJ = railChargeFundedJ(ctx.db, shipId, bank);
      const requiredJ = bank.requiredJ ?? shot.energyPerShotJ;
      if (now < bank.readyMicros || fundedJ + 1e-3 < requiredJ) {
        if (chargeAction === "legacy") {
          ctx.db.shipRailCharge.key.update({
            ...bank,
            localHeading: heading,
            expiresMicros: now + BigInt(CHARGE_HEARTBEAT_TTL_MS) * 1000n,
          });
        }
        return chargingMsg;
      }
    }
  }
  // A new charge may overlap the end of the cooldown, never shorten it.
  const lead = charged ? 0n : chargeMicros;
  if (now + lead + BigInt(shot.graceMs) * 1000n < deadline)
    return "Mount cooling down";
  const gunHeat = effectsOf(ctx.db, operator).gunHeat;
  const currentHeatJ = remainingWeaponHeat(cycle, now, shot.coolingW);
  // Hold-to-charge weapons accumulate 100% of shot heat progressively during charge
  // and hold heat while primed; no second heat spike at release.
  const heatJ = isHoldCharge
    ? charged
      ? currentHeatJ
      : currentHeatJ + shot.heatPerShotJ * gunHeat
    : currentHeatJ + shot.heatPerShotJ * gunHeat;
  if (isHoldCharge && charged) {
    if (currentHeatJ >= shot.heatCapacityJ) return "Weapon overheated";
  } else if (heatJ > shot.heatCapacityJ) {
    return "Weapon overheated";
  }
  const charge =
    !isHoldCharge && shot.energyPerShotJ
      ? ctx.db.shipWeaponCharge.key.find(key)
      : undefined;
  if (isHoldCharge && !charged) {
    const bankStatus = chargeBankStatusFor(ctx, shipId).byMount.get(mountId);
    if (component.kind === "railgun") {
      if (!bankStatus?.connected) return "No capacitor connected";
      if (bankStatus.exactAvailableJ + 1e-6 < shot.energyPerShotJ)
        return "Not enough capacitor energy";
    } else if (
      !bankStatus?.connected ||
      bankStatus.exactAvailableJ + 1e-6 < shot.energyPerShotJ
    ) {
      return "Not enough power to charge";
    }
  }
  if (!isHoldCharge && shot.energyPerShotJ) {
    const missing = shot.energyPerShotJ - (charge?.energyJ ?? 0);
    if (missing > 0)
      return component.kind === "plasma-turret"
        ? "Plasma charging"
        : "Laser charging";
  }
  const previous = ctx.db.shipMountTrace.key.find(key);
  if (
    previous &&
    !canTraverseMount(
      arc,
      previous.localHeading,
      heading,
      Number(now - previous.activatedMicros) / 1e6,
    )
  )
    return "Mount still traversing";
  const ammo = reserve(ctx, rig, mountId, shot.roundsPerShot);
  if (!ammo)
    return burstUnavailableReason(ctx, rig, mountId, shot.roundsPerShot);
  const field = getField();
  const launched = weapon.class === "missile";
  const trace =
    field && (!launched || target)
      ? traceMount(ctx, field.source, rig.doc, arc, heading, field, variant)
      : undefined;
  // Side equipment may project beyond the outline. Accept it only at
  // the requested range, before the first obstruction, on a visible ship.
  if (field && trace && aimM && aimM < trace.distanceM) {
    const origin = shipToWorld(field.source, mountOrigin(rig.doc, arc));
    const angle = field.source.heading + heading;
    const point: [number, number] = [
      origin[0] - Math.sin(angle) * aimM,
      origin[1] + Math.cos(angle) * aimM,
    ];
    for (const contact of field.contacts) {
      if (isStationContact(contact.shipId)) continue;
      const local = worldToShip(contact, point);
      const radius = Math.max(
        contact.hull.radiusM,
        ...(contact.hull.outside ?? []).map((p) => Math.hypot(...p)),
      );
      if (Math.hypot(...local) > radius + GUN_PLATFORM.aimM) continue;
      const binding = shipPrefabBinding(ctx.db, contact.shipId);
      if (!binding) continue;
      const outside = prefabShipObjects(binding.doc, binding.catalog).filter(
        (o) => o.attach === "face",
      );
      const gone = new Set(
        [...ctx.db.shipComponentDamage.by_ship.filter(contact.shipId)]
          .filter((d) => !d.hp)
          .map((d) => d.objectId),
      );
      if (
        !exposedPart(
          binding.doc,
          outside,
          local,
          gone,
          undefined,
          GUN_PLATFORM.aimM,
        )
      )
        continue;
      trace.hit = { shipId: contact.shipId, local };
      trace.distanceM = aimM;
      break;
    }
  }
  const flak = component.kind === "flak-cannon";
  const pd = component.kind === "point-defense";
  const intercept =
    (flak || pd) && field && trace
      ? interceptOrdnance(
          shipToWorld(field.source, mountOrigin(rig.doc, arc)),
          field.source.heading + heading,
          trace.distanceM,
          flak ? weapon.areaRadiusM : 0,
          flightsIn(ctx, field.source.systemId).filter(
            (m) => m.shipId !== shipId,
          ),
          (m) => {
            const bearing = scanBearing(field.source, rig.doc, arc, m);
            if (bearing === undefined) return false;
            const [x, y] = shipToWorld(field.source, mountOrigin(rig.doc, arc));
            return (
              Math.hypot(m.x - x, m.y - y) <
              traceMount(ctx, field.source, rig.doc, arc, bearing, field)
                .distanceM
            );
          },
        )
      : undefined;
  const droneHit =
    !launched && !intercept && field && trace
      ? findHitShipSalvageDrone(
          ctx,
          field.source.systemId,
          shipToWorld(field.source, mountOrigin(rig.doc, arc)),
          // Drone rays measure clockwise from +Y, like the circle beam in traceMount.
          -(field.source.heading + heading),
          trace.distanceM,
          shipId,
        )
      : undefined;
  const hit = intercept || droneHit ? undefined : trace?.hit;
  if (target && !intercept && !droneHit && hit?.shipId !== target)
    return "Blocked";
  if (trace?.ownHull) return "Own hull in the way";
  const sequence = (prior?.sequence ?? 0n) + 1n;
  if (isHoldCharge && !charged) {
    if (bank?.deviceId) clearPulseSlot(ctx.db, shipId, bank.deviceId);
    if (chargeDeviceId) clearPulseSlot(ctx.db, shipId, chargeDeviceId);
    const readyMicros = now + chargeMicros;
    const ttlMicros = BigInt(CHARGE_HEARTBEAT_TTL_MS) * 1000n;
    const expiresMicros =
      chargeAction === "legacy" ? readyMicros + ttlMicros : now + ttlMicros;
    const next = {
      key,
      shipId,
      mountId,
      component: component.id,
      sequence,
      localHeading: heading,
      startedMicros: now,
      readyMicros,
      active: true,
      pilotId: operator,
      expiresMicros,
      dueMicros: now + PERIOD,
      recentRequests: request
        ? [...(bank?.recentRequests ?? []).slice(-15), request]
        : (bank?.recentRequests ?? []),
      deviceId: chargeDeviceId,
      requiredJ: shot.energyPerShotJ,
      fundedJ: 0,
      heatFactor: gunHeat,
    };
    if (bank) ctx.db.shipRailCharge.key.update(next);
    else ctx.db.shipRailCharge.insert(next);
    wakeShipPower(ctx.db, shipId);
    syncRailBankMeter(ctx, shipId);
    return RAIL_STARTED;
  }
  let damage = 0,
    offsetM = 0;
  if (launched) {
    if (!field || !rig.doc) return "Launch position unavailable";
    const error = spawnMissiles(
      ctx,
      field.source,
      rig.doc,
      arc,
      heading,
      sequence,
      {
        ...weapon,
        projectilesPerShot: ammo.rounds ?? weapon.projectilesPerShot,
      },
      variant,
      target ?? "",
      payload ?? "he",
      aimM,
      target ? field.contacts.find((c) => c.shipId === target) : undefined,
      operator,
    );
    if (error) return error;
  } else if (intercept) {
    // Destroy the motor without detonating its warhead or applying splash.
    for (const m of intercept.hits) {
      const { id, shipId, mountId, sequence, systemId, x, y } = m;
      shootDown(ctx, {
        id,
        shipId,
        mountId,
        sequence,
        systemId,
        x,
        y,
        payload: "intercept",
        radiusM: 1.5,
        hit: true,
        impactMicros: now,
      });
    }
  } else if (droneHit) {
    releaseIntake(ctx, droneHit.salvageId);
    ctx.db.shipSalvageDrone.salvageId.delete(droneHit.salvageId);
    const id = ctx.newUuidV4().toString();
    ownOrdnance(ctx, id, shipId);
    shootDown(ctx, {
      id,
      shipId,
      mountId,
      sequence,
      systemId: field!.source.systemId,
      x: droneHit.x,
      y: droneHit.y,
      payload: "intercept",
      radiusM: 1.2,
      hit: true,
      impactMicros: now,
    });
  } else if (hit) {
    const victim = field!.contacts.find((c) => c.shipId === hit.shipId)!;
    const direction = field!.source.heading + heading - victim.heading;
    let distance = trace!.distanceM;
    const damageKind = pd ? "pdc" : flak ? "flak" : weapon.damageType,
      outward: [number, number] = [Math.sin(direction), -Math.cos(direction)];
    // A range never nominates a victim. Only the first hull on the
    // accepted ray can be overflown, and only as far as a clear cursor.
    let aim: [number, number] | undefined;
    if (aimM !== undefined) {
      aim = hit.local;
      if (
        aimM >= trace!.distanceM &&
        aimM <= mountTraceRange(arc, variant) &&
        aimM - trace!.distanceM <= 2 * victim.hull.radiusM
      ) {
        const clear = traceMount(
          ctx,
          field!.source,
          rig.doc,
          arc,
          heading,
          { ...field!, contacts: field!.contacts.filter((c) => c !== victim) },
          variant,
        );
        if (clear.distanceM >= aimM && !clear.ownHull) {
          distance = aimM;
          const d = aimM - trace!.distanceM;
          aim = [hit.local[0] - outward[0] * d, hit.local[1] - outward[1] * d];
        }
      }
    }
    const amount =
      shot.damagePerShot * mountDamageFactor(arc, distance, variant);
    const result = isStationContact(hit.shipId)
      ? applyStationStrike(
          ctx,
          hit.shipId,
          hit.local,
          amount,
          damageKind,
          outward,
          aim,
        )
      : applyShipStrike(
          ctx,
          shipId,
          hit.shipId,
          hit.local,
          amount,
          damageKind,
          "helm:" + key + ":" + sequence,
          outward,
          aim,
          operator,
        );
    if (typeof result !== "string") {
      damage = result.damage;
      offsetM = result.offsetM;
      if (!offsetM && aim && "aimed" in result && result.aimed)
        trace!.distanceM = distance;
    } else return result;
    if (typeof result !== "string" && !("wreck" in result))
      noteStationHit(ctx, hit.shipId, shipId, operator);
  } else if (trace?.blockedBy) {
    const [x, y] = shipToWorld(field!.source, mountOrigin(rig.doc, arc)),
      angle = field!.source.heading + heading;
    shootRock(ctx, {
      ...{ shipId, systemId: field!.source.systemId, rockId: trace.blockedBy },
      x: x - Math.sin(angle) * trace.distanceM,
      y: y + Math.cos(angle) * trace.distanceM,
      damage:
        shot.damagePerShot * mountDamageFactor(arc, trace.distanceM, variant),
      kind: weapon.damageType,
    });
  }
  ammo.commit();
  passageShot(ctx, shipId);
  if (bank) cancelRailCharge(ctx, bank);
  if (charge && !isHoldCharge) {
    ctx.db.shipWeaponCharge.key.update({
      ...charge,
      energyJ: charge.energyJ - shot.energyPerShotJ,
    });
    wakeShipPower(ctx.db, shipId);
  }
  const nextCycle = {
    key,
    shipId,
    mountId,
    sequence,
    component: component.id,
    barrelMask: shot.barrelMask,
    mode: shot.mode,
    nextBarrel: shot.nextBarrel,
    nextFireMicros: (now < deadline ? deadline : now) + interval,
    heatJ: isHoldCharge ? currentHeatJ : heatJ,
    updatedMicros: now,
    recentRequests: cycle?.recentRequests ?? [],
  };
  if (cycle) cycles.key.update(nextCycle);
  else cycles.insert(nextCycle);
  last.shotsLeft = ammo.shotsLeft;
  last.lastDamage = Math.round(damage);
  const event = { key, shipId, mountId, sequence, activatedMicros: now };
  const row = {
    ...event,
    recentRequests: request
      ? [...(prior?.recentRequests ?? []).slice(-15), request]
      : (prior?.recentRequests ?? []),
  };
  if (prior) events.key.update(row);
  else events.insert(row);
  ctx.db.shipTow?.shipId.delete(shipId);
  const visible = {
    ...event,
    localHeading: heading,
    distanceM:
      !launched && trace
        ? (intercept?.distanceM ??
          droneHit?.distanceM ??
          Math.max(0, trace.distanceM - offsetM))
        : mountTraceRange(arc, variant),
    hit:
      !launched && (!!intercept || !!droneHit || !!hit || !!trace?.blockedBy),
  };
  const traces = ctx.db.shipMountTrace;
  if (previous) traces.key.update(visible);
  else traces.insert(visible);
  noteShot(ctx.db, key);
}
type MountCommand = {
  shipId: string;
  mountId: string;
  operationId: string;
  aimM?: number;
};

export function fireShipMountAt(
  ctx: Context,
  command: MountCommand & { localHeading: number; aimM?: number },
) {
  if (!Number.isFinite(command.localHeading))
    throw new SenderError("Invalid local heading");
  manualFire(
    ctx,
    command,
    Math.atan2(Math.sin(command.localHeading), Math.cos(command.localHeading)),
  );
}

/**
 * Hold-to-charge trigger reducer for railguns and lasers:
 * - "begin": start progressive energy draw and heat accumulation (never discharges).
 * - "hold": refresh active heartbeat lease (and optionally update live aim); mountId="" refreshes all caller holds on ship.
 * - "release": deliberate release using aim at release; fires if fully funded & charged, cancels cleanly if undercharged (keeping spent energy/heat).
 * - "cancel": explicit abort (blur, UI capture, ESC, group/mode switch); never fires, keeps spent energy/heat; mountId="" cancels all caller holds on ship.
 */
export function shipChargeTrigger(
  ctx: Context,
  command: {
    shipId: string;
    mountId: string;
    action: string;
    operationId: string;
    localHeading: number;
    aimM: number;
  },
) {
  const { shipId, mountId, action, operationId, localHeading, aimM } = command;
  if (
    action !== "begin" &&
    action !== "hold" &&
    action !== "release" &&
    action !== "cancel"
  )
    throw new SenderError("Invalid charge trigger action");

  if (action === "cancel") {
    const actor = activeCharacterFor(ctx.db, ctx.sender);
    if (!actor?.connected) return;
    if (mountId) {
      let key: string;
      try {
        key = mountSlotKey(shipId, mountId);
      } catch {
        throw new SenderError("Invalid mount ID");
      }
      const bank = ctx.db.shipRailCharge.key.find(key);
      if (bank?.active && bank.pilotId === actor.id)
        cancelRailCharge(ctx, bank);
      return;
    }
    for (const row of [...ctx.db.shipRailCharge.by_ship.filter(shipId)]) {
      if (row.active && row.pilotId === actor.id) cancelRailCharge(ctx, row);
    }
    return;
  }

  const actor = pilot(ctx, shipId, "guns");
  const now = ctx.timestamp.microsSinceUnixEpoch;

  if (action === "hold") {
    if (
      ctx.db.shipTransit?.shipId.find(shipId)?.reason === "" ||
      ctx.db.input.characterId.find(actor.id)?.sprint
    )
      return;
    const ttlMicros = BigInt(CHARGE_HEARTBEAT_TTL_MS) * 1000n;
    const extend = (row: RailCharge, heading?: number) => {
      if (!row.active || row.pilotId !== actor.id) return;
      if (now >= row.expiresMicros) {
        cancelRailCharge(ctx, row);
        return;
      }
      let nextHeading = row.localHeading;
      if (heading !== undefined && Number.isFinite(heading)) {
        const normalized = Math.atan2(Math.sin(heading), Math.cos(heading));
        const arc = readShipArmament(ctx, shipId)?.arcs.find(
          (a) => a.mount === row.mountId,
        );
        if (arc && arcAllows(arc, normalized)) nextHeading = normalized;
      }
      ctx.db.shipRailCharge.key.update({
        ...row,
        localHeading: nextHeading,
        expiresMicros: now + ttlMicros,
      });
    };
    if (mountId) {
      let key: string;
      try {
        key = mountSlotKey(shipId, mountId);
      } catch {
        throw new SenderError("Invalid mount ID");
      }
      const row = ctx.db.shipRailCharge.key.find(key);
      if (row) extend(row, localHeading);
      return;
    }
    for (const row of [...ctx.db.shipRailCharge.by_ship.filter(shipId)]) {
      extend(row);
    }
    return;
  }

  if (!Number.isFinite(localHeading))
    throw new SenderError("Invalid local heading");
  if (!Number.isFinite(aimM) || aimM < 0)
    throw new SenderError("Invalid aim distance");
  const normalizedHeading = Math.atan2(
    Math.sin(localHeading),
    Math.cos(localHeading),
  );
  const optionalAimM = aimM > 0 ? aimM : undefined;
  let key: string, request: string;
  try {
    key = mountSlotKey(shipId, mountId);
    request = mountReceiptKey(actor.id, operationId);
  } catch {
    throw new SenderError("Invalid mount or operation ID");
  }
  if (
    ctx.db.shipMountActivation.key
      .find(key)
      ?.recentRequests.includes(request) ||
    ctx.db.shipRailCharge.key.find(key)?.recentRequests.includes(request)
  )
    return;

  if (action === "begin") {
    if (leaveDark(ctx, shipId, "fire")) return;
    if (
      ctx.db.shipTransit?.shipId.find(shipId)?.reason === "" ||
      ctx.db.input.characterId.find(actor.id)?.sprint
    )
      throw new SenderError("Leave cruise before firing");
    const rig = loadRig(ctx, shipId);
    if (!rig) throw new SenderError("Mount unavailable");
    const arc = rig.arcs.find((a) => a.mount === mountId);
    if (!arc) throw new SenderError("Unknown gun mount");
    const comp = rig.installed(mountId);
    if (!comp?.weapon || !weaponCycle(comp).chargeMs)
      throw new SenderError("Weapon does not charge");
    const shot = { ...lastShotOf(ctx.db, shipId) };
    const error = resolve(
      ctx,
      rig,
      shot,
      arc,
      () => contactsFor(ctx, rig, actor.id),
      normalizedHeading,
      request,
      undefined,
      undefined,
      undefined,
      optionalAimM,
      actor.id,
      "begin",
    );
    if (error && error !== RAIL_STARTED) throw new SenderError(error);
    keepLastShot(ctx, shipId, shot);
    const state = readState(ctx, shipId);
    if (state.dueMicros !== NEVER || state.status !== "Manual") {
      disarm(state);
      save(ctx, state);
    }
    return;
  }

  // action === "release"
  const bank = ctx.db.shipRailCharge.key.find(key);
  if (!bank?.active || bank.pilotId !== actor.id) return;
  if (now >= bank.expiresMicros) {
    cancelRailCharge(ctx, bank, [...bank.recentRequests.slice(-15), request]);
    return;
  }
  const installedDevice = fittedDevices(ctx.db, shipId).find(
    (d) => d.mountId === "mount:" + mountId,
  );
  const deviceMismatch =
    !!bank.deviceId &&
    !!installedDevice &&
    installedDevice.id !== bank.deviceId;
  const fundedJ = railChargeFundedJ(ctx.db, shipId, bank);
  const undercharged =
    deviceMismatch ||
    now < bank.readyMicros ||
    !(bank.requiredJ > 0) ||
    fundedJ + 1e-3 < bank.requiredJ;
  if (undercharged) {
    // Default early release cancels undercharged shots cleanly and keeps spent energy & heat.
    cancelRailCharge(ctx, bank, [...bank.recentRequests.slice(-15), request]);
    return;
  }
  if (
    ctx.db.shipTransit?.shipId.find(shipId)?.reason === "" ||
    ctx.db.input.characterId.find(actor.id)?.sprint
  ) {
    // Never throw after cancel: a thrown transaction rolls back the cancel.
    cancelRailCharge(ctx, bank, [...bank.recentRequests.slice(-15), request]);
    return;
  }
  const rig = loadRig(ctx, shipId);
  if (!rig) {
    cancelRailCharge(ctx, bank, [...bank.recentRequests.slice(-15), request]);
    return;
  }
  const arc = rig.arcs.find((a) => a.mount === mountId);
  if (!arc) {
    cancelRailCharge(ctx, bank, [...bank.recentRequests.slice(-15), request]);
    return;
  }
  const shot = { ...lastShotOf(ctx.db, shipId) };
  const error = resolve(
    ctx,
    rig,
    shot,
    arc,
    () => contactsFor(ctx, rig, actor.id),
    normalizedHeading,
    request,
    undefined,
    undefined,
    undefined,
    optionalAimM,
    actor.id,
    "release",
  );
  if (error) {
    // The trigger was deliberately released with invalid release aim/state:
    // commit cancel cleanly (zero rollback, zero ghost hold, keep spent energy & heat).
    cancelRailCharge(ctx, bank, [...bank.recentRequests.slice(-15), request]);
    return;
  }
  keepLastShot(ctx, shipId, shot);
  const state = readState(ctx, shipId);
  if (state.dueMicros !== NEVER || state.status !== "Manual") {
    disarm(state);
    save(ctx, state);
  }
}

export type FireGroupMode = "together" | "alternate" | "round_robin";
export interface GroupMemberAim {
  mountId: string;
  localHeading: number;
  aimM?: number;
  aimValid?: boolean;
}
export interface ShipFireGroupCommand {
  shipId: string;
  group: number;
  mode: string;
  membersJson: string;
  action: string;
  variant: string;
  payload: string;
  targetShipId: string;
  operationId: string;
}

function normalizeFireGroupMode(mode: string): FireGroupMode {
  if (mode === "together") return "together";
  if (mode === "alternate") return "alternate";
  if (mode === "round_robin" || mode === "round-robin") return "round_robin";
  throw new SenderError("Invalid firing mode");
}

function parseGroupMembers(membersJson: string): Map<string, GroupMemberAim> {
  const out = new Map<string, GroupMemberAim>();
  if (!membersJson) return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(membersJson);
  } catch {
    throw new SenderError("Invalid weapon group members");
  }
  if (!Array.isArray(parsed) || parsed.length > 32)
    throw new SenderError("Invalid weapon group members");
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.mountId !== "string" || !rec.mountId) continue;
    if (out.has(rec.mountId)) continue;
    const rawHeading = rec.localHeading;
    const rawAimValid = rec.aimValid;
    const aimValid = rawAimValid === false ? false : true;
    const heading =
      typeof rawHeading === "number" && Number.isFinite(rawHeading)
        ? Math.atan2(Math.sin(rawHeading), Math.cos(rawHeading))
        : 0;
    if (
      aimValid &&
      (typeof rawHeading !== "number" || !Number.isFinite(rawHeading))
    )
      continue;
    const rawAim = rec.aimM;
    const aimM =
      typeof rawAim === "number" && Number.isFinite(rawAim) && rawAim > 0
        ? rawAim
        : undefined;
    out.set(rec.mountId, {
      mountId: rec.mountId,
      localHeading: heading,
      aimM,
      aimValid,
    });
  }
  return out;
}

/**
 * Reusable onboard ship computer group dispatch (shared by manual `shipFireGroup`
 * and server-side targeting computer queues such as #3182).
 *
 * The ship computer owns mount eligibility, bank/rotation selection, held stagger pacing,
 * progressive capacitor/grid budget non-overcommit, charge lease refresh, deliberate
 * aim-at-release discharge, and non-throwing cancel on early/invalid release.
 */
export function dispatchShipGroupFire(
  ctx: Context,
  actorId: string,
  command: {
    shipId: string;
    group: number;
    mode: FireGroupMode;
    members: ReadonlyMap<string, GroupMemberAim>;
    action: "begin" | "hold" | "release" | "cancel";
    variant?: string;
    payload?: string;
    targetShipId?: string;
    operationId?: string;
  },
): { acted: number; error?: string } {
  const { shipId, group, mode, members, action } = command;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const ttlMicros = BigInt(CHARGE_HEARTBEAT_TTL_MS) * 1000n;
  const groupKey = `${shipId}/${group}`;
  const groupTable = ctx.db.shipFireGroupState;
  const priorGroup = groupTable?.key.find(groupKey);
  const request = command.operationId
    ? mountReceiptKey(actorId, command.operationId)
    : "";

  if (action === "cancel") {
    let acted = 0;
    for (const row of [...ctx.db.shipRailCharge.by_ship.filter(shipId)]) {
      if (!row.active || row.pilotId !== actorId) continue;
      if (members.size > 0 && !members.has(row.mountId)) continue;
      cancelRailCharge(ctx, row);
      acted++;
    }
    return { acted };
  }

  if (request && priorGroup?.recentRequests.includes(request)) {
    return { acted: 0 };
  }

  const saveGroupState = (patch: {
    altBank?: number;
    lastMountId?: string;
    lastTurnMicros?: bigint;
    recordRequest?: boolean;
  }) => {
    if (!groupTable) return;
    const recentRequests =
      patch.recordRequest && request
        ? [...(priorGroup?.recentRequests ?? []).slice(-15), request]
        : (priorGroup?.recentRequests ?? []);
    const next = {
      key: groupKey,
      shipId,
      group,
      mode,
      altBank: patch.altBank ?? priorGroup?.altBank ?? 0,
      lastMountId: patch.lastMountId ?? priorGroup?.lastMountId ?? "",
      lastTurnMicros: patch.lastTurnMicros ?? priorGroup?.lastTurnMicros ?? 0n,
      recentRequests,
    };
    if (priorGroup) groupTable.key.update(next);
    else groupTable.insert(next);
  };

  if (action === "release") {
    const inCruise =
      ctx.db.shipTransit?.shipId.find(shipId)?.reason === "" ||
      ctx.db.input.characterId.find(actorId)?.sprint;
    const rig = inCruise ? undefined : loadRig(ctx, shipId);
    const shot = { ...lastShotOf(ctx.db, shipId) };
    let fieldCache: Field | null = null;
    const getField = () => {
      if (fieldCache === null)
        fieldCache = rig ? contactsFor(ctx, rig, actorId) : undefined;
      return fieldCache;
    };
    const installedByMount = new Map(
      fittedDevices(ctx.db, shipId).map((d) => [d.mountId, d]),
    );
    let discharged = 0;
    for (const row of [...ctx.db.shipRailCharge.by_ship.filter(shipId)]) {
      if (!row.active || row.pilotId !== actorId) continue;
      if (members.size > 0 && !members.has(row.mountId)) continue;
      const mountReq = request ? `${request}:${row.mountId}` : "";
      if (now >= row.expiresMicros) {
        cancelRailCharge(
          ctx,
          row,
          mountReq ? [...row.recentRequests.slice(-15), mountReq] : undefined,
        );
        continue;
      }
      const installed = installedByMount.get("mount:" + row.mountId);
      const mismatch =
        !!row.deviceId && !!installed && installed.id !== row.deviceId;
      const fundedJ = railChargeFundedJ(ctx.db, shipId, row);
      const undercharged =
        mismatch ||
        now < row.readyMicros ||
        !(row.requiredJ > 0) ||
        fundedJ + 1e-3 < row.requiredJ;
      const aim = members.get(row.mountId);
      const arc = rig?.arcs.find((a) => a.mount === row.mountId);
      if (undercharged || !rig || !arc || !aim || aim.aimValid === false) {
        // Early release or invalid release state cancels cleanly without throwing.
        cancelRailCharge(
          ctx,
          row,
          mountReq ? [...row.recentRequests.slice(-15), mountReq] : undefined,
        );
        continue;
      }
      const err = resolve(
        ctx,
        rig,
        shot,
        arc,
        getField,
        aim.localHeading,
        mountReq,
        undefined,
        undefined,
        undefined,
        aim.aimM,
        actorId,
        "release",
      );
      if (err) {
        // Invalid aim/state on deliberate release: commit cancel cleanly, zero rollback.
        cancelRailCharge(
          ctx,
          row,
          mountReq ? [...row.recentRequests.slice(-15), mountReq] : undefined,
        );
      } else {
        discharged++;
      }
    }
    if (request) saveGroupState({ recordRequest: true });
    if (discharged > 0) {
      keepLastShot(ctx, shipId, shot);
      const state = readState(ctx, shipId);
      if (state.dueMicros !== NEVER || state.status !== "Manual") {
        disarm(state);
        save(ctx, state);
      }
    }
    return { acted: discharged };
  }

  // action === "begin" | "hold"
  if (action === "begin" && leaveDark(ctx, shipId, "fire")) {
    saveGroupState({ recordRequest: true });
    return { acted: 0 };
  }
  const inCruise =
    ctx.db.shipTransit?.shipId.find(shipId)?.reason === "" ||
    ctx.db.input.characterId.find(actorId)?.sprint;
  if (inCruise) {
    return {
      acted: 0,
      error: action === "begin" ? "Leave cruise before firing" : undefined,
    };
  }
  const rig = loadRig(ctx, shipId);
  if (!rig) {
    return {
      acted: 0,
      error: action === "begin" ? "Mount unavailable" : undefined,
    };
  }

  // Refresh active charge heartbeat leases and live aim headings on "hold".
  if (action === "hold") {
    for (const row of [...ctx.db.shipRailCharge.by_ship.filter(shipId)]) {
      if (!row.active || row.pilotId !== actorId) continue;
      if (now >= row.expiresMicros) {
        cancelRailCharge(ctx, row);
        continue;
      }
      let nextHeading = row.localHeading;
      const aim = members.get(row.mountId);
      if (aim && aim.aimValid !== false) {
        const arc = rig.arcs.find((a) => a.mount === row.mountId);
        if (arc && arcAllows(arc, aim.localHeading))
          nextHeading = aim.localHeading;
      }
      ctx.db.shipRailCharge.key.update({
        ...row,
        localHeading: nextHeading,
        expiresMicros: now + ttlMicros,
      });
    }
  }

  // Canonical server-ordered member list (preserving rig.arcs order, never client order).
  const coolant = coolantRatio(ctx.db, shipId);
  const over = overcharged(ctx.db, shipId);
  const canonical = rig.arcs.flatMap((arc) => {
    const aim = members.get(arc.mount);
    if (!aim) return [];
    const comp = rig.installed(arc.mount);
    if (!comp?.weapon || arc.category !== "weapon" || !(arc.rangeM > 0))
      return [];
    const key = mountSlotKey(shipId, arc.mount);
    const cycle = ctx.db.shipWeaponCycle.key.find(key);
    const shot = weaponCycle(comp, cycle?.mode, cycle?.nextBarrel, coolant);
    const isCharge = shot.chargeMs > 0 && shot.energyPerShotJ > 0;
    const isMissile = comp.weapon.class === "missile";
    const cooldownMs =
      over === "fast" && !isMissile
        ? Math.max(50, Math.floor(shot.cooldownMs / ABILITY_RULES.overRate))
        : shot.cooldownMs;
    return [
      {
        arc,
        aim,
        comp,
        shot,
        isCharge,
        isMissile,
        cooldownMs,
      },
    ];
  });
  if (!canonical.length) {
    return {
      acted: 0,
      error: action === "begin" ? "Unknown gun mount" : undefined,
    };
  }

  // Hold ticks continue instant-fire mounts only; hold-to-charge mounts start on "begin".
  const candidates =
    action === "hold" ? canonical.filter((m) => !m.isCharge) : canonical;
  if (!candidates.length) return { acted: 0 };

  const missileVariant = (command.variant || "standard") as MissileVariant;
  const missilePayload = (command.payload || "he") as Payload;
  const missileTarget = command.targetShipId || "";
  const validMissileSelection =
    (missilePayload === "he" ||
      missilePayload === "emp" ||
      missilePayload === "cluster") &&
    (missileVariant === "standard"
      ? !missileTarget
      : !!missileTarget &&
        (missileVariant === "seeker" || missileVariant === "breaker"));

  const shotState = { ...lastShotOf(ctx.db, shipId) };
  let fieldCache: Field | null = null;
  const getField = () => {
    if (fieldCache === null) fieldCache = contactsFor(ctx, rig, actorId);
    return fieldCache;
  };
  let firstError: string | undefined;

  const tryMember = (m: (typeof canonical)[number]): boolean => {
    if (m.aim.aimValid === false) {
      firstError ??= "Outside firing arc";
      return false;
    }
    if (mountDisabled(ctx, shipId, m.arc.mount) || !rig.ready(m.arc.mount)) {
      firstError ??= rig.lack?.(m.arc.mount) ?? "Mount unavailable";
      return false;
    }
    const key = mountSlotKey(shipId, m.arc.mount);
    const mountReq = request ? `${request}:${m.arc.mount}` : "";
    if (m.isCharge) {
      const existing = ctx.db.shipRailCharge.key.find(key);
      if (existing?.active && now < existing.expiresMicros) {
        firstError ??=
          m.comp.kind === "laser-cannon" ? "Laser charging" : "Rail charging";
        return false;
      }
      const err = resolve(
        ctx,
        rig,
        shotState,
        m.arc,
        getField,
        m.aim.localHeading,
        mountReq,
        undefined,
        undefined,
        undefined,
        m.aim.aimM,
        actorId,
        "begin",
      );
      if (err === RAIL_STARTED) return true;
      if (err) firstError ??= err;
      return false;
    }
    if (m.isMissile) {
      if (!validMissileSelection) {
        firstError ??= "Invalid missile selection";
        return false;
      }
      let solution: ReturnType<typeof missileSolution>;
      if (missileVariant !== "standard") {
        const lock = ctx.db.shipMissileLock.shipId.find(shipId);
        if (
          !lock ||
          lock.targetShipId !== missileTarget ||
          !lock.targetShipId ||
          lock.variant !== missileVariant ||
          lock.pilotId !== actorId ||
          lock.connection !== ctx.connectionId?.toHexString() ||
          ctx.db.inputControl.characterId.find(actorId)?.connectionId !==
            lock.connection ||
          !lock.ready ||
          now < lock.readyMicros ||
          now >= lock.expiresMicros
        ) {
          firstError ??= "Live missile lock required";
          return false;
        }
        solution = missileSolution(
          ctx,
          rig,
          actorId,
          { targetShipId: missileTarget, variant: missileVariant },
          m.arc.mount,
          m.aim.aimM
            ? { heading: m.aim.localHeading, range: m.aim.aimM }
            : undefined,
        );
        if (!solution) {
          firstError ??= "Missile target unavailable";
          return false;
        }
      }
      const err = resolve(
        ctx,
        rig,
        shotState,
        m.arc,
        () => solution?.field ?? getField(),
        solution?.bearing ?? m.aim.localHeading,
        mountReq,
        solution?.targetShipId,
        solution?.variant ?? "standard",
        missilePayload,
        solution ? solution.range : m.aim.aimM,
        actorId,
      );
      if (!err) return true;
      firstError ??= err;
      return false;
    }
    const err = resolve(
      ctx,
      rig,
      shotState,
      m.arc,
      getField,
      m.aim.localHeading,
      mountReq,
      undefined,
      undefined,
      undefined,
      m.aim.aimM,
      actorId,
    );
    if (!err) return true;
    firstError ??= err;
    return false;
  };

  let acted = 0;
  let nextAltBank = priorGroup?.altBank ?? 0;
  let nextLastMountId = priorGroup?.lastMountId ?? "";
  let nextTurnMicros = priorGroup?.lastTurnMicros ?? 0n;

  if (mode === "together") {
    for (const m of candidates) {
      if (tryMember(m)) {
        acted++;
        nextLastMountId = m.arc.mount;
      }
    }
    if (acted > 0) nextTurnMicros = now;
  } else if (mode === "alternate") {
    const bank0 = candidates.filter((_, i) => i % 2 === 0);
    const bank1 = candidates.filter((_, i) => i % 2 === 1);
    const preferred = nextAltBank % 2 === 0 ? 0 : 1;
    // On held input, stagger alternating banks by half the group's cadence.
    if (action === "hold" && bank0.length > 0 && bank1.length > 0) {
      const avgCooldownMs =
        candidates.reduce((sum, m) => sum + m.cooldownMs, 0) /
        candidates.length;
      const staggerMicros =
        BigInt(Math.max(100, Math.floor(avgCooldownMs / 2))) * 1000n;
      if (now < nextTurnMicros + staggerMicros) return { acted: 0 };
    }
    const orderBanks: [number, typeof candidates][] =
      preferred === 0
        ? [
            [0, bank0],
            [1, bank1],
          ]
        : [
            [1, bank1],
            [0, bank0],
          ];
    for (const [bankIndex, bankMembers] of orderBanks) {
      if (!bankMembers.length) continue;
      for (const m of bankMembers) {
        if (tryMember(m)) {
          acted++;
          nextLastMountId = m.arc.mount;
        }
      }
      if (acted > 0) {
        nextAltBank = (bankIndex + 1) % 2;
        nextTurnMicros = now;
        break;
      }
    }
  } else {
    // round_robin: one eligible mount per turn in stable cyclic order.
    const onlineCount = candidates.filter(
      (m) => !mountDisabled(ctx, shipId, m.arc.mount) && rig.ready(m.arc.mount),
    ).length;
    if (action === "hold" && onlineCount > 1) {
      const avgCooldownMs =
        candidates.reduce((sum, m) => sum + m.cooldownMs, 0) /
        candidates.length;
      const staggerMicros =
        BigInt(Math.max(80, Math.floor(avgCooldownMs / onlineCount))) * 1000n;
      if (now < nextTurnMicros + staggerMicros) return { acted: 0 };
    }
    const prevIdx = candidates.findIndex(
      (m) => m.arc.mount === nextLastMountId,
    );
    const startIdx = prevIdx >= 0 ? (prevIdx + 1) % candidates.length : 0;
    for (let offset = 0; offset < candidates.length; offset++) {
      const m = candidates[(startIdx + offset) % candidates.length]!;
      if (tryMember(m)) {
        acted++;
        nextLastMountId = m.arc.mount;
        nextTurnMicros = now;
        break;
      }
    }
  }

  if (acted > 0) {
    saveGroupState({
      altBank: nextAltBank,
      lastMountId: nextLastMountId,
      lastTurnMicros: nextTurnMicros,
      recordRequest: action === "begin",
    });
    keepLastShot(ctx, shipId, shotState);
    const state = readState(ctx, shipId);
    if (state.dueMicros !== NEVER || state.status !== "Manual") {
      disarm(state);
      save(ctx, state);
    }
    return { acted };
  }
  return { acted: 0, error: action === "begin" ? firstError : undefined };
}

/**
 * Single authoritative manual weapon-group reducer owned by the onboard ship computer.
 * Client sends all configured group members with per-mount aim headings (no client
 * mount filtering or rotation); server validates authority, readiness, budgets, and
 * chooses which guns receive charge/fire intent according to group mode.
 */
export function shipFireGroup(ctx: Context, command: ShipFireGroupCommand) {
  const { shipId, group, action, membersJson } = command;
  if (!Number.isInteger(group) || group < 1 || group > 6)
    throw new SenderError("Invalid weapon group");
  const mode = normalizeFireGroupMode(command.mode);
  if (
    action !== "begin" &&
    action !== "hold" &&
    action !== "release" &&
    action !== "cancel"
  )
    throw new SenderError("Invalid group fire action");
  const members = parseGroupMembers(membersJson);

  if (action === "cancel") {
    const actor = activeCharacterFor(ctx.db, ctx.sender);
    if (!actor?.connected) return;
    dispatchShipGroupFire(ctx, actor.id, {
      shipId,
      group,
      mode,
      members,
      action: "cancel",
    });
    return;
  }

  const actor = pilot(ctx, shipId, "guns");
  if ((action === "begin" || action === "release") && command.operationId) {
    try {
      mountReceiptKey(actor.id, command.operationId);
    } catch {
      throw new SenderError("Invalid operation ID");
    }
  }
  const result = dispatchShipGroupFire(ctx, actor.id, {
    shipId,
    group,
    mode,
    members,
    action,
    variant: command.variant,
    payload: command.payload,
    targetShipId: command.targetShipId,
    operationId: command.operationId,
  });
  if (action === "begin" && result.acted === 0 && result.error) {
    throw new SenderError(result.error);
  }
}

type MissileChoice = { targetShipId: string; variant: string };
export function launchShipMissile(
  ctx: Context,
  command: MountCommand &
    MissileChoice & { localHeading: number; payload: string },
) {
  const { localHeading, payload, variant, targetShipId } = command;
  if (
    !Number.isFinite(localHeading) ||
    (payload !== "he" && payload !== "emp" && payload !== "cluster") ||
    (variant === "standard"
      ? !!targetShipId
      : !targetShipId || (variant !== "seeker" && variant !== "breaker"))
  )
    throw new SenderError("Invalid missile selection");
  manualFire(
    ctx,
    command,
    Math.atan2(Math.sin(localHeading), Math.cos(localHeading)),
    variant === "standard" ? undefined : command,
    payload,
  );
}

function manualFire(
  ctx: Context,
  { shipId, mountId, operationId, aimM }: MountCommand,
  localHeading: number,
  missile?: MissileChoice,
  payload?: Payload,
) {
  const actor = pilot(ctx, shipId, "guns");
  if (aimM !== undefined && (!Number.isFinite(aimM) || aimM < 0))
    throw new SenderError("Invalid aim distance");
  let key: string, request: string;
  try {
    key = mountSlotKey(shipId, mountId);
    request = mountReceiptKey(actor.id, operationId);
  } catch {
    throw new SenderError("Invalid mount or operation ID");
  }
  if (
    ctx.db.shipMountActivation.key
      .find(key)
      ?.recentRequests.includes(request) ||
    ctx.db.shipRailCharge.key.find(key)?.recentRequests.includes(request)
  )
    return;
  // The fire key of a dark ship lights it up. The first shot comes later, as a warning to others.
  if (leaveDark(ctx, shipId, "fire")) return;
  if (
    ctx.db.shipTransit?.shipId.find(shipId)?.reason === "" ||
    ctx.db.input.characterId.find(actor.id)?.sprint
  )
    throw new SenderError("Leave cruise before firing");
  const rig = loadRig(ctx, shipId);
  if (!rig) throw new SenderError("Mount unavailable");
  const arc = rig.arcs.find((a) => a.mount === mountId);
  if (!arc) throw new SenderError("Unknown gun mount");
  const shot = { ...lastShotOf(ctx.db, shipId) };
  let solution: ReturnType<typeof missileSolution>;
  if (missile) {
    const lock = ctx.db.shipMissileLock.shipId.find(shipId);
    const now = ctx.timestamp.microsSinceUnixEpoch;
    if (
      !lock ||
      lock.targetShipId !== missile.targetShipId ||
      !lock.targetShipId ||
      lock.variant !== missile.variant ||
      lock.pilotId !== actor.id ||
      lock.connection !== ctx.connectionId?.toHexString() ||
      ctx.db.inputControl.characterId.find(actor.id)?.connectionId !==
        lock.connection ||
      !lock.ready ||
      now < lock.readyMicros ||
      now >= lock.expiresMicros
    )
      throw new SenderError("Live missile lock required");
    solution = missileSolution(
      ctx,
      rig,
      actor.id,
      missile,
      mountId,
      aimM ? { heading: localHeading, range: aimM } : undefined,
    );
    if (!solution) throw new SenderError("Missile target unavailable");
  }
  const error = resolve(
    ctx,
    rig,
    shot,
    arc,
    () => solution?.field ?? contactsFor(ctx, rig, actor.id),
    solution?.bearing ?? localHeading,
    request,
    solution?.targetShipId,
    solution?.variant,
    payload,
    solution ? solution.range : aimM,
    actor.id,
  );
  if (error && error !== RAIL_STARTED) throw new SenderError(error);
  keepLastShot(ctx, shipId, shot);
  // Whoever fires by hand takes over from the guns. The row stays as it is while nothing is armed.
  const state = readState(ctx, shipId);
  if (state.dueMicros !== NEVER || state.status !== "Manual") {
    disarm(state);
    save(ctx, state);
  }
}

/** Everything an automatic gun must look past. Undefined when something near has
 * no known shape: it could be a friend in the line of fire. */
export function fieldAround(
  ctx: Context,
  source: Source,
  nearby: readonly Source[],
): NonNullable<Field> | undefined {
  const { db } = ctx,
    contacts: Contact[] = [];
  for (const row of nearby) {
    const binding = shipPrefabBinding(db, row.shipId);
    if (!binding) {
      // Unknown geometry could be a friendly blocking the line of fire.
      if (
        Math.hypot(row.x - source.x, row.y - source.y) <=
        SPACE_DISCOVERY_RADIUS_METERS
      )
        return;
      continue;
    }
    contacts.push({ ...row, hull: binding.eva });
  }
  const scenery: NonNullable<Field>["scenery"] = [];
  let count = 0;
  for (const row of db.bodyWorldMotion.by_system.filter(source.systemId)) {
    if (++count > SOLAR_SYSTEM_BODY_LIMIT) return;
    const body = db.systemBody.id.find(row.bodyId);
    if (!body) return;
    if (!isBackdrop(body.kind))
      scenery.push({ ...row, id: row.bodyId, radius: body.radius });
  }
  return { source, contacts, scenery };
}
function disarm(state: State) {
  state.pilotId = "";
  state.connection = "";
  state.dueMicros = NEVER;
  state.status = "Manual";
  state.heading = 0;
}
export function setShipDefense(
  ctx: Context,
  { shipId, enabled }: { shipId: string; enabled: boolean },
) {
  const actor = pilot(ctx, shipId, "guns");
  const state = readState(ctx, shipId);
  if (enabled) {
    const rig = loadRig(ctx, shipId);
    const mount = rig && turret(ctx, rig);
    if (!rig || !mount || !ctx.connectionId)
      throw new SenderError("Auto needs a turret with power");
    if (!sensors(ctx, rig).length)
      throw new SenderError("Auto needs a scanner with power");
    const defenseRounds = weaponCycle(
      rig.installed(mount.mount)!,
      ctx.db.shipWeaponCycle.key.find(mountSlotKey(shipId, mount.mount))?.mode,
    ).roundsPerShot;
    if (!reserve(ctx, rig, mount.mount, defenseRounds))
      throw new SenderError(
        burstUnavailableReason(ctx, rig, mount.mount, defenseRounds),
      );
    if (
      state.pilotId === actor.id &&
      state.connection === ctx.connectionId.toHexString()
    )
      return;
    state.pilotId = actor.id;
    state.connection = ctx.connectionId.toHexString();
    const previous = ctx.db.shipMountTrace.key.find(
      mountSlotKey(shipId, mount.mount),
    );
    state.heading =
      previous && arcAllows(mount, previous.localHeading)
        ? previous.localHeading
        : mount.boresightRad;
    state.updatedMicros = state.dueMicros = ctx.timestamp.microsSinceUnixEpoch;
    state.status = "Scanning";
  } else disarm(state);
  save(ctx, state);
}
function mountOnline(ctx: Context, rig: Rig, mount: string) {
  return rig.ready(mount) && !mountDisabled(ctx, rig.shipId, mount);
}
function turret(ctx: Context, rig: Rig) {
  return rig.arcs.find(
    (a) =>
      a.kind === "turret" &&
      a.rangeM > 0 &&
      rig.installed(a.mount)?.weapon &&
      mountOnline(ctx, rig, a.mount),
  );
}
function sensors(ctx: Context, rig: Rig) {
  return rig.arcs.filter(
    (a) =>
      a.rangeM > 0 &&
      rig.installed(a.mount)?.sensor &&
      mountOnline(ctx, rig, a.mount),
  );
}
/** Umbrella: the ship that this one also covers, while it is near. */
function shipUnderUmbrella(
  db: Context["db"],
  shipId: string,
  { source, contacts }: NonNullable<Field>,
) {
  if (!db.skillPact?.count()) return undefined;
  const pact = [...db.skillPact.by_ship.filter(shipId)].find(
      ({ kind }) => kind === UMBRELLA,
    ),
    to = contacts.find((c) => c.shipId === pact?.otherShipId);
  return to &&
    Math.hypot(to.x - source.x, to.y - source.y) <= ABILITY_RULES.umbrellaReachM
    ? to.shipId
    : undefined;
}
function track(ctx: Context, state: State, shot: LastShot, now: bigint) {
  const { db } = ctx,
    { pilotId, shipId } = state;
  const actor = db.character.id.find(pilotId);
  if (
    !actor?.connected ||
    actor.shipId !== shipId ||
    db.inputControl.characterId.find(pilotId)?.connectionId !==
      state.connection ||
    isDead(ctx, pilotId) ||
    isShipLockedInTransit(db, shipId) ||
    !stillAtGuns(ctx, shipId, pilotId)
  ) {
    disarm(state);
    return "Manual";
  }
  // Standby still owns a firing assignment. A restart must require a new one.
  const rig = loadRig(ctx, shipId);
  if (!rig) {
    disarm(state);
    return "Power offline";
  }
  const input = db.input.characterId.find(pilotId);
  if (
    !input ||
    now - input.updatedMicros > 300000n ||
    input.sprint ||
    db.shipTransit?.shipId.find(shipId)?.reason === ""
  )
    return "Standby";
  const arc = turret(ctx, rig),
    scan = sensors(ctx, rig);
  if (!arc || !scan.length) return "Systems offline";
  // Protect the occupied ship even before the first warhead lands. Keep
  // regular return fire independent of the dedicated flak mount.
  const flak = rig.arcs.find(
    (a) =>
      a.component.startsWith("flak-cannon.") && mountOnline(ctx, rig, a.mount),
  );
  if (flak && db.shipMissileFlight.count() > 0n) {
    const field = contactsFor(ctx, rig, pilotId);
    if (field) {
      const { source } = field;
      const friend = shipUnderUmbrella(db, shipId, field);
      const incoming = flightsIn(ctx, source.systemId)
        .filter(
          (m) =>
            m.shipId !== shipId &&
            (m.targetShipId === shipId ||
              (!!friend && m.targetShipId === friend) ||
              (m.shipId === state.attacker &&
                now < state.untilMicros &&
                (m.x - source.x) * m.vx + (m.y - source.y) * m.vy < 0)),
        )
        // The own ship comes first, then the nearest.
        .sort(
          (a, b) =>
            Number(a.targetShipId === friend) -
              Number(b.targetShipId === friend) ||
            Math.hypot(a.x - source.x, a.y - source.y) -
              Math.hypot(b.x - source.x, b.y - source.y),
        );
      for (const m of incoming) {
        if (!scan.some((s) => scanBearing(source, rig.doc, s, m) !== undefined))
          continue;
        const bearing = scanBearing(source, rig.doc, flak, m);
        if (bearing === undefined) continue;
        const obstacle = traceMount(ctx, source, rig.doc, flak, bearing, field);
        const [x, y] = shipToWorld(source, mountOrigin(rig.doc, flak));
        if (Math.hypot(m.x - x, m.y - y) >= obstacle.distanceM) continue;
        const result = resolve(
          ctx,
          rig,
          shot,
          flak,
          () => field,
          bearing,
          "",
          undefined,
          undefined,
          undefined,
          undefined,
          pilotId,
        );
        if (!result) return "Intercepting";
        break;
      }
    }
  }
  if (!state.attacker || now >= state.untilMicros) return "Scanning";
  const field = contactsFor(ctx, rig, pilotId);
  const contact = field?.contacts.find((c) => c.shipId === state.attacker);
  if (
    !field ||
    !contact ||
    shipsActivelyDocked(db, shipId, state.attacker) ||
    !scan.some(
      (s) => scanBearing(field.source, rig.doc, s, contact) !== undefined,
    )
  )
    return "Scanning";
  const bearing = scanBearing(field.source, rig.doc, arc, contact);
  if (bearing === undefined) return "Outside arc";
  state.heading = turnMount(
    arc,
    state.heading,
    bearing,
    Number(now - state.updatedMicros) / 1e6,
  );
  if (state.heading !== bearing) return "Tracking";
  const result = resolve(
    ctx,
    rig,
    shot,
    arc,
    () => field,
    bearing,
    "",
    contact.shipId,
    undefined,
    undefined,
    undefined,
    pilotId,
  );
  return result === "Mount cooling down"
    ? "Tracking"
    : (result ?? "Returning fire");
}
/** A platform's turret waits longer after a shot than the same gun of a ship. */
const reloadedMicros = (ctx: Context, shipId: string, mountId: string) => {
  const last = ctx.db.shipMountActivation.key.find(
    mountSlotKey(shipId, mountId),
  );
  return last
    ? last.activatedMicros + BigInt(GUN_PLATFORM.reloadMs) * 1000n
    : 0n;
};
// Only the world tick can supply the platform registry's hostility policy.
// This path has no player observer or fabricated helm lease. Sample the
// bounded physics island once. Keep neutrals and obscuring bodies in the
// collision field even if they cannot be selected as targets.
export function stepPlatformDefense(
  ctx: Context,
  shipId: string,
  hostile: (targetShipId: string) => boolean,
) {
  const { db } = ctx;
  const source = shipMotionOf(db, shipId),
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (
    !source ||
    db.station.shipId.find(shipId)?.occupantId ||
    db.shipDefense.shipId.find(shipId)?.pilotId ||
    isShipLockedInTransit(db, shipId)
  )
    return;
  const rig = loadRig(ctx, shipId);
  if (
    !rig ||
    (rig.doc.id !== PLATFORM_PREFAB && !isOwnStation(db, shipId)) ||
    isShipDestroyed(ctx, shipId)
  )
    return;
  const online = (id: string) =>
    rig.ready(id) && !mountDisabled(ctx, shipId, id);
  if (
    !rig.doc.mounts.some(
      (m) => rig.installed(m.id)?.kind === "computer-core" && online(m.id),
    )
  )
    return;
  const scanners = sensors(ctx, rig);
  if (!scanners.length) return;
  const guns = rig.arcs.filter(
    (a) =>
      a.kind === "turret" &&
      a.category === "weapon" &&
      a.rangeM > 0 &&
      rig.installed(a.mount)?.crew.automation === "computer" &&
      online(a.mount) &&
      now >= reloadedMicros(ctx, shipId, a.mount),
  );
  if (!guns.length) return;
  const nearby: (typeof source)[] = [];
  const targets: { target: typeof source; distance: number }[] = [];
  let count = 0;
  for (const row of shipMotionsIn(db, source.systemId)) {
    if (++count > SHARED_SYSTEM_MAX_TOTAL_SHIPS) return;
    if (row.shipId === shipId || row.systemId !== source.systemId) continue;
    nearby.push(row);
    const distance = Math.hypot(row.x - source.x, row.y - source.y);
    if (
      distance <= SPACE_DISCOVERY_RADIUS_METERS &&
      hostile(row.shipId) &&
      !isShipLockedInTransit(db, row.shipId) &&
      !shipsActivelyDocked(db, shipId, row.shipId) &&
      scanners.some(
        (sensor) => scanBearing(source, rig.doc, sensor, row) !== undefined,
      )
    ) {
      targets.push({ target: row, distance });
    }
  }
  // Skip collision geometry entirely when no hostile is in sensor range.
  if (!targets.length) return;
  const field = fieldAround(ctx, source, nearby);
  if (!field) return;
  field.contacts.push(
    ...stationContacts(
      ctx,
      source.systemId,
      db.ship?.id.find(shipId)?.owner,
      source,
    ),
  );
  targets.sort(
    (a, b) =>
      a.distance - b.distance ||
      (a.target.shipId < b.target.shipId
        ? -1
        : a.target.shipId > b.target.shipId
          ? 1
          : 0),
  );
  const shot = { ...lastShotOf(ctx.db, shipId) };
  for (const [i, gun] of guns.entries()) {
    const arc = { ...gun, rangeM: mountTraceRange(gun) },
      last = db.shipMountActivation.key.find(mountSlotKey(shipId, gun.mount)),
      round = Number(last?.sequence ?? 0n) + i;
    for (const { target } of targets) {
      if (scanBearing(source, rig.doc, arc, target) === undefined) continue;
      const bearing = scanBearing(
        source,
        rig.doc,
        arc,
        platformAim(
          source,
          target,
          field.contacts.find((c) => c.shipId === target.shipId)?.hull
            .radiusM ?? 0,
          round,
        ),
      );
      if (bearing === undefined) continue;
      const trace = traceMount(ctx, source, rig.doc, gun, bearing, field);
      // It may miss, but never into somebody else or a rock.
      const missed = !trace.hit && !trace.blockedBy;
      // resolve rechecks the first hull before spending rounds or heat.
      // It also limits traverse from the last accepted trace per turret.
      const error = resolve(
        ctx,
        rig,
        shot,
        gun,
        () => field,
        bearing,
        "",
        missed ? undefined : target.shipId,
      );
      if (error !== "Blocked") break;
    }
  }
}

/** The scanners of `source` reach `other`: what its pilot would have on the plot. */
export function scannersSee(
  ctx: Context,
  source: ShipMotionRow,
  other: { x: number; y: number },
) {
  const rig = readShipArmament(ctx, source.shipId),
    may = (a: PrefabMountArc) =>
      a.rangeM > 0 &&
      rig!.installed(a.mount)?.sensor &&
      scanBearing(source, rig!.doc, a, other) !== undefined;
  if (!rig?.arcs.some(may)) return false;
  const loaded = loadRig(ctx, source.shipId);
  return (
    !!loaded &&
    loaded.arcs.some((a) => may(a) && mountOnline(ctx, loaded, a.mount))
  );
}
/** Ships designed without a dish retain their existing behaviour. A fitted
 * scanner must be online for a computer captain to act on a firing solution. */
function lostScanners(ctx: Context, rig: Rig) {
  let fitted = false;
  for (const arc of rig.arcs) {
    if (!rig.installed(arc.mount)?.sensor || arc.rangeM <= 0) continue;
    if (mountOnline(ctx, rig, arc.mount)) return false;
    fitted = true;
  }
  return fitted;
}
/** A computer captain needs a live rig and at least one usable gun. */
export function gunsLoaded(ctx: Context, shipId: string) {
  const rig = loadRig(ctx, shipId);
  if (!rig || lostScanners(ctx, rig)) return false;
  return rig.arcs.some(
    (a) =>
      a.category === "weapon" &&
      a.rangeM > 0 &&
      mountOnline(ctx, rig, a.mount) &&
      !!reserve(ctx, rig, a.mount, 1),
  );
}
/** All guns of a computer captain that bear, at one place on a ship (#1224). `resolve` holds them
 * to the rules of every gun: cooldown, heat, rounds, the peace of stations, and the first hull in
 * the way must be the target. Most steps end at the cooldown. */
export function fireAtPart(
  ctx: Context,
  source: ShipMotionRow,
  target: string,
  at: { x: number; y: number },
) {
  const { db } = ctx,
    { shipId, systemId } = source,
    now = ctx.timestamp.microsSinceUnixEpoch,
    guns = (readShipArmament(ctx, shipId)?.arcs ?? []).filter(
      (a) =>
        a.category === "weapon" &&
        a.rangeM > 0 &&
        (db.shipWeaponCycle.key.find(mountSlotKey(shipId, a.mount))
          ?.nextFireMicros ?? 0n) <= now,
    );
  if (!guns.length || isShipLockedInTransit(db, shipId)) return;
  const rig = loadRig(ctx, shipId);
  // A shot may fall between the hit and the captain's next decision.
  if (!rig || lostScanners(ctx, rig)) return;
  let field: ReturnType<typeof fieldAround> | null = null;
  const look = () => {
    if (field !== null) return field;
    field = fieldAround(
      ctx,
      source,
      [...shipMotionsIn(db, systemId)].filter((s) => s.shipId !== shipId),
    );
    field?.contacts.push(
      ...stationContacts(ctx, systemId, db.ship.id.find(shipId)?.owner, source),
    );
    return field;
  };
  const shot = { ...lastShotOf(ctx.db, shipId) };
  for (const gun of guns) {
    const bearing = scanBearing(
      source,
      rig.doc,
      { ...gun, rangeM: mountTraceRange(gun) },
      at,
    );
    if (bearing !== undefined)
      resolve(ctx, rig, shot, gun, look, bearing, "", target);
  }
}

// One indexed queue for opted-in helms. An idle fleet does no contact work.
export function stepShipDefense(ctx: Context, previous?: bigint) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  // An attack that is over says so itself. Views have no clock of their own, and to compare the time
  // each scanner list ran at every step of a fight.
  if (periodStarts(previous, now, 1_000_000n))
    for (const row of [...ctx.db.shipDefense.iter()])
      if (row.untilMicros && row.untilMicros <= now)
        ctx.db.shipDefense.shipId.update({ ...row, untilMicros: 0n });
  const due: State[] = [];
  for (const row of ctx.db.shipDefense.by_due.filter(
    new Range(null, { tag: "included", value: now }),
  )) {
    due.push(row);
    if (due.length >= MAX_DUE) break;
  }
  for (const row of due) {
    const state = readState(ctx, row.shipId);
    state.dueMicros = now + PERIOD;
    const shot = { ...lastShotOf(ctx.db, row.shipId) };
    state.status = track(ctx, state, shot, now);
    keepLastShot(ctx, row.shipId, shot);
    state.updatedMicros = now;
    save(ctx, state);
  }
}
export function ownShipDefense(ctx: ReadContext) {
  const out = [];
  for (const actor of activeCharacterListFor(ctx.db, ctx.sender)) {
    if (
      !actor.connected ||
      ctx.db.station.shipId.find(actor.shipId)?.occupantId !== actor.id
    )
      continue;
    const row = ctx.db.shipDefense.shipId.find(actor.shipId),
      shot = ctx.db.shipLastShot.shipId.find(actor.shipId);
    if (!row && !shot) continue;
    const { lastDamage, shotsLeft } = lastShotOf(ctx.db, actor.shipId);
    out.push({
      shipId: actor.shipId,
      enabled: row?.pilotId === actor.id,
      status: row?.status ?? "Manual",
      lastDamage,
      shotsLeft,
    });
  }
  return out;
}
/** The ships whose shots the caller sees: those in sight, and the one they fly. */
export function shipsShotFrom(ctx: ReadContext) {
  const ids = new Set(visibleShipIds(ctx));
  for (const actor of activeCharacterListFor(ctx.db, ctx.sender))
    if (
      actor.connected &&
      ctx.db.station.shipId.find(actor.shipId)?.occupantId === actor.id
    )
      ids.add(actor.shipId);
  return [...ids];
}
export const visibleShipMountTraces = (ctx: ReadContext) =>
  shipsShotFrom(ctx).flatMap((id) => [
    ...ctx.db.shipTraceTold.by_ship.filter(id),
  ]);
/** The shots of the ship that the caller is aboard, from the live rows: one's own shot is there at once,
 * and wakes only this short list. Everybody else hears of it with the world step (ship-shots-told.ts). */
export function ownShipShots(ctx: ReadContext) {
  const { db } = ctx,
    shipId = activeCharacterFor(db, ctx.sender)?.shipId;
  if (!shipId || !shipsShotFrom(ctx).includes(shipId)) return [];
  return [...db.shipMountTrace.by_ship.filter(shipId)].map((trace) =>
    shotOf(trace, db.shipWeaponCycle.key.find(trace.key)),
  );
}

// A lock names a perceived ship, never a client-authored position or angle.
// Keep the fixed launch cone, scanner cone and the collision ray independent.
function missileSolution(
  ctx: Context,
  rig: Rig,
  pilotId: string,
  choice: MissileChoice,
  mountId?: string,
  cursor?: { heading: number; range: number },
) {
  const profile = MISSILE_VARIANTS.find((v) => v.id === choice.variant);
  if (!profile?.lockMs || choice.targetShipId === rig.shipId) return;
  const field = contactsFor(ctx, rig, pilotId);
  const target = field?.contacts.find((c) => c.shipId === choice.targetShipId);
  if (
    !field ||
    !target ||
    lockBroken(ctx.db, target.shipId, ctx.timestamp.microsSinceUnixEpoch) ||
    isShipLockedInTransit(ctx.db, target.shipId) ||
    shipsActivelyDocked(ctx.db, rig.shipId, target.shipId) ||
    isShipLost(ctx, target.shipId) ||
    !sensors(ctx, rig).some(
      (sensor) =>
        scanBearing(field.source, rig.doc, sensor, target) !== undefined,
    )
  )
    return;
  for (const arc of rig.arcs) {
    if (
      (mountId && mountId !== arc.mount) ||
      rig.installed(arc.mount)?.weapon?.class !== "missile" ||
      !rig.ready(arc.mount)
    )
      continue;
    // Retain an offset only on the locked hull, never on the far side
    // of another contact. A lock away from the pointer seeks centre mass.
    const [x, y] = shipToWorld(field.source, mountOrigin(rig.doc, arc));
    const angle = field.source.heading + (cursor?.heading ?? 0);
    const point = cursor && {
      x: x - Math.sin(angle) * cursor.range,
      y: y + Math.cos(angle) * cursor.range,
    };
    const picked =
      point &&
      Math.hypot(point.x - target.x, point.y - target.y) <=
        target.hull.radiusM &&
      traceMount(
        ctx,
        field.source,
        rig.doc,
        arc,
        cursor!.heading,
        {
          contacts: field.contacts.filter((c) => c !== target),
          scenery: field.scenery,
        },
        profile.id,
      ).distanceM >= cursor!.range;
    const destination = picked ? point! : target;
    const range = Math.hypot(destination.x - x, destination.y - y);
    const bearing = scanBearing(
      field.source,
      rig.doc,
      { ...arc, rangeM: mountTraceRange(arc, profile.id) },
      destination,
    );
    if (bearing === undefined) continue;
    // On fire resolve() checks the first hit again before any debit.
    if (
      !mountId &&
      traceMount(ctx, field.source, rig.doc, arc, bearing, field, profile.id)
        .hit?.shipId !== target.shipId
    )
      continue;
    return {
      field,
      bearing,
      range,
      variant: profile.id,
      targetShipId: target.shipId,
      lockMs: profile.lockMs,
    };
  }
}

type Lock = NonNullable<
  ReturnType<Context["db"]["shipMissileLock"]["shipId"]["find"]>
>;
function released(row: Lock): Lock {
  // Retain only a bounded set of receipts, never a stale target.
  return {
    ...row,
    targetShipId: "",
    variant: "",
    pilotId: "",
    connection: "",
    ready: false,
    dueMicros: NEVER,
  };
}
export const releaseLock = (ctx: Context, row: Lock) =>
  void ctx.db.shipMissileLock.shipId.update(released(row));
export function setMissileLock(
  ctx: Context,
  command: Omit<MountCommand, "mountId"> & MissileChoice,
) {
  const { shipId, targetShipId, variant, operationId } = command;
  const actor = pilot(ctx, shipId, "guns");
  const connection = ctx.connectionId?.toHexString();
  if (!connection) throw new SenderError("Pilot connection required");
  let request: string;
  try {
    request = mountReceiptKey(actor.id, operationId);
  } catch {
    throw new SenderError("Invalid lock operation ID");
  }
  const table = ctx.db.shipMissileLock;
  const prior = table.shipId.find(shipId);
  if (prior?.recentRequests.includes(request)) return;
  const recentRequests = [...(prior?.recentRequests ?? []).slice(-15), request];
  if (!targetShipId) {
    if (prior) table.shipId.update(released({ ...prior, recentRequests }));
    return;
  }
  if (
    ctx.db.shipTransit?.shipId.find(shipId)?.reason === "" ||
    ctx.db.input.characterId.find(actor.id)?.sprint
  )
    throw new SenderError("Leave cruise before locking");
  const rig = loadRig(ctx, shipId);
  const solution = rig && missileSolution(ctx, rig, actor.id, command);
  if (!solution) throw new SenderError("Missile target unavailable");
  const acquiredMicros = ctx.timestamp.microsSinceUnixEpoch;
  if (
    prior &&
    prior.pilotId === actor.id &&
    prior.connection === connection &&
    prior.targetShipId === targetShipId &&
    prior.variant === variant &&
    acquiredMicros < prior.expiresMicros
  ) {
    table.shipId.update({ ...prior, recentRequests });
    return;
  }
  const readyMicros = acquiredMicros + BigInt(solution.lockMs) * 1000n;
  const row = {
    shipId,
    targetShipId,
    variant,
    pilotId: actor.id,
    connection,
    acquiredMicros,
    readyMicros,
    expiresMicros: readyMicros + 60_000_000n,
    ready: false,
    dueMicros: acquiredMicros + PERIOD,
    recentRequests,
  };
  if (prior) table.shipId.update(row);
  else table.insert(row);
}

function validLock(ctx: Context, row: Lock) {
  const { db } = ctx,
    { shipId, pilotId } = row;
  const actor = db.character.id.find(pilotId);
  const seat = db.station.shipId.find(shipId);
  if (
    !actor?.connected ||
    actor.shipId !== shipId ||
    !seat?.operational ||
    db.inputControl.characterId.find(pilotId)?.connectionId !==
      row.connection ||
    db.shipTransit?.shipId.find(shipId)?.reason === "" ||
    db.input.characterId.find(pilotId)?.sprint ||
    isDead(ctx, pilotId) ||
    isShipLockedInTransit(db, shipId) ||
    !stillAtGuns(ctx, shipId, pilotId)
  )
    return false;
  const rig = loadRig(ctx, shipId);
  return !!rig && !!missileSolution(ctx, rig, pilotId, row);
}

// Revalidate opted-in pilots at 5 Hz. Overflow stays due; no unbounded world scan.
export function stepMissileLocks(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const table = ctx.db.shipMissileLock;
  const due: Lock[] = [];
  for (const row of table.by_due.filter(
    new Range(null, { tag: "included", value: now }),
  )) {
    due.push(row);
    if (due.length >= MAX_DUE) break;
  }
  for (const row of due) {
    if (now >= row.expiresMicros || !validLock(ctx, row))
      table.shipId.update(released(row));
    else
      table.shipId.update({
        ...row,
        ready: now >= row.readyMicros,
        dueMicros: now + PERIOD,
      });
  }
}

export function ownMissileLock(ctx: ReadContext) {
  for (const actor of activeCharacterListFor(ctx.db, ctx.sender)) {
    const row = ctx.db.shipMissileLock.shipId.find(actor.shipId);
    if (
      !row?.targetShipId ||
      row.pilotId !== actor.id ||
      !actor.connected ||
      (ctx.db.station.shipId.find(row.shipId)?.occupantId !== actor.id &&
        !atShipConsole(ctx, actor.id, row.shipId, "guns")) ||
      ctx.db.inputControl.characterId.find(actor.id)?.connectionId !==
        row.connection ||
      !prefabPowerReady(ctx, row.shipId)
    )
      continue;
    const {
      shipId,
      targetShipId,
      variant,
      acquiredMicros,
      readyMicros,
      expiresMicros,
      ready,
    } = row;
    return [
      {
        shipId,
        targetShipId,
        variant,
        acquiredMicros,
        readyMicros,
        expiresMicros,
        ready,
      },
    ];
  }
  return [];
}

function coolantRatio(db: ReadContext["db"], shipId: string) {
  const system = db.shipSystemsState.shipId.find(shipId);
  return system && system.coolantDemandLps > 0
    ? system.coolantSupplyLps / system.coolantDemandLps
    : 1;
}

const COLD_CHECK_MICROS = 5_000_000n;
/** Writes down that a gun has cooled. A shot stores its heat, and what is left of it is worked out
 * from the time. Views have no clock of their own and read the one of the world step, so without this
 * a single shot made `ownShipWeapons` run at every step from then on (#616). */
export function stepWeaponCooling(ctx: Context, previous: bigint | undefined) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (!periodStarts(previous, now, COLD_CHECK_MICROS)) return;
  const cycles = ctx.db.shipWeaponCycle;
  for (const cycle of [...cycles.iter()]) {
    if (!cycle.heatJ) continue;
    const { shipId, mountId, mode, nextBarrel } = cycle;
    const component = readShipArmament(ctx, shipId)?.installed(mountId);
    // No view works out the heat of a station's gun.
    if (!component?.weapon) continue;
    const coolant = coolantRatio(ctx.db, shipId);
    const { coolingW } = weaponCycle(component, mode, nextBarrel, coolant);
    if (!remainingWeaponHeat(cycle, now, coolingW))
      cycles.key.update({ ...cycle, heatJ: 0 });
  }
}

// Counts are individual rounds for this feed. A shared magazine is common
// capacity, so the client must not sum these across linked barrels.
function weaponReader(ctx: ReadContext) {
  const [owned] = ownGameShipAccess(ctx);
  if (owned) return owned;
  const a = activeCharacterFor(ctx.db, ctx.sender);
  if (
    a?.connected &&
    ctx.db.constructionPassengerVisit?.characterId.find(a.id) &&
    mayAboard(ctx, a.id, a.shipId, "guns")
  )
    return { characterId: a.id, shipId: a.shipId };
}
export function ownShipWeapons(ctx: ReadContext) {
  const access = weaponReader(ctx);
  if (!access || !ctx.db.character.id.find(access.characterId)?.connected)
    return [];
  const { shipId } = access;
  const rig = readShipArmament(ctx, shipId);
  if (!rig) return [];
  const power = currentShipPower(ctx, shipId);
  const supply =
    power?.corePowered && ctx.db.shipTransit?.shipId.find(shipId)?.reason !== ""
      ? JSON.parse(power.supplyJson)
      : {};
  const test = ctx.db.shipAmmoTest.shipId.find(shipId);
  const infinite = !!test?.enabled && test.characterId === access.characterId;
  const over = overcharged(ctx.db, shipId),
    lockedMicros =
      over === "locked"
        ? ctx.db.gunOvercharge.shipId.find(shipId)!.untilMicros
        : 0n;
  const boxes = ammoBoxes(ctx.db, shipId);
  const coolant = coolantRatio(ctx.db, shipId);
  const { gunHeat } = effectsOf(
    ctx.db,
    ctx.db.station.shipId.find(shipId)?.occupantId,
  );
  const installedList = fittedDevices(ctx.db, shipId);
  const installedByMount = new Map(installedList.map((d) => [d.mountId, d]));
  const switchedOffMounts = new Set<string>();
  if (ctx.db.shipDeviceSwitch) {
    const mountByDeviceId = new Map(
      installedList.map((d) => [d.id, d.mountId]),
    );
    for (const sw of ctx.db.shipDeviceSwitch.by_ship.filter(shipId)) {
      if (!sw.enabled) {
        const mId = mountByDeviceId.get(sw.deviceId);
        if (mId) switchedOffMounts.add(mId);
      }
    }
  }
  const destroyedMounts = new Set<string>();
  if (ctx.db.shipComponentDamage) {
    for (const dmg of ctx.db.shipComponentDamage.by_ship.filter(shipId)) {
      if (dmg.hp <= 0 || dmg.performance <= 0)
        destroyedMounts.add(dmg.objectId);
    }
  }
  const disruptedMounts = new Set<string>();
  if (ctx.db.shipDisruption) {
    for (const row of ctx.db.shipDisruption.by_ship.filter(shipId)) {
      // Views have no clock: any unexpired disruption row relative to solvedMicros counts.
      if (row.untilMicros > (power?.solvedMicros ?? 0n))
        disruptedMounts.add(row.mountId.replace(/^mount:/, ""));
    }
  }
  const hasHoldChargeWeapon = rig.arcs.some((a) => {
    const c = rig.installed(a.mount);
    return !!c?.weapon && weaponCycle(c).chargeMs > 0;
  });
  const chargeBanks = hasHoldChargeWeapon
    ? chargeBankStatusFor(ctx, shipId, { useMeter: true })
    : undefined;
  let altBanksMask = 0;
  const rrLastByMount = new Map<string, number>();
  if (ctx.db.shipFireGroupState) {
    for (const gs of ctx.db.shipFireGroupState.by_ship.filter(shipId)) {
      if (gs.group >= 1 && gs.group <= 6) {
        const bit = 1 << (gs.group - 1);
        if (gs.altBank % 2 === 1) altBanksMask |= bit;
        if (gs.lastMountId) {
          rrLastByMount.set(
            gs.lastMountId,
            (rrLastByMount.get(gs.lastMountId) ?? 0) | bit,
          );
        }
      }
    }
  }
  return rig.arcs.flatMap((arc) => {
    const mountId = arc.mount;
    const component = rig.installed(mountId);
    const weapon = component?.weapon;
    if (!weapon || arc.category !== "weapon" || !(arc.rangeM > 0)) return [];
    const ammo = rig.definitions.ammoTypes.find(
      (a) => a.id === weapon.ammoType,
    );
    const key = mountSlotKey(shipId, mountId);
    const cycle = ctx.db.shipWeaponCycle.key.find(key);
    const shot = weaponCycle(
      component,
      cycle?.mode,
      cycle?.nextBarrel,
      coolant,
    );
    let ammoLeft = ammo ? 0 : -1,
      ammoCapacity = ammoLeft;
    const load = ammo && weaponLoad(ctx.db, rig, boxes, mountId);
    if (load) ({ left: ammoLeft, capacity: ammoCapacity } = load);
    else if (ammo) {
      const grams = Math.round(ammo.massKgPerRound * 1000);
      for (const feed of ledgerFeeds(rig, mountId, ammo)) {
        const left = Math.floor(
          Math.max(0, feed.grams - spentGramsOf(ctx.db, shipId, feed.id)) /
            grams,
        );
        ammoLeft += left;
        ammoCapacity += Math.floor(feed.grams / grams);
      }
    }
    const mountKey = "mount:" + mountId;
    const switchedOn = !switchedOffMounts.has(mountKey);
    const mountOnline =
      switchedOn &&
      !destroyedMounts.has(mountKey) &&
      !disruptedMounts.has(mountId) &&
      supply[mountKey] >= 1;
    const isHoldCharge = shot.chargeMs > 0 && shot.energyPerShotJ > 0;
    let powered: boolean;
    let energyBudgetId = "";
    let energyBudgetAvailableJ = 0;
    let shotEnergyNeededJ = 0;
    let chargeStartedMicros = 0n;
    let chargeReadyMicros = 0n;
    let chargeExpiresMicros = 0n;
    let chargeFunded = false;
    let chargeFundedJ = 0;

    if (isHoldCharge) {
      const devId = installedByMount.get(mountKey)?.id ?? "";
      const bank = ctx.db.shipRailCharge?.key.find(key);
      const ownCharge =
        !!bank?.active &&
        bank.component === component.id &&
        (!bank.pilotId || bank.pilotId === access.characterId) &&
        (!bank.deviceId || !devId || bank.deviceId === devId);
      const bankInfo = chargeBanks?.byMount.get(mountId);
      energyBudgetId =
        bankInfo?.budgetId ??
        (component.kind === "railgun" ? "cap:none" : "grid:none");
      energyBudgetAvailableJ = bankInfo?.availableJ ?? 0;
      if (ownCharge) {
        shotEnergyNeededJ = 0;
        chargeStartedMicros = bank.startedMicros;
        chargeReadyMicros = bank.readyMicros;
        chargeExpiresMicros = bank.expiresMicros;
        const required = bank.requiredJ ?? shot.energyPerShotJ;
        chargeFundedJ = Math.min(required, bank.fundedJ ?? 0);
        chargeFunded = required > 0 && chargeFundedJ + 1e-3 >= required;
      } else {
        shotEnergyNeededJ = shot.energyPerShotJ;
      }
      powered =
        mountOnline &&
        (ownCharge ||
          (!!bankInfo?.connected &&
            energyBudgetAvailableJ + 1e-3 >= shot.energyPerShotJ));
    } else if (shot.energyPerShotJ > 0) {
      const bufJ = ctx.db.shipWeaponCharge.key.find(key)?.energyJ ?? 0;
      const full = bufJ + 1e-3 >= shot.energyPerShotJ;
      energyBudgetId = "weapon:" + mountId;
      energyBudgetAvailableJ = full ? shot.energyPerShotJ : 0;
      shotEnergyNeededJ = full ? 0 : Math.max(0, shot.energyPerShotJ - bufJ);
      powered = mountOnline && full;
    } else {
      powered = mountOnline;
    }

    return [
      {
        shipId,
        mountId,
        component: arc.component,
        powered,
        ammoLeft,
        ammoCapacity,
        unlimited: infinite && ammoCapacity >= shot.roundsPerShot,
        mode: shot.mode,
        barrelCount: shot.barrelCount,
        cooldownMs:
          over === "fast" && component.weapon?.class !== "missile"
            ? shot.cooldownMs / ABILITY_RULES.overRate
            : shot.cooldownMs,
        nextFireMicros:
          lockedMicros > (cycle?.nextFireMicros ?? 0n)
            ? lockedMicros
            : (cycle?.nextFireMicros ?? 0n),
        // A cold gun needs no time, which changes at every step (ship-power-level.ts).
        heatJ: cycle?.heatJ
          ? remainingWeaponHeat(
              cycle,
              power?.solvedMicros ?? cycle.updatedMicros,
              shot.coolingW,
            )
          : 0,
        coolingW: shot.coolingW,
        heatCapacityJ: shot.heatCapacityJ,
        heatPerShotJ: shot.heatPerShotJ * gunHeat,
        energyPerShotJ: shot.energyPerShotJ,
        // A launcher fires what is in its tubes.
        roundsPerShot:
          load && weapon.class === "missile"
            ? Math.min(shot.roundsPerShot, Math.max(1, load.left))
            : shot.roundsPerShot,
        damagePerShot: shot.damagePerShot,
        lastFiredMicros:
          ctx.db.shipMountActivation.key.find(mountSlotKey(shipId, mountId))
            ?.activatedMicros ?? 0n,
        switchedOn,
        mountOnline,
        energyBudgetId,
        energyBudgetAvailableJ,
        shotEnergyNeededJ,
        chargeMs: shot.chargeMs,
        holdHeatW: shot.holdHeatW * gunHeat,
        chargeStartedMicros,
        chargeReadyMicros,
        chargeExpiresMicros,
        chargeFunded,
        chargeFundedJ,
        altBanksMask,
        rrLastGroupsMask: rrLastByMount.get(mountId) ?? 0,
      },
    ];
  });
}

export const visibleShipBarrels = (ctx: ReadContext) =>
  shipsShotFrom(ctx).flatMap((id) => [
    ...ctx.db.shipBarrelTold.by_ship.filter(id),
  ]);

export function setShipFireMode(
  ctx: Context,
  command: MountCommand & { mode: string },
) {
  const { shipId, mountId, operationId, mode } = command;
  const actor = pilot(ctx, shipId, "guns");
  if (mode !== "rotating" && mode !== "salvo")
    throw new SenderError("Invalid gun mode");
  let key: string, request: string;
  try {
    key = mountSlotKey(shipId, mountId);
    request = mountReceiptKey(actor.id, operationId);
  } catch {
    throw new SenderError("Invalid mount or operation ID");
  }
  const table = ctx.db.shipWeaponCycle;
  const prev = table.key.find(key);
  if (prev?.recentRequests.includes(request)) return;
  const rig = readShipArmament(ctx, shipId);
  const weapon = rig?.arcs.find((a) => a.mount === mountId);
  if (!weapon || weapon.rangeM <= 0 || !HEAVY_AUTOCANNONS[weapon.component])
    throw new SenderError("Requires a triple autocannon or a larger one");
  const next = {
    ...(prev ?? {
      key,
      shipId,
      mountId,
      sequence: 0n,
      component: weapon.component,
      barrelMask: 0,
      nextBarrel: 0,
      nextFireMicros: 0n,
      heatJ: 0,
      updatedMicros: 0n,
    }),
    mode,
    recentRequests: [...(prev?.recentRequests ?? []).slice(-15), request],
  };
  if (prev) table.key.update(next);
  else table.insert(next);
}

// Start with the admitted observer's own pose. A map pan, an EVA body or
// an unoccupied alternate ship can never move the sensor origin.
function workingScanners(
  ctx: ReadContext,
  longRange: boolean,
  needDefense = true,
) {
  const [access] = ownGameShipAccess(ctx);
  if (!access || ctx.db.evaBody.characterId.find(access.characterId)) return;
  const { shipId, characterId } = access;
  // Nobody to scan: the own position, which changes at every step of a flight, is not read.
  if (!longRange && visibleShipIds(ctx).length < 2) return;
  if (isShipLockedInTransit(ctx.db, shipId)) return;
  const power = currentShipPower(ctx, shipId);
  if (!power?.corePowered) return;
  const rig = readShipArmament(ctx, shipId);
  if (!rig || isShipDestroyed(ctx, shipId)) return;
  const supply = JSON.parse(power.supplyJson);
  // Read only where something is timed: it changes at every step (ship-power-level.ts).
  const now = () => power.solvedMicros;
  const damaged = new Set(
    [...ctx.db.shipComponentDamage.by_ship.filter(shipId)]
      .filter((d) => d.hp <= 0 || d.performance <= 0)
      .map((d) => d.objectId),
  );
  const isDisrupted = (key: string) => {
    const until = ctx.db.shipDisruption.key.find(key)?.untilMicros;
    return !!until && until > now();
  };
  const scan = rig.arcs.filter(
    (a) =>
      a.rangeM > 0 &&
      rig.installed(a.mount)?.sensor &&
      supply["mount:" + a.mount] >= 1 &&
      !damaged.has("mount:" + a.mount) &&
      !isDisrupted(shipId + "|" + a.mount),
  );
  if (!scan.length) return;
  const defense = needDefense
    ? ctx.db.shipDefense.shipId.find(shipId)
    : undefined;
  const identify = (id: string) => {
    if (id === shipId || isShipLockedInTransit(ctx.db, id)) return;
    const attacked = defense?.attacker === id && defense.untilMicros > 0n;
    return {
      shipId: id,
      ...scannerDisposition(ctx, characterId, id, attacked),
    };
  };
  return { shipId, characterId, rig, scan, now, identify };
}
export function workingScannerReach(ctx: ReadContext, shipId: string) {
  const active = workingScanners(ctx, true, false);
  return active?.shipId === shipId
    ? Math.max(...active.scan.map((a) => a.rangeM))
    : 0;
}
/** How far the best working scanner of the reader's ship reaches, whichever way it looks. 0 for none, and
 * for somebody who is outside. `at` is about where the ship is, for the rules of that area. */
export function scannerRangeM(
  ctx: ReadContext,
  at: Pick<ShipMotionRow, "shipId" | "systemId" | "x" | "y">,
) {
  const reach = workingScanners(ctx, true, false)?.scan.map(
    ({ rangeM }) => rangeM,
  );
  return reach?.length
    ? Math.max(...reach) * areaRulesReader(ctx.db)(at).sensorShare
    : 0;
}
function scannerRig(ctx: ReadContext, longRange: boolean) {
  const working = workingScanners(ctx, longRange);
  if (!working) return;
  const { shipId, characterId, rig, scan, now, identify } = working;
  const rows = visibleShipMotion(ctx);
  const source = rows.find((m) => m.shipId === shipId);
  if (!source) return;
  const detect = (row: (typeof rows)[number]) =>
    row.shipId === shipId ||
    row.systemId !== source.systemId ||
    !scan.some((s) => scanBearing(source, rig.doc, s, row) !== undefined)
      ? undefined
      : identify(row.shipId);
  return {
    source,
    rows,
    detect,
    scan,
    doc: rig.doc,
    characterId,
    now,
    installed: rig.installed,
  };
}

// Keep the original view strictly local for existing clients.
export function ownScannerContacts(ctx: ReadContext) {
  const working = workingScanners(ctx, false);
  if (!working) return [];
  const { shipId, scan, identify } = working;
  const sight = rememberedSight(ctx.db, shipId, working.rig.doc, scan);
  if (sight) {
    // From a station the reader may see fewer ships than their own ship does.
    const visible = visibleShipIds(ctx);
    if (!visible.includes(shipId)) return [];
    return visible.flatMap((id) => {
      const hit = sight.has(id) ? identify(id) : undefined;
      return hit ? [{ ...hit, sourceId: shipId }] : [];
    });
  }
  const rig = scannerRig(ctx, false);
  if (!rig) return [];
  const { source, rows, detect } = rig;
  return rows.flatMap((row) => {
    if (
      Math.hypot(row.x - source.x, row.y - source.y) >
      SPACE_DISCOVERY_RADIUS_METERS
    )
      return [];
    const hit = detect(row);
    return hit ? [{ ...hit, sourceId: source.shipId }] : [];
  });
}

/** Cached stock scanner arcs per active ship revision so `syncScannerSight` skips 30 KB
 * `constructionInstance` ABI deserialization on every 50 ms step (#361). */
const SCANNER_RIG_CACHE = new Map<
  string,
  {
    instanceRevision: bigint;
    definitionSha256: string;
    doc: ReturnType<typeof readShipArmament> extends infer R
      ? R extends { doc: infer D }
        ? D
        : never
      : never;
    scanners: ReturnType<typeof readShipArmament> extends infer R
      ? R extends { arcs: infer A }
        ? A
        : never
      : never;
  }
>();
const MAX_SCANNER_RIG_CACHE = 512;

function cachedScannersFor(
  ctx: Pick<Context, "db">,
  shipId: string,
  hasMountSlots: boolean,
) {
  const bindingRow = !hasMountSlots
    ? ctx.db.constructionFlightBinding &&
      shipPart(ctx.db, "constructionFlightBinding", shipId)
    : undefined;
  if (bindingRow && bindingRow.lifecycle === "active") {
    const cached = SCANNER_RIG_CACHE.get(shipId);
    if (
      cached &&
      cached.instanceRevision === bindingRow.instanceRevision &&
      cached.definitionSha256 === bindingRow.definitionSha256
    )
      return cached;
    const rig = readShipArmament(ctx, shipId);
    if (!rig) return undefined;
    const scanners = rig.arcs.filter(
      (arc) => arc.rangeM > 0 && rig.installed(arc.mount)?.sensor,
    );
    if (SCANNER_RIG_CACHE.size >= MAX_SCANNER_RIG_CACHE)
      SCANNER_RIG_CACHE.clear();
    const entry = {
      instanceRevision: bindingRow.instanceRevision,
      definitionSha256: bindingRow.definitionSha256,
      doc: rig.doc,
      scanners,
    };
    SCANNER_RIG_CACHE.set(shipId, entry);
    return entry;
  }
  const rig = readShipArmament(ctx, shipId);
  if (!rig) return undefined;
  const scanners = rig.arcs.filter(
    (arc) => arc.rangeM > 0 && rig.installed(arc.mount)?.sensor,
  );
  return { doc: rig.doc, scanners };
}

/** World step, after the contacts were measured: what the scanners of ships with players aboard
 * have in sight (both nearby ships and bodies). Only writes `scanner_sight` when an answer changes. */
export function syncScannerSight(
  ctx: Pick<Context, "db">,
  motionsById?: ReadonlyMap<string, ShipMotionRow>,
) {
  const { spaceContacts, scannerSight } = ctx.db;
  if (!spaceContacts || !scannerSight) return;
  const left = new Set([...scannerSight.iter()].map((row) => row.observerId));
  const hasMountSlots = (ctx.db.shipMountSlot?.count() ?? 1n) > 0n;
  const motionOf = (id: string): ShipMotionRow | undefined =>
    motionsById ? motionsById.get(id) : shipMotionOf(ctx.db, id);
  const chartedBySystem = new Map<string, readonly BodySightTarget[]>();
  const chartedIn = (systemId: string): readonly BodySightTarget[] => {
    let list = chartedBySystem.get(systemId);
    if (!list) {
      const found: BodySightTarget[] = [];
      for (const body of ctx.db.systemBody?.by_system.filter(systemId) ?? []) {
        if (!body.charted || body.systemId !== systemId) continue;
        const m = ctx.db.bodyWorldMotion?.bodyId.find(body.id);
        if (m && m.systemId === systemId)
          found.push({ bodyId: body.id, x: m.x, y: m.y });
      }
      found.sort((a, b) =>
        a.bodyId < b.bodyId ? -1 : a.bodyId > b.bodyId ? 1 : 0,
      );
      chartedBySystem.set(systemId, (list = found));
    }
    return list;
  };
  for (const { observerId, shipsJson, bodiesJson } of [
    ...spaceContacts.iter(),
  ]) {
    const source = motionOf(observerId);
    if (!source) continue;
    const entry = cachedScannersFor(ctx, observerId, hasMountSlots);
    if (!entry || !entry.scanners.length) continue;
    const ids = JSON.parse(shipsJson) as string[];
    const others: ShipMotionRow[] = [];
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i]!;
      if (id === observerId) continue;
      const row = motionOf(id);
      if (row && row.systemId === source.systemId) others.push(row);
    }
    const unchartedIds = JSON.parse(bodiesJson) as string[];
    const charted = chartedIn(source.systemId);
    let bodies: readonly BodySightTarget[] = charted;
    if (unchartedIds.length) {
      const byId = new Map<string, BodySightTarget>();
      for (const b of charted) byId.set(b.bodyId, b);
      for (const id of unchartedIds) {
        if (byId.has(id)) continue;
        const m = ctx.db.bodyWorldMotion?.bodyId.find(id);
        if (m && m.systemId === source.systemId)
          byId.set(id, { bodyId: id, x: m.x, y: m.y });
      }
      bodies = [...byId.values()].sort((a, b) =>
        a.bodyId < b.bodyId ? -1 : a.bodyId > b.bodyId ? 1 : 0,
      );
    }
    saveSight(ctx.db, source, others, entry.doc, entry.scanners, bodies);
    left.delete(observerId);
  }
  for (const id of left) scannerSight.observerId.delete(id);
}

function targetSignature(
  ctx: ReadContext,
  id: string,
  station: boolean,
  now: bigint,
) {
  return signatureInTheDark(
    ctx.db,
    id,
    fittedSignature(ctx, id, station, now),
    now,
  );
}
function fittedSignature(
  ctx: ReadContext,
  id: string,
  station: boolean,
  now: bigint,
) {
  const signature = hullSignature(station);
  const target = readShipArmament(ctx, id);
  if (!target) return signature;
  const power = currentShipPower(ctx, id);
  // Keep the old estimate only for a grid that has yet to solve after the upgrade.
  // With a meter, mounts below contribute mass and cooling weapon heat only.
  const meter = power && powerSignal(ctx.db, id);
  if (meter) {
    signature.thermal = meter.thermal;
    signature.em = meter.em;
  }
  const supply =
    !meter && power?.corePowered ? JSON.parse(power.supplyJson) : {};
  const cycles = new Map(
    [...ctx.db.shipWeaponCycle.by_ship.filter(id)].map((row) => [
      row.mountId,
      row,
    ]),
  );
  const flight = meter
    ? undefined
    : ctx.db.constructionFlightCompiled.shipId.find(id);
  const drives =
    flight?.status === "ready" &&
    !ctx.db.constructionFlightDirty.shipId.find(id)
      ? drivesOf(ctx.db, id)
      : undefined;
  const pushed = pushedParts(ctx.db, id);
  const demand = power?.demandW ?? 0;
  const load = demand > 0 ? Math.min(1, (power?.generationW ?? 0) / demand) : 0;
  for (const mount of target.doc.mounts) {
    const part = target.installed(mount.id);
    if (!part) continue;
    const cycle = cycles.get(mount.id);
    const heat =
      part.weapon && cycle?.component === part.id
        ? remainingWeaponHeat(cycle, now, weaponCycle(part).coolingW)
        : 0;
    const online = supply["mount:" + mount.id] ?? 0;
    const into = pushed.has("mount:" + mount.id)
      ? { mass: 0, thermal: 0, em: 0 }
      : signature;
    addComponentSignature(
      into,
      part,
      online,
      part.propulsion
        ? (drives?.get(mount.id) ?? 0)
        : part.weapon
          ? 0
          : part.sensor
            ? 1
            : load,
      heat,
    );
    if (into === signature) continue;
    signature.mass += into.mass;
    signature.thermal += into.thermal * ABILITY_RULES.pushSignal;
    signature.em += into.em * ABILITY_RULES.pushSignal;
  }
  return signature;
}

// Subscribe on demand. Scope by system, then test the exact mount cone BEFORE
// reading target fittings. Round only the final display coordinates.
export function ownScannerPlot(ctx: ReadContext) {
  const working = workingScanners(ctx, true);
  // The own ship is always among the ships somebody admitted may see.
  if (!working || !visibleShipIds(ctx).includes(working.shipId)) return [];
  const { scan, now, identify, characterId, rig } = working,
    { doc } = rig;
  const at = shipMotionOf(ctx.db, working.shipId);
  if (!at) return [];
  const { ships, bodies, signatureOf } = signalsFor(ctx, at.systemId);
  const own = ships.find((ship) => ship.shipId === working.shipId);
  if (!own) return [];
  const source: ShipMotionRow = own;
  const past = sightPastGiants(ctx.db, source.systemId, () => source, true);
  const arcs = scan.map((arc) => {
    const [x, y] = mountOrigin(doc, arc);
    const { boresightRad, arcDeg, rangeM } = arc;
    return { x, y, boresightRad, arcDeg, rangeM };
  });
  // An area of the map may let scanners reach less far. Asked with the ship of the shared picture:
  // the position of `at` changes at every step, and the plot would run again with it.
  const share = areaRulesReader(ctx.db)(source).sensorShare;
  const receivers = scan.map((arc) => ({
    arc,
    sensitivity:
      SIGNATURE_GRADES[componentGrade(rig.installed(arc.mount)!)].sensitivity,
  }));
  const mark = scannerMarks(ctx.db, characterId, source.shipId);
  function receive(
    id: string,
    point: { x: number; y: number },
    station: boolean,
  ) {
    if (!mark) return;
    let signal;
    for (const { arc, sensitivity } of receivers) {
      if (scanBearing(source, doc, arc, point) === undefined) continue;
      signal ??= signatureOf(id, station, () =>
        targetSignature(ctx, id, station, now()),
      );
      const { channel, fraction } = resolveSignal(signal, sensitivity);
      if (
        scanBearing(
          source,
          doc,
          { ...arc, rangeM: arc.rangeM * fraction * share },
          point,
        ) !== undefined
      )
        return {
          channel,
          station,
          // Chart key only: no game action takes it and it does not name the ship.
          // Going dark ends the old mark, so nobody can tell that it is the same ship (#1786).
          pingedUntilMs: undefined,
          contactId: mark(
            !station && isRunningDark(ctx.db, id) ? `${id}|dark` : id,
          ),
          x: Math.round(point.x / 100) * 100 || 0,
          y: Math.round(point.y / 100) * 100 || 0,
        };
    }
  }
  const echoes = [];
  let count = 0;
  for (const row of ships) {
    if (++count > SHARED_SYSTEM_MAX_TOTAL_SHIPS) return [];
    if (
      Math.hypot(row.x - source.x, row.y - source.y) <=
        SPACE_DISCOVERY_RADIUS_METERS ||
      !scan.some((s) => scanBearing(source, doc, s, row) !== undefined) ||
      (past && !past(row))
    )
      continue;
    const hit = identify(row.shipId);
    if (!hit) continue;
    const echo = receive(row.shipId, row, hit.platform);
    if (echo) {
      // The mark of a dark ship says that something is there, not whose it is.
      const { faction, hostile, atWar, platform } = isRunningDark(
        ctx.db,
        row.shipId,
      )
        ? UNKNOWN
        : hit;
      echoes.push({ faction, hostile, atWar, platform, ...echo });
    }
  }
  count = 0;
  for (const row of ctx.db.stationInstance.by_system.filter(source.systemId)) {
    if (++count > 64) break;
    if (
      row.lifecycle !== "active" ||
      row.systemId !== source.systemId ||
      row.constructionInstanceId === source.shipId
    )
      continue;
    const echo = receive(row.constructionInstanceId, row, true);
    if (echo)
      echoes.push({
        ...stationDisposition(ctx, characterId, row.factionId),
        platform: false,
        ...echo,
      });
  }
  // An active return has no plan, contents or stable world id. Test the shell itself,
  // not its centre as an object inside its own walls.
  if (mark) {
    const giants = giantsIn(ctx.db, source.systemId);
    if (!giants.some((g) => isInside(g, source)))
      for (const { row } of giants) {
        if (
          Math.hypot(row.x - source.x, row.y - source.y) <=
            row.radius + SPACE_DISCOVERY_RADIUS_METERS ||
          !scan.some(
            (arc) =>
              scanBearing(
                source,
                doc,
                { ...arc, rangeM: arc.rangeM * share },
                row,
              ) !== undefined,
          )
        )
          continue;
        echoes.push({
          ...UNKNOWN,
          channel: "Rock",
          station: false,
          pingedUntilMs: undefined,
          contactId: mark("giant:" + row.id),
          x: Math.round(row.x / 100) * 100 || 0,
          y: Math.round(row.y / 100) * 100 || 0,
        });
      }
  }
  const gravity = [];
  const passive = Math.max(
    ...receivers.map(
      ({ arc, sensitivity }) => arc.rangeM * Math.sqrt(sensitivity),
    ),
  );
  // Something there gives off far more power than anything on the chart. Only about where it is.
  for (const place of hiddenFrom(ctx.db, source.systemId, ctx.sender))
    if (
      mark &&
      Math.hypot(place.x - source.x, place.y - source.y) <
        HIDDEN_SIGNAL * passive
    )
      echoes.push({
        ...{ ...UNKNOWN, channel: "EM", station: false },
        pingedUntilMs: undefined,
        ...{ contactId: mark(place.id), ...roughly(place, source) },
      });
  for (const { body, motion } of bodies) {
    if (
      Math.hypot(motion.x - source.x, motion.y - source.y) >
      gravityRangeM(body, passive)
    )
      continue;
    gravity.push({
      bodyId: body.id,
      kind: body.kind,
      x: Math.round(motion.x / 100) * 100,
      y: Math.round(motion.y / 100) * 100,
    });
  }
  return [
    {
      sourceId: source.shipId,
      systemId: source.systemId,
      arcs,
      echoes: addPingEchoes(ctx, source, mark, echoes),
      gravity,
    },
  ];
}

function shipIntelVitals(ctx: ReadContext, id: string) {
  let damaged = false;
  for (const d of ctx.db.shipComponentDamage.by_ship.filter(id)) {
    if (d.hp < d.maxHp) {
      damaged = true;
      break;
    }
  }
  const hullPercent = shipHullPercent(ctx, id);
  const condition =
    hullPercent === 0 || isShipDestroyed(ctx, id)
      ? "Disabled"
      : damaged
        ? "Damaged"
        : "Intact";
  let charge = 0,
    capacity = 0;
  for (const s of ctx.db.shieldSector.by_ship.filter(id)) {
    if (s.powered) charge += s.chargeHp;
    capacity += s.capacityHp;
  }
  const shieldPercent = capacity ? Math.round((100 * charge) / capacity) : 0;
  return { condition, shieldPercent, hullPercent };
}

/** Passive disclosure requires an operative receiver covering the actual
 * target. A large unit outside its arc cannot promote a smaller unit's hit. */
export function ownTargetIntel(ctx: ReadContext) {
  const working = workingScanners(ctx, true, false);
  if (!working) return [];
  const { shipId, rig: armament, scan } = working;
  const arcTiers = scan.map((arc) => {
    const size = armament.installed(arc.mount)?.sizeClass;
    return size === "LG" ? 3 : size === "MD" ? 2 : 1;
  });
  const result: {
    key: string;
    sourceId: string;
    systemId: string;
    tier: number;
    condition: string;
    shieldPercent: number;
    hullPercent: number;
  }[] = [];
  const pushIntel = (
    kind: string,
    id: string,
    systemId: string,
    tier: number,
  ) => {
    let condition = "",
      shieldPercent = -1,
      hullPercent = -1;
    if (kind === "ship" && tier >= 2) {
      ({ condition, shieldPercent, hullPercent } = shipIntelVitals(ctx, id));
    }
    result.push({
      key: "space:" + kind + ":" + id,
      sourceId: shipId,
      systemId,
      tier,
      condition,
      shieldPercent,
      hullPercent,
    });
  };
  // Fast path: reuse per-arc ship & body hits remembered by the world step in
  // `scanner_sight`, reading zero ship/body motion rows unless a missile is live.
  // Visitors looking through station windows use station sight rather than ship sight.
  const onStation = !!ctx.db.stationVisit?.characterId.find(
    working.characterId,
  );
  const sight = !onStation
    ? rememberedIntelSight(ctx.db, shipId, armament.doc, scan)
    : undefined;
  const contacts = sight && ctx.db.spaceContacts?.observerId.find(shipId);
  const visible = sight && contacts ? visibleShipIds(ctx) : undefined;
  const systemId =
    visible && contacts
      ? (ctx.db.shipPlace?.shipId.find(shipId)?.systemId ?? contacts.systemId)
      : undefined;
  if (
    sight &&
    contacts &&
    visible &&
    systemId === contacts.systemId &&
    visible.includes(shipId)
  ) {
    const contactSet = new Set(JSON.parse(contacts.shipsJson) as string[]);
    if (visible.every((id) => contactSet.has(id))) {
      const shipTier = new Map<string, number>();
      const bodyTier = new Map<string, number>();
      for (let i = 0; i < scan.length; i++) {
        const tier = arcTiers[i]!;
        for (const id of sight.ships[i]!) {
          const prev = shipTier.get(id) ?? 0;
          if (tier > prev) shipTier.set(id, tier);
        }
        for (const id of sight.bodies[i]!) {
          const prev = bodyTier.get(id) ?? 0;
          if (tier > prev) bodyTier.set(id, tier);
        }
      }
      for (const id of visible) {
        if (id === shipId || isShipLockedInTransit(ctx.db, id)) continue;
        const tier = shipTier.get(id);
        if (tier) pushIntel("ship", id, systemId, tier);
      }
      if (bodyTier.size) {
        const bodyIds = [...bodyTier.keys()].sort((a, b) =>
          a < b ? -1 : a > b ? 1 : 0,
        );
        for (const id of bodyIds)
          pushIntel("body", id, systemId, bodyTier.get(id)!);
      }
      const missiles = visibleMissiles(ctx);
      if (missiles.length) {
        const source = shipMotionOf(ctx.db, shipId);
        if (source) {
          for (const row of missiles) {
            if (row.systemId !== source.systemId) continue;
            let tier = row.shipId === source.shipId ? 3 : 0;
            for (let i = 0; i < scan.length; i++) {
              if (
                scanBearing(source, armament.doc, scan[i]!, row) !== undefined
              )
                tier = Math.max(tier, arcTiers[i]!);
            }
            if (tier) pushIntel("missile", row.id, source.systemId, tier);
          }
        }
      }
      return result;
    }
  }
  const rig = scannerRig(ctx, true);
  if (!rig) return [];
  const { source, doc } = rig;
  function identify(
    kind: string,
    id: string,
    target: { x: number; y: number; systemId: string },
    own = false,
  ) {
    if (target.systemId !== source.systemId) return;
    let tier = own ? 3 : 0;
    for (let i = 0; i < scan.length; i++) {
      if (scanBearing(source, doc, scan[i]!, target) === undefined) continue;
      tier = Math.max(tier, arcTiers[i]!);
    }
    if (!tier) return;
    pushIntel(kind, id, source.systemId, tier);
  }
  for (const row of rig.rows) {
    if (
      row.shipId === source.shipId ||
      isShipLockedInTransit(ctx.db, row.shipId) ||
      Math.hypot(row.x - source.x, row.y - source.y) >
        SPACE_DISCOVERY_RADIUS_METERS
    )
      continue;
    identify("ship", row.shipId, row);
  }
  for (const row of visibleBodyMotion(ctx)) identify("body", row.bodyId, row);
  for (const row of visibleMissiles(ctx))
    identify("missile", row.id, row, row.shipId === source.shipId);
  return result;
}
