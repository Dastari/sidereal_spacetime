import { ignitePart } from "./ship-fire";
/** What places in space do to ships: the radiation of a star (#1716), a plasma storm, glowing dust, and
 * lightning. Radiation reaches occupied ships even without a pilot and people outside at their own
 * position. Other hazards require a connected pilot. */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import {
  HAZARD,
  hazardLoad,
  hazardNews,
  LIGHTNING,
  strikeChance,
  strikeRock,
  type Hazard,
} from "@sidereal/sim/area-hazards";
import {
  prefabComponentDefinition,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";
import { impactedMount, partPoint } from "@sidereal/sim/ship-defense";
import { RADIATION } from "@sidereal/content/crew-wardrobe";
import { radiationStep } from "./crew-radiation";
import { shipsDockedTo } from "./eva-docking";
import { isOwnStation } from "./own-station";
import { fieldRocksAlong } from "./asteroid-fields";
import { damageComponent, isDead, wearComponent } from "./combat-damage";
import { chargeCrystals, chargesCrystals } from "./crystal-charging";
import type world from "./index";
import { pilotHoldsHelm } from "./pilot-intent-guard";
import type { ShipMotionRow } from "./shared-world";
import { ownWorldAdmission, visibleShipIds } from "./shared-world-views";
import { shipPrefabBinding } from "./ship-logic";
import { lampsAreOn } from "./ship-lamps";
import { isShipLost } from "./ship-lost";
import { shipMotionsIn } from "./ship-motion";
import { noteShipCoreChange } from "./ship-power";
import { isRunningDark } from "./ship-running-dark";
import { loadShipShields, resolveShipStrike } from "./ship-shields";
import { starHazards } from "./star-radiation";
import { isShipClamped } from "./station-berths";
import { periodStarts } from "./world-clock";
import { areaHazardsOf } from "./zones";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
const micros = (seconds: number) => BigInt(Math.round(seconds * 1e6));
const TELL = micros(HAZARD.tellS),
  STEP = micros(HAZARD.stepS),
  WEAR = micros(HAZARD.wearS),
  LEAD = micros(LIGHTNING.leadS),
  REST = micros(LIGHTNING.restS),
  /** So long a gun that fired makes a ship a better mark. */
  FIRED = micros(6);

function piloted(ctx: Context, shipId: string) {
  const pilot = ctx.db.station.shipId.find(shipId)?.occupantId;
  return !!pilot && pilotHoldsHelm(ctx, pilot, shipId);
}
function occupied(ctx: Context, shipId: string) {
  const { db } = ctx;
  for (const person of db.character.by_ship.filter(shipId))
    if (
      person.connected &&
      !db.evaBody.characterId.find(person.id) &&
      !db.stationVisit.characterId.find(person.id) &&
      !isDead(ctx, person.id)
    )
      return true;
  return false;
}
function inSpace({ db }: Context, shipId: string) {
  return (
    !isShipClamped(db, shipId) &&
    !shipsDockedTo(db, shipId) &&
    !isOwnStation(db, shipId)
  );
}

/** The outside parts that can still wear: none below the share that brings every ship home. */
function outsideParts(ctx: Context, shipId: string, share: number) {
  return (
    shipPrefabBinding(ctx.db, shipId)
      ?.doc.mounts.filter(({ attach }) => attach === "top" || attach === "face")
      .filter(({ id }) => {
        const row = ctx.db.shipComponentDamage.id.find(`${shipId}|mount:${id}`);
        return !row || row.hp > row.maxHp * (HAZARD.leastShare + share);
      }) ?? []
  );
}
/** One outside part after the other. */
function wearOutside(ctx: Context, shipId: string, share: number, now: bigint) {
  const parts = outsideParts(ctx, shipId, share);
  if (!parts.length) return;
  const turn = Number(now / WEAR);
  wearComponent(ctx, shipId, "mount:" + parts[turn % parts.length]!.id, share);
}
const firedLately = (ctx: Context, shipId: string, now: bigint) => {
  for (const row of ctx.db.shipMountActivation.by_ship.filter(shipId))
    if (row.activatedMicros + FIRED > now) return true;
  return false;
};
const outsideObjects = ({
  doc,
  catalog,
}: NonNullable<ReturnType<typeof shipPrefabBinding>>) =>
  prefabShipObjects(doc, catalog).filter(
    (o) => o.kind === "component" && o.attach !== "interior",
  );
/** Lightning looks for this ship, or not. Its pilot has been told of the area before. */
function maybeStrike(
  ctx: Context,
  ship: ShipMotionRow,
  { strikes, id }: Hazard,
  share: number,
  now: bigint,
) {
  if (!strikes || share <= 0) return;
  const { db } = ctx,
    { shipId } = ship,
    last = db.shipLightning.shipId.find(shipId);
  if (last && last.hitMicros + REST > now) return;
  const speedMs = Math.hypot(ship.vx, ship.vy),
    mark = {
      speedMs,
      lit: lampsAreOn(db, shipId, "front") || lampsAreOn(db, shipId, "spot"),
      // The engines burn hardest while the speed changes; the speed itself is enough here.
      burn: Math.min(1, speedMs / 60),
      fired: firedLately(ctx, shipId, now),
      dark: isRunningDark(db, shipId),
    };
  if (
    ctx.random() >= strikeChance(strikes.perMinute, share, mark, HAZARD.stepS)
  )
    return;
  const binding = shipPrefabBinding(db, shipId);
  if (!binding) return;
  // It goes for something that stands out of the hull.
  const parts = outsideObjects(binding),
    part = parts[Math.floor(ctx.random() * parts.length)];
  if (!part) return;
  const [localX, localY] = partPoint(binding.doc, part),
    radiusM = binding.eva.radiusM,
    rock = strikeRock(
      { x: ship.x, y: ship.y, radiusM },
      fieldRocksAlong(
        db,
        ship.systemId,
        ship,
        ship,
        radiusM + LIGHTNING.rockNearM,
      ),
      ctx.random(),
    ),
    row = {
      ...{
        shipId,
        seed: Math.floor(ctx.random() * 1e9),
        damage: strikes.damage,
        zoneKey: JSON.stringify([ship.systemId, id]),
      },
      ...{ startMicros: now, hitMicros: now + LEAD, localX, localY },
      ...{ caught: !!rock, x: rock?.x ?? 0, y: rock?.y ?? 0, result: "" },
    };
  if (last) db.shipLightning.shipId.update(row);
  else db.shipLightning.insert(row);
}
/** The shield takes it first. Without one it hurts the part that it hits, never to its end, and that part
 * stands still for some seconds. */
function hitShip(
  ctx: Context,
  shipId: string,
  local: [number, number],
  damage: number,
  now: bigint,
): "shield" | "hull" | "none" {
  const binding = shipPrefabBinding(ctx.db, shipId);
  // The pilot can get up or dock while the lightning leader is visible.
  if (
    !binding ||
    isShipLost(ctx, shipId) ||
    !piloted(ctx, shipId) ||
    !inSpace(ctx, shipId)
  )
    return "none";
  const { physical } = resolveShipStrike(
    ctx,
    shipId,
    local,
    damage,
    "energy",
    "",
  );
  if (physical <= 0) return "shield";
  const id = impactedMount(
      binding.doc,
      outsideObjects(binding),
      local,
      new Set(),
    ),
    mount = binding.doc.mounts.find((m) => "mount:" + m.id === id),
    whole =
      mount &&
      prefabComponentDefinition(mount.component, binding.catalog.revision)
        ?.integrity.hp;
  if (!id || !whole) return "none";
  const row = ctx.db.shipComponentDamage.id.find(`${shipId}|${id}`),
    maxHp = row?.maxHp ?? whole,
    hp = row?.hp ?? maxHp,
    harm = Math.min(
      physical,
      maxHp * LIGHTNING.partShare,
      hp - maxHp * HAZARD.leastShare,
    );
  if (harm > 0)
    damageComponent(ctx, shipId, id, harm, false, {
      causationId: "lightning:" + shipId,
    });
  const mountId = id.slice("mount:".length),
    key = `${shipId}|${mountId}`,
    untilMicros = now + micros(LIGHTNING.tripS),
    old = ctx.db.shipDisruption.key.find(key);
  if (!old) ignitePart(ctx, shipId, id, "short");
  if (!old) ctx.db.shipDisruption.insert({ key, shipId, mountId, untilMicros });
  else if (old.untilMicros < untilMicros)
    ctx.db.shipDisruption.key.update({ ...old, untilMicros });
  noteShipCoreChange(ctx, shipId);
  return "hull";
}
/** Every step, so that a strike hits when it is seen to. */
function stepLightning(ctx: Context) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (!db.shipLightning.count()) return;
  for (const row of [...db.shipLightning.iter()]) {
    if (!row.result && row.hitMicros <= now) {
      const { shipId, localX, localY, damage } = row,
        result = row.caught
          ? "rock"
          : hitShip(ctx, shipId, [localX, localY], damage, now);
      // The very time of the hit on the shield: so a client knows that hit from a shot.
      db.shipLightning.shipId.update({ ...row, hitMicros: now, result });
    } else if (row.result && row.hitMicros + REST <= now)
      db.shipLightning.shipId.delete(row.shipId);
  }
}

/** `previous` is the time of the step before this one: a late server takes as much as one in time. */
export function stepShipHazards(ctx: Context, previous: bigint | undefined) {
  stepLightning(ctx);
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (!periodStarts(previous, now, STEP)) return;
  const wears = periodStarts(previous, now, WEAR);
  const radiation = radiationStep(ctx, now);
  for (const { id: systemId } of db.worldSystem.iter()) {
    const hazards = [
      ...starHazards(db, systemId),
      ...areaHazardsOf(db, systemId),
    ];
    if (!hazards.length && !db.shipRadiation.count()) continue;
    radiation.outside(systemId, hazards);
    for (const ship of shipMotionsIn<ShipMotionRow>(db, systemId)) {
      const { shipId } = ship,
        news = hazards.map((h) => ({ h, is: hazardNews(ship, h) })),
        near = news.filter(({ is }) => is === "warn").map(({ h }) => h),
        row =
          near.length || db.shipRadiation.count()
            ? db.shipRadiation.shipId.find(shipId)
            : undefined;
      if (!near.length) {
        if (row && news.every(({ is }) => is === "forget"))
          db.shipRadiation.shipId.delete(shipId);
        continue;
      }
      // In supercruise it is past in a moment, and the field ends before the edge.
      if (db.shipTransit.shipId.find(shipId)?.reason === "") continue;
      const helm = piloted(ctx, shipId);
      const active = helm
        ? near
        : near.filter((h) => h.harm?.kind === "radiation");
      if (
        !active.length ||
        (!helm && !occupied(ctx, shipId)) ||
        !inSpace(ctx, shipId)
      ) {
        // Who comes back is told anew, and has the whole time again.
        if (row) db.shipRadiation.shipId.delete(shipId);
        continue;
      }
      // The one it is deepest in is what the pilot reads.
      const worst = active.reduce((a, b) =>
        b.depth(ship) > a.depth(ship) ? b : a,
      );
      if (!row) {
        db.shipRadiation.insert({
          shipId,
          starId: worst.id,
          toldMicros: now,
          exposed: false,
        });
        continue;
      }
      const toldS = Number(now - row.toldMicros) / 1e6;
      let wear = 0,
        points = 0;
      for (const hazard of active) {
        const load = hazardLoad(ship, hazard, toldS);
        if (load) {
          const { through } = loadShipShields(ctx, shipId, load, HAZARD.stepS);
          const loss =
            (hazard.wear(hazard.depth(ship)) * through) /
            (load.perM2S * HAZARD.stepS);
          if (load.kind === "radiation" && through > 1e-9) {
            points += through;
            // Outside the deep wear zone, even a weak unshielded dose reaches the surface.
            wear += loss || (through * RADIATION.hullPct) / 100;
          } else wear += loss;
        }
        if (!helm || toldS < HAZARD.tellS) continue;
        maybeStrike(ctx, ship, hazard, hazard.share(hazard.depth(ship)), now);
        if (chargesCrystals(hazard, hazard.depth(ship)))
          chargeCrystals(ctx, shipId, previous, now);
      }
      if (wears && wear > 0)
        wearOutside(ctx, shipId, Math.min(wear, 1 - HAZARD.leastShare), now);
      const exposed = points > 0 && (row.exposed || wears);
      if (row.starId !== worst.id || row.exposed !== exposed)
        db.shipRadiation.shipId.update({ ...row, starId: worst.id, exposed });
      if (points > 0 && row.exposed) radiation.aboard(shipId, points);
    }
  }
  radiation.finish();
}

/** For everybody aboard: the star or the area their ship was told of, and from when on it does harm. */
export function ownShipRadiation(ctx: ReadContext) {
  const shipId = ownWorldAdmission(ctx)[0]?.shipId,
    row = shipId && ctx.db.shipRadiation.shipId.find(shipId);
  return row
    ? [
        {
          ...{ shipId: row.shipId, starId: row.starId },
          harmMicros: row.toldMicros + TELL,
        },
      ]
    : [];
}
/** Whoever sees a ship sees what goes for it. */
export function visibleShipLightning(ctx: ReadContext) {
  if (!ctx.db.shipLightning.count()) return [];
  return visibleShipIds(ctx).flatMap((id) => {
    const row = ctx.db.shipLightning.shipId.find(id);
    if (!row) return [];
    const { damage: _, zoneKey: _zone, ...seen } = row;
    return [seen];
  });
}
