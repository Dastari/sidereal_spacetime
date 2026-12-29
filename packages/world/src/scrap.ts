import { cleanMarks } from "./surface-damage";
import { RECOVERY } from "@sidereal/content/recycling";
/**
 * Scrap that is shot off a ship (#981): a small share of the material of what was destroyed lies in
 * space, in one pile per place, and can be collected like a wreck.
 *
 * A piece sheds only once until its repair is paid in material. Whoever mends or rebuilds a ship
 * reads `pieceShed` and calls `forgetShed` when that material is paid: then the piece is whole
 * again and sheds again.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { REPAIR_RECIPES, type Bill } from "@sidereal/content/industry-core";
import {
  shipMaterialPrice,
  STRUCTURE_MATERIALS,
  addBill,
  partMaterials,
} from "@sidereal/content/ship-materials";
import {
  addDebris,
  debrisKindOf,
  readDebris,
  writeDebris,
  type DebrisKind,
} from "@sidereal/content/salvage-debris";
import { SCRAP } from "@sidereal/content/recycling";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import {
  hullSurfaceAt,
  shipToWorld,
  type EvaShipModel,
  type P2,
} from "@sidereal/sim/eva";
import {
  planToShipMetres,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";
import { REPAIR_PATCH_KIT_ITEM_ID } from "@sidereal/sim/repair-drones";
import { HOLES_PER_METRE } from "@sidereal/sim/hull-holes";
import {
  voxelToMetresCenter,
  type VoxelCoord,
} from "@sidereal/sim/ship-voxel-damage";
import { layScrap } from "./salvage";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Binding = NonNullable<ReturnType<typeof shipPrefabBinding>>;

/** Scrap of this long comes down together, so that a salvo makes one pile. */
const GATHER_MICROS = 2_000_000n;
/** At most this much is written in one world step; the rest follows in the next. */
const SHIPS_PER_STEP = 2;
const ROWS_PER_STEP = 24;
/** So far from the hull that a person can get to it. */
const GAP_M = 3;

const keyOf = (shipId: string, piece: string) => `${shipId}|${piece}`;

/** The metre of the hull's edge at a place in the ship, by its tile in the plan. */
export function hullPiece(doc: Binding["doc"], [x, y]: P2) {
  const [ox, oy] = prefabOrigin(doc);
  return `hull:${Math.floor(y + ox)},${Math.floor(oy - x)}`;
}

/** What a piece (`mount:<id>` or `hull:<x>,<y>`) has lost as scrap; nothing if it is whole. */
export function pieceShed(
  db: Pick<Db, "shipPieceShed">,
  shipId: string,
  piece: string,
): Bill {
  const row = db.shipPieceShed.key.find(keyOf(shipId, piece));
  return row ? (JSON.parse(row.billJson) as Bill) : {};
}

/** The material of its repair is paid: the piece is whole again. */
export function forgetShed(
  db: Pick<Db, "shipPieceShed">,
  shipId: string,
  piece: string,
) {
  db.shipPieceShed.key.delete(keyOf(shipId, piece));
}

/** True when `kits` patch kits hold strictly more material (units and value) than `scrap`. */
export function kitsCoverScrap(kits: number, scrap: Readonly<Bill>): boolean {
  if (!Number.isFinite(kits) || kits <= 0) return false;
  const recipe = REPAIR_RECIPES[REPAIR_PATCH_KIT_ITEM_ID];
  const kitUnits =
    Object.values(recipe.inputs).reduce((sum, n) => sum + n, 0) / recipe.output;
  const kitValue =
    Object.entries(recipe.inputs).reduce(
      (sum, [id, n]) => sum + n * (shipMaterialPrice(id) ?? 0),
      0,
    ) / recipe.output;
  const scrapUnits = Object.values(scrap).reduce((sum, n) => sum + n, 0);
  const scrapValue = Object.entries(scrap).reduce(
    (sum, [id, n]) => sum + n * (shipMaterialPrice(id) ?? 0),
    0,
  );
  return kits * kitUnits > scrapUnits && kits * kitValue > scrapValue;
}

/**
 * Record patch kits spent repairing a hull voxel. When that metre of hull edge has no
 * remaining damaged voxels and the kits spent on it hold more material than its shed scrap
 * (`pieceShed`), call `forgetShed` so it may shed again; otherwise leave the shed record.
 */
export function noteHullRepair(
  ctx: Pick<Context, "db">,
  shipId: string,
  coord: VoxelCoord,
  kitsSpent: number,
): boolean {
  if (!ctx.db.shipPieceShed || kitsSpent <= 0) return false;
  const binding = shipPrefabBinding(ctx.db, shipId);
  if (!binding) return false;
  const [cx, cy] = voxelToMetresCenter(coord);
  const piece = hullPiece(binding.doc, [cx, cy]);
  cleanMarks(
    ctx.db,
    shipId,
    (m) => m.kind === "hull" && hullPiece(binding.doc, [m.x, m.y]) === piece,
  );
  const key = keyOf(shipId, piece);
  const row = ctx.db.shipPieceShed.key.find(key);
  if (!row) return false;
  const totalKits = (row.kitsSpent ?? 0) + kitsSpent;
  const stillDamaged = ctx.db.shipVoxelDamage?.by_ship
    ? [...ctx.db.shipVoxelDamage.by_ship.filter(shipId)].some((r) => {
        const [rx, ry] = voxelToMetresCenter(r);
        return hullPiece(binding.doc, [rx, ry]) === piece;
      })
    : false;
  if (
    !stillDamaged &&
    kitsCoverScrap(totalKits, pieceShed(ctx.db, shipId, piece))
  ) {
    forgetShed(ctx.db, shipId, piece);
    return true;
  }
  ctx.db.shipPieceShed.key.update({ ...row, kitsSpent: totalKits });
  return false;
}

/**
 * Record patch kits spent repairing a damaged ship mount (`mount:<id>`). When
 * cumulative paid kits hold strictly more material (units and value) than the
 * scrap shed by that mount (`pieceShed`), call `forgetShed` so it may shed
 * again if destroyed later; otherwise retain the shed record (#422).
 */
export function noteMountRepair(
  ctx: Pick<Context, "db">,
  shipId: string,
  piece: string,
  kitsSpent: number,
): boolean {
  if (!ctx.db.shipPieceShed || kitsSpent <= 0) return false;
  const key = keyOf(shipId, piece);
  const row = ctx.db.shipPieceShed.key.find(key);
  if (!row) return false;
  const totalKits = (row.kitsSpent ?? 0) + kitsSpent;
  if (kitsCoverScrap(totalKits, pieceShed(ctx.db, shipId, piece))) {
    forgetShed(ctx.db, shipId, piece);
    return true;
  }
  ctx.db.shipPieceShed.key.update({ ...row, kitsSpent: totalKits });
  return false;
}

/** From a place in the ship straight out of its hull, and a little further. */
export function outsideHull(
  { hull, radiusM }: Pick<EvaShipModel, "hull" | "radiusM">,
  [x, y]: readonly [number, number],
): P2 {
  const from = Math.hypot(x, y);
  const [dx, dy] = from > 0.5 ? [x / from, y / from] : [1, 0];
  let edge = from;
  for (let r = from; r <= radiusM; r += 0.5)
    if (hullSurfaceAt({ hull }, [dx * r, dy * r]) !== undefined) edge = r;
  return [dx * (edge + GAP_M), dy * (edge + GAP_M)];
}

function shed(
  ctx: Context,
  shipId: string,
  binding: Binding,
  at: () => readonly [number, number],
  add: Bill,
  kind: DebrisKind,
) {
  const kg = Object.values(add).reduce((sum, n) => sum + n, 0);
  const pending = ctx.db.scrapPending.shipId.find(shipId);
  if (pending) {
    const billJson = JSON.stringify(addBill(JSON.parse(pending.billJson), add));
    const debris = writeDebris(
      addDebris(readDebris(pending.debris), { [kind]: kg }),
    );
    ctx.db.scrapPending.shipId.update({ ...pending, billJson, debris });
    return;
  }
  const pose = shipMotionOf(ctx.db, shipId);
  if (!pose?.systemId) return;
  const [x, y] = shipToWorld(pose, outsideHull(binding.eva, at()));
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  ctx.db.scrapPending.insert({
    shipId,
    dueMicros: ctx.timestamp.microsSinceUnixEpoch + GATHER_MICROS,
    systemId: pose.systemId,
    x,
    y,
    sourceName: `${ctx.db.ship.id.find(shipId)?.name || "Ship"} Scrap`,
    theme: binding.doc.theme,
    billJson: JSON.stringify(add),
    debris: writeDebris({ [kind]: kg }),
  });
}

const share = (bill: Readonly<Bill>, part = 1): Bill =>
  Object.fromEntries(
    Object.entries(bill)
      .map(([id, n]) => [id, Math.round(n * RECOVERY.hull * part)] as const)
      .filter(([, n]) => n > 0),
  );

/** A hole in the hull's edge. Four of them side by side are a metre of hull. */
export function shedHull(
  ctx: Context,
  shipId: string,
  binding: Binding,
  local: P2,
) {
  if (!ctx.db.shipPieceShed) return;
  const piece = hullPiece(binding.doc, local),
    key = keyOf(shipId, piece),
    row = ctx.db.shipPieceShed.key.find(key);
  if (row && row.cells >= HOLES_PER_METRE) return;
  const cells = (row?.cells ?? 0) + 1;
  const heightM = hullSurfaceAt(binding.eva, local);
  if (heightM === undefined) return;
  const before: Bill = row ? JSON.parse(row.billJson) : {},
    now = share(
      STRUCTURE_MATERIALS.hullEdge(1, heightM),
      cells / HOLES_PER_METRE,
    ),
    next = {
      key,
      shipId,
      piece,
      cells,
      billJson: JSON.stringify(now),
      kitsSpent: row?.kitsSpent ?? 0,
    };
  if (row) ctx.db.shipPieceShed.key.update(next);
  else ctx.db.shipPieceShed.insert(next);
  const add = addBill({ ...now }, before, -1);
  if (!Object.keys(add).length) return;
  const [ox, oy] = prefabOrigin(binding.doc),
    [tx, ty] = [local[1] + ox, oy - local[0]],
    glazed = binding.doc.edges.some(
      ({ type, a, b }) =>
        type.startsWith("canopy") &&
        Math.hypot((a[0] + b[0]) / 2 - tx, (a[1] + b[1]) / 2 - ty) < 1,
    );
  shed(ctx, shipId, binding, () => local, add, glazed ? "glass" : "hull");
}

/** A shot must never fail because a new kind of part has no material yet. */
function materialsOf(part: { id: string; massKg: number }): Bill {
  try {
    return partMaterials(part.id, part.massKg);
  } catch {
    return {};
  }
}

/** A part (`mount:<id>`) is destroyed. */
export function shedPart(
  ctx: Context,
  shipId: string,
  binding: Binding,
  piece: string,
  componentId: string,
) {
  if (!ctx.db.shipPieceShed) return;
  const key = keyOf(shipId, piece),
    part = binding.catalog.get(componentId);
  if (!part || ctx.db.shipPieceShed.key.find(key)) return;
  const add = share(materialsOf(part));
  ctx.db.shipPieceShed.insert({
    key,
    shipId,
    piece,
    cells: 0,
    billJson: JSON.stringify(add),
    kitsSpent: 0,
  });
  if (!Object.keys(add).length) return;
  shed(
    ctx,
    shipId,
    binding,
    () => {
      const object = prefabShipObjects(binding.doc, binding.catalog).find(
        ({ id }) => id === piece,
      );
      return object
        ? planToShipMetres(binding.doc)([
            (object.min[0] + object.max[0]) / 2,
            (object.min[1] + object.max[1]) / 2,
          ])
        : [0, 0];
    },
    add,
    debrisKindOf(part.id),
  );
}

/** Each world step: what was shot off a moment ago now lies in space. */
export function dropScrap(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const due = [];
  for (const row of ctx.db.scrapPending.iter())
    if (row.dueMicros <= now && due.push(row) >= SHIPS_PER_STEP) break;
  let left = ROWS_PER_STEP;
  for (const row of due) {
    if (left <= 0) break;
    // Plates and frames that were shot off are scrap: a recycler makes metal of them (#1045).
    const kg = Object.values(JSON.parse(row.billJson) as Bill).reduce(
      (sum, n) => sum + n,
      0,
    );
    const { rest, rows } = layScrap(
      ctx,
      { ...row, sourceId: row.shipId },
      { [SCRAP]: kg },
      left,
    );
    left -= rows;
    if (Object.keys(rest).length)
      ctx.db.scrapPending.shipId.update({
        ...row,
        billJson: JSON.stringify(rest),
        // The pile has it already.
        debris: "",
      });
    else ctx.db.scrapPending.shipId.delete(row.shipId);
  }
}

/** Only on the transition from working to broken, for a public station. */
export function shedStationGun(
  ctx: Context,
  host: {
    stationId: string;
    systemId: string;
    x: number;
    y: number;
    heading: number;
  },
  part: { id: string; massKg: number },
  at: readonly [number, number],
) {
  const bill = share(materialsOf(part));
  if (!Object.keys(bill).length) return;
  const [x, y] = shipToWorld({ ...host, vx: 0, vy: 0, omega: 0 }, at);
  const kg = Object.values(bill).reduce((a, b) => a + b, 0);
  layScrap(
    ctx,
    {
      sourceId: "station:" + host.stationId,
      sourceName: "Gun scrap",
      systemId: host.systemId,
      x,
      y,
      theme: "",
      debris: writeDebris({ [debrisKindOf(part.id)]: kg }),
    },
    bill,
    ROWS_PER_STEP,
  );
}
