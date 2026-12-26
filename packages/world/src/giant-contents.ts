/**
 * What lies in a giant asteroid: rocks with ore, and a ship that nobody came back for. Its plan never
 * leaves the server. The rocks hold what is written down, are empty after that, and come back days later
 * while nobody is inside. The ship is laid once.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import { isFieldRawMaterial } from "@sidereal/content/asteroid-fields";
import { prefabById } from "@sidereal/content/prefabs";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { damageComponent } from "./combat-damage";
import { putDamage } from "./freighters";
import {
  MAX_INTERIOR_ROCK_RADIUS,
  giantsIn,
  isInside,
  type GiantRow,
} from "./giant-asteroids";
import { fitFreight } from "./giant-freight";
import type world from "./index";
import { installPrefabShip } from "./prefab-ship-authority";
import { STANDS, type RockPieceRow } from "./rock-pieces";
import { shipMotionsIn, type ShipMotionRow } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;

/** Metres from the middle of the asteroid. */
export interface GiantContents {
  rocks: {
    x: number;
    y: number;
    radius: number;
    seed: number;
    ores: { materialId: string; units: number }[];
  }[];
  derelict?: {
    freight?: { id: string; revision: string };
    prefabId: string;
    name: string;
    x: number;
    y: number;
    heading: number;
    /** Parts that are broken besides reactors and engines. */
    broken: string[];
    /** Holes: deck, place in sixteenths of a metre, and what is left there. */
    holes: [number, number, number, number, number][];
  };
}
const LIMITS = { rocks: 12, leastM: 3.4, units: 5_000 } as const,
  BACK_MICROS = 3n * 24n * 3600n * 1_000_000n;

export function readContents(json: string): GiantContents {
  const bad = () => new SenderError("The contents of the asteroid are wrong");
  let read: GiantContents;
  try {
    read = JSON.parse(json || '{"rocks":[]}') as GiantContents;
  } catch {
    throw bad();
  }
  const { rocks, derelict } = read;
  if (
    !Array.isArray(rocks) ||
    rocks.length > LIMITS.rocks ||
    !rocks.every(
      ({ x, y, radius, seed, ores }) =>
        Number.isFinite(x + y) &&
        radius >= LIMITS.leastM &&
        radius <= MAX_INTERIOR_ROCK_RADIUS &&
        Number.isInteger(seed) &&
        seed >= 0 &&
        ores?.length &&
        ores.every(
          ({ materialId, units }) =>
            isFieldRawMaterial(materialId) &&
            Number.isInteger(units) &&
            units > 0 &&
            units <= LIMITS.units,
        ),
    ) ||
    (derelict &&
      (!prefabById(derelict.prefabId) ||
        !derelict.name ||
        !Number.isFinite(derelict.x + derelict.y + derelict.heading)))
  )
    throw bad();
  return read;
}

const rockId = (row: Pick<GiantRow, "id">, i: number) => `in:${row.id}:${i}~0`;
function pieceOf(row: GiantRow, contents: GiantContents, i: number) {
  const { radius, seed, ores, ...own } = contents.rocks[i]!,
    [x, y] = [row.x + own.x, row.y + own.y],
    cell = spatialCell({ x, y });
  return {
    ...{ id: rockId(row, i), systemId: row.systemId, fieldId: "in:" + row.id },
    ...{ cellX: BigInt(cell.cellX), cellY: BigInt(cell.cellY) },
    ...{ x, y, height: 0, radius, seed, rockRadius: radius },
    ...{ frameX: x, frameY: y, fromX: x, fromY: y, cellsLeft: "" },
    veinsJson: JSON.stringify(
      ores.map(({ materialId, units }, index) => ({
        ...{ index, materialId, cutUnits: 0 },
        ...{ remainingUnits: units, totalUnits: units },
      })),
    ),
    ...{ expiresMicros: STANDS, lastMicros: STANDS },
  } satisfies RockPieceRow;
}

/** Everything into the hollow. Answers the ship that lies there. */
export function layContents(ctx: Context, row: GiantRow) {
  const { db } = ctx,
    contents = readContents(row.contentsJson),
    { derelict } = contents;
  contents.rocks.forEach((_, i) =>
    db.asteroidRockPiece.insert(pieceOf(row, contents, i)),
  );
  if (!derelict) return "";
  const { prefabId, name, heading } = derelict,
    { shipId, deckId } = installPrefabShip(
      ctx,
      undefined,
      {
        ...{ prefabId, name },
        pose: {
          ...{ kind: "at", systemId: row.systemId, heading },
          ...{ x: row.x + derelict.x, y: row.y + derelict.y },
        },
      },
      // Its tanks and batteries are empty.
      { boardActor: false, unowned: true, refit: true },
    );
  if (derelict.freight) fitFreight(ctx, shipId, deckId, derelict.freight);
  if (derelict.holes.length)
    putDamage(
      ctx,
      shipId,
      JSON.stringify({ parts: [], cells: derelict.holes }),
    );
  for (const { id, component } of prefabById(prefabId)!.mounts)
    if (
      /^(reactor|engine|thruster|warp-drive)\./.test(component) ||
      derelict.broken.includes(id)
    )
      damageComponent(ctx, shipId, "mount:" + id, 1e9, false, {
        causationId: "derelict:" + shipId,
      });
  return shipId;
}
/** Takes its rocks away again, with all pieces of them. */
export function clearContents(
  { db }: Context,
  row: Pick<GiantRow, "id" | "systemId">,
) {
  for (const { id } of [
    ...db.asteroidRockPiece.by_field.filter([row.systemId, "in:" + row.id]),
  ])
    db.asteroidRockPiece.id.delete(id);
}

const looked = new Map<string, bigint>();
/** Every five seconds: rocks that were taken away come back while nobody is inside. */
export function stepGiants(ctx: Context, systemId: string) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch,
    last = looked.get(systemId);
  if (last !== undefined && now >= last && now - last < 5_000_000n) return;
  looked.set(systemId, now);
  for (const giant of giantsIn(db, systemId)) {
    const { row } = giant,
      plan = db.giantAsteroidPlan.id.find(row.id)!,
      contents = readContents(plan.contentsJson),
      back = JSON.parse(plan.backJson || "{}") as Record<string, string>;
    let changed = false,
      busy: boolean | undefined;
    contents.rocks.forEach((_, i) => {
      const there = db.asteroidRockPiece.id.find(rockId(row, i)),
        due = back[i];
      if (there) return;
      if (!due) {
        back[i] = String(now + BACK_MICROS);
        changed = true;
        return;
      }
      if (BigInt(due) > now) return;
      busy ??=
        [...shipMotionsIn<ShipMotionRow>(db, systemId)].some(
          (ship) => ship.shipId !== plan.derelictId && isInside(giant, ship),
        ) ||
        [...db.evaBody.iter()].some(
          (body) => body.systemId === systemId && isInside(giant, body),
        );
      if (busy) return;
      db.asteroidRockPiece.insert(pieceOf(row, contents, i));
      delete back[i];
      changed = true;
    });
    if (changed)
      db.giantAsteroidPlan.id.update({
        ...plan,
        backJson: JSON.stringify(back),
      });
  }
}
