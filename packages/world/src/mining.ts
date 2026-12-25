/**
 * Server-authoritative asteroid mining (#1180, #1045):
 * - Mining laser cuts deterministic veins on procedural field rocks into floating `ore_chunk` pieces.
 * - Floating pieces are collected by ship contact (flying up, no window), ship tractor beam
 *   (`collectSalvage`), salvage drone (`collectSalvageByDrone`), or personal EVA tractor beam.
 * - Full hold emits a clear throttled "Cargo full" notice (`ownShipMiningNotice`) without dropping items.
 * - A rock that has lost 40% of its ore, or that is cut in two, breaks into real pieces which share out
 *   the rest of its ore and can break again (`rock-pieces.ts`). A small one is cut to the end.
 * - Emptied and broken rocks deplete and vanish for ~3 days (`respawnSeconds`), then relocate in the field.
 * - Field finds (`loot-crate`, `wreck`, `scrap`) spawn at most once per rock respawn cycle through
 *   existing `rollLootTable`+`createRoll` and `layScrap` rules. Nothing endless for free.
 * - Strictly zero DB writes while nobody is mining or picking up pieces.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  DEFAULT_FIELD_RESPAWN_SECONDS,
  isFieldRawMaterial,
  type ProceduralFieldRock,
} from "@sidereal/content/asteroid-fields";
import {
  MINING_LIMITS,
  fieldFindLootTable,
  fieldFindScrapBill,
  miningChunkDurationMicros,
  miningLasers,
  miningPiecePosition,
  veinAppearanceForMaterial,
} from "@sidereal/sim/mining";
import { shipToWorld } from "@sidereal/sim/eva";
import { withinSpaceDiscovery } from "@sidereal/sim/spatial-cells";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { canReadGame } from "./auth";
import {
  depleteFieldRock,
  fieldRocksForShot,
  nearbyProceduralFieldRockVeins,
  nearbyRockForms,
  readRockVeins,
  resolveProceduralFieldRock,
  touchFieldRock,
  type AsteroidRockStateRow,
  type TouchedRockVein,
} from "./asteroid-fields";
import {
  breakRock,
  eatRock,
  isPieceId,
  rockForm,
  stepRockPieces,
} from "./rock-pieces";
import { packCells } from "@sidereal/sim/rock-pieces";
import { payMined } from "./progression";
import { canCharacterAccessShipCargo } from "./cargo-containers";
import { isDead, isShipDestroyed } from "./combat-damage";
import { hullBetween } from "./eva";
import { itemDefinitions } from "./item-definitions";
import {
  collectPile,
  deleteEmptySalvageContainer,
  holdHasRoom,
  layScrap,
  shipHolds,
  spawnFieldLootCrate,
  spawnMiningPiece,
} from "./salvage";
import { spaceObserver } from "./shared-world-views";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, shipMotionsIn } from "./ship-motion";
import { loadRig, pilot } from "./ship-mount-activation";
import { mountDisabled } from "./ship-shields";
import { rememberedContacts, vicinityOf } from "./ship-place";
import { rockInStation } from "./station-rocks";
import { isShipLockedInTransit } from "./transit-gate";

type Context = ReducerCtx<InferSchema<typeof world>>;
type MiningBeamRow = NonNullable<
  ReturnType<Context["db"]["shipMiningBeam"]["mountKey"]["find"]>
>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

const fail = (message: string): never => {
  throw new SenderError(message);
};

function mountKeyOf(shipId: string, mountId: string) {
  return `${shipId}|${mountId}`;
}

/** Why this mining laser cannot operate right now, if it cannot. */
function idleLaser(ctx: Context, shipId: string, mountId: string) {
  if (
    ctx.db.shipComponentDamage?.id.find(`${shipId}|mount:${mountId}`)?.state ===
    "destroyed"
  )
    return "The mining laser is destroyed";
  return mountDisabled(ctx, shipId, mountId) ||
    !loadRig(ctx, shipId)?.ready(mountId)
    ? "The mining laser has no power"
    : undefined;
}

/** Write a throttled per-ship mining status notice (e.g. "Cargo full"). */
function noteShipMining(
  ctx: Context,
  shipId: string,
  message: string,
  now: bigint,
) {
  const existing = ctx.db.shipMiningNotice?.shipId.find(shipId);
  if (
    existing &&
    existing.message === message &&
    existing.expiresMicros > now
  ) {
    return;
  }
  const row = {
    shipId,
    message,
    updatedMicros: now,
    expiresMicros: now + MINING_LIMITS.cargoFullNoticeMicros,
  };
  if (existing) ctx.db.shipMiningNotice.shipId.update(row);
  else ctx.db.shipMiningNotice?.insert(row);
}

/** Clear any stale mining notice for a ship once cargo moves cleanly. */
function clearShipMiningNotice(ctx: Context, shipId: string) {
  if (ctx.db.shipMiningNotice?.shipId.find(shipId)) {
    ctx.db.shipMiningNotice.shipId.delete(shipId);
  }
}

/**
 * Spawn a rock's deterministic find (`loot-crate`, `wreck`, or `scrap`) AT MOST ONCE
 * per respawn cycle. Atomically marks `findClaimed = true` before creating salvage rows.
 */
function spawnRockFindOnce(
  ctx: Context,
  systemId: string,
  rock: ProceduralFieldRock,
  state: AsteroidRockStateRow | null | undefined,
  toward: { x: number; y: number },
  actorId: string | undefined,
  now: bigint,
): boolean {
  if (!rock.find || state?.findClaimed) return false;
  const veins = readRockVeins(rock, state);
  const nextState = touchFieldRock(
    ctx.db,
    systemId,
    rock,
    { veins, findClaimed: true },
    now,
  );
  const spot = miningPiecePosition(rock, toward, nextState.respawnCount + 3);
  if (rock.find.kind === "loot-crate") {
    const table = fieldFindLootTable(
      rock.find.level,
      rock.find.rarity,
      `${rock.id}:${nextState.respawnCount}`,
    );
    spawnFieldLootCrate(ctx, {
      rockId: rock.id,
      respawnCount: nextState.respawnCount,
      systemId,
      x: spot.x,
      y: spot.y,
      level: rock.find.level,
      rarity: rock.find.rarity,
      table,
      actorId,
    });
    return true;
  }
  const { bill, debris } = fieldFindScrapBill(
    rock.find.kind,
    rock.find.rarity,
    rock.find.level,
    `${rock.id}:${nextState.respawnCount}`,
  );
  layScrap(
    ctx,
    {
      sourceId: rock.id,
      sourceName: rock.find.kind === "wreck" ? "Field wreck" : "Field scrap",
      systemId,
      x: spot.x,
      y: spot.y,
      theme: "industrial",
      debris,
    },
    bill,
    24,
  );
  return true;
}

/** Stop all active mining laser beams for a ship (exit seat, disconnect, death, transit). */
export function stopMiningForShip(ctx: Context, shipId: string) {
  if (!ctx.db.shipMiningBeam) return;
  for (const beam of [...ctx.db.shipMiningBeam.by_ship.filter(shipId)]) {
    ctx.db.shipMiningBeam.mountKey.delete(beam.mountKey);
  }
}

/** Engage an installed, powered mining laser on a nearby procedural asteroid rock. */
export function startMiningRock(
  ctx: Context,
  {
    shipId,
    rockId,
    veinIndex,
  }: { shipId: string; rockId: string; veinIndex?: number },
) {
  const actor = pilot(ctx, shipId);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const binding = shipPrefabBinding(ctx.db, shipId);
  const pose = shipMotionOf(ctx.db, shipId);
  if (!binding || !pose) return fail("Ship is not in space");

  const resolved = resolveProceduralFieldRock(ctx.db, pose.systemId, rockId);
  if (!resolved) return fail("Rock is no longer there");
  const { rock, state } = resolved;

  const veins = readRockVeins(rock, state);
  const chosen =
    veinIndex !== undefined && veinIndex >= 0
      ? veins.find((v) => v.index === veinIndex && v.remainingUnits > 0)
      : veins.find((v) => v.remainingUnits > 0);
  if (!chosen) return fail("No ore left on this rock");
  if (!isFieldRawMaterial(chosen.materialId))
    return fail("Material cannot be mined");
  const defs = itemDefinitions(ctx);
  const chosenDef = defs.find({ id: "", definitionId: chosen.materialId });
  if (!chosenDef) return fail("This material cannot be carried yet");

  const lasers = miningLasers(binding.doc);
  if (!lasers.length) return fail("This ship has no mining laser");

  const beams = ctx.db.shipMiningBeam;
  const busy = new Set([...beams.by_ship.filter(shipId)].map((b) => b.mountId));

  let why = "Too far away";
  for (const laser of lasers) {
    const [x, y] = shipToWorld(pose, laser.at);
    const apart = Math.hypot(rock.x - x, rock.y - y) - rock.radius;
    if (apart > laser.rangeM) continue;
    const no = idleLaser(ctx, shipId, laser.mountId);
    if (no) {
      why = no;
      continue;
    }
    if (busy.has(laser.mountId)) {
      const existing = beams.mountKey.find(mountKeyOf(shipId, laser.mountId));
      if (existing?.rockId === rockId && existing.veinIndex === chosen.index)
        return;
      why = "The mining laser is busy";
      continue;
    }
    if (hullBetween(ctx, pose.systemId, { x, y }, rock, shipId)) {
      why = "A hull is in the way";
      continue;
    }
    const unitMass = chosenDef.massKg ?? 1.0;
    const chunkUnits = Math.min(
      MINING_LIMITS.chunkUnits,
      chosen.remainingUnits,
    );
    const duration = miningChunkDurationMicros(
      laser.rateKgPerS,
      unitMass,
      chunkUnits,
    );
    beams.insert({
      mountKey: mountKeyOf(shipId, laser.mountId),
      shipId,
      mountId: laser.mountId,
      characterId: actor.id,
      systemId: pose.systemId,
      rockId: rock.id,
      fieldId: rock.fieldId,
      cellX: BigInt(rock.cellX),
      cellY: BigInt(rock.cellY),
      veinIndex: chosen.index,
      materialId: chosen.materialId,
      rockX: rock.x,
      rockY: rock.y,
      rockRadius: rock.radius,
      startMicros: now,
      nextChunkMicros: now + duration,
      chunksCut: 0,
    });
    return;
  }
  fail(why);
}

/** Stop mining on one mount (if `mountId` is set) or all mining lasers on the ship. */
export function stopMiningRock(
  ctx: Context,
  { shipId, mountId }: { shipId: string; mountId?: string },
) {
  pilot(ctx, shipId);
  if (mountId) {
    const key = mountKeyOf(shipId, mountId);
    if (ctx.db.shipMiningBeam.mountKey.find(key)) {
      ctx.db.shipMiningBeam.mountKey.delete(key);
    }
    return;
  }
  stopMiningForShip(ctx, shipId);
}

/** Reveal a find site (`loot-crate`, `wreck`, or `scrap`) on a nearby rock once per respawn cycle. */
export function revealRockFind(
  ctx: Context,
  { shipId, rockId }: { shipId: string; rockId: string },
) {
  const actor = pilot(ctx, shipId);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const pose = shipMotionOf(ctx.db, shipId);
  if (!pose) return fail("Ship is not in space");
  const resolved = resolveProceduralFieldRock(ctx.db, pose.systemId, rockId);
  if (!resolved) return fail("Rock is no longer there");
  const { rock, state } = resolved;
  if (!rock.find) return fail("Nothing hidden on this rock");
  if (state?.findClaimed) return fail("Already searched");
  const apart = Math.hypot(rock.x - pose.x, rock.y - pose.y) - rock.radius;
  if (apart > MINING_LIMITS.revealFindRangeM) return fail("Too far away");
  spawnRockFindOnce(ctx, pose.systemId, rock, state, pose, actor.id, now);
}

/** Is a ship or another rock in the place where a piece would come to rest? */
function placeTaken(ctx: Context, systemId: string, rockId: string) {
  let ships: { x: number; y: number; radius: number }[] | undefined;
  return (x: number, y: number, radius: number) => {
    ships ??= [...shipMotionsIn(ctx.db, systemId)].map((ship) => ({
      x: ship.x,
      y: ship.y,
      radius:
        shipPrefabBinding(ctx.db, ship.shipId)?.eva?.radiusM ??
        MINING_LIMITS.defaultShipRadiusM,
    }));
    return (
      ships.some(
        (ship) => Math.hypot(ship.x - x, ship.y - y) < ship.radius + radius + 2,
      ) ||
      fieldRocksForShot(ctx.db, systemId, { x, y }, { x, y }).some(
        (rock) =>
          rock.id !== rockId &&
          Math.hypot(rock.x - x, rock.y - y) < rock.radius + radius,
      )
    );
  };
}

/** The rock under a laser broke: the laser goes on with the nearest piece in its reach. */
function goOnWith(
  ctx: Context,
  beam: MiningBeamRow,
  pieces: readonly string[],
  now: bigint,
) {
  const beams = ctx.db.shipMiningBeam,
    pose = shipMotionOf(ctx.db, beam.shipId),
    binding = shipPrefabBinding(ctx.db, beam.shipId),
    laser =
      binding &&
      miningLasers(binding.doc).find((m) => m.mountId === beam.mountId);
  let best:
    | { rock: ProceduralFieldRock; vein: TouchedRockVein; apart: number }
    | undefined;
  if (pose && laser) {
    const [x, y] = shipToWorld(pose, laser.at);
    for (const id of pieces) {
      const found = resolveProceduralFieldRock(ctx.db, beam.systemId, id);
      if (!found) continue;
      const { rock, state } = found,
        apart = Math.hypot(rock.x - x, rock.y - y) - rock.radius,
        vein = readRockVeins(rock, state).find((v) => v.remainingUnits > 0);
      if (vein && apart <= laser.rangeM && !(best && best.apart <= apart))
        best = { rock, vein, apart };
    }
  }
  const def =
    best &&
    itemDefinitions(ctx).find({ id: "", definitionId: best.vein.materialId });
  if (!best || !def || !laser) {
    beams.mountKey.delete(beam.mountKey);
    return;
  }
  const { rock, vein } = best;
  beams.mountKey.update({
    ...beam,
    rockId: rock.id,
    cellX: BigInt(rock.cellX),
    cellY: BigInt(rock.cellY),
    veinIndex: vein.index,
    materialId: vein.materialId,
    rockX: rock.x,
    rockY: rock.y,
    rockRadius: rock.radius,
    nextChunkMicros:
      now +
      miningChunkDurationMicros(
        laser.rateKgPerS,
        def.massKg ?? 1,
        Math.min(MINING_LIMITS.chunkUnits, vein.remainingUnits),
      ),
    chunksCut: beam.chunksCut + 1,
  });
}

/** When each system was last looked through for pieces whose time is over. */
const looked = new Map<string, bigint>();
/** Takes the pieces away that nobody came back for. Now and then is enough. */
export function stepRemains(ctx: Context, systemId: string) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    last = looked.get(systemId);
  if (last !== undefined && now >= last && now - last < 5_000_000n) return 0;
  looked.set(systemId, now);
  return stepRockPieces(ctx.db, systemId, now, (piece) =>
    [...shipMotionsIn(ctx.db, systemId)].some((ship) =>
      withinSpaceDiscovery(ship, piece),
    ),
  );
}

/**
 * World step for active ship mining lasers.
 * Performs strictly zero DB writes when no mining beams are active.
 */
export function stepShipMiningBeams(ctx: Context): number {
  const beams = ctx.db.shipMiningBeam;
  if (!beams) return 0;
  const active = [...beams.iter()];
  if (!active.length) return 0;

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const defs = itemDefinitions(ctx);
  let processed = 0;

  for (const beam of active) {
    if (processed >= MINING_LIMITS.maxBeamsPerStep) break;
    // Re-read in case another beam on the same rock depleted it earlier this tick.
    const live = beams.mountKey.find(beam.mountKey);
    if (!live) continue;

    const drop = () => beams.mountKey.delete(live.mountKey);
    const pose = shipMotionOf(ctx.db, live.shipId);
    const binding = shipPrefabBinding(ctx.db, live.shipId);
    const seat = ctx.db.station?.shipId.find(live.shipId);
    const actor = ctx.db.character?.id.find(live.characterId);
    const laser =
      binding &&
      miningLasers(binding.doc).find((m) => m.mountId === live.mountId);

    if (
      !pose ||
      !binding ||
      !laser ||
      !seat?.operational ||
      seat.occupantId !== live.characterId ||
      !actor?.connected ||
      actor.shipId !== live.shipId ||
      isDead(ctx, live.characterId) ||
      isShipDestroyed(ctx, live.shipId) ||
      isShipLockedInTransit(ctx.db, live.shipId) ||
      pose.systemId !== live.systemId
    ) {
      drop();
      continue;
    }

    const resolved = resolveProceduralFieldRock(
      ctx.db,
      live.systemId,
      live.rockId,
    );
    if (!resolved) {
      drop();
      continue;
    }
    const { field, rock, state } = resolved;
    const [mx, my] = shipToWorld(pose, laser.at);
    const apart = Math.hypot(rock.x - mx, rock.y - my) - rock.radius;
    if (
      apart > laser.rangeM * MINING_LIMITS.beamHoldMargin ||
      idleLaser(ctx, live.shipId, live.mountId)
    ) {
      drop();
      continue;
    }

    if (live.nextChunkMicros > now) continue;
    processed++;

    const veins = readRockVeins(rock, state);
    const target =
      veins.find((v) => v.index === live.veinIndex && v.remainingUnits > 0) ??
      veins.find((v) => v.remainingUnits > 0);
    if (!target) {
      // Rock is empty: deplete and drop all beams on it.
      depleteFieldRock(
        ctx.db,
        live.systemId,
        rock,
        now,
        field.respawnSeconds ?? DEFAULT_FIELD_RESPAWN_SECONDS,
      );
      for (const other of [...beams.by_rock.filter(live.rockId)]) {
        beams.mountKey.delete(other.mountKey);
      }
      continue;
    }

    const cutUnits = Math.min(MINING_LIMITS.chunkUnits, target.remainingUnits);
    const def = defs.find({ id: "", definitionId: target.materialId });
    if (!def) {
      drop();
      continue;
    }

    const updatedVeins = veins.map((v) =>
      v.index === target.index
        ? {
            ...v,
            remainingUnits: v.remainingUnits - cutUnits,
            cutUnits: v.cutUnits + cutUnits,
          }
        : v,
    );
    const form = rockForm(
      rock,
      isPieceId(rock.id)
        ? ctx.db.asteroidRockPiece.id.find(rock.id)
        : undefined,
      state?.cellsLeft,
    );
    eatRock(form, rock, { x: mx, y: my }, veins, cutUnits);
    const updatedState = touchFieldRock(
      ctx.db,
      live.systemId,
      rock,
      { veins: updatedVeins, cellsLeft: packCells(form.left) },
      now,
    );

    const pos = miningPiecePosition(rock, pose, live.chunksCut);
    spawnMiningPiece(ctx, {
      rockId: rock.id,
      materialId: target.materialId,
      materialName: def.name,
      units: cutUnits,
      systemId: live.systemId,
      x: pos.x,
      y: pos.y,
      theme: veinAppearanceForMaterial(target.materialId),
      ttlMicros: MINING_LIMITS.pieceTtlMicros,
    });

    if (target.remainingUnits === cutUnits)
      payMined(
        ctx,
        live.characterId,
        def.name,
        (target.cutUnits + cutUnits) * (def.massKg ?? 1),
      );

    // Reveal an unclaimed rock find once when mining breaks into the rock.
    if (rock.find && !updatedState.findClaimed) {
      spawnRockFindOnce(
        ctx,
        live.systemId,
        rock,
        updatedState,
        pose,
        live.characterId,
        now,
      );
    }

    const pieces = breakRock(ctx.db, live.systemId, rock, form, updatedVeins, {
      nowMicros: now,
      respawnSeconds: field.respawnSeconds ?? DEFAULT_FIELD_RESPAWN_SECONDS,
      round: updatedState.respawnCount,
      blocked: placeTaken(ctx, live.systemId, rock.id),
    });
    if (pieces) {
      depleteFieldRock(
        ctx.db,
        live.systemId,
        rock,
        now,
        field.respawnSeconds ?? DEFAULT_FIELD_RESPAWN_SECONDS,
      );
      // The veins that go on in the pieces: paid for what has been cut of them so far.
      for (const vein of updatedVeins) {
        const of = defs.find({ id: "", definitionId: vein.materialId });
        if (vein.cutUnits && vein.remainingUnits && of)
          payMined(
            ctx,
            live.characterId,
            of.name,
            vein.cutUnits * (of.massKg ?? 1),
          );
      }
      for (const other of [...beams.by_rock.filter(live.rockId)])
        goOnWith(ctx, other, pieces, now);
      continue;
    }

    const nextVein = updatedVeins.find((v) => v.remainingUnits > 0);
    if (!nextVein) {
      depleteFieldRock(
        ctx.db,
        live.systemId,
        rock,
        now,
        field.respawnSeconds ?? DEFAULT_FIELD_RESPAWN_SECONDS,
      );
      for (const other of [...beams.by_rock.filter(live.rockId)]) {
        beams.mountKey.delete(other.mountKey);
      }
      continue;
    }

    const nextDef = defs.find({ id: "", definitionId: nextVein.materialId });
    const nextUnitMass = nextDef?.massKg ?? 1.0;
    const nextChunk = Math.min(
      MINING_LIMITS.chunkUnits,
      nextVein.remainingUnits,
    );
    const nextDuration = miningChunkDurationMicros(
      laser.rateKgPerS,
      nextUnitMass,
      nextChunk,
    );
    beams.mountKey.update({
      ...live,
      veinIndex: nextVein.index,
      materialId: nextVein.materialId,
      nextChunkMicros: now + nextDuration,
      chunksCut: live.chunksCut + 1,
    });
  }
  return processed;
}

/** Farther from its middle than this no ship reaches. Its true size stands in the long ship document. */
const LARGEST_SHIP_M = 1000;
/**
 * World step for flying up to floating `ore_chunk` pieces (contact collection, no window).
 * Shares `collectPile` with tractor beams and salvage drones; writes a clear throttled
 * "Cargo full" notice when the ship's hold cannot fit the piece. Zero writes when idle.
 */
export function stepMiningContactCollect(ctx: Context): number {
  const now = ctx.timestamp.microsSinceUnixEpoch;

  // Expire stale mining notices only when due.
  if (ctx.db.shipMiningNotice) {
    for (const notice of [...ctx.db.shipMiningNotice.iter()]) {
      if (notice.expiresMicros <= now) {
        ctx.db.shipMiningNotice.shipId.delete(notice.shipId);
      }
    }
  }

  if (!ctx.db.salvageContainer) return 0;
  let picked = 0;
  const shipsBySystem = new Map<
    string,
    { shipId: string; x: number; y: number; actorId: string }[]
  >();
  // Who sits at the helm where. Most ships have nobody there, so nothing more is asked about them (#616).
  let helms: Map<string, string> | undefined;
  const radii = new Map<string, number>();
  const radiusOf = (shipId: string) => {
    let radius = radii.get(shipId);
    if (radius === undefined)
      radii.set(
        shipId,
        (radius =
          shipPrefabBinding(ctx.db, shipId)?.eva?.radiusM ??
          MINING_LIMITS.defaultShipRadiusM),
      );
    return radius;
  };
  /** May this ship take cargo in? Asked only for a piece within its reach. */
  const taking = new Map<string, boolean>();
  const takes = (shipId: string, actorId: string) => {
    let yes = taking.get(shipId);
    if (yes === undefined) {
      const actor = ctx.db.character.id.find(actorId);
      yes =
        !!actor &&
        !isShipDestroyed(ctx, shipId) &&
        !isShipLockedInTransit(ctx.db, shipId) &&
        canCharacterAccessShipCargo(ctx, shipId, actor, now);
      taking.set(shipId, yes);
    }
    return yes;
  };

  for (const pile of [...ctx.db.salvageContainer.iter()]) {
    if (picked >= MINING_LIMITS.maxContactPickupsPerStep) break;
    if (pile.kind !== "ore_chunk" || pile.shipId || pile.expiresMicros <= now) {
      continue;
    }
    // Leave pieces already claimed by a tractor beam, drone, or EVA tether alone.
    if (
      ctx.db.shipSalvageBeam?.salvageId.find(pile.id) ||
      ctx.db.shipSalvageDrone?.salvageId.find(pile.id) ||
      ctx.db.tractorBeamLink?.by_target
        .filter(["salvage_container", pile.id])
        [Symbol.iterator]()
        .next().value?.active
    ) {
      continue;
    }

    let ships = shipsBySystem.get(pile.systemId);
    if (!ships) {
      ships = [];
      helms ??= new Map(
        [...(ctx.db.station?.iter() ?? [])].flatMap((seat) =>
          seat.operational && seat.occupantId
            ? [[seat.shipId, seat.occupantId]]
            : [],
        ),
      );
      for (const motion of shipMotionsIn(ctx.db, pile.systemId)) {
        const occupant = helms.get(motion.shipId),
          actor = occupant && ctx.db.character?.id.find(occupant);
        if (!actor || !actor.connected || actor.shipId !== motion.shipId)
          continue;
        ships.push({
          shipId: motion.shipId,
          x: motion.x,
          y: motion.y,
          actorId: actor.id,
        });
      }
      shipsBySystem.set(pile.systemId, ships);
    }
    if (!ships.length) continue;

    let nearest: { shipId: string; actorId: string; dist: number } | undefined;
    for (const s of ships) {
      const dist = Math.hypot(pile.x - s.x, pile.y - s.y);
      if (dist > LARGEST_SHIP_M) continue;
      const reach = radiusOf(s.shipId) + MINING_LIMITS.piecePickupMarginM;
      if (
        dist <= reach &&
        (!nearest || dist < nearest.dist) &&
        takes(s.shipId, s.actorId)
      ) {
        nearest = { shipId: s.shipId, actorId: s.actorId, dist };
      }
    }
    if (!nearest) continue;

    if (!shipHolds(ctx, nearest.shipId).length) {
      noteShipMining(ctx, nearest.shipId, "No crate on the cargo grid", now);
      continue;
    }
    if (!holdHasRoom(ctx, pile, nearest.shipId)) {
      noteShipMining(ctx, nearest.shipId, "Cargo full", now);
      continue;
    }
    const res = collectPile(
      ctx,
      pile.id,
      nearest.shipId,
      {
        causationId: `mining-contact:${pile.id}`,
        actorId: nearest.actorId,
      },
      24,
    );
    if (res.moved > 0) {
      picked++;
      clearShipMiningNotice(ctx, nearest.shipId);
      const emptied = deleteEmptySalvageContainer(ctx, pile.id);
      if (!emptied && res.done) {
        // Partially fit, rest stayed floating because hold filled up.
        noteShipMining(ctx, nearest.shipId, "Cargo full", now);
      }
    } else {
      noteShipMining(ctx, nearest.shipId, "Cargo full", now);
    }
  }
  return picked;
}

/** Spatially filtered public view of active mining beams within 400 m. */
export function visibleMiningBeams(ctx: ReadContext) {
  if (!canReadGame(ctx)) return [];
  const observer = spaceObserver(ctx);
  if (!observer || !ctx.db.shipMiningBeam) return [];
  const systemId = observer.admitted.systemId;
  const beams = [...ctx.db.shipMiningBeam.by_system.filter(systemId)];
  if (!beams.length) return [];
  const center = vicinityOf(ctx.db, observer.center),
    ships = rememberedContacts(
      ctx.db,
      observer.center.shipId,
      systemId,
    )?.ships();
  const shipInRange = (shipId: string) => {
    if (shipId === observer.center.shipId) return true;
    if (ships) return ships.includes(shipId);
    const pose = shipMotionOf(ctx.db, shipId);
    return !!pose && withinSpaceDiscovery(center, pose);
  };
  const out = [];
  for (const beam of beams) {
    if (
      withinSpaceDiscovery(center, { x: beam.rockX, y: beam.rockY }) ||
      shipInRange(beam.shipId)
    ) {
      out.push({
        mountKey: beam.mountKey,
        shipId: beam.shipId,
        mountId: beam.mountId,
        rockId: beam.rockId,
        materialId: beam.materialId,
        rockX: beam.rockX,
        rockY: beam.rockY,
        startMicros: beam.startMicros,
        nextChunkMicros: beam.nextChunkMicros,
      });
    }
  }
  return out;
}

/** Spatially filtered public view of visible veins & find markers on nearby procedural rocks. */
export function nearbyFieldRockVeins(ctx: ReadContext) {
  if (!canReadGame(ctx)) return [];
  const observer = spaceObserver(ctx);
  if (!observer) return [];
  const systemId = observer.admitted.systemId;
  return nearbyProceduralFieldRockVeins(
    ctx.db,
    systemId,
    vicinityOf(ctx.db, observer.center),
    rockInStation(ctx.db, ctx.sender, systemId),
  );
}

/** What the lasers have left of the rocks nearby, for the picture. No row for a whole rock. */
export function nearbyRockShapes(ctx: ReadContext) {
  if (!canReadGame(ctx)) return [];
  const observer = spaceObserver(ctx);
  if (!observer) return [];
  return nearbyRockForms(
    ctx.db,
    observer.admitted.systemId,
    vicinityOf(ctx.db, observer.center),
  );
}

/** Owner-filtered view of the player's ship mining status notice ("Cargo full"). */
export function ownShipMiningNotice(ctx: ReadContext) {
  if (!canReadGame(ctx)) return [];
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.shipId || !ctx.db.shipMiningNotice) return [];
  const row = ctx.db.shipMiningNotice.shipId.find(actor.shipId);
  if (!row) return [];
  return [
    {
      shipId: row.shipId,
      message: row.message,
      expiresMicros: row.expiresMicros,
    },
  ];
}
