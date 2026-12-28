/** A field assembly. Both real items travel together into a public salvage
 * crate. Taking either one or losing the crate breaks the signal. */
import {
  SenderError,
  t,
  table,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { SALVAGE_LIMITS } from "@sidereal/sim/salvage";
import { resolveSignal } from "@sidereal/sim/sensor-signature";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { SIGNATURE_GRADES } from "@sidereal/content/component-grades";
import type world from "./index";
import { requireUnbound } from "./item-binding";
import { transaction } from "./inventory";
import { recordItemMove } from "./lifecycle";
import { newPile } from "./salvage";
import { pilot, targetSignature } from "./ship-mount-activation";
import { shipMotionOf, shipsBelow } from "./ship-motion";
import { isShipLockedInTransit } from "./transit-gate";
import { isRunningDark } from "./ship-running-dark";
import { areaRulesReader } from "./zones";
import { sightPastGiants } from "./giant-asteroids";
import { activeCharacterFor } from "./active-character";
import { lastStepMicros } from "./world-clock";
import { scannerMarks } from "./scanner-marks";
import type { signalsFor } from "./scanner-signals";
type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
export const scannerBeacon = table(
  { name: "scanner_beacon" },
  {
    characterId: t.string().primaryKey(),
    pileId: t.string(),
    scannerId: t.string(),
    cellId: t.string(),
    powerUntilMicros: t.u64(),
  },
);
export function poweredBeacon(ctx: Read, characterId: string) {
  const b = ctx.db.scannerBeacon.characterId.find(characterId);
  if (!b || activeCharacterFor(ctx.db, ctx.sender)?.id !== characterId) return;
  // A cell is independent of the deploying ship and of later crate extensions.
  const now = lastStepMicros(ctx.db);
  if (!now || now >= b.powerUntilMicros) return;
  const pile = ctx.db.salvageContainer.id.find(b.pileId);
  if (!pile || pile.kind !== "loot_crate" || now >= pile.expiresMicros) return;
  const fits = (id: string, kind: string) => {
    const item = ctx.db.inventoryItem.id.find(id);
    return (
      item?.containerId === pile.containerId &&
      item.definitionId === kind &&
      item.quantity > 0
    );
  };
  if (fits(b.scannerId, "scanner") && fits(b.cellId, "power-cell")) return pile;
}
export function deployScanner(
  ctx: Context,
  args: {
    scannerId: string;
    cellId: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  let root = "";
  const revisions = new Map<string, bigint>();
  transaction(
    ctx,
    args,
    "deploy-scanner",
    [args.scannerId, args.cellId],
    (a) => {
      const { id, shipId } = a.actor;
      pilot(ctx, shipId);
      const motion = shipMotionOf(ctx.db, shipId);
      if (
        !motion ||
        shipsBelow(ctx.db).has(shipId) ||
        ctx.db.stationBerthClaim.shipId.find(shipId)
      )
        throw new SenderError("Fly clear of the berth first");
      if (poweredBeacon(ctx, id))
        throw new SenderError("Recover your active scanner beacon first");
      const parts = (
        [
          [args.scannerId, "scanner"],
          [args.cellId, "power-cell"],
        ] as const
      ).map(([itemId, kind]) => {
        const item = ctx.db.inventoryItem.id.find(itemId);
        if (
          !item ||
          item.characterId !== id ||
          !a.carriedContainer(item.containerId) ||
          !a.canItem(item.id) ||
          item.equipmentSlot ||
          item.quantity !== 1 ||
          item.definitionId !== kind
        )
          throw new SenderError(
            "Carry a loose survey scanner and a power cell",
          );
        requireUnbound(ctx, itemId);
        return item;
      });
      const pile = newPile(ctx, {
        kind: "loot_crate",
        sourceId: ctx.newUuidV4().toString(),
        sourceName: "Scanner beacon",
        systemId: motion.systemId,
        x: motion.x,
        y: motion.y,
        ttlMicros: SALVAGE_LIMITS.shipWreckTtlMicros,
        theme: "",
        debris: "machine:6",
      });
      root = pile.containerId;
      for (const [x, item] of parts.entries()) {
        revisions.set(
          item.id,
          (ctx.db.inventoryItemMembership.itemId.find(item.id)?.revision ??
            0n) + 1n,
        );
        const moved = {
          ...item,
          x,
          y: 0,
          rotated: false,
          characterId: "",
          containerId: pile.containerId,
        };
        ctx.db.inventoryItem.id.update(moved);
        recordItemMove(ctx, item, moved, {
          causationId: a.causationId!,
          actorId: id,
        });
        for (const key of ctx.db.inventoryHotbar.by_character.filter(id))
          if (key.itemId === item.id)
            ctx.db.inventoryHotbar.id.update({ ...key, itemId: "" });
      }
      const beacons = ctx.db.scannerBeacon,
        next = {
          characterId: id,
          pileId: pile.id,
          scannerId: args.scannerId,
          cellId: args.cellId,
          powerUntilMicros: pile.expiresMicros,
        };
      if (beacons.characterId.find(id)) beacons.characterId.update(next);
      else beacons.insert(next);
    },
  );
  // The legacy transaction has now removed the carried memberships.
  if (root)
    for (const itemId of [args.scannerId, args.cellId])
      ctx.db.inventoryItemMembership.insert({
        itemId,
        revision: revisions.get(itemId)!,
        containerId: root,
        rootContainerId: root,
        rootCharacterId: "",
      });
}
export function beaconPlot(
  ctx: Read,
  characterId: string,
  pile: NonNullable<ReturnType<typeof poweredBeacon>>,
  scene: ReturnType<typeof signalsFor>,
) {
  const mark = scannerMarks(ctx.db, characterId, pile.id);
  if (!mark) return;
  const { x, y, systemId } = pile,
    now = lastStepMicros(ctx.db);
  if (!now || pile.expiresMicros <= now) return;
  const rating = defaultPrefabComponentCatalog().get("scanner-mast.sm")?.rangeM;
  if (!rating) return;
  const rangeM = rating * areaRulesReader(ctx.db)(pile).sensorShare,
    past = sightPastGiants(ctx.db, systemId, () => pile, true);
  const echoes = [];
  const own = ctx.db.worldAdmission.characterId.find(characterId)?.shipId;
  for (const ship of scene.ships) {
    if (ship.shipId === own) continue;
    if (echoes.length === 32) break;
    const d = Math.hypot(ship.x - x, ship.y - y);
    if (
      d > rangeM ||
      (past && !past(ship)) ||
      isShipLockedInTransit(ctx.db, ship.shipId)
    )
      continue;
    const { shipId } = ship,
      signal = scene.signatureOf(shipId, false, () =>
        targetSignature(ctx, shipId, false, now),
      );
    const { fraction, channel } = resolveSignal(
      signal,
      SIGNATURE_GRADES.civilian.sensitivity,
    );
    if (d <= rangeM * fraction)
      echoes.push({
        channel,
        pingedUntilMs: undefined,
        station: false,
        platform: false,
        hostile: false,
        atWar: false,
        faction: "Unknown",
        contactId: mark(
          isRunningDark(ctx.db, shipId) ? shipId + "|dark" : shipId,
        ),
        x: Math.round(ship.x / 100) * 100,
        y: Math.round(ship.y / 100) * 100,
      });
  }
  return {
    sourceId: mark("source"),
    systemId,
    arcs: [{ x, y, arcDeg: 360, boresightRad: 0, rangeM }],
    echoes,
    gravity: [],
  };
}
