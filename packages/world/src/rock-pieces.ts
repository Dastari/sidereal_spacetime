import { selectedCut } from "@sidereal/content/material-grades";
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
  bareStone,
  ROCK_RULES,
  bite,
  breakLines,
  cellAt,
  cellsFor,
  driftApart,
  fitsForm,
  partCircle,
  groups,
  packCells,
  rockGrid,
  shareUnits,
  unpackCells,
} from "@sidereal/sim/rock-pieces";
import {
  CARVING,
  isMassive,
  solidParts,
  veinWeight,
  type RockInside,
} from "@sidereal/sim/rock-carving";
import { veinAppearanceForMaterial } from "@sidereal/sim/mining";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import type { RigidBody } from "@sidereal/sim/collision";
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

/** A rock with this as its last moment stands where it was put until it is cut up. */
export const STANDS = 1n << 62n;
/** When the parts of this one are gone at the latest, if that is known already. */
const lastOf = (row: RockPieceRow | null | undefined) =>
  row?.lastMicros === STANDS ? undefined : row?.lastMicros;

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
    expiresMicros:
      row.lastMicros === STANDS || row.lastMicros < until
        ? row.lastMicros
        : until,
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
/** Is this rock carved cell by cell? Otherwise it is cut until it breaks. */
export const isCarved = (rock: { radius: number }, frameRadius: number) =>
  isMassive(frameRadius) && rock.radius > CARVING.pieceRadiusM;
const known = new Map<string, { cellsLeft: string; form: RockForm }>();
/** The form of a rock for those who only look: ships and shots ask for it in every step. */
export function solidForm(
  rock: Pick<ProceduralFieldRock, "id" | "x" | "y" | "radius" | "seed">,
  piece: RockPieceRow | null | undefined,
  cellsLeft = "",
): RockForm {
  const hit = known.get(rock.id);
  if (
    hit?.cellsLeft === cellsLeft &&
    hit.form.grid === rockGrid(rock.seed, hit.form.frame.radius) &&
    hit.form.frame.x === (piece?.frameX ?? rock.x) &&
    hit.form.frame.y === (piece?.frameY ?? rock.y)
  )
    return hit.form;
  const form = rockForm(rock, piece, cellsLeft);
  if (known.size >= 512) known.clear();
  known.set(rock.id, { cellsLeft, form });
  return form;
}
/** The part of a rock near a way, as a body for the contact rules. Undefined for open space. */
export function solidBody(
  id: string,
  { frame, grid, left }: RockForm,
  from: { x: number; y: number },
  to: { x: number; y: number },
  reach: number,
): Pick<RigidBody, "id" | "x" | "y" | "radius" | "outline"> | undefined {
  const parts = solidParts(left, grid.n, frame.radius, {
    minX: Math.min(from.x, to.x) - reach - frame.x,
    maxX: Math.max(from.x, to.x) + reach - frame.x,
    minY: Math.min(from.y, to.y) - reach - frame.y,
    maxY: Math.max(from.y, to.y) + reach - frame.y,
  });
  if (!parts.length) return;
  let area = 0,
    mx = 0,
    my = 0;
  for (const [a, , c] of parts) {
    const own = (c![0] - a![0]) * (c![1] - a![1]);
    area += own;
    mx += (own * (a![0] + c![0])) / 2;
    my += (own * (a![1] + c![1])) / 2;
  }
  mx /= area;
  my /= area;
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  const own = parts.map((part) =>
    part.map(([x, y]): [number, number] => {
      x0 = Math.min(x0, x - mx);
      x1 = Math.max(x1, x - mx);
      y0 = Math.min(y0, y - my);
      y1 = Math.max(y1, y - my);
      return [x - mx, y - my];
    }),
  );
  return {
    ...{ id, x: frame.x + mx, y: frame.y + my },
    radius: Math.hypot(Math.max(x1, -x0), Math.max(y1, -y0)),
    outline: {
      parts: own,
      ...{ x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
      ...{ halfX: (x1 - x0) / 2, halfY: (y1 - y0) / 2 },
    },
  };
}
export const mineralsOf = (rock: Pick<ProceduralFieldRock, "veins">) =>
  rock.veins.map(({ materialId }) => veinAppearanceForMaterial(materialId));

/**
 * Parts that a laser has cut off a massive rock. A large one becomes a rock of its own, a little off its
 * old place; crumbs come back as ore for the caller to lay out. `left` keeps only what is still the old
 * rock: nothing at all once that is no larger than a rock that breaks. Without room for more pieces in the field a part stays where it is, cut off but in place.
 */
export function loosenParts(
  db: PieceWriteDb,
  systemId: string,
  rock: ProceduralFieldRock,
  form: RockForm,
  inside: RockInside,
  veins: readonly TouchedRockVein[],
  {
    nowMicros,
    respawnSeconds,
    respawnCount,
    blocked,
  }: {
    nowMicros: bigint;
    respawnSeconds: number;
    respawnCount: number;
    blocked(x: number, y: number, radius: number): boolean;
  },
) {
  const { frame, grid, left } = form,
    [main, ...others] = groups(left, grid.n),
    crumbs: {
      x: number;
      y: number;
      index: number;
      units: number;
      selected: number;
    }[] = [];
  let rest: TouchedRockVein[] = [...veins],
    pieces: string[] = [];
  if (!main) return { veins: rest, crumbs, pieces };
  const size = left.reduce((sum, cell) => sum + cell, 0),
    small =
      partCircle(main, grid.n, frame.radius).radius <= CARVING.pieceRadiusM,
    loose = small ? [main, ...others] : others;
  if (!loose.length) return { veins: rest, crumbs, pieces };
  const table = db.asteroidRockPiece,
    middle = partCircle(main, grid.n, frame.radius),
    parent = table.id.find(rock.id),
    longest = BigInt(Math.floor(respawnSeconds / 2)) * 1_000_000n,
    lastMicros =
      lastOf(parent) ??
      nowMicros +
        (longest < ROCK_RULES.longestMicros
          ? longest
          : ROCK_RULES.longestMicros),
    until = nowMicros + ROCK_RULES.untouchedMicros;
  let about = 0;
  for (const _ of table.by_field.filter([systemId, rock.fieldId])) about++;
  loose.forEach((cells, i) => {
    const part = partCircle(cells, grid.n, frame.radius),
      crumb =
        cells.length < CARVING.crumbCells ||
        // Bare stone of this size goes to dust. A laser could not cut it.
        (part.radius <= CARVING.pieceRadiusM &&
          rest.every((_, v) => !veinWeight(inside, cells, v)));
    if (!crumb && about >= ROCK_RULES.maxPiecesPerField) return;
    const still = without(left, cells),
      shares = rest.map((vein, v) => {
        const own = veinWeight(inside, cells, v),
          others = veinWeight(inside, still, v);
        return own ? shareUnits(vein.remainingUnits, [others, own])[1]! : 0;
      });
    for (const k of cells) left[k] = 0;
    const moved = rest.map((vein, v) => selectedCut(vein, shares[v]!));
    rest = rest.map((vein, v) => ({
      ...vein,
      selected: (vein.selected ?? 0) - moved[v]!,
      remainingUnits: vein.remainingUnits - shares[v]!,
      cutUnits: vein.cutUnits + shares[v]!,
    }));
    if (crumb) {
      shares.forEach((units, v) => {
        if (units)
          crumbs.push({
            x: frame.x + part.x,
            y: frame.y + part.y,
            index: v,
            selected: moved[v]!,
            units,
          });
      });
      return;
    }
    const away = Math.hypot(part.x - middle.x, part.y - middle.y),
      step = away && Math.min(9, 4 + part.radius * 0.3) / away,
      dx = (part.x - middle.x) * step,
      dy = (part.y - middle.y) * step,
      cell = (2 * frame.radius) / grid.n,
      far =
        [1, 0.6, 0.3].find(
          (f) =>
            !blocked(
              frame.x + part.x + dx * f,
              frame.y + part.y + dy * f,
              part.radius,
            ) &&
            cells.every((k) => {
              const x = (k % grid.n) + Math.round((dx * f) / cell),
                y = Math.floor(k / grid.n) + Math.round((dy * f) / cell);
              return (
                x < 0 ||
                y < 0 ||
                x >= grid.n ||
                y >= grid.n ||
                !left[y * grid.n + x]
              );
            }),
        ) ?? 0,
      frameX = frame.x + dx * far,
      frameY = frame.y + dy * far,
      at = { x: frameX + part.x, y: frameY + part.y },
      { cellX, cellY } = spatialCell(at),
      own = new Uint8Array(left.length);
    for (const k of cells) own[k] = 1;
    // The number of cells only ever falls, so no two parts of a rock share an id.
    const id = isPieceId(rock.id)
      ? `${rock.id}.${size * 100 + i}`
      : `${rock.id}~${respawnCount * 100_000 + size}.${i}`;
    table.insert({
      id,
      systemId,
      fieldId: rock.fieldId,
      cellX: BigInt(cellX),
      cellY: BigInt(cellY),
      ...at,
      height: rock.height,
      // One that is still carved has the form of its cells, so all of them must lie in the circle.
      radius:
        part.radius > CARVING.pieceRadiusM
          ? cell +
            Math.max(
              ...cells.map((k) => {
                const p = cellAt(k, grid.n);
                return Math.hypot(
                  p.x * frame.radius - part.x,
                  p.y * frame.radius - part.y,
                );
              }),
            )
          : part.radius,
      seed: rock.seed,
      rockRadius: frame.radius,
      frameX,
      frameY,
      fromX: frame.x,
      fromY: frame.y,
      cellsLeft: packCells(own),
      veinsJson: JSON.stringify(
        rest.map(({ index, materialId }, v) => ({
          index,
          materialId,
          remainingUnits: shares[v]!,
          cutUnits: 0,
          totalUnits: shares[v]!,
          selected: moved[v]!,
        })),
      ),
      expiresMicros: until < lastMicros ? until : lastMicros,
      lastMicros,
    });
    about++;
    pieces.push(id);
  });
  return { veins: rest, crumbs, pieces };
}
const without = (left: Uint8Array, cells: readonly number[]) => {
  const out: number[] = [],
    own = new Set(cells);
  for (let k = 0; k < left.length; k++) if (left[k] && !own.has(k)) out.push(k);
  return out;
};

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
    // Stone without ore breaks too, but only guns get so far.
    bare = !veins.length,
    stone = bare && bareStone(left, grid, rock.radius, frame.radius),
    remaining = stone ? stone.left : units(veins, "remainingUnits"),
    total = stone ? stone.total : remaining + units(veins, "cutUnits"),
    table = db.asteroidRockPiece;
  if (
    rock.radius < ROCK_RULES.minRadiusM ||
    remaining < (bare ? 1 : ROCK_RULES.minUnits)
  )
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
      lastOf(parent) ??
      nowMicros +
        (longest < ROCK_RULES.longestMicros
          ? longest
          : ROCK_RULES.longestMicros),
    until = nowMicros + ROCK_RULES.untouchedMicros,
    shares = veins
      .filter(({ remainingUnits }) => remainingUnits > 0)
      .map(({ index, materialId, remainingUnits, selected = 0 }) => ({
        selected,
        index,
        materialId,
        of: shareUnits(
          remainingUnits,
          parts.map((cells) => cells.length),
        ),
      })),
    ids: string[] = [];
  // No part of a rock with ore is bare: a laser could not cut it, and it would be in the way.
  if (!bare)
    parts.forEach((_, i) => {
      if (shares.some(({ of }) => of[i])) return;
      const most = shares
        .flatMap(({ of }) => of.map((units, part) => ({ of, units, part })))
        .sort((a, b) => b.units - a.units)[0]!;
      most.of[most.part]!--;
      most.of[i] = 1;
    });
  driftApart(parts, grid.n, frame.radius).forEach((part, i) => {
    const held: PieceVein[] = shares.flatMap(
      ({ index, materialId, of, selected }) =>
        of[i]
          ? [
              {
                index,
                materialId,
                remainingUnits: of[i]!,
                cutUnits: 0,
                totalUnits: of[i]!,
                selected: Math.max(
                  0,
                  Math.min(
                    of[i]!,
                    selected - of.slice(i + 1).reduce((n, v) => n + v, 0),
                  ),
                ),
              },
            ]
          : [],
    );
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
    // A piece of a rock of an older form fits nothing any more. Without cells it is a whole rock.
    const old = row.cellsLeft !== "" && !fitsForm(row.cellsLeft);
    if (row.expiresMicros > nowMicros && !old) continue;
    const later = nowMicros + ROCK_RULES.untouchedMicros / 6n;
    if (!old && later < row.lastMicros && shipNear(row))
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
