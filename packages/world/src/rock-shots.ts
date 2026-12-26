import { selectedCut, cutLots } from "@sidereal/content/material-grades";
/**
 * Guns and missiles of ships against the rocks of asteroid fields (#1180). Hits are gathered in memory
 * and settled a few times a second, so a gun that fires fast writes little, and nothing at all is done
 * while nobody shoots at a rock. What is not enough for a cell yet may be lost when the module starts
 * anew: nobody notices.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { DEFAULT_FIELD_RESPAWN_SECONDS } from "@sidereal/content/asteroid-fields";
import { MINING_LIMITS, veinAppearanceForMaterial } from "@sidereal/sim/mining";
import { CARVING, mayPart, oreInCell } from "@sidereal/sim/rock-carving";
import {
  bareStone,
  bite,
  cellAt,
  firstCell,
  packCells,
  shareUnits,
} from "@sidereal/sim/rock-pieces";
import {
  crater,
  looseUnits,
  ROCK_SHOTS,
  rockDamage,
  rockHp,
} from "@sidereal/sim/rock-shots";
import {
  depleteFieldRock,
  readRockVeins,
  resolveProceduralFieldRock,
  touchFieldRock,
  type AsteroidRockStateRow,
  type TouchedRockVein,
} from "./asteroid-fields";
import type world from "./index";
import { itemDefinitions } from "./item-definitions";
import { goOnWith, otherPieces, placeTaken, spawnRockFindOnce } from "./mining";
import {
  breakRock,
  eatRock,
  isCarved,
  isPieceId,
  loosenParts,
  rockForm,
} from "./rock-pieces";
import { oreIn } from "./rock-secrets";
import { spawnMiningPiece } from "./salvage";
import { shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Spot = { x: number; y: number };
interface Hits {
  systemId: string;
  shipId: string;
  spots: (Spot & { damage: number })[];
  hitMicros: bigint;
  /** Hit again since it was settled. */
  fresh: boolean;
  /** 0: at the next step. */
  settledMicros: bigint;
}
const waiting = new Map<string, Hits>();

/** A round or a warhead met something at this place. Anything but a rock of a field shrugs it off. */
export function shootRock(
  ctx: Context,
  shot: Spot & {
    shipId: string;
    systemId: string;
    rockId: string;
    damage: number;
    /** Of the weapon: kinetic, thermal, explosive, plasma or emp. */
    kind: string;
  },
) {
  const { shipId, systemId, rockId, x, y } = shot,
    damage = rockDamage(shot.damage, shot.kind);
  // The ids of planets and stations have no such parts.
  if (!(damage > 0) || !rockId.includes(":")) return;
  const now = ctx.timestamp.microsSinceUnixEpoch,
    hits: Pick<Hits, "spots" | "settledMicros"> = waiting.get(rockId) ?? {
      spots: [],
      settledMicros: 0n,
    },
    spot = hits.spots.find((s) => Math.hypot(s.x - x, s.y - y) < CARVING.cellM);
  if (spot) spot.damage += damage;
  else hits.spots.push({ x, y, damage });
  waiting.set(rockId, {
    ...hits,
    ...{ systemId, shipId, hitMicros: now, fresh: true },
  });
}

/** Every world step: what the hits of the last moments have broken. */
export function stepRockShots(ctx: Context): number {
  if (!waiting.size) return 0;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  let settled = 0;
  for (const [rockId, hits] of [...waiting]) {
    const idle = now - hits.hitMicros;
    if (idle < 0n || idle > ROCK_SHOTS.forgetMicros) waiting.delete(rockId);
    else if (
      hits.fresh &&
      now - hits.settledMicros >= ROCK_SHOTS.gatherMicros
    ) {
      hits.settledMicros = now;
      hits.fresh = false;
      for (const spot of hits.spots) {
        spot.damage = settle(ctx, rockId, hits, spot, now);
        settled++;
      }
      hits.spots = hits.spots.filter(({ damage }) => damage > 0);
      if (!hits.spots.length) waiting.delete(rockId);
    }
  }
  return settled;
}

/** Breaks out of the rock what so much damage breaks, and answers the damage that is left over. */
function settle(
  ctx: Context,
  rockId: string,
  { systemId, shipId }: Hits,
  spot: Spot & { damage: number },
  now: bigint,
): number {
  const found = resolveProceduralFieldRock(ctx.db, systemId, rockId);
  if (!found) return 0;
  const { field, rock, state } = found,
    form = rockForm(
      rock,
      isPieceId(rock.id)
        ? ctx.db.asteroidRockPiece.id.find(rock.id)
        : undefined,
      state?.cellsLeft,
    ),
    { grid, left, frame } = form,
    respawnSeconds = field?.respawnSeconds ?? DEFAULT_FIELD_RESPAWN_SECONDS,
    options = {
      nowMicros: now,
      respawnSeconds,
      blocked: placeTaken(ctx, systemId, rock),
    },
    before = readRockVeins(rock, state),
    lumps: (Spot & { materialId: string; units: number; selected: number })[] =
      [],
    gone = (pieces: readonly string[]) => {
      depleteFieldRock(ctx.db, systemId, rock, now, respawnSeconds);
      const beams = [...ctx.db.shipMiningBeam.by_rock.filter(rock.id)];
      if (!beams.length) return;
      const others = pieces.length ? pieces : otherPieces(ctx, systemId, rock);
      for (const beam of beams) goOnWith(ctx, beam, others, now);
    };
  const reveal = (after: AsteroidRockStateRow) => {
    if (rock.find && !after.findClaimed)
      spawnRockFindOnce(
        ctx,
        systemId,
        rock,
        after,
        shipMotionOf(ctx.db, shipId) ?? spot,
        ctx.db.station.shipId.find(shipId)?.occupantId || undefined,
        now,
      );
  };
  /** Takes units out of the veins. A few of them float free. */
  const lose = (veins: TouchedRockVein[], units: readonly number[], at: Spot) =>
    veins.map((vein, v) => {
      const own = units[v]!;
      if (!own) return vein;
      const selected = selectedCut(vein, own);
      lumps.push({
        selected: looseUnits(vein.cutUnits + own - selected, selected),
        ...{ x: at.x, y: at.y, materialId: vein.materialId },
        units: looseUnits(vein.cutUnits, own),
      });
      return {
        ...vein,
        selected: (vein.selected ?? 0) - selected,
        remainingUnits: vein.remainingUnits - own,
        cutUnits: vein.cutUnits + own,
      };
    });
  let { damage } = spot,
    veins = before;

  if (isCarved(rock, frame.radius)) {
    const hit = firstCell(left, grid.n, form.inFrame(spot), { x: 0, y: 0 });
    if (hit < 0) return 0;
    const inside = oreIn(ctx.db, found, frame.radius),
      hole = crater(inside, left, hit, damage);
    if (!hole.cells.length) return damage;
    damage = hole.damage;
    let parts = hole.cells.length > 1;
    for (const cell of hole.cells) {
      const of = inside.vein[cell]!,
        units =
          of >= 0
            ? oreInCell(inside, left, cell, veins[of]!.remainingUnits)
            : 0,
        { x, y } = cellAt(cell, grid.n);
      left[cell] = 0;
      parts ||= mayPart(left, grid.n, cell);
      if (units)
        veins = lose(
          veins,
          veins.map((_, v) => (v === of ? units : 0)),
          { x: frame.x + x * frame.radius, y: frame.y + y * frame.radius },
        );
    }
    let pieces: string[] = [];
    if (parts || left.reduce((sum, one) => sum + one, 0) < CARVING.smallCells) {
      const parted = loosenParts(ctx.db, systemId, rock, form, inside, veins, {
        ...options,
        respawnCount: state?.respawnCount ?? 0,
      });
      pieces = parted.pieces;
      for (const { x, y, index, units, selected } of parted.crumbs)
        lumps.push({
          ...{ x, y, materialId: veins[index]!.materialId },
          units: looseUnits(0, units),
          selected: looseUnits(units - selected, selected),
        });
      veins = parted.veins;
    }
    touchFieldRock(
      ctx.db,
      systemId,
      rock,
      { veins, cellsLeft: packCells(left) },
      now,
    );
    if (!left.includes(1)) gone(pieces);
  } else {
    const hp = rockHp(rock.radius),
      remaining = before.reduce((sum, v) => sum + v.remainingUnits, 0),
      total = remaining + before.reduce((sum, v) => sum + v.cutUnits, 0);
    if (!remaining) {
      // Bare stone: chipped off cell by cell, until it breaks or the rest is dust.
      const stone = bareStone(left, grid, rock.radius, frame.radius),
        cells = Math.floor((damage / hp) * stone.total);
      if (!cells) return damage;
      damage = 0;
      bite(left, grid.n, form.inFrame(spot), form.inFrame(rock), cells);
      const after = touchFieldRock(
          ctx.db,
          systemId,
          rock,
          { cellsLeft: packCells(left) },
          now,
        ),
        pieces =
          cells < stone.left &&
          breakRock(ctx.db, systemId, rock, form, [], {
            ...options,
            round: after.respawnCount,
          });
      reveal(after);
      if (pieces || cells >= stone.left) gone(pieces || []);
    } else {
      const units = Math.min(remaining, Math.floor((damage * total) / hp));
      if (!units) return damage;
      damage = units === remaining ? 0 : damage - (units * hp) / total;
      const out = Math.hypot(spot.x - rock.x, spot.y - rock.y) || 1;
      veins = lose(
        before,
        shareUnits(
          units,
          before.map((v) => v.remainingUnits),
        ),
        {
          x: spot.x + (2 * (spot.x - rock.x)) / out,
          y: spot.y + (2 * (spot.y - rock.y)) / out,
        },
      );
      eatRock(form, rock, spot, before, units);
      const after = touchFieldRock(
          ctx.db,
          systemId,
          rock,
          { veins, cellsLeft: packCells(left) },
          now,
        ),
        pieces =
          units < remaining &&
          breakRock(ctx.db, systemId, rock, form, veins, {
            ...options,
            round: after.respawnCount,
          });
      reveal(after);
      if (pieces || units === remaining) {
        gone(pieces || []);
        // The rest of this moment's damage was for the rock that is no more.
        damage = 0;
      }
    }
  }
  for (const { materialId, units, x, y, selected } of lumps) {
    const def =
      units && itemDefinitions(ctx).find({ id: "", definitionId: materialId });
    if (def)
      for (const lot of cutLots(units, selected))
        spawnMiningPiece(ctx, {
          ...{ rockId: rock.id, materialId, materialName: def.name, ...lot },
          ...{ systemId, x, y, theme: veinAppearanceForMaterial(materialId) },
          ttlMicros: MINING_LIMITS.pieceTtlMicros,
          gather: { m: CARVING.gatherM, units: CARVING.gatherUnits },
        });
  }
  return damage;
}
