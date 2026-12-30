import { atShipConsole, mayAboard } from "./ship-crew-access";
import { publicRockId } from "./public-rock";
import { selectedCut, cutLots } from "@sidereal/content/material-grades";
import { MINING } from "@sidereal/content/asteroid-fields";
import { SALVAGE, scrapByQuality } from "@sidereal/content/economy-private";
/**
 * Server-authoritative asteroid mining (#1180, #1045):
 * - Mining laser cuts deterministic veins on procedural field rocks into floating `ore_chunk` pieces.
 * - Floating pieces are collected by ship contact (flying up, no window), ship tractor beam
 *   (`collectSalvage`), salvage drone (`collectSalvageByDrone`), or personal EVA tractor beam.
 * - Full hold emits a clear throttled cargo notice (`ownShipMiningNotice`) without dropping items.
 * - A rock that has lost 40% of its ore, or that is cut in two, breaks into real pieces which share out
 *   the rest of its ore and can break again (`rock-pieces.ts`). A small one is cut to the end.
 * - A massive rock is carved instead (`rock-carving.ts`): the laser takes one cell after another out of a
 *   way as wide as the ship, and what it cuts off drifts away as a rock of its own.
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
  type MiningLaserMount,
} from "@sidereal/sim/mining";
import { contactOutline } from "@sidereal/sim/collision";
import { shipToWorld } from "@sidereal/sim/eva";
import { withinSpaceDiscovery } from "@sidereal/sim/spatial-cells";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { canReadGame } from "./auth";
import {
  depleteFieldRock,
  nearbyProceduralFieldRockVeins,
  nearbyRockForms,
  readRockVeins,
  rockInCircle,
  resolveProceduralFieldRock,
  touchFieldRock,
  type AsteroidRockStateRow,
  type ResolvedProceduralRock,
  type TouchedRockVein,
} from "./asteroid-fields";
import {
  breakRock,
  eatRock,
  isCarved,
  isPieceId,
  loosenParts,
  rockForm,
  stepRockPieces,
  type RockForm,
} from "./rock-pieces";
import { oreIn } from "./rock-secrets";
import { cellAt, packCells } from "@sidereal/sim/rock-pieces";
import {
  CARVING,
  cellSeconds,
  mayPart,
  nextCell,
  oreInCell,
} from "@sidereal/sim/rock-carving";
import { onPlane, reachToRock } from "@sidereal/sim/rock-bands";
import { rockHash } from "@sidereal/sim/rock-shape";
import { payMined } from "./progression";
import { questDeed } from "./rules/quests";
import { isSalvageReceiptMessage } from "@sidereal/sim/salvage-receipt";
import {
  canAccessShipCargo,
  canCharacterAccessShipCargo,
} from "./cargo-containers";
import { isDead, isShipDestroyed } from "./combat-damage";
import { hullBetween } from "./eva";
import { itemDefinitions } from "./item-definitions";
import {
  collectPile,
  deleteEmptySalvageContainer,
  holdRefusal,
  layScrap,
  spawnFieldLootCrate,
  spawnMiningPiece,
} from "./salvage";
import { spaceObserver, visibleShipIds } from "./shared-world-views";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, shipMotionsIn, type ShipMotionRow } from "./ship-motion";
import {
  mountWithoutPower,
  pilot,
  scannerRangeM,
} from "./ship-mount-activation";
import { vicinityOf } from "./ship-place";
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
  return mountWithoutPower(ctx, shipId, mountId, "mining laser");
}

/** Write a throttled per-ship mining status notice (e.g. cargo). */
export function noteShipMining(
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

/**
 * Spawn a rock's deterministic find (`loot-crate`, `wreck`, or `scrap`) AT MOST ONCE
 * per respawn cycle. Atomically marks `findClaimed = true` before creating salvage rows.
 */
export function spawnRockFindOnce(
  ctx: Context,
  systemId: string,
  rock: ProceduralFieldRock,
  state: AsteroidRockStateRow | null | undefined,
  toward: { x: number; y: number },
  actorId: string | undefined,
  now: bigint,
  /** Where it comes to light; otherwise beside the rock, toward the ship. */
  place?: { x: number; y: number },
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
  const spot =
    place ?? miningPiecePosition(rock, toward, nextState.respawnCount + 3);
  if (rock.find.kind === "loot-crate") {
    const table = fieldFindLootTable(
      rock.find.level,
      rock.find.rarity,
      `${rock.id}:${nextState.respawnCount}`,
      undefined,
      SALVAGE,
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
    SALVAGE,
    scrapByQuality,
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

const formOf = (
  ctx: Context,
  rock: ProceduralFieldRock,
  state: AsteroidRockStateRow | null | undefined,
) =>
  rockForm(
    rock,
    isPieceId(rock.id) ? ctx.db.asteroidRockPiece.id.find(rock.id) : undefined,
    state?.cellsLeft,
  );

/**
 * What a laser does next on a rock, as the part of its row that says so. A rock is cut vein by vein, a
 * massive one cell by cell on the way to `aim`. Undefined when nothing on it is in reach.
 */
function aimLaser(
  ctx: Context,
  mountKey: string,
  { rock, state }: Pick<ResolvedProceduralRock, "rock" | "state">,
  form: RockForm,
  laser: MiningLaserMount,
  pose: ShipMotionRow,
  /** Undefined: the middle of the rock. */
  aim: { x: number; y: number } | undefined,
  now: bigint,
  veinIndex?: number,
) {
  const defs = itemDefinitions(ctx),
    massOf = (definitionId: string) =>
      defs.find({ id: "", definitionId })?.massKg ?? 1,
    veins = readRockVeins(rock, state),
    [x, y] = shipToWorld(pose, laser.at),
    of = {
      rockId: rock.id,
      fieldId: rock.fieldId,
      cellX: BigInt(rock.cellX),
      cellY: BigInt(rock.cellY),
    };
  const { frame, grid, left, inFrame } = form;
  if (!isCarved(rock, frame.radius)) {
    if (reachToRock({ x, y }, rock) > laser.rangeM) return;
    const vein =
      veins.find((v) => v.index === veinIndex && v.remainingUnits > 0) ??
      veins.find((v) => v.remainingUnits > 0);
    return (
      vein && {
        ...of,
        ...{ veinIndex: vein.index, materialId: vein.materialId },
        ...{ rockX: rock.x, rockY: rock.y, rockRadius: rock.radius },
        ...{ cell: -1, aimX: 0, aimY: 0 },
        nextChunkMicros:
          now +
          miningChunkDurationMicros(
            laser.rateKgPerS,
            massOf(vein.materialId),
            Math.min(MINING.chunkUnits, vein.remainingUnits),
            MINING,
          ),
      }
    );
  }
  let to = aim ?? { x: frame.x, y: frame.y };
  // From the middle of the ship and as wide as it is across its nose: it flies in after its laser.
  const hull = shipPrefabBinding(ctx.db, pose.shipId)?.eva,
    outline = hull && contactOutline(hull),
    wide =
      CARVING.roomM +
      (outline
        ? Math.abs(outline.x) + outline.halfX
        : (hull?.radiusM ?? MINING_LIMITS.defaultShipRadiusM));
  // At the end of its way it goes on where the ship points.
  if (Math.hypot(to.x - pose.x, to.y - pose.y) < 2 * wide)
    to = {
      x: pose.x - Math.sin(pose.heading) * laser.rangeM,
      y: pose.y + Math.cos(pose.heading) * laser.rangeM,
    };
  const taken = new Set<number>();
  for (const other of ctx.db.shipMiningBeam.by_rock.filter(rock.id))
    if (other.mountKey !== mountKey) taken.add(other.cell);
  const cell = nextCell(
    left,
    grid.n,
    inFrame(pose),
    inFrame(to),
    Math.min(CARVING.widestWayM, wide) / frame.radius,
    laser.rangeM / frame.radius,
    taken,
  );
  if (cell < 0) return;
  const inside = oreIn(ctx.db, { rock, state }, frame.radius),
    vein = veins[inside.vein[cell]!],
    at = cellAt(cell, grid.n),
    units = vein ? oreInCell(inside, left, cell, vein.remainingUnits) : 0;
  return {
    ...of,
    ...{ veinIndex: vein?.index ?? 0, materialId: vein?.materialId ?? "" },
    rockX: frame.x + at.x * frame.radius,
    rockY: frame.y + at.y * frame.radius,
    rockRadius: frame.radius / grid.n,
    ...{ cell, aimX: to.x, aimY: to.y },
    nextChunkMicros:
      now +
      BigInt(
        Math.round(
          1e6 *
            cellSeconds(
              laser.rateKgPerS,
              inside.depth[cell]!,
              vein ? units * massOf(vein.materialId) : 0,
              MINING,
            ),
        ),
      ),
  };
}

/** Pays for what a laser has carved, and the ore that lies about is there for anybody. */
function payOwed(ctx: Context, { characterId, owedKg, materialId }: OwedPay) {
  if (owedKg <= 0) return;
  const def = itemDefinitions(ctx).find({ id: "", definitionId: materialId });
  payMined(ctx, characterId, def?.name ?? "Asteroid", owedKg);
  const pieces = Math.round(owedKg / (def?.massKg ?? 1));
  if (pieces) questDeed(ctx, characterId, "mine", pieces, materialId);
}
type OwedPay = Pick<MiningBeamRow, "characterId" | "owedKg" | "materialId">;
/** A beam ends, for whatever reason. */
export function endBeam(ctx: Context, beam: MiningBeamRow) {
  ctx.db.shipMiningBeam.mountKey.delete(beam.mountKey);
  payOwed(ctx, beam);
}

/** Stop all active mining laser beams for a ship (exit seat, disconnect, death, transit). */
export function stopMiningForShip(ctx: Context, shipId: string) {
  if (!ctx.db.shipMiningBeam) return;
  for (const beam of [...ctx.db.shipMiningBeam.by_ship.filter(shipId)]) {
    endBeam(ctx, beam);
  }
}

/** Engage a mining laser on a massive rock, on the way to a point in the world. Lasers that are on it
 * already turn there. */
export const carveRock = (
  ctx: Context,
  {
    shipId,
    rockId,
    x,
    y,
  }: { shipId: string; rockId: string; x: number; y: number },
) => {
  if (![x, y].every((at) => Number.isFinite(at) && Math.abs(at) < 1e9))
    return fail("Aim at the rock");
  startMiningRock(ctx, { shipId, rockId, aim: { x, y } });
};

/** Engage an installed, powered mining laser on a nearby procedural asteroid rock. */
export function startMiningRock(
  ctx: Context,
  {
    shipId,
    rockId,
    veinIndex,
    aim,
  }: {
    shipId: string;
    rockId: string;
    veinIndex?: number;
    aim?: { x: number; y: number };
  },
) {
  const actor = pilot(ctx, shipId, "mine");
  const binding = shipPrefabBinding(ctx.db, shipId);
  const pose = shipMotionOf(ctx.db, shipId);
  if (!binding || !pose) return fail("Ship is not in space");

  const resolved = resolveProceduralFieldRock(ctx.db, pose.systemId, rockId);
  if (!resolved) return fail("Rock is no longer there");
  const { rock, state } = resolved;

  const form = formOf(ctx, rock, state),
    carved = isCarved(rock, form.frame.radius);
  let chosen: TouchedRockVein | undefined;
  if (!carved) {
    const veins = readRockVeins(rock, state);
    chosen =
      veinIndex !== undefined && veinIndex >= 0
        ? veins.find((v) => v.index === veinIndex && v.remainingUnits > 0)
        : veins.find((v) => v.remainingUnits > 0);
    if (!chosen) return fail("No ore left on this rock");
    if (!isFieldRawMaterial(chosen.materialId))
      return fail("Material cannot be mined");
    if (!itemDefinitions(ctx).find({ id: "", definitionId: chosen.materialId }))
      return fail("This material cannot be carried yet");
  }

  const lasers = miningLasers(binding.doc);
  if (!lasers.length) return fail("This ship has no mining laser");

  const beams = ctx.db.shipMiningBeam,
    now = ctx.timestamp.microsSinceUnixEpoch;

  let why = "Too far away",
    turned = false;
  for (const laser of lasers) {
    const mountKey = mountKeyOf(shipId, laser.mountId),
      existing = beams.mountKey.find(mountKey);
    if (existing) {
      const no = idleLaser(ctx, shipId, laser.mountId);
      if (no) {
        why = no;
        endBeam(ctx, existing);
        continue;
      }
      why = "The mining laser is busy";
      if (existing.rockId !== rock.id) continue;
      if (!carved) {
        if (existing.veinIndex === chosen!.index) turned = true;
        continue;
      }
      const next = aimLaser(
        ctx,
        mountKey,
        resolved,
        form,
        laser,
        pose,
        aim,
        now,
      );
      if (!next) continue;
      turned = true;
      // On the same cell it goes on, so that no click makes it slower or quicker.
      if (next.cell !== existing.cell)
        beams.mountKey.update({ ...existing, ...next });
      else if (next.aimX !== existing.aimX || next.aimY !== existing.aimY)
        beams.mountKey.update({
          ...existing,
          ...{ aimX: next.aimX, aimY: next.aimY },
        });
      continue;
    }
    const next = aimLaser(
      ctx,
      mountKey,
      resolved,
      form,
      laser,
      pose,
      aim,
      now,
      chosen?.index,
    );
    if (!next) continue;
    const no = idleLaser(ctx, shipId, laser.mountId);
    if (no) {
      why = no;
      continue;
    }
    const [x, y] = shipToWorld(pose, laser.at);
    if (
      hullBetween(
        ctx,
        pose.systemId,
        { x, y },
        { x: next.rockX, y: next.rockY },
        shipId,
      )
    ) {
      why = "A hull is in the way";
      continue;
    }
    beams.insert({
      mountKey,
      shipId,
      mountId: laser.mountId,
      characterId: actor.id,
      systemId: pose.systemId,
      startMicros: now,
      chunksCut: 0,
      owedKg: 0,
      ...next,
    });
    // One command: every laser that can works on the rock.
    turned = true;
  }
  if (!turned) fail(why);
}

/** Stop mining on one mount (if `mountId` is set) or all mining lasers on the ship. */
export function stopMiningRock(
  ctx: Context,
  { shipId, mountId }: { shipId: string; mountId?: string },
) {
  pilot(ctx, shipId, "mine");
  if (mountId) {
    const beam = ctx.db.shipMiningBeam.mountKey.find(
      mountKeyOf(shipId, mountId),
    );
    if (beam) endBeam(ctx, beam);
    return;
  }
  stopMiningForShip(ctx, shipId);
}

/** Reveal a find site (`loot-crate`, `wreck`, or `scrap`) on a nearby rock once per respawn cycle. */
export function revealRockFind(
  ctx: Context,
  { shipId, rockId }: { shipId: string; rockId: string },
) {
  const actor = pilot(ctx, shipId, "mine");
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

const shipCircles = (ctx: Context, systemId: string) =>
  [...shipMotionsIn(ctx.db, systemId)].map((ship) => ({
    x: ship.x,
    y: ship.y,
    radius:
      shipPrefabBinding(ctx.db, ship.shipId)?.eva?.radiusM ??
      MINING_LIMITS.defaultShipRadiusM,
  }));
export const shipIn = (
  ctx: Context,
  systemId: string,
  { x, y, radius }: { x: number; y: number; radius: number },
) =>
  shipCircles(ctx, systemId).some(
    (ship) => Math.hypot(ship.x - x, ship.y - y) < ship.radius + radius + 2,
  );
/** Is a ship or another rock in the place where a piece would come to rest? */
export function placeTaken(
  ctx: Context,
  systemId: string,
  rock: Pick<ProceduralFieldRock, "id" | "height" | "radius">,
) {
  // Over or under the ships there is nothing to run into.
  if (!onPlane(rock)) return () => false;
  let ships: ReturnType<typeof shipCircles> | undefined;
  return (x: number, y: number, radius: number) => {
    ships ??= shipCircles(ctx, systemId);
    return (
      ships.some(
        (ship) => Math.hypot(ship.x - x, ship.y - y) < ship.radius + radius + 2,
      ) || rockInCircle(ctx.db, systemId, { x, y }, radius, rock.id)
    );
  };
}

/** What else is left of the rock that a piece came from. */
export function otherPieces(
  ctx: Context,
  systemId: string,
  { id, fieldId }: { id: string; fieldId: string },
) {
  if (!isPieceId(id)) return [];
  const from = id.slice(0, id.indexOf("~") + 1),
    out: string[] = [];
  for (const row of ctx.db.asteroidRockPiece.by_field.filter([
    systemId,
    fieldId,
  ]))
    if (row.id !== id && row.id.startsWith(from) && row.veinsJson !== "[]")
      out.push(row.id);
  return out;
}
/** The rock under a laser broke: the laser goes on with the nearest piece in its reach. */
export function goOnWith(
  ctx: Context,
  beam: MiningBeamRow,
  pieces: readonly string[],
  now: bigint,
) {
  if (idleLaser(ctx, beam.shipId, beam.mountId)) {
    endBeam(ctx, beam);
    return;
  }
  const pose = shipMotionOf(ctx.db, beam.shipId),
    binding = shipPrefabBinding(ctx.db, beam.shipId),
    laser =
      binding &&
      miningLasers(binding.doc).find((m) => m.mountId === beam.mountId);
  if (pose && laser) {
    const [x, y] = shipToWorld(pose, laser.at),
      near = pieces
        .flatMap((id) => {
          const found = resolveProceduralFieldRock(ctx.db, beam.systemId, id);
          return found
            ? {
                found,
                apart: reachToRock({ x, y }, found.rock),
              }
            : [];
        })
        .sort((a, b) => a.apart - b.apart);
    for (const { found } of near) {
      const next = aimLaser(
        ctx,
        beam.mountKey,
        found,
        formOf(ctx, found.rock, found.state),
        laser,
        pose,
        undefined,
        now,
      );
      if (!next) continue;
      ctx.db.shipMiningBeam.mountKey.update({
        ...beam,
        ...next,
        chunksCut: beam.chunksCut + 1,
      });
      return;
    }
  }
  endBeam(ctx, beam);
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

/** A laser has done with a cell of a massive rock: its ore floats free, whatever hung by it alone comes
 * loose, and the laser takes the next cell of its way. */
function carve(
  ctx: Context,
  beam: MiningBeamRow,
  laser: MiningLaserMount,
  pose: ShipMotionRow,
  resolved: ResolvedProceduralRock,
  now: bigint,
) {
  const { field, rock, state } = resolved,
    { systemId, characterId, cell } = beam,
    form = formOf(ctx, rock, state),
    { grid, left } = form,
    aim = { x: beam.aimX, y: beam.aimY },
    respawnSeconds = field?.respawnSeconds ?? DEFAULT_FIELD_RESPAWN_SECONDS;
  let owedKg = beam.owedKg,
    pieces: string[] = [],
    after: typeof state = state;
  // Another laser may have taken the cell, or it went away with a part.
  if (left[cell]) {
    const inside = oreIn(ctx.db, resolved, form.frame.radius),
      of = inside.vein[cell]!;
    let veins = readRockVeins(rock, state);
    const units =
      of >= 0 ? oreInCell(inside, left, cell, veins[of]!.remainingUnits) : 0;
    left[cell] = 0;
    const selected = units ? selectedCut(veins[of]!, units) : 0;
    const loose = [
      { x: beam.rockX, y: beam.rockY, index: of, units, selected },
    ];
    if (units)
      veins = veins.map((vein, v) =>
        v === of
          ? {
              ...vein,
              selected: (vein.selected ?? 0) - selected,
              remainingUnits: vein.remainingUnits - units,
              cutUnits: vein.cutUnits + units,
            }
          : vein,
      );
    if (
      mayPart(left, grid.n, cell) ||
      left.reduce((sum, one) => sum + one, 0) < CARVING.smallCells
    ) {
      const parted = loosenParts(ctx.db, systemId, rock, form, inside, veins, {
        nowMicros: now,
        respawnSeconds,
        respawnCount: state?.respawnCount ?? 0,
        blocked: placeTaken(ctx, systemId, rock),
      });
      veins = parted.veins;
      pieces = parted.pieces;
      loose.push(...parted.crumbs);
    }
    after = touchFieldRock(
      ctx.db,
      systemId,
      rock,
      { veins, cellsLeft: packCells(left) },
      now,
    );
    for (const { x, y, index, units, selected } of loose) {
      const materialId = veins[index]?.materialId,
        def =
          materialId &&
          itemDefinitions(ctx).find({ id: "", definitionId: materialId });
      if (!units || !def) continue;
      for (const lot of cutLots(units, selected))
        spawnMiningPiece(ctx, {
          ...{ rockId: rock.id, materialId, materialName: def.name, ...lot },
          // Not in the middle of its cell, or the ore would lie there like tiles.
          systemId,
          x: x + 1.8 * (rockHash(rock.seed, cell, index) - 0.5),
          y: y + 1.8 * (rockHash(rock.seed, index, cell) - 0.5),
          theme: veinAppearanceForMaterial(materialId),
          ttlMicros: MINING_LIMITS.pieceTtlMicros,
          gather: { m: CARVING.gatherM, units: CARVING.gatherUnits },
        });
      owedKg += units * (def.massKg ?? 1);
    }
    if (rock.find && !after.findClaimed && inside.depth[cell]! >= 0.6)
      spawnRockFindOnce(ctx, systemId, rock, after, pose, characterId, now, {
        x: beam.rockX,
        y: beam.rockY,
      });
    if (owedKg >= CARVING.payKg) {
      payOwed(ctx, { ...beam, owedKg });
      owedKg = 0;
    }
  }
  const mine = { ...beam, owedKg };
  if (!left.includes(1)) {
    depleteFieldRock(ctx.db, systemId, rock, now, respawnSeconds);
    for (const other of [...ctx.db.shipMiningBeam.by_rock.filter(rock.id)])
      goOnWith(
        ctx,
        other.mountKey === beam.mountKey ? mine : other,
        pieces,
        now,
      );
    return;
  }
  const next = aimLaser(
    ctx,
    beam.mountKey,
    { rock, state: after },
    form,
    laser,
    pose,
    aim,
    now,
  );
  if (next)
    ctx.db.shipMiningBeam.mountKey.update({
      ...mine,
      ...next,
      chunksCut: beam.chunksCut + 1,
    });
  else endBeam(ctx, mine);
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

    const drop = () => endBeam(ctx, live);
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
      !actor?.connected ||
      actor.shipId !== live.shipId ||
      !(seat.occupantId === actor.id ? mayAboard : atShipConsole)(
        { db: ctx.db, sender: actor.owner },
        actor.id,
        live.shipId,
        "mine",
        now,
      ) ||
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
    const apart = reachToRock(
      { x: mx, y: my },
      {
        ...{ x: live.rockX, y: live.rockY },
        ...{ height: rock.height, radius: live.rockRadius },
      },
    );
    if (
      apart > laser.rangeM * MINING_LIMITS.beamHoldMargin ||
      idleLaser(ctx, live.shipId, live.mountId)
    ) {
      drop();
      continue;
    }

    if (live.nextChunkMicros > now) continue;
    processed++;
    if (live.cell >= 0) {
      carve(ctx, live, laser, pose, resolved, now);
      continue;
    }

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
        field?.respawnSeconds ?? DEFAULT_FIELD_RESPAWN_SECONDS,
      );
      for (const other of [...beams.by_rock.filter(live.rockId)]) {
        endBeam(ctx, other);
      }
      continue;
    }

    const cutUnits = Math.min(MINING.chunkUnits, target.remainingUnits);
    const def = defs.find({ id: "", definitionId: target.materialId });
    if (!def) {
      drop();
      continue;
    }

    const selected = selectedCut(target, cutUnits);
    const updatedVeins = veins.map((v) =>
      v.index === target.index
        ? {
            ...v,
            selected: (v.selected ?? 0) - selected,
            remainingUnits: v.remainingUnits - cutUnits,
            cutUnits: v.cutUnits + cutUnits,
          }
        : v,
    );
    const form = formOf(ctx, rock, state);
    eatRock(form, rock, { x: mx, y: my }, veins, cutUnits);
    const updatedState = touchFieldRock(
      ctx.db,
      live.systemId,
      rock,
      { veins: updatedVeins, cellsLeft: packCells(form.left) },
      now,
    );

    const pos = miningPiecePosition(rock, pose, live.chunksCut);
    for (const lot of cutLots(cutUnits, selected))
      spawnMiningPiece(ctx, {
        rockId: rock.id,
        materialId: target.materialId,
        materialName: def.name,
        ...lot,
        systemId: live.systemId,
        x: pos.x,
        y: pos.y,
        theme: veinAppearanceForMaterial(target.materialId),
        ttlMicros: MINING_LIMITS.pieceTtlMicros,
      });

    // Paid when a vein ends. In the pieces of a broken rock it adds up, so that no small one is lost to
    // rounding.
    const mine = {
      ...live,
      owedKg: live.owedKg + cutUnits * (def.massKg ?? 1),
    };
    if (
      mine.owedKg >= CARVING.payKg ||
      (target.remainingUnits === cutUnits && !isPieceId(rock.id))
    ) {
      payOwed(ctx, mine);
      mine.owedKg = 0;
    }
    const beamOf = (other: MiningBeamRow) =>
      other.mountKey === live.mountKey ? mine : other;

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
      respawnSeconds: field?.respawnSeconds ?? DEFAULT_FIELD_RESPAWN_SECONDS,
      round: updatedState.respawnCount,
      blocked: placeTaken(ctx, live.systemId, rock),
    });
    if (pieces) {
      depleteFieldRock(
        ctx.db,
        live.systemId,
        rock,
        now,
        field?.respawnSeconds ?? DEFAULT_FIELD_RESPAWN_SECONDS,
      );
      for (const other of [...beams.by_rock.filter(live.rockId)])
        goOnWith(ctx, beamOf(other), pieces, now);
      continue;
    }

    const nextVein = updatedVeins.find((v) => v.remainingUnits > 0);
    if (!nextVein) {
      depleteFieldRock(
        ctx.db,
        live.systemId,
        rock,
        now,
        field?.respawnSeconds ?? DEFAULT_FIELD_RESPAWN_SECONDS,
      );
      // One command works through all pieces of a rock that are in reach.
      const others = otherPieces(ctx, live.systemId, rock);
      for (const other of [...beams.by_rock.filter(live.rockId)])
        goOnWith(ctx, beamOf(other), others, now);
      continue;
    }

    const nextDef = defs.find({ id: "", definitionId: nextVein.materialId });
    const nextUnitMass = nextDef?.massKg ?? 1.0;
    const nextChunk = Math.min(MINING.chunkUnits, nextVein.remainingUnits);
    const nextDuration = miningChunkDurationMicros(
      laser.rateKgPerS,
      nextUnitMass,
      nextChunk,
      MINING,
    );
    beams.mountKey.update({
      ...mine,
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
 * cargo notice when the ship's hold cannot fit the piece. Zero writes when idle.
 */
export function stepMiningContactCollect(ctx: Context): number {
  const now = ctx.timestamp.microsSinceUnixEpoch;

  // Choose one refusal per ship, independent of pile iteration order.
  // A successful pickup clears the warning only if no other pile was refused.
  const notices = new Map<string, { id: string; message: string } | null>();
  const refused = (shipId: string, id: string, message: string) => {
    const prior = notices.get(shipId);
    if (!prior || id < prior.id) notices.set(shipId, { id, message });
  };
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

  for (const pile of [...(ctx.db.salvageContainer?.iter() ?? [])]) {
    if (picked >= MINING_LIMITS.maxContactPickupsPerStep) break;
    if (
      (pile.kind !== "ore_chunk" && !pile.id.startsWith("load:")) ||
      pile.shipId ||
      pile.expiresMicros <= now
    ) {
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

    const refusal = holdRefusal(ctx, pile, nearest.shipId);
    if (refusal) {
      refused(nearest.shipId, pile.id, refusal);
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
      const emptied = deleteEmptySalvageContainer(ctx, pile.id);
      const remaining =
        !emptied && res.done && holdRefusal(ctx, pile, nearest.shipId);
      if (remaining) refused(nearest.shipId, pile.id, remaining);
      else if (!notices.has(nearest.shipId)) notices.set(nearest.shipId, null);
    }
  }
  // Leave an ongoing warning alone even past its minimum display time.
  // Never wipe an unexpired salvage transfer receipt on hull contact pickup.
  for (const row of [...(ctx.db.shipMiningNotice?.iter() ?? [])]) {
    const next = notices.get(row.shipId);
    if (next?.message === row.message) notices.delete(row.shipId);
    else if (
      (next === null && !isSalvageReceiptMessage(row.message)) ||
      (!next && row.expiresMicros <= now)
    )
      ctx.db.shipMiningNotice.shipId.delete(row.shipId);
  }
  for (const [shipId, next] of notices)
    if (next) noteShipMining(ctx, shipId, next.message, now);
  return picked;
}

/** The mining beams of the ships in sight. */
export function visibleMiningBeams(ctx: ReadContext) {
  if (!canReadGame(ctx)) return [];
  const observer = spaceObserver(ctx);
  if (!observer || !ctx.db.shipMiningBeam) return [];
  const systemId = observer.admitted.systemId;
  const beams = [...ctx.db.shipMiningBeam.by_system.filter(systemId)];
  if (!beams.length) return [];
  // Nobody can draw the beam of a ship they do not see, and it would name that ship (#1786).
  const ships = new Set(visibleShipIds(ctx));
  const out = [];
  for (const beam of beams) {
    if (ships.has(beam.shipId)) {
      out.push({
        mountKey: beam.mountKey,
        shipId: beam.shipId,
        mountId: beam.mountId,
        rockId: publicRockId(beam.rockId),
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
  const { systemId, shipId } = observer.admitted,
    { x, y } = vicinityOf(ctx.db, observer.center);
  return nearbyProceduralFieldRockVeins(
    ...([ctx.db, systemId, { x, y }] as const),
    rockInStation(ctx.db, ctx.sender, systemId),
    observer.fromShip ? scannerRangeM(ctx, { shipId, systemId, x, y }) : 0,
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
    rockInStation(ctx.db, ctx.sender, observer.admitted.systemId),
  );
}

/** Owner-filtered view of the player's ship mining status notice (cargo). */
export function ownShipMiningNotice(ctx: ReadContext) {
  if (!canReadGame(ctx)) return [];
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.shipId || !ctx.db.shipMiningNotice) return [];
  const row = ctx.db.shipMiningNotice.shipId.find(actor.shipId);
  if (!row) return [];
  if (
    isSalvageReceiptMessage(row.message) &&
    !canAccessShipCargo(ctx, actor.shipId, actor)
  )
    return [];
  return [
    {
      shipId: row.shipId,
      message: row.message,
      expiresMicros: row.expiresMicros,
    },
  ];
}
