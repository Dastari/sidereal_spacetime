import { mayAboard } from "./ship-crew-access";
import { shipRoomLabel } from "./visitor-ship";
import { justStood } from "./last-stand";
import { visibleStationHolders } from "./station-extinguishers";
import { isOwnStation } from "./own-station";
import { stationPlace } from "./station-visit";
import { activeCharacterFor } from "./active-character";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { COMPARTMENT_PRESSURE } from "@sidereal/sim/compartment-pressure";
import { PREFAB_DECK_ID } from "@sidereal/sim/prefab-construction";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { partDistanceM, partPoint } from "@sidereal/sim/ship-defense";
import {
  burn,
  EXTINGUISHER,
  FIRE_HOLDER,
  FIRE,
  flameWidth,
  SPRAY_MS,
  sprayHits,
  type FireSceneRow,
} from "@sidereal/sim/ship-fire";

import type world from "./index";
import {
  characterCompartmentId,
  compartmentAtmosphereId,
  compartmentGeometry,
  openAirLinks,
} from "./compartment-pressure";
import {
  damageCharacter,
  isDead,
  suitExposureFor,
  wearComponent,
} from "./combat-damage";
import { resolveStructureImpact } from "./combat-impact";
import { setAim } from "./combat";
import { requireDeveloper } from "./developer";
import { isRoomNameVisible, visitedDeck } from "./interior-visibility";
import { shipPrefabBinding, type ShipPrefabBinding } from "./ship-logic";
import { wakeShipAir } from "./ship-rest";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Fire = NonNullable<ReturnType<Context["db"]["roomFire"]["id"]["find"]>>;
const SECOND = 1000000n;
const still = {
  amount: 0,
  variant: "",
  dx: 0,
  dy: 0,
  characterId: "",
  stationId: "",
};
const pressure = (db: Reader["db"], shipId: string, roomId: string) =>
  db.prefabCompartmentAtmosphere.id.find(
    compartmentAtmosphereId(shipId, roomId),
  );

function light(
  ctx: Context,
  shipId: string,
  deckId: string,
  roomId: string,
  x: number,
  y: number,
) {
  const { db } = ctx,
    id = compartmentAtmosphereId(shipId, roomId);
  if (
    db.roomFire.id.find(id) ||
    (pressure(db, shipId, roomId)?.pressureKpa ??
      COMPARTMENT_PRESSURE.nominalKpa) < FIRE.minimum
  )
    return false;
  db.roomFire.insert({
    id,
    shipId,
    deckId,
    roomId,
    x,
    y,
    strength: FIRE.ignition,
    age: 0,
    absent: 0,
    spread: false,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  return true;
}

export function igniteAt(ctx: Context, shipId: string, x: number, y: number) {
  if (isOwnStation(ctx.db, shipId)) return false;
  const roomId = characterCompartmentId(ctx, { shipId, localX: x, localY: y });
  if (!roomId) return false;
  const deck = [...ctx.db.constructionDeck.by_instance.filter(shipId)].find(
    (d) => d.sourceDeckId === PREFAB_DECK_ID,
  );
  return !!deck && light(ctx, shipId, deck.id, roomId, x, y);
}

type Room = ReturnType<typeof compartmentGeometry>["rooms"][number];
function inside({ bounds: [l, b, r, t] }: Room, x: number, y: number) {
  return [
    Math.max(l + 0.35, Math.min(r - 0.35, x)),
    Math.max(b + 0.35, Math.min(t - 0.35, y)),
  ] as const;
}
/** An exterior drive can ignite its inboard feed. Never put a fire outside the hull. */
export function ignitePart(
  ctx: Context,
  shipId: string,
  mountId: string,
  cause: "hit" | "short" | "hot",
) {
  const binding = shipPrefabBinding(ctx.db, shipId);
  if (!binding) return;
  const part = prefabShipObjects(binding.doc, binding.catalog).find(
    (p) => p.id === mountId || p.id === "mount:" + mountId,
  );
  if (
    !part ||
    (cause === "hit" &&
      !/^(reactor|battery|fuel-tank|quantum-tank|generator|engine|thruster|thrust-block|power|console|computer-core)[.-]/.test(
        part.componentId ?? "",
      ))
  )
    return;
  // Only one external ignition per incident. A fresh scorch counts until it cools.
  if (!ctx.db.roomFire.by_ship.filter(shipId)[Symbol.iterator]().next().done)
    return;
  if (ctx.random() >= FIRE[cause]) return;
  const [x, y] = partPoint(binding.doc, part);
  let nearest: readonly [number, number] | undefined,
    distance = Infinity;
  for (const room of compartmentGeometry(binding).rooms) {
    const point = inside(room, x, y),
      d = Math.hypot(point[0] - x, point[1] - y);
    if (d < distance) {
      distance = d;
      nearest = point;
    }
  }
  if (nearest) igniteAt(ctx, shipId, ...nearest);
}

export function startFireHere(ctx: Context) {
  requireDeveloper(ctx, "developer.edit");
  const visit = visitedDeck(ctx);
  if (
    !visit ||
    !ctx.db.developerSession.characterId.find(visit.actor.id) ||
    visit.deck.sourceDeckId !== PREFAB_DECK_ID ||
    !igniteAt(ctx, visit.instance.id, visit.actor.localX, visit.actor.localY)
  )
    throw new SenderError(
      "Stand in an aired ship room away from another fire or hot ash",
    );
}

function scorch(ctx: Context, row: Fire) {
  ctx.db.roomFire.id.update({
    ...row,
    strength: 0,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

function spread(
  ctx: Context,
  binding: ShipPrefabBinding,
  row: Fire,
  age: number,
) {
  const geo = compartmentGeometry(binding);
  const links = openAirLinks(ctx.db, binding, geo, []);
  const other = (edge: { a: string; b: string }) =>
    edge.a === row.roomId ? edge.b : edge.b === row.roomId ? edge.a : undefined;
  for (const edge of [...links, ...geo.interiorDoors]) {
    const target = other(edge);
    if (
      !target ||
      age < ("center" in edge ? FIRE.spreadClosed : FIRE.spreadOpen)
    )
      continue;
    const room = geo.rooms.find((r) => r.id === target);
    if (!room) continue;
    const door = geo.interiorDoors.find((d) => other(d) === target);
    const [x, y] = inside(
      room,
      door?.center[0] ?? row.x,
      door?.center[1] ?? row.y,
    );
    if (light(ctx, row.shipId, row.deckId, target, x, y)) return true;
  }
  return false;
}

type Person = NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>;
/** The same right for causing a fire and for keeping it alive. A visitor pass alone never counts. */
export function fireCrew(
  ctx: Context,
  shipId: string,
  actor: Pick<Person, "id" | "owner">,
) {
  const as = { db: ctx.db, sender: actor.owner },
    now = ctx.timestamp.microsSinceUnixEpoch;
  // Whoever may do anything beyond coming aboard belongs to the ship (#3001).
  return (["machines", "cargo", "guns", "fly", "mine", "sell"] as const).some(
    (right) => mayAboard(as, actor.id, shipId, right, now),
  );
}

function protectedFromFire(ctx: Context, actor: Person, now: bigint) {
  if (justStood(ctx.db, actor.id, now)) return true;
  const session = ctx.db.activeCharacterSession.owner.find(actor.owner);
  return (
    session?.characterId === actor.id &&
    now - session.updatedMicros < BigInt(FIRE.entryGrace) * SECOND
  );
}

function advance(ctx: Context, row: Fire, now: bigint) {
  const { db } = ctx,
    { shipId, roomId, id } = row;
  if (!row.strength) {
    if (now - row.updatedMicros >= BigInt(FIRE.scorch) * SECOND)
      db.roomFire.id.delete(id);
    return;
  }
  // Never replay elapsed wall time as unattended damage after a restart.
  // The first injury belongs to burning for a second, never to the hit itself.
  if (
    now / SECOND <= row.updatedMicros / SECOND ||
    (!row.age && now - row.updatedMicros < SECOND)
  )
    return;
  const binding = shipPrefabBinding(db, shipId);
  if (
    !binding ||
    !compartmentGeometry(binding).rooms.some((r) => r.id === roomId)
  ) {
    db.roomFire.id.delete(id);
    return;
  }
  const crew = [...db.character.by_ship.filter(shipId)].filter(
    (c) =>
      c.connected &&
      !db.evaBody.characterId.find(c.id) &&
      !db.stationVisit.characterId.find(c.id) &&
      !isDead(ctx, c.id),
  );
  const air = pressure(db, shipId, roomId),
    kpa = air?.pressureKpa ?? COMPARTMENT_PRESSURE.nominalKpa;
  const absent = crew.some((c) => fireCrew(ctx, shipId, c))
    ? 0
    : row.absent + 1;
  const strength = burn(row.strength, kpa, absent, 1);
  if (!strength) return scorch(ctx, row);
  const age = row.age + 1;
  // Empty ships neither spread fire nor accumulate damage.
  let didSpread = row.spread;
  if (!absent) {
    const pressureKpa = Math.max(0, kpa - strength * FIRE.air);
    if (air)
      db.prefabCompartmentAtmosphere.id.update({
        ...air,
        pressureKpa,
        updatedMicros: now,
      });
    else
      db.prefabCompartmentAtmosphere.insert({
        id,
        shipId,
        compartmentId: roomId,
        pressureKpa,
        vented: false,
        powered: true,
        revision: 0n,
        updatedMicros: now,
      });
    wakeShipAir(db, shipId);
    for (const c of crew)
      if (
        FIRE.injury &&
        Math.hypot(c.localX - row.x, c.localY - row.y) <= FIRE.reach &&
        characterCompartmentId(ctx, c) === roomId &&
        !protectedFromFire(ctx, c, now) &&
        suitExposureFor(ctx, c.id) !== "none"
      )
        damageCharacter(
          ctx,
          c.id,
          strength * FIRE.injury,
          { causationId: "fire:" + id },
          { bypassArmor: true },
        );
    if (FIRE.wear)
      for (const p of prefabShipObjects(binding.doc, binding.catalog)) {
        if (
          p.kind !== "component" ||
          partDistanceM(binding.doc, p, [row.x, row.y]) > FIRE.reach
        )
          continue;
        const [localX, localY] = partPoint(binding.doc, p);
        if (characterCompartmentId(ctx, { shipId, localX, localY }) === roomId)
          wearComponent(ctx, shipId, p.id, strength * FIRE.wear);
      }
    if (!didSpread && age >= Math.min(FIRE.spreadOpen, FIRE.spreadClosed))
      didSpread = spread(ctx, binding, row, age);
  }
  db.roomFire.id.update({
    ...row,
    strength,
    absent,
    age,
    spread: didSpread,
    updatedMicros: now,
  });
}
export function stepFires(ctx: Context, previous?: bigint) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const row of [...ctx.db.fireSpray.iter()])
    if (row.untilMicros <= now) ctx.db.fireSpray.id.delete(row.id);
  if (previous === undefined || previous / SECOND !== now / SECOND)
    for (const row of [...ctx.db.roomFire.iter()]) advance(ctx, row, now);
}

export function sprayExtinguisher(
  ctx: Context,
  args: { itemId: string; expectedRevision: bigint; aimAngle: number },
) {
  const visit = visitedDeck(ctx);
  if (!visit) throw new SenderError("Stand aboard a ship to spray");
  const { actor, deck } = visit,
    { db } = ctx,
    { itemId, aimAngle } = args,
    now = ctx.timestamp.microsSinceUnixEpoch;
  const item = db.inventoryItem.id.find(itemId);
  if (
    !item ||
    item.characterId !== actor.id ||
    item.definitionId !== EXTINGUISHER ||
    item.equipmentSlot !== "hand"
  )
    throw new SenderError("Hold a fire extinguisher first");
  const old = db.weaponEnergy.itemId.find(itemId);
  if (
    (old?.revision ?? 0n) !== args.expectedRevision ||
    (old && now - old.lastShotMicros < BigInt(SPRAY_MS) * 1000n)
  )
    return;
  const energy = old?.energy ?? 1;
  if (energy <= 0)
    throw new SenderError("Empty extinguisher. Refill with distilled water");
  setAim(ctx, { active: true, angle: aimAngle });
  const roomId = characterCompartmentId(ctx, actor);
  if (!roomId) throw new SenderError("Step inside a room");
  const { localX: x, localY: y, shipId } = actor,
    dx = Math.sin(aimAngle),
    dy = Math.cos(aimAngle);
  const hit = resolveStructureImpact(ctx, actor, aimAngle, FIRE.distance, 0);
  const seconds = Math.min(SPRAY_MS / 1000, energy * FIRE.duration);
  const next = {
    itemId,
    energy:
      energy - seconds / FIRE.duration < 1e-9
        ? 0
        : energy - seconds / FIRE.duration,
    checkpointMicros: now,
    lastShotMicros: now,
    revision: args.expectedRevision + 1n,
    shotSequence: (old?.shotSequence ?? 0n) + 1n,
    lastShotAngle: aimAngle,
    kept: 0,
  };
  if (old) db.weaponEnergy.itemId.update(next);
  else db.weaponEnergy.insert(next);
  const spray = {
    id: "spray:" + actor.id,
    shipId,
    deckId: deck.id,
    roomId,
    characterId: actor.id,
    x,
    y,
    dx,
    dy,
    strength: hit.distanceM,
    untilMicros: now + BigInt(SPRAY_MS * 1500),
  };
  if (db.fireSpray.id.find(spray.id)) db.fireSpray.id.update(spray);
  else db.fireSpray.insert(spray);
  const here = compartmentAtmosphereId(shipId, roomId);
  for (const fire of [...db.roomFire.by_ship.filter(shipId)]) {
    if (!fire.strength || fire.deckId !== deck.id) continue;
    const ox = fire.x - x,
      oy = fire.y - y,
      flames = flameWidth(fire.strength),
      own = fire.id === here;
    if (!sprayHits(ox, oy, dx, dy, hit.distanceM, flames)) continue;
    // Into the next room only through an opening: the way to their middle has to be free.
    // A fire never burns closer than 0.35 m to a wall or a shut door.
    if (!own) {
      const away = Math.hypot(ox, oy);
      if (
        away > FIRE.distance + flames ||
        resolveStructureImpact(ctx, actor, Math.atan2(ox, oy), away, 0)
          .distanceM <
          away - 0.3
      )
        continue;
    }
    const strength = fire.strength - FIRE.suppression * seconds;
    if (strength <= 0) scorch(ctx, fire);
    else db.roomFire.id.update({ ...fire, strength });
  }
}
/** Everyone aboard hears the room name. No location, identity or intensity crosses this boundary. */
export function ownFireAlarms(ctx: Reader) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.shipId) return [];
  const burning = [...ctx.db.roomFire.by_ship.filter(actor.shipId)].filter(
    (f) => f.strength > 0,
  );
  if (!burning.length || ctx.db.stationVisit.characterId.find(actor.id))
    return [];
  const visit = visitedDeck(ctx);
  if (!visit) return [];
  const names = new Set(
    burning.map(({ roomId }) => {
      const label =
        shipRoomLabel(visit.instance, roomId) ??
        shipPrefabBinding(ctx.db, actor.shipId)?.doc.rooms.find(
          (r) => r.id === roomId,
        )?.label;
      return label?.toUpperCase() || "SHIP";
    }),
  );
  return [...names].sort().map((name) => ({ name }));
}

export function visibleFireScene(ctx: Reader): Required<FireSceneRow>[] {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return [];
  const station = stationPlace(ctx, actor);
  if (station) return visibleStationHolders(ctx, station);
  const visit = visitedDeck(ctx);
  if (!visit) return [];
  const { instance, deck } = visit,
    shipId = instance.id;
  const rows: Required<FireSceneRow>[] = [];
  let resolved: ReturnType<typeof visit.visibility> | undefined;
  const sight = () => (resolved ??= visit.visibility());
  for (const f of ctx.db.roomFire.by_ship.filter(shipId)) {
    if (
      f.deckId !== deck.id ||
      !isRoomNameVisible(sight(), instance, deck, f.roomId)
    )
      continue;
    rows.push({
      ...still,
      id: "fire:" + f.id,
      shipId,
      deckId: f.deckId,
      roomId: f.roomId,
      kind: f.strength ? "fire" : "scorch",
      x: f.x,
      y: f.y,
      strength: f.strength || 1,
    });
  }
  for (const f of ctx.db.fireSpray.by_ship.filter(shipId)) {
    if (f.deckId !== deck.id || !sight().isPointVisible(f.x, f.y)) continue;
    const bottle = [
      ...ctx.db.inventoryItem.by_character.filter(f.characterId),
    ].find(
      (i) => i.equipmentSlot === "hand" && i.definitionId === EXTINGUISHER,
    );
    if (!bottle) continue;
    rows.push({
      variant: "",
      amount: ctx.db.weaponEnergy.itemId.find(bottle.id)?.energy ?? 1,
      id: f.id,
      shipId,
      stationId: "",
      deckId: f.deckId,
      roomId: f.roomId,
      kind: "spray",
      x: f.x,
      y: f.y,
      dx: f.dx,
      dy: f.dy,
      strength: f.strength,
      characterId: f.characterId,
    });
  }
  for (const key of ["helm", "engine"]) {
    const deckId = deck.id,
      placedObjectId = shipId + ":" + deckId + ":" + key + "/" + FIRE_HOLDER;
    const containerId =
      ctx.db.instanceInventoryBinding.placedObjectId.find(
        placedObjectId,
      )?.containerId;
    if (!containerId) continue;
    const scope = ctx.db.inventoryContainerScope.containerId.find(containerId);
    if (!scope || !sight().isPointVisible(scope.accessX, scope.accessY))
      continue;
    const box = ctx.db.inventoryContainer.id.find(containerId);
    if (!box) continue;
    const { localX: x, localY: y } = box,
      ax = scope.accessX - x,
      ay = scope.accessY - y,
      d = Math.hypot(ax, ay);
    if (!d) continue;
    const bottle = [
      ...ctx.db.inventoryItem.by_container.filter(containerId),
    ][0];
    rows.push({
      variant: "",
      amount: bottle
        ? (ctx.db.weaponEnergy.itemId.find(bottle.id)?.energy ?? 1)
        : 0,
      id: placedObjectId,
      kind: "holder",
      shipId,
      stationId: "",
      deckId,
      roomId:
        characterCompartmentId(ctx, {
          shipId,
          localX: scope.accessX,
          localY: scope.accessY,
        }) ?? "",
      x,
      y,
      dx: ax / d,
      dy: ay / d,
      characterId: "",
      strength: bottle ? 1 : 0,
    });
  }
  return rows;
}
