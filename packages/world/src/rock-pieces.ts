/**
 * The remains of broken field rocks (#1180): real rocks with ore of their own, each one row. A piece
 * answers to its id wherever a rock of a field does, so mining, scanning, contact and shots do not
 * know the difference (`asteroid-fields.ts` asks here).
 *
 * The children of a rock hold together exactly the units that it still held. The rock itself counts as
 * emptied from the moment it breaks, and its pieces are gone long before the field grows another.
 */
import type {
  FieldRockVein,
  ProceduralFieldRock,
} from "@sidereal/content/asteroid-fields";
import {
  ROCK_RULES,
  bite,
  breakLines,
  cellsFor,
  driftApart,
  groups,
  packCells,
  rockGrid,
  shareUnits,
  unpackCells,
} from "@sidereal/sim/rock-pieces";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import type { AsteroidRockStateRow, TouchedRockVein } from "./asteroid-fields";

export interface RockPieceRow {
  id: string;
  systemId: string;
  fieldId: string;
  cellX: bigint;
  cellY: bigint;
  x: number;
  y: number;
  height: number;
  radius: number;
  seed: number;
  rockRadius: number;
  frameX: number;
  frameY: number;
  fromX: number;
  fromY: number;
  cellsLeft: string;
  veinsJson: string;
  expiresMicros: bigint;
  lastMicros: bigint;
}
export interface PieceReadDb {
  asteroidRockPiece?: {
    id: { find(id: string): RockPieceRow | null | undefined };
    by_system: { filter(systemId: string): Iterable<RockPieceRow> };
    by_field: { filter(key: [string, string]): Iterable<RockPieceRow> };
    by_cell: { filter(key: [string, bigint, bigint]): Iterable<RockPieceRow> };
  };
}
export interface PieceWriteDb {
  asteroidRockPiece: Required<PieceReadDb>["asteroidRockPiece"] & {
    id: { update(row: RockPieceRow): unknown; delete(id: string): unknown };
    insert(row: RockPieceRow): unknown;
  };
}
interface PieceVein extends TouchedRockVein {
  totalUnits: number;
}

export const isPieceId = (rockId: string) => rockId.includes("~");

export interface RockPiece {
  readonly rock: ProceduralFieldRock;
  readonly state: AsteroidRockStateRow;
}
/** A piece in the form of a rock of its field, with what has been cut from it. */
export function pieceAsRock(row: RockPieceRow): RockPiece {
  const veins = JSON.parse(row.veinsJson) as PieceVein[];
  return {
    rock: {
      id: row.id,
      fieldId: row.fieldId,
      cellX: Number(row.cellX),
      cellY: Number(row.cellY),
      slot: 0,
      x: row.x,
      y: row.y,
      height: row.height,
      radius: row.radius,
      seed: row.seed,
      sizeBucket: "small",
      veins: veins.map(
        ({ index, materialId, totalUnits }) =>
          ({ index, materialId, totalUnits }) as FieldRockVein,
      ),
    },
    state: {
      rockId: row.id,
      systemId: row.systemId,
      fieldId: row.fieldId,
      cellX: row.cellX,
      cellY: row.cellY,
      veinsJson: row.veinsJson,
      depleted: false,
      depletedUntilMicros: 0n,
      respawnCount: 0,
      findClaimed: false,
      updatedMicros: 0n,
      cellsLeft: row.cellsLeft,
    },
  };
}
export function findRockPiece(db: PieceReadDb, systemId: string, id: string) {
  const row = db.asteroidRockPiece?.id.find(id);
  return row?.systemId === systemId ? pieceAsRock(row) : undefined;
}
/** The pieces in some cells of space. */
export function* rockPiecesIn(
  db: PieceReadDb,
  systemId: string,
  cells: Iterable<{ cellX: number; cellY: number }>,
): Generator<RockPieceRow> {
  const table = db.asteroidRockPiece;
  if (!table) return;
  for (const { cellX, cellY } of cells)
    yield* table.by_cell.filter([systemId, BigInt(cellX), BigInt(cellY)]);
}

/** A laser has cut ore from a piece, and its time starts again. */
export function cutRockPiece(
  db: PieceWriteDb,
  id: string,
  veins: readonly TouchedRockVein[] | undefined,
  cellsLeft: string | undefined,
  nowMicros: bigint,
) {
  const row = db.asteroidRockPiece.id.find(id)!,
    before = JSON.parse(row.veinsJson) as PieceVein[],
    until = nowMicros + ROCK_RULES.untouchedMicros;
  db.asteroidRockPiece.id.update({
    ...row,
    veinsJson: veins
      ? JSON.stringify(
          before.map((vein) => ({
            ...vein,
            ...veins.find(({ index }) => index === vein.index),
          })),
        )
      : row.veinsJson,
    cellsLeft: cellsLeft ?? row.cellsLeft,
    expiresMicros: until < row.lastMicros ? until : row.lastMicros,
  });
}

/** Where the grid of a rock is, and what is left in it. */
export function rockForm(
  rock: Pick<ProceduralFieldRock, "x" | "y" | "radius" | "seed">,
  piece: RockPieceRow | null | undefined,
  cellsLeft: string | undefined,
) {
  const frame = piece
      ? { x: piece.frameX, y: piece.frameY, radius: piece.rockRadius }
      : { x: rock.x, y: rock.y, radius: rock.radius },
    grid = rockGrid(rock.seed, frame.radius);
  return {
    frame,
    grid,
    left: unpackCells(cellsLeft ?? "", grid),
    /** From the world into the frame, where the radius of the whole rock is 1. */
    inFrame: ({ x, y }: { x: number; y: number }) => ({
      x: (x - frame.x) / frame.radius,
      y: (y - frame.y) / frame.radius,
    }),
  };
}
export type RockForm = ReturnType<typeof rockForm>;

const units = (
  veins: readonly TouchedRockVein[],
  what: "remainingUnits" | "cutUnits",
) => veins.reduce((sum, vein) => sum + vein[what], 0);

/** Takes the cells that belong to a chunk of ore away, where the laser meets the rock. */
export function eatRock(
  { grid, left, inFrame }: RockForm,
  rock: { x: number; y: number },
  from: { x: number; y: number },
  veins: readonly TouchedRockVein[],
  chunkUnits: number,
) {
  const remaining = units(veins, "remainingUnits"),
    total = remaining + units(veins, "cutUnits");
  bite(
    left,
    grid.n,
    inFrame(from),
    inFrame(rock),
    cellsFor(
      left.reduce((sum, cell) => sum + cell, 0),
      { total, left: remaining },
      chunkUnits,
    ),
  );
}

/**
 * Breaks a rock that has lost enough, and answers the ids of its pieces. Undefined when it holds: it
 * is too small or has too little ore, or too many pieces are about. Then it is cut to the end.
 * Writes only the pieces; the caller takes the old rock away.
 */
export function breakRock(
  db: PieceWriteDb,
  systemId: string,
  rock: ProceduralFieldRock,
  form: RockForm,
  veins: readonly TouchedRockVein[],
  {
    nowMicros,
    respawnSeconds,
    round,
    blocked,
  }: {
    nowMicros: bigint;
    respawnSeconds: number;
    /** How often this rock has come back, so that new pieces never meet the ids of old ones. */
    round: number;
    /** Is there something in this circle that a piece may not go into? */
    blocked(x: number, y: number, radius: number): boolean;
  },
): string[] | undefined {
  const { frame, grid, left } = form,
    remaining = units(veins, "remainingUnits"),
    total = remaining + units(veins, "cutUnits"),
    table = db.asteroidRockPiece;
  if (rock.radius < ROCK_RULES.minRadiusM || remaining < ROCK_RULES.minUnits)
    return;
  if (remaining > total * (1 - ROCK_RULES.breakAt)) {
    // Too early, unless the laser has cut it in two.
    const [, second] = groups(left, grid.n);
    if (
      !second ||
      second.length <
        left.reduce((sum, cell) => sum + cell, 0) * ROCK_RULES.smallestShare
    )
      return;
  }
  const parts = breakLines(left, grid.n, {
    id: rock.id,
    middle: form.inFrame(rock),
    size: rock.radius / frame.radius,
    radiusM: rock.radius,
  });
  if (parts.length < 2) return;
  let about = parts.length;
  for (const _ of table.by_field.filter([systemId, rock.fieldId])) about++;
  if (about > ROCK_RULES.maxPiecesPerField) return;

  const parent = table.id.find(rock.id),
    longest = BigInt(Math.floor(respawnSeconds / 2)) * 1_000_000n,
    lastMicros =
      parent?.lastMicros ??
      nowMicros +
        (longest < ROCK_RULES.longestMicros
          ? longest
          : ROCK_RULES.longestMicros),
    until = nowMicros + ROCK_RULES.untouchedMicros,
    shares = veins
      .filter(({ remainingUnits }) => remainingUnits > 0)
      .map(({ index, materialId, remainingUnits }) => ({
        index,
        materialId,
        of: shareUnits(
          remainingUnits,
          parts.map((cells) => cells.length),
        ),
      })),
    ids: string[] = [];
  driftApart(parts, grid.n, frame.radius).forEach((part, i) => {
    const held: PieceVein[] = shares.flatMap(({ index, materialId, of }) =>
      of[i]
        ? [
            {
              index,
              materialId,
              remainingUnits: of[i]!,
              cutUnits: 0,
              totalUnits: of[i]!,
            },
          ]
        : [],
    );
    if (!held.length) return;
    // Out of the way of ships and other rocks. In its old place there is room in any case.
    const far =
        [1, 0.6, 0.3].find(
          (k) =>
            !blocked(
              frame.x + part.x + part.dx * k,
              frame.y + part.y + part.dy * k,
              part.radius,
            ),
        ) ?? 0,
      frameX = frame.x + part.dx * far,
      frameY = frame.y + part.dy * far,
      at = { x: frameX + part.x, y: frameY + part.y },
      { cellX, cellY } = spatialCell(at),
      cells = new Uint8Array(left.length);
    for (const k of parts[i]!) cells[k] = 1;
    const id = isPieceId(rock.id)
      ? `${rock.id}.${i}`
      : `${rock.id}~${round}.${i}`;
    table.insert({
      id,
      systemId,
      fieldId: rock.fieldId,
      cellX: BigInt(cellX),
      cellY: BigInt(cellY),
      ...at,
      height: rock.height,
      radius: part.radius,
      seed: rock.seed,
      rockRadius: frame.radius,
      frameX,
      frameY,
      fromX: frame.x,
      fromY: frame.y,
      cellsLeft: packCells(cells),
      veinsJson: JSON.stringify(held),
      expiresMicros: until < lastMicros ? until : lastMicros,
      lastMicros,
    });
    ids.push(id);
  });
  return ids;
}

/** Takes away the pieces whose time is over. While a ship is near, one that nobody cuts waits a little. */
export function stepRockPieces(
  db: Partial<PieceWriteDb>,
  systemId: string,
  nowMicros: bigint,
  shipNear: (piece: RockPieceRow) => boolean,
): number {
  const table = db.asteroidRockPiece;
  if (!table) return 0;
  let gone = 0;
  for (const row of [...table.by_system.filter(systemId)]) {
    if (row.expiresMicros > nowMicros) continue;
    const later = nowMicros + ROCK_RULES.untouchedMicros / 6n;
    if (later < row.lastMicros && shipNear(row))
      table.id.update({ ...row, expiresMicros: later });
    else {
      table.id.delete(row.id);
      gone++;
    }
  }
  return gone;
}
export function forgetRockPieces(
  db: Partial<PieceWriteDb>,
  systemId: string,
  keep: (row: RockPieceRow) => boolean = () => false,
) {
  for (const row of [
    ...(db.asteroidRockPiece?.by_system.filter(systemId) ?? []),
  ])
    if (!keep(row)) db.asteroidRockPiece!.id.delete(row.id);
}
