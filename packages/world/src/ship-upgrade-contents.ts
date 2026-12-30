/**
 * What is in a ship when an operator upgrades it in place (#1605): an account of everything of worth
 * aboard, the rounds of the magazines that the newer plan has no more, and the people.
 */
import { mostCrates } from "./player-shares";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import {
  isQuantumTankPart,
  isJumpDrivePart,
} from "@sidereal/content/jump-parts";
import {
  prefabCargoGrids,
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { FIRST_CRATES } from "@sidereal/sim/first-crate";
import type { PlannedStockItem } from "./ship-cargo-operator";
import {
  cargoContainerCollision,
  cargoContainerSpec,
  cargoFootprintForRotation,
  projectCargoFootprintToShipLocal,
  validateCargoDeckPlacement,
  validateCargoGridPlacement,
} from "@sidereal/sim/cargo-containers";
import {
  canOccupyDeck,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import { standsOnCargoGrid } from "@sidereal/sim/grid-storage";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { goodsInBay } from "@sidereal/sim/repair-drones";
import { ammoCapacity, ammoStore } from "@sidereal/sim/ship-ammo-store";
import { shipAmmoItemId } from "@sidereal/content/ship-ammunition";
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import { crateSealed, polygonsOverlapFloorGoods } from "./cargo-in-beam";
import { legacyAmmoGrid } from "./ammo-cargo";
import { isTestCopy } from "./armoury";
import { MAX_CONTAINERS_PER_SHIP } from "./cargo-containers";
import { saveCharacter } from "./character-place";
import { commitFlightCharacter } from "./construction-flight-dirty";
import type world from "./index";
import { itemDefinitions } from "./item-definitions";
import {
  ammoBoxes,
  loadRounds,
  markEmpty,
  missingIn,
  roundsIn,
  settleAmmoStores,
} from "./ship-ammo-stores";
import {
  planContainerReturn,
  putGoods,
  type PlannedReturnOp,
} from "./ship-build-queue";
import { readShipArmament } from "./ship-mount-activation";
import { devicesOf, tanksOf } from "./ship-running";
import { commitPiece } from "./ship-stores-fit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Character = NonNullable<ReturnType<Db["character"]["id"]["find"]>>;
type Instance = NonNullable<
  ReturnType<Db["constructionInstance"]["id"]["find"]>
>;
type CargoRow = NonNullable<ReturnType<Db["shipCargoContainer"]["id"]["find"]>>;
type Point = [number, number];
type Goods = Record<string, number>;

const BODY_M = 0.3;
const EPS = 1e-6;
const round = (n: number) => Math.round(n * 1e6) / 1e6;
const add = (into: Goods, id: string, n: number) => {
  if (n) into[id] = round((into[id] ?? 0) + n);
};
const sorted = (goods: Goods): Goods =>
  Object.fromEntries(
    Object.entries(goods)
      .filter(([, n]) => n !== 0)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

/** Kits and parts in the drone bays. */
const stockIn = (db: Context["db"], shipId: string) =>
  [...db.shipRepairBay.by_ship.filter(shipId)].flatMap(
    ({ mountId, stateJson }) =>
      Object.entries(goodsInBay(JSON.parse(stateJson))).map(
        ([definitionId, quantity]) => ({
          ...{ definitionId, quantity },
          mountId: mountId.slice("mount:".length),
        }),
      ),
  );
/** Everything of worth aboard, and the credits of the owner. Rounds that were fired and still lie in
 * their stack do not count. */
export function shipAccount(
  ctx: Context,
  shipId: string,
  ownerId: string,
  stored?: ReadonlySet<string>,
) {
  const { db } = ctx,
    goods: Goods = {},
    liquidsL: Goods = {},
    rounds = new Set(ammoBoxes(db, shipId).values());
  for (const box of [...db.inventoryContainer.iter()]) {
    if ((box.shipId !== shipId && !stored?.has(box.id)) || rounds.has(box.id))
      continue;
    add(liquidsL, box.liquidType, box.amountLitres);
    for (const item of db.inventoryItem.by_container.filter(box.id))
      add(goods, item.definitionId, item.quantity ?? 1);
  }
  for (const { definitionId, quantity } of [
    ...roundsIn(ctx, shipId),
    ...stockIn(db, shipId),
  ])
    add(goods, definitionId, quantity);
  const total = (list: readonly number[]) =>
    round(list.reduce((sum, n) => sum + n, 0));
  const cells = [...db.shipVoxelDamage.by_ship.filter(shipId)];
  return {
    goods: sorted(goods),
    liquidsL: sorted(liquidsL),
    fuelL: total(tanksOf(db, shipId).map((t) => t.remainingL)),
    quantumFuelL: round(db.shipJumpDrive?.shipId.find(shipId)?.fuelL ?? 0),
    chargeKwh: total(devicesOf(db, shipId).map((d) => d.energyJ / 3_600_000)),
    credits: `${db.characterWallet?.characterId.find(ownerId)?.credits ?? 0n}`,
    damage: {
      parts: Object.fromEntries(
        [...db.shipComponentDamage.by_ship.filter(shipId)]
          .map((d) => [d.objectId, `${round(d.hp)} of ${d.maxHp}`] as const)
          .sort(([a], [b]) => (a < b ? -1 : 1)),
      ),
      hullCells: cells.length,
      hullLost: total(cells.map((c) => 1 - c.integrity)),
      scrapShed: [...db.shipPieceShed.by_ship.filter(shipId)].length,
    },
  };
}
export type ShipAccount = ReturnType<typeof shipAccount>;

/** What is not there any more or is there out of nothing. New tanks and batteries may add to fuel and
 * charge, everything else is the same. */
export function accountFaults(before: ShipAccount, after: ShipAccount) {
  const faults: string[] = [];
  for (const kind of ["goods", "liquidsL"] as const)
    for (const id of new Set([
      ...Object.keys(before[kind]),
      ...Object.keys(after[kind]),
    ])) {
      const [was, is] = [before[kind][id] ?? 0, after[kind][id] ?? 0];
      if (Math.abs(was - is) > EPS) faults.push(`${id}: ${was} -> ${is}`);
    }
  for (const kind of ["fuelL", "quantumFuelL", "chargeKwh"] as const)
    if (after[kind] < before[kind] - EPS)
      faults.push(`${kind}: ${before[kind]} -> ${after[kind]}`);
  for (const kind of ["credits", "damage"] as const) {
    const [was, is] = [before, after].map((a) => JSON.stringify(a[kind]));
    if (was !== is) faults.push(`${kind}: ${was} -> ${is}`);
  }
  return faults;
}

const partAt = (doc: ShipPrefabDocumentV1, mountId: string) =>
  doc.mounts.find((m) => m.id === mountId)?.component;
/** Damage, fuel and charge stay with their part. What would go with one is refused by name. */
export function partsWithSomething(
  ctx: Context,
  shipId: string,
  source: ShipPrefabDocumentV1,
  target: ShipPrefabDocumentV1,
  catalogRevision: string,
) {
  const { db } = ctx,
    refusals: string[] = [],
    goes = (objectId: string) => {
      const id = objectId.slice("mount:".length);
      return partAt(source, id) !== partAt(target, id);
    };
  for (const d of db.shipComponentDamage.by_ship.filter(shipId))
    if (goes(d.objectId))
      refusals.push(
        `${d.objectId} is damaged and is not in the newer plan; repair it first`,
      );
  if (
    ([...db.shipVoxelDamage.by_ship.filter(shipId)].length ||
      [...db.shipPieceShed.by_ship.filter(shipId)].length) &&
    JSON.stringify(source.volumes) !== JSON.stringify(target.volumes)
  )
    refusals.push(
      "the hull is damaged and has another shape in the newer plan; repair it first",
    );
  // Another tank comes full, as every tank that is issued with a ship.
  const inTank = new Map(tanksOf(db, shipId).map((t) => [t.id, t.remainingL])),
    goneL = devicesOf(db, shipId)
      .filter(({ mountId }) => goes(mountId))
      .reduce((sum, { id }) => sum + (inTank.get(id) ?? 0), 0),
    newL = target.mounts
      .filter(({ id }) => goes(`mount:${id}`))
      .reduce(
        (sum, { component }) =>
          sum +
          (prefabComponentDefinition(component, catalogRevision)?.fluids
            .fuelCapacityL ?? 0),
        0,
      );
  if (goneL > newL + EPS)
    refusals.push(
      `${round(goneL - newL)} l of fuel have no tank in the newer plan`,
    );
  const fuel = db.shipJumpDrive?.shipId.find(shipId)?.fuelL ?? 0,
    tankOf = (doc: ShipPrefabDocumentV1) =>
      doc.mounts.find((m) => isQuantumTankPart(m.component))?.component;
  if (fuel > 0 && tankOf(source) !== tankOf(target))
    refusals.push(
      `the quantum tank with ${round(fuel)} l in it is another one in the newer plan`,
    );
  const drive = db.shipJumpDrive?.shipId.find(shipId);
  if (
    drive &&
    drive.phase !== "standby" &&
    source.mounts.some((m) => isJumpDrivePart(m.component))
  )
    refusals.push("the jump drive is at work");
  return refusals;
}

/** The deck of the newer plan, with everything that stands on it. */
export interface UpgradeDeck {
  shipId: string;
  deckId: string;
  target: ShipPrefabDocumentV1;
  catalogRevision: string;
  bounds: Parameters<typeof validateCargoGridPlacement>[0]["bounds"];
  clearHeightM: number;
  floorZM: number;
  protectedSegments: Parameters<
    typeof validateCargoDeckPlacement
  >[0]["protectedSegments"];
  /** Without crates. */
  frame: DeckCollisionFrame;
  crates: readonly CargoRow[];
  /** The storage of crates that came with the ship and stand beside the grid. */
  otherCrates: readonly string[];
  /** Whom a new crate must not be put on. */
  people: readonly Point[];
  /** Staged floor goods that a new crate must not cover or cut off. */
  floorGoods?: readonly Point[];
  /** What one gets to on foot when these crates stand there too. */
  reached(frame: DeckCollisionFrame, crates: readonly CargoRow[]): Set<string>;
}
interface NewCrate {
  row: Omit<CargoRow, "id" | "updatedMicros">;
  inside: { items: PlannedStockItem[] };
}

/** Room for one more crate on a cargo grid, where it is in nobody's way. */
export function findPlace(
  deck: UpgradeDeck,
  sizeClass: string,
  taken: readonly CargoRow[],
): CargoRow | undefined {
  const origin = prefabOrigin(deck.target),
    now = cargoContainerCollision(deck.frame, taken, origin);
  let before: Set<string> | undefined;
  for (const { rect } of prefabCargoGrids(deck.target, 0))
    for (const quarterTurns of [0, 1]) {
      const { width, height } = cargoFootprintForRotation(
        cargoContainerSpec(sizeClass)!,
        quarterTurns,
      )!;
      for (let y = rect[1]!; y + height <= rect[3]! + EPS; y += 0.5)
        for (let x = rect[0]!; x + width <= rect[2]! + EPS; x += 0.5) {
          const grid = validateCargoGridPlacement({
            ...{ deckId: deck.deckId, sizeClass, x, y, quarterTurns },
            bounds: deck.bounds,
            existing: taken,
            deckClearHeightM: deck.clearHeightM,
          });
          if (!grid.ok || grid.baseZM !== 0) continue;
          const at = projectCargoFootprintToShipLocal({
            ...{ x, y, width, height, quarterTurns },
            prefabOriginM: origin,
          });
          if (
            deck.floorGoods?.length &&
            polygonsOverlapFloorGoods([at.polygonM], deck.floorGoods)
          )
            continue;
          if (
            !validateCargoDeckPlacement({
              cellPolygonM: at.cellPolygonM,
              polygonM: at.polygonM,
              approachesM: at.approachesM,
              frame: now,
              supportHeightM: deck.floorZM,
              crewPositionsM: deck.people,
              protectedSegments: deck.protectedSegments,
            }).ok
          )
            continue;
          const row: CargoRow = {
            id: `new-${taken.length}`,
            shipId: deck.shipId,
            deckId: deck.deckId,
            ...{ sizeClass, x, y, baseZM: 0, quarterTurns },
            label: cargoContainerSpec(sizeClass)!.displayName,
            revision: 1n,
            updatedMicros: 0n,
          };
          before ??= deck.reached(now, taken);
          const crates = [...taken, row],
            afterFrame = cargoContainerCollision(deck.frame, crates, origin),
            after = deck.reached(afterFrame, crates);
          if (
            !after.has(`crate ${row.id}`) ||
            ![...before].every((id) => after.has(id))
          )
            continue;
          // Ensure every previously placed floor crate still passes full
          // deck placement (discrete approach + clear access ray) once `row` is added.
          const approachesKept = taken.every((existing) => {
            if (existing.baseZM > EPS) return true;
            const existingSpec = cargoContainerSpec(existing.sizeClass);
            if (!existingSpec) return true;
            const fp = cargoFootprintForRotation(
              existingSpec,
              existing.quarterTurns,
            );
            if (!fp) return true;
            const proj = projectCargoFootprintToShipLocal({
              x: existing.x,
              y: existing.y,
              width: fp.width,
              height: fp.height,
              quarterTurns: existing.quarterTurns,
              prefabOriginM: origin,
            });
            return validateCargoDeckPlacement({
              containerId: existing.id,
              cellPolygonM: proj.cellPolygonM,
              polygonM: proj.polygonM,
              approachesM: proj.approachesM,
              frame: afterFrame,
              supportHeightM: deck.floorZM,
              crewPositionsM: deck.people,
              protectedSegments: deck.protectedSegments,
            }).ok;
          });
          if (approachesKept) return row;
        }
    }
  return undefined;
}

/** Where the rounds go that lie in a gun or a magazine which the newer plan does not have, and the kits
 * and parts of a drone bay that it does not have: into the
 * weapons, then into the crates on the cargo grid, then into new crates there. A crate beside the grid
 * is the last resort: no gun is filled from it. */
export function planRounds(
  ctx: Context,
  source: ShipPrefabDocumentV1,
  deck: UpgradeDeck,
) {
  const { db } = ctx,
    { shipId, target } = deck,
    rig = readShipArmament(ctx, shipId),
    boxes = ammoBoxes(db, shipId),
    refusals: string[] = [],
    partOf = (mountId: string) => {
      const component = partAt(target, mountId);
      return component
        ? prefabComponentDefinition(component, deck.catalogRevision)
        : undefined;
    },
    storeOf = (mountId: string) => {
      const part = partOf(mountId);
      return part && ammoStore(part);
    },
    stays = (mountId: string) => {
      const box = boxes.get(mountId),
        store = storeOf(mountId);
      return (
        !!store &&
        partAt(source, mountId) === partAt(target, mountId) &&
        (!box ||
          db.inventoryContainerSlotPolicy.containerId.find(box)?.policyJson ===
            JSON.stringify(store.policy))
      );
    };
  const from = [
      ...roundsIn(ctx, shipId).filter((r) => !stays(r.mountId)),
      ...stockIn(db, shipId).filter(
        ({ mountId: id }) => partAt(source, id) !== partAt(target, id),
      ),
    ],
    left: Goods = {};
  for (const r of from) add(left, r.definitionId, r.quantity);
  for (const [mountId, box] of boxes)
    if (
      !stays(mountId) &&
      [...db.inventoryItem.by_container.filter(box)].some((i) =>
        isTestCopy(ctx, i.id),
      )
    )
      refusals.push(`${mountId} has test rounds in it; take them out first`);
  const take = (id: string, most: number) => {
    const n = Math.min(most, left[id] ?? 0);
    if (n > 0) left[id]! -= n;
    return Math.max(0, n);
  };

  const mounts = target.mounts
      .filter((m) => storeOf(m.id))
      .map((m) => m.id)
      .sort(
        (a, b) =>
          Number(!!partOf(a)!.magazine) - Number(!!partOf(b)!.magazine) ||
          (a < b ? -1 : 1),
      ),
    empty = mounts.filter((id) => !stays(id)),
    parts: { mountId: string; rounds: Goods }[] = [];
  for (const mountId of mounts) {
    const part = partOf(mountId)!,
      box = stays(mountId) ? boxes.get(mountId) : undefined,
      missing =
        box && rig
          ? missingIn(db, rig, mountId, box)
          : part.weapon?.ammoType && !part.magazine
            ? new Map([
                [
                  shipAmmoItemId(part.weapon.ammoType),
                  ammoCapacity(
                    ammoStore(part)!,
                    shipAmmoItemId(part.weapon.ammoType),
                  ),
                ],
              ])
            : new Map<string, number>();
    const rounds: Goods = {};
    for (const [id, n] of missing) add(rounds, id, take(id, n));
    if (Object.keys(rounds).length) parts.push({ mountId, rounds });
  }

  // Plan against existing and prospective dry grids with the same item
  // definitions, stack limits, rotation and mass checks. Preview never writes.
  const defs = itemDefinitions(ctx);
  const fit = (containers: Parameters<typeof planContainerReturn>[2]) => {
    const fits = sorted(left);
    for (;;) {
      const plan = planContainerReturn(ctx, defs, containers, fits);
      if (plan.ok) return { fits, ops: plan.ops };
      fits[plan.definitionId]! -= plan.missing;
    }
  };
  const inCrates: PlannedReturnOp[] = [],
    fill = (ids: readonly string[]) => {
      const plain = ids.flatMap((id) => {
        const restoredGrid = legacyAmmoGrid(db, id)?.grid;
        if (
          !restoredGrid &&
          db.inventoryContainerSlotPolicy.containerId.find(id)
        )
          return [];
        return [{ id, isShip: true, restoredGrid }];
      });
      if (!plain.length) return;
      const { fits, ops } = fit(plain);
      inCrates.push(...ops);
      for (const [id, n] of Object.entries(fits)) take(id, n);
    };
  fill(
    deck.crates
      .filter(
        (crate) =>
          standsOnCargoGrid(target, 0, crate) &&
          !crateSealed(db, crate.id) &&
          cargoContainerSpec(crate.sizeClass)?.freightKind === "dry",
      )
      .map(({ id }) => id),
  );

  const newCrates: NewCrate[] = [],
    taken = [...deck.crates];
  for (;;) {
    const rest = sorted(left);
    if (!Object.keys(rest).length) break;
    const packed = FIRST_CRATES.map(({ sizeClass }) => {
      const {
        gridWidth: width,
        gridHeight: height,
        maxMassKg,
      } = cargoContainerSpec(sizeClass)!;
      const { fits, ops } = fit([
        { id: "", isShip: true, emptyGrid: { width, height, maxMassKg } },
      ]);
      const items = ops.map((op) => {
        if (op.kind !== "insert")
          throw Error("Cannot merge into an empty crate");
        const { definitionId, x, y, rotated, quantity } = op;
        return { definitionId, x, y, rotated, quantity };
      });
      return {
        sizeClass,
        items,
        whole: Object.keys(rest).every((id) => fits[id] === rest[id]),
      };
    }).filter((p) => p.items.length);
    let row: CargoRow | undefined;
    const choice = [
      ...packed.filter((p) => p.whole).reverse(),
      ...packed.filter((p) => !p.whole),
    ].find((p) => (row = findPlace(deck, p.sizeClass, taken)));
    if (!choice || !row) {
      fill(deck.otherCrates);
      const over = Object.entries(sorted(left)).map(([id, n]) => `${n} ${id}`);
      if (over.length)
        refusals.push(
          `no room on the cargo grid for ${over.join(", ")} out of the magazines; clear the grid or take them out first`,
        );
      break;
    }
    taken.push(row);
    const { id: _, updatedMicros: __, ...place } = row;
    newCrates.push({ row: place, inside: { items: choice.items } });
    for (const { definitionId, quantity } of choice.items)
      take(definitionId, quantity);
  }
  if (
    taken.length > MAX_CONTAINERS_PER_SHIP ||
    db.shipCargoContainer.count() + BigInt(newCrates.length) > mostCrates()
  )
    refusals.push("there are too many crates");
  return { refusals, from, empty, parts, inCrates, newCrates, taken };
}
export type RoundsPlan = ReturnType<typeof planRounds>;

/** After the ship was built anew: its boxes for rounds go with their parts, and the rounds of those
 * that are gone go where the plan says. */
export function moveRounds(
  ctx: Context,
  actor: Character | undefined,
  instance: Instance,
  plan: RoundsPlan,
) {
  const { db } = ctx,
    S = instance.id,
    gone = [...ammoBoxes(db, S).keys()].filter(
      (id) =>
        plan.empty.includes(id) || plan.from.some((r) => r.mountId === id),
    );
  // What is new comes without a round in it.
  for (const id of plan.empty) markEmpty(db, mountSlotKey(S, id));
  settleAmmoStores(ctx, S, { gone });
  for (const id of gone) {
    const slot = mountSlotKey(S, id);
    db.shipReserve.key.delete(slot);
    for (const row of [...db.shipAmmoSpent.by_slot.filter(slot)])
      db.shipAmmoSpent.key.delete(row.key);
  }
  const rig = readShipArmament(ctx, S),
    boxes = ammoBoxes(db, S);
  for (const { mountId, rounds } of plan.parts)
    if (rig && boxes.has(mountId))
      loadRounds(
        ctx,
        rig,
        mountId,
        boxes.get(mountId)!,
        (id) => rounds[id] ?? 0,
      );
  if (plan.inCrates.length) {
    if (!actor) throw Error("No owner for crate returns");
    putGoods(ctx, actor, S, plan.inCrates);
  }
  const rows = plan.newCrates.map(({ row }) => ({
    ...row,
    id: ctx.newUuidV4().toString(),
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  }));
  for (const row of rows) db.shipCargoContainer.insert(row);
  rows.forEach((row, i) =>
    commitPiece(
      ctx,
      instance,
      row,
      itemDefinitions(ctx),
      plan.newCrates[i]!.inside,
    ),
  );
  return rows.map(({ id }) => id);
}

/** Where everybody aboard stands afterwards: where they are, or on the nearest free floor. */
export function planPeople(
  ctx: Context,
  shipId: string,
  deckId: string,
  frame: DeckCollisionFrame,
  spawn: Point,
) {
  const free = (position: Point) =>
    canOccupyDeck(frame, { shipId, deckId, position }, BODY_M);
  return [...ctx.db.character.by_ship.filter(shipId)]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((c) => {
      const from: Point = [c.localX, c.localY];
      let to = free(from) ? from : undefined;
      for (let r = 1; !to && r <= 16; r++) {
        const ring: Point[] = [];
        for (let i = -r; i <= r; i++)
          for (let j = -r; j <= r; j++)
            if (Math.max(Math.abs(i), Math.abs(j)) === r)
              ring.push([round(from[0] + i / 4), round(from[1] + j / 4)]);
        to = ring
          .sort(
            (a, b) =>
              Math.hypot(a[0] - from[0], a[1] - from[1]) -
              Math.hypot(b[0] - from[0], b[1] - from[1]),
          )
          .find(free);
      }
      return { characterId: c.id, fromM: from, toM: to ?? spawn };
    });
}
export function settlePeople(
  ctx: Context,
  people: ReturnType<typeof planPeople>,
) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch;
  for (const { characterId, toM } of people) {
    const c = db.character.id.find(characterId)!;
    if (c.localX !== toM[0] || c.localY !== toM[1])
      commitFlightCharacter(
        ctx,
        { ...c, localX: toM[0], localY: toM[1], sprinting: false },
        (row) => saveCharacter(ctx, row),
      );
    const input = db.input.characterId.find(characterId);
    if (input)
      db.input.characterId.update({
        ...input,
        ...{ throttle: 0, turn: 0, dx: 0, dy: 0, sprint: false, brake: false },
        ...{
          updatedMicros: now,
          walkOwedMicros: 0n,
          walkDueMicros: 0n,
          walkFloorId: "",
        },
      });
  }
}

/** Invitations aboard, and the way back of whoever is on another ship, name the ship as it was. */
export function followRevision(ctx: Context, instance: Instance) {
  const { db } = ctx,
    { id: S, revision, blueprintSha256 } = instance;
  for (const grant of [...db.constructionPassengerGrant.by_ship.filter(S)])
    db.constructionPassengerGrant.id.update({
      ...grant,
      instanceRevision: revision,
    });
  for (const visit of [...db.constructionPassengerVisit.iter()])
    if (visit.sourceShipId === S)
      db.constructionPassengerVisit.characterId.update({
        ...visit,
        sourceInstanceRevision: revision,
        sourceSha256: blueprintSha256,
        sourceX: instance.spawnX,
        sourceY: instance.spawnY,
      });
}
