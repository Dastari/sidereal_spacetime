/**
 * Operator-only, additive stores fit for a live prefab ship (#186, deployment identity).
 *
 * Adds empty cargo crates to the cargo grids, stocked suit lockers along the airlock wall and one
 * finite suit propellant tank to an installed Bastion r6, without a reinstall or pin change. Every
 * piece is an ordinary `ship_cargo_container`, so collision, crew access, mass and moving follow
 * the existing rules. Existing cargo stays in place. A repeat fit can reconcile legacy dry storage limits.
 *
 * The caller chooses no coordinates. Free space is searched in a fixed order against current
 * collision, including crates the crew has moved, and each piece is rejected if it would close the
 * last standing approach to other cargo or storage, or the front of a door panel. The fit commits
 * completely or not at all. A repeat fit only reconciles capacity, so lockers are not restocked
 * and the tank is not refilled under a new operation ID.
 */
import { mostCrates } from "./player-shares";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import type { CargoContainerSizeClass } from "@sidereal/content/cargo-containers";
import { CREW_WARDROBE_KITS } from "@sidereal/content/crew-wardrobe";
import {
  prefabCargoGrids,
  planRectsOverlap,
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  cargoContainerCollision,
  cargoContainerSpec,
  cargoFootprintForRotation,
  hasClearCargoApproachToFootprint,
  projectCargoFootprintToShipLocal,
  validateCargoGridPlacement,
  verticallyDisjointCargoObstacleIds,
} from "@sidereal/sim/cargo-containers";
import { jumpDriveFootprints } from "@sidereal/sim/jump-drive-place";
import { FIRST_CRATES } from "@sidereal/sim/first-crate";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import {
  buildSuitLockerPolicy,
  planSlotPolicyStock,
  type ContainerSlotPolicy,
} from "@sidereal/sim/inventory-slot-policy";
import { PREFAB_DECK_ID } from "@sidereal/sim/prefab-construction";
import {
  MAX_CONTAINERS_PER_SHIP,
  deckCargoGridBounds,
  deckClearHeightM,
  resolveShipLocalCargoPlacement,
} from "./cargo-containers";
import { constructionCollision } from "./construction-doors";
import { waysAround } from "./crate-ways";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { GAME_OWNED_TEMPLATE_NAMESPACE } from "./game-ship-access-authority";
import { itemDefinitions } from "./item-definitions";
import { FED_BASTION_REPAIR_PIN } from "./prefab-ship-pins";
import { prefabCargoSockets } from "@sidereal/sim/prefab-cargo-sockets";
import { furnishingState } from "./ship-furnishings-tables";
import {
  STOCKED_CARGO_GRID,
  insertShipStock,
  type PlannedStockItem,
} from "./ship-cargo-operator";
import { floorGoodsBlockedByPolygons, placeKeptForBeam } from "./cargo-in-beam";
import { shipPrefabBinding } from "./ship-logic";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";

type Context = ReducerCtx<InferSchema<typeof world>>;
type InstanceRow = NonNullable<
  ReturnType<Context["db"]["constructionInstance"]["id"]["find"]>
>;
type CargoRow = NonNullable<
  ReturnType<Context["db"]["shipCargoContainer"]["id"]["find"]>
>;
type P2 = readonly [number, number];

const KIND = "fit-ship-stores";
export const BASTION_STORES_FIT = "bastion-stores-v1";
export const CREW_RADIUS_M = 0.3;

interface Piece {
  readonly sizeClass: CargoContainerSizeClass;
  readonly label: string;
  /** Offset from the stack corner in deck metres. The first piece must stand on the deck. */
  readonly at?: P2;
}
interface Stack {
  readonly key: string;
  readonly pieces: readonly Piece[];
  readonly quarterTurns: number;
  /** Candidate stack corners in plan metres, in preference order. */
  readonly candidates: readonly P2[];
  /** Every piece must stay inside this plan rectangle. */
  readonly within: readonly [number, number, number, number];
  /** It may stand on a crate that is already aboard. */
  readonly onCrates?: boolean;
}

const STARBOARD: readonly (readonly Piece[])[] = [
  [{ sizeClass: "cargo-crate-large", label: "Large crate" }],
  [
    { sizeClass: "cargo-crate-medium", label: "Medium crate" },
    { sizeClass: "cargo-crate-flat", label: "Flat crate" },
    { sizeClass: "cargo-crate-quarter", label: "Quarter crate", at: [1, 0] },
  ],
  [{ sizeClass: "cargo-crate-tall", label: "Tall crate" }],
];
const PORT: readonly (readonly Piece[])[] = [
  [{ sizeClass: "cargo-crate-medium", label: "Medium crate" }],
  [
    { sizeClass: "cargo-crate-small", label: "Small crate" },
    { sizeClass: "cargo-crate-small", label: "Small crate" },
  ],
  [{ sizeClass: "cargo-crate-half", label: "Half crate" }],
  [
    { sizeClass: "cargo-crate-long", label: "Long crate" },
    { sizeClass: "cargo-crate-long", label: "Long crate" },
  ],
];
const SUIT_LOCKERS = 3;

function fail(message: string): never {
  throw new SenderError(message);
}

function steps(from: number, to: number) {
  const out: number[] = [];
  for (let v = from; v <= to + 1e-9; v += 0.5) out.push(v);
  return out;
}

/** The authored stores list, positioned from the installed document's own rooms and grids. */
function bastionStacks(doc: ShipPrefabDocumentV1): Stack[] {
  const grids = prefabCargoGrids(doc, 0);
  const starboard = grids.find((g) => g.rect[3] <= 0)?.rect;
  const port = grids.find((g) => g.rect[1] >= 0)?.rect;
  const lock = doc.rooms.find((r) => r.deck === 0 && r.id === "lock")?.rect;
  if (!starboard || !port || !lock) fail("Bastion cargo grids or airlock lost");
  const onGrid = (
    side: string,
    lists: readonly (readonly Piece[])[],
    rect: readonly number[],
    wallIsMinY: boolean,
  ) =>
    lists.map((pieces, index): Stack => {
      const size = cargoContainerSpec(pieces[0]!.sizeClass)!;
      // Against the hull first, so the aisle side of the grid stays open.
      const ys = steps(rect[1]!, rect[3]! - size.footprintCellsY);
      if (!wallIsMinY) ys.reverse();
      return {
        key: `${side}-${index + 1}`,
        pieces,
        quarterTurns: 0,
        within: [rect[0]!, rect[1]!, rect[2]!, rect[3]!],
        candidates: ys.flatMap((y) =>
          steps(rect[0]!, rect[2]! - size.footprintCellsX).map((x): P2 => [
            x,
            y,
          ]),
        ),
      };
    });
  const within = [lock[0], lock[1], lock[2], lock[3]] as const;
  // Turn 3 puts a locker's back on the aft wall (minimum X), facing the airlock lane.
  const lockers = Array.from({ length: SUIT_LOCKERS }, (_, i): Stack => ({
    key: `airlock-locker-${i + 1}`,
    pieces: [{ sizeClass: "suit-locker-wall", label: `Suit locker ${i + 1}` }],
    quarterTurns: 3,
    within,
    candidates: [1, 2, 3, 0.5, 1.5, 2.5, 3.5, 0, 4].map((y): P2 => [
      lock[0],
      lock[1] + y,
    ]),
  }));
  return [
    ...onGrid("starboard", STARBOARD, starboard, true),
    ...onGrid("port", PORT, port, false),
    ...lockers,
    {
      key: "airlock-propellant",
      pieces: [
        { sizeClass: "suit-propellant-tank", label: "Suit propellant tank" },
      ],
      // The fixture's controls face the airlock lane, away from the forward wall.
      quarterTurns: 1,
      within,
      candidates: [2, 3, 1, 2.5, 1.5].map((y): P2 => [
        lock[2] - 1,
        lock[1] + y,
      ]),
    },
  ];
}

/** Ids of everything on the deck that crew can currently stand at. */
export function usableNow(
  ctx: Context,
  instance: InstanceRow,
  deckId: string,
  preview?: CargoRow,
): Set<string> {
  const binding = shipPrefabBinding(ctx.db, instance.id);
  const current = constructionCollision(ctx, instance, deckId);
  const frame = preview
    ? cargoContainerCollision(
        current,
        [preview],
        binding ? prefabOrigin(binding.doc) : undefined,
      )
    : current;
  const stands = (position: readonly number[]) =>
    canOccupyDeck(
      frame,
      { shipId: instance.id, deckId, position: [position[0]!, position[1]!] },
      CREW_RADIUS_M,
    );
  const usable = new Set<string>();
  const rows = [
    ...ctx.db.shipCargoContainer.by_ship.filter(instance.id),
  ].filter((r) => r.deckId === deckId);
  if (preview) rows.push(preview);
  for (const row of rows) {
    const spec = cargoContainerSpec(row.sizeClass);
    const size = spec && cargoFootprintForRotation(spec, row.quarterTurns);
    if (!spec || !size) continue;
    const shape = projectCargoFootprintToShipLocal({
      x: row.x,
      y: row.y,
      width: size.width,
      height: size.height,
      quarterTurns: row.quarterTurns,
      prefabOriginM: binding ? prefabOrigin(binding.doc) : undefined,
    });
    const ignored = verticallyDisjointCargoObstacleIds({
      containerId: row.id,
      deckId,
      baseZM: row.baseZM ?? 0,
      heightM: spec.heightM,
      existing: rows,
    });
    if (
      shape.approachesM.some(
        (p) =>
          stands(p) &&
          hasClearCargoApproachToFootprint(
            frame,
            [p[0], p[1]],
            shape.centreM,
            ignored,
          ),
      )
    )
      usable.add(`cargo:${row.id}`);
  }
  for (const bound of ctx.db.instanceInventoryBinding.by_instance.filter(
    instance.id,
  )) {
    const scope = ctx.db.inventoryContainerScope.containerId.find(
      bound.containerId,
    );
    if (scope?.deckId === deckId && stands([scope.accessX, scope.accessY]))
      usable.add(`storage:${bound.containerId}`);
  }
  for (const panel of binding?.logic?.panels ?? [])
    if (stands(panel.front)) usable.add(`panel:${panel.deviceId}`);
  return usable;
}

/** Tries one stack at one corner. Leaves its rows inserted, or nothing plus the reason. */
function tryStack(
  ctx: Context,
  instance: InstanceRow,
  deckId: string,
  stack: Stack,
  corner: P2,
  open?: ReturnType<typeof waysAround>,
): CargoRow[] | string {
  const rows: CargoRow[] = [];
  const undo = (reason: string) => {
    for (const row of rows) ctx.db.shipCargoContainer.id.delete(row.id);
    return reason;
  };
  // Asked only once a piece can stand there: it is slow, and most corners are refused before.
  let before: Set<string> | undefined;
  const bounds = deckCargoGridBounds(ctx, instance.id, deckId);
  for (const piece of stack.pieces) {
    const [dx, dy] = piece.at ?? [0, 0];
    const existing = [...ctx.db.shipCargoContainer.by_ship.filter(instance.id)];
    const check = validateCargoGridPlacement({
      deckId,
      sizeClass: piece.sizeClass,
      x: corner[0] + dx,
      y: corner[1] + dy,
      quarterTurns: stack.quarterTurns,
      bounds,
      existing,
      deckClearHeightM: deckClearHeightM(ctx, deckId),
    });
    if (!check.ok) return undo(check.message);
    const { x, y, width, height } = check.footprint;
    const [minX, minY, maxX, maxY] = stack.within;
    if (x < minX || y < minY || x + width > maxX || y + height > maxY)
      return undo("Outside the assigned stowage area");
    // Stores never stand on a crate that was already aboard: it must stay free to move.
    if (
      rows.length
        ? !check.supportingIds.length ||
          check.supportingIds.some((id) => !rows.some((r) => r.id === id))
        : check.baseZM !== 0 && !stack.onCrates
    )
      return undo("Space is occupied by other cargo");
    try {
      resolveShipLocalCargoPlacement(ctx, {
        shipId: instance.id,
        deckId,
        x,
        y,
        width,
        height,
        baseZM: check.baseZM,
        heightM: check.spec.heightM,
        quarterTurns: stack.quarterTurns,
        existingOnDeck: existing.filter((c) => c.deckId === deckId),
      });
    } catch (error) {
      if (!(error instanceof SenderError)) throw error;
      return undo(error.message);
    }
    if (open && check.baseZM === 0) {
      const binding = shipPrefabBinding(ctx.db, instance.id);
      const { polygonM } = projectCargoFootprintToShipLocal({
        x,
        y,
        width,
        height,
        quarterTurns: stack.quarterTurns,
        prefabOriginM: binding ? prefabOrigin(binding.doc) : undefined,
      });
      if (!open(polygonM)) return undo("Would block a door or passage");
    }
    before ??= usableNow(ctx, instance, deckId);
    const id = ctx.newUuidV4().toString();
    if (
      ctx.db.shipCargoContainer.id.find(id) ||
      ctx.db.inventoryContainer.id.find(id)
    )
      fail("Container identity exists");
    const row: CargoRow = {
      id,
      shipId: instance.id,
      deckId,
      sizeClass: piece.sizeClass,
      x,
      y,
      baseZM: check.baseZM,
      quarterTurns: stack.quarterTurns,
      label: piece.label,
      revision: 1n,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    };
    ctx.db.shipCargoContainer.insert(row);
    rows.push(row);
  }
  const after = usableNow(ctx, instance, deckId);
  for (const id of before ?? [])
    if (!after.has(id)) return undo(`Would block access to ${id}`);
  for (const row of rows)
    if (!after.has(`cargo:${row.id}`))
      return undo("Would leave a new container out of reach");
  return rows;
}

interface Inside {
  /** Where the places do not fill the grid of the crate. */
  readonly width?: number;
  readonly height?: number;
  readonly policy: ContainerSlotPolicy;
  readonly items: readonly PlannedStockItem[];
}
/** The places of a suit locker, with one suit. */
function suitsInside(defs: ReturnType<typeof itemDefinitions>): Inside {
  const locker = buildSuitLockerPolicy("suit-locker-glass");
  const suit = planSlotPolicyStock(
    locker,
    locker.policy,
    [],
    CREW_WARDROBE_KITS["eva-suit"]!.map((id) => defs.preview(id)),
    (item) => defs.preview(item.definitionId),
  );
  if (!suit.ok) return fail(`${suit.code}: ${suit.message}`);
  return {
    policy: locker.policy,
    items: suit.placements.map((p) => ({
      definitionId: p.definitionId,
      x: p.x,
      y: p.y,
      rotated: p.rotated,
      quantity: 1,
    })),
  };
}

/** Writes the inventory root, access scope and contents behind one placed row. */
export function commitPiece(
  ctx: Context,
  instance: InstanceRow,
  row: CargoRow,
  defs: ReturnType<typeof itemDefinitions>,
  /** Places of its own, with what lies in them. */
  inside: Inside | undefined = row.sizeClass === "suit-locker-wall"
    ? suitsInside(defs)
    : undefined,
) {
  const spec = cargoContainerSpec(row.sizeClass)!;
  const size = cargoFootprintForRotation(spec, row.quarterTurns)!;
  // Qualified again with the whole fit in place: a later piece may have taken the first approach.
  const projected = resolveShipLocalCargoPlacement(ctx, {
    containerId: row.id,
    shipId: instance.id,
    deckId: row.deckId,
    x: row.x,
    y: row.y,
    width: size.width,
    height: size.height,
    baseZM: row.baseZM ?? 0,
    heightM: spec.heightM,
    quarterTurns: row.quarterTurns,
    existingOnDeck: [
      ...ctx.db.shipCargoContainer.by_ship.filter(instance.id),
    ].filter((c) => c.deckId === row.deckId),
  });
  const container = {
    id: row.id,
    characterId: "",
    parentItemId: "",
    kind: spec.reservoir ? "liquid" : "grid",
    name: row.label,
    width: inside?.width ?? spec.gridWidth,
    height: inside?.height ?? spec.gridHeight,
    maxMassKg: spec.maxMassKg,
    capacityLitres: spec.reservoir?.capacityLitres ?? 0,
    amountLitres: spec.reservoir?.capacityLitres ?? 0,
    liquidType: spec.reservoir?.liquidType ?? "",
    shipId: instance.id,
    localX: projected.centreM[0],
    localY: projected.centreM[1],
    carried: false,
  };
  const scopeBase = {
    rootKind: "instance",
    rootCharacterId: "",
    instanceId: instance.id,
    deckId: row.deckId,
    placedObjectId: `cargo:${row.id}`,
    instanceRevision: projected.instanceRevision,
    definitionRevision: `cargo-container:${row.sizeClass}`,
    accessX: projected.accessPointM[0],
    accessY: projected.accessPointM[1],
    accessZ: projected.accessPointM[2],
    lifecycle: "active",
  };
  ctx.db.inventoryContainer.insert(container);
  ctx.db.inventoryContainerScope.insert({
    ...scopeBase,
    containerId: row.id,
    rootContainerId: row.id,
    revision: 1n,
  });
  if (!inside) return;
  ctx.db.inventoryContainerSlotPolicy.insert({
    containerId: row.id,
    instanceId: instance.id,
    fixtureKind: inside.policy.fixtureKind,
    policyJson: JSON.stringify(inside.policy),
    revision: 1n,
  });
  insertShipStock(ctx, defs, container, scopeBase, [...inside.items]);
}

/**
 * One empty crate in the cargo bay of a ship that was just issued, the biggest that stands there
 * without being in the way: without a crate a ship cannot take ore or scrap aboard. The crew can
 * move it or take it away like any other. Returns its id.
 */
export const issueCargoCrate = (ctx: Context, shipId: string): string =>
  crateOnGrid(ctx, shipId, FIRST_CRATES, false, true) ??
  fail("No free place for a crate");

/** The first of these that finds a free place on the cargo grid, where it is in nobody's way, or on
 * top of a crate with `onCrates`. Returns its id. */
export function crateOnGrid(
  ctx: Context,
  shipId: string,
  pieces: readonly Piece[],
  onCrates = false,
  preferHold = false,
  preferredRooms?: readonly string[],
  checkWays = false,
): string | undefined {
  const instance = ctx.db.constructionInstance.id.find(shipId),
    binding = instance && shipPrefabBinding(ctx.db, shipId),
    deck = [...ctx.db.constructionDeck.by_instance.filter(shipId)].find(
      (d) => d.sourceDeckId === PREFAB_DECK_ID,
    );
  if (!instance || !binding || !deck) fail("Prefab ship required");
  if (
    [...ctx.db.shipCargoContainer.by_ship.filter(shipId)].length >=
      MAX_CONTAINERS_PER_SHIP ||
    ctx.db.shipCargoContainer.count() >= mostCrates()
  )
    return undefined;
  // Leave both supported drive and tank layouts available on issue.
  // Their footprints can extend into a cargo grid (Bastion and Albatross).
  const reserved = preferHold
    ? (["medium", "large"] as const).flatMap((size) => {
        const fit = jumpDriveFootprints(binding.doc, binding.catalog, size);
        return fit?.tank && !fit.hasNativeDrive ? [fit.drive, fit.tank] : [];
      })
    : [];
  const holds = preferredRooms?.length
    ? preferredRooms
    : preferHold
      ? binding.eva.entries.filter((e) => !e.airlock).map((e) => e.room)
      : [];
  const open = checkWays ? waysAround(ctx, instance, deck.id, "") : undefined;
  const fallback: { stack: Stack; corner: P2 }[] = [];
  for (const { stack, corner } of crateCorners(
    ctx,
    shipId,
    deck.id,
    binding.doc,
    pieces,
    onCrates,
    holds,
  )) {
    if (reserved.length) {
      const [x, y] = corner;
      const { width, height } = cargoFootprintForRotation(
        cargoContainerSpec(stack.pieces[0].sizeClass)!,
        stack.quarterTurns,
      )!;
      if (
        reserved.some((area) =>
          planRectsOverlap(area, [x, y, x + width, y + height]),
        )
      ) {
        fallback.push({ stack, corner });
        continue;
      }
    }
    const rows = tryStack(ctx, instance, deck.id, stack, corner, open);
    if (typeof rows === "string") continue;
    commitPiece(ctx, instance, rows[0]!, itemDefinitions(ctx));
    markShipFlightDirty(ctx, shipId);
    return rows[0]!.id;
  }
  for (const { stack, corner } of fallback) {
    const rows = tryStack(ctx, instance, deck.id, stack, corner, open);
    if (typeof rows === "string") continue;
    commitPiece(ctx, instance, rows[0]!, itemDefinitions(ctx));
    markShipFlightDirty(ctx, shipId);
    return rows[0]!.id;
  }
  return undefined;
}

type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db">;
export function* crateCorners(
  ctx: Read,
  shipId: string,
  deckId: string,
  doc: ShipPrefabDocumentV1,
  pieces: readonly Piece[],
  onCrates: boolean,
  holds: readonly (string | null)[] = [],
  rotations: readonly number[] = [0, 1],
) {
  // Keep the advertised size and every normal clearance check. Change
  // only the grid search order when issuing a ship's first crate.
  const grids = prefabCargoGrids(doc, 0);
  if (holds.length)
    grids.sort(
      (a, b) => Number(holds.includes(b.room)) - Number(holds.includes(a.room)),
    );
  for (const piece of pieces)
    for (const { rect } of grids)
      for (const quarterTurns of rotations) {
        const { width, height } = cargoFootprintForRotation(
          cargoContainerSpec(piece.sizeClass)!,
          quarterTurns,
        )!;
        const stack: Stack = {
          ...{ key: "first-crate", pieces: [piece], quarterTurns, onCrates },
          candidates: [],
          within: [rect[0]!, rect[1]!, rect[2]!, rect[3]!],
        };
        for (const y of steps(rect[1]!, rect[3]! - height))
          for (const x of steps(rect[0]!, rect[2]! - width)) {
            if (
              placeKeptForBeam(ctx.db, shipId, deckId, {
                x,
                y,
                width,
                height,
              }) ||
              floorGoodsBlockedByPolygons(ctx.db, shipId, deckId, [
                projectCargoFootprintToShipLocal({
                  x,
                  y,
                  width,
                  height,
                  quarterTurns,
                  prefabOriginM: prefabOrigin(doc),
                }).polygonM,
              ])
            )
              continue;
            yield { stack, corner: [x, y] as const };
          }
      }
}

/** Counter preview. Check the local grid, supports and ceiling once per offered
 * size. The reducer also tests crew access and collision before it commits. */
export function hasCrateSpace(
  ctx: Read,
  shipId: string,
  sizeClass: CargoContainerSizeClass,
) {
  const binding = shipPrefabBinding(ctx.db, shipId),
    deck = [...ctx.db.constructionDeck.by_instance.filter(shipId)].find(
      (d) => d.sourceDeckId === PREFAB_DECK_ID,
    );
  if (!binding || !deck) return false;
  const existing = [...ctx.db.shipCargoContainer.by_ship.filter(shipId)];
  if (existing.length >= MAX_CONTAINERS_PER_SHIP) return false;
  const bounds = deckCargoGridBounds(ctx, shipId, deck.id),
    clear = deckClearHeightM(ctx, deck.id);
  for (const {
    stack,
    corner: [x, y],
  } of crateCorners(
    ctx,
    shipId,
    deck.id,
    binding.doc,
    [{ sizeClass, label: "" }],
    true,
  )) {
    if (
      validateCargoGridPlacement({
        deckId: deck.id,
        sizeClass,
        x,
        y,
        quarterTurns: stack.quarterTurns,
        bounds,
        existing,
        deckClearHeightM: clear,
      }).ok
    )
      return true;
  }
  return false;
}

/** A fresh operator operation may expand dry grids in place. Never shrink
 * occupied or special storage. The same operation ID remains a no-op. */
function reconcileDryStorage(
  ctx: Context,
  shipId: string,
  deckId: string,
  dryRun: boolean,
) {
  const binding = shipPrefabBinding(ctx.db, shipId)!;
  const changes = [];
  const targets = new Map<string, CargoRow | null>();
  for (const c of ctx.db.shipCargoContainer.by_ship.filter(shipId)) {
    if (
      c.deckId === deckId &&
      cargoContainerSpec(c.sizeClass)?.freightKind === "dry"
    )
      targets.set(c.id, c);
  }
  for (const socket of prefabCargoSockets(
    binding.doc,
    0,
    binding.catalog,
    furnishingState(ctx.db, shipId).overrides,
  )) {
    if (socket.designId !== "cargo.standard.medium") continue;
    const key = shipId + ":" + deckId + ":" + socket.key;
    const link = ctx.db.instanceInventoryBinding.placedObjectId.find(key);
    if (link) targets.set(link.containerId, null);
  }
  for (const [id, c] of targets) {
    const root = ctx.db.inventoryContainer.id.find(id);
    const scope = ctx.db.inventoryContainerScope.containerId.find(id);
    if (
      !root ||
      !scope ||
      scope.rootKind !== "instance" ||
      scope.instanceId !== shipId ||
      scope.deckId !== deckId ||
      scope.lifecycle !== "active" ||
      scope.rootContainerId !== id ||
      ctx.db.inventoryContainerSlotPolicy.containerId.find(id)
    )
      continue;
    const spec = cargoContainerSpec(c?.sizeClass ?? "cargo-crate-quarter")!;
    const { width, height, maxMassKg } = root;
    if (!c) {
      if (
        width !== STOCKED_CARGO_GRID.width ||
        height !== STOCKED_CARGO_GRID.height ||
        maxMassKg !== STOCKED_CARGO_GRID.maxMassKg ||
        [...ctx.db.inventoryItemMembership.by_root.filter(id)].length ||
        [...ctx.db.inventoryItem.by_container.filter(id)].length
      )
        continue;
    } else if (
      width > spec.gridWidth ||
      height > spec.gridHeight ||
      maxMassKg > spec.maxMassKg
    )
      continue;
    const after = {
      width: spec.gridWidth,
      height: spec.gridHeight,
      maxMassKg: spec.maxMassKg,
    };
    if (
      width === after.width &&
      height === after.height &&
      maxMassKg === after.maxMassKg
    )
      continue;
    changes.push({ id, before: { width, height, maxMassKg }, after });
    if (dryRun) continue;
    ctx.db.inventoryContainer.id.update({ ...root, ...after });
    ctx.db.inventoryContainerScope.containerId.update({
      ...scope,
      revision: scope.revision + 1n,
    });
    if (c)
      ctx.db.shipCargoContainer.id.update({
        ...c,
        revision: c.revision + 1n,
        updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
  }
  return changes;
}

/** The operation that already fitted this ship, if any. */
function priorFit(ctx: Context, shipId: string): string | undefined {
  for (const row of ctx.db.shipOperatorOperation.iter()) {
    if (row.kind !== KIND) continue;
    const summary = JSON.parse(row.summaryJson) as Record<string, unknown>;
    if (
      summary.shipId === shipId &&
      summary.fitId === BASTION_STORES_FIT &&
      !summary.alreadyFittedBy
    )
      return row.operationId;
  }
}

export interface FitShipStoresArgs {
  operationId: string;
  dryRun: boolean;
  characterId: string;
  shipId: string;
  fitId: string;
  expectedInstanceRevision: bigint;
  expectedBlueprintSha256: string;
}

/** Plans and (unless dryRun) commits the stores fit. Throws, rolling back, on any failed check. */
export function fitShipStores(ctx: Context, args: FitShipStoresArgs) {
  requireShipOperator(ctx);
  const kind = args.dryRun ? KIND + "-dry-run" : KIND;
  const request = archiveJson({
    characterId: args.characterId,
    shipId: args.shipId,
    fitId: args.fitId,
    expectedInstanceRevision: args.expectedInstanceRevision,
    expectedBlueprintSha256: args.expectedBlueprintSha256,
  });
  if (priorOperation(ctx.db, ctx.sender, args.operationId, kind, request))
    return;
  if (args.fitId !== BASTION_STORES_FIT)
    fail("Unknown stores fit: " + args.fitId);

  const actor = ctx.db.character.id.find(args.characterId);
  if (!actor) fail("Character not found");
  const access = ctx.db.gameShipAccess.shipId.find(args.shipId);
  if (
    !access ||
    access.characterId !== actor.id ||
    access.lifecycle !== "active" ||
    access.owner.toHexString() !== actor.owner.toHexString()
  )
    fail("Ship is not the character's active game ship");
  const ship = ctx.db.ship.id.find(args.shipId);
  const instance = ctx.db.constructionInstance.id.find(args.shipId);
  if (
    !ship ||
    !instance ||
    instance.workspaceId !== GAME_OWNED_TEMPLATE_NAMESPACE
  )
    fail("Game-owned construction instance required");
  if (instance.revision !== args.expectedInstanceRevision)
    fail("Instance revision conflict: run a new dry run");
  if (
    instance.blueprintSha256 !== args.expectedBlueprintSha256 ||
    instance.blueprintSha256 !== FED_BASTION_REPAIR_PIN.blueprintSha256
  )
    fail("This fit requires the pinned Bastion r6 with its repair bay");
  const binding = shipPrefabBinding(ctx.db, instance.id);
  const deck = [
    ...ctx.db.constructionDeck.by_instance.filter(instance.id),
  ].find((d) => d.sourceDeckId === PREFAB_DECK_ID);
  if (!binding || !deck) fail("Prefab deck not found");

  const alreadyFittedBy = priorFit(ctx, instance.id);
  const capacityChanges = alreadyFittedBy
    ? reconcileDryStorage(ctx, instance.id, deck.id, args.dryRun)
    : [];
  const refusals: string[] = [];
  const placed: CargoRow[] = [];
  if (!alreadyFittedBy) {
    const stacks = bastionStacks(binding.doc);
    const incoming = stacks.reduce((n, s) => n + s.pieces.length, 0);
    const aboard = [...ctx.db.shipCargoContainer.by_ship.filter(instance.id)]
      .length;
    if (aboard + incoming > MAX_CONTAINERS_PER_SHIP)
      refusals.push("Per-ship cargo container capacity reached");
    else if (
      ctx.db.shipCargoContainer.count() + BigInt(incoming) >
      mostCrates()
    )
      refusals.push("Global cargo container capacity reached");
    else
      for (const stack of stacks) {
        let reason = "No candidate position";
        let rows: CargoRow[] | undefined;
        for (const corner of stack.candidates) {
          const result = tryStack(ctx, instance, deck.id, stack, corner);
          if (typeof result !== "string") {
            rows = result;
            break;
          }
          reason = result;
        }
        if (rows) placed.push(...rows);
        else refusals.push(`${stack.key}: no free space (last: ${reason})`);
      }
  }
  if (refusals.length && !args.dryRun)
    fail("Stores fit refused: " + refusals.join("; "));

  if (args.dryRun)
    for (const row of placed) ctx.db.shipCargoContainer.id.delete(row.id);
  else if (placed.length || capacityChanges.length) {
    const defs = itemDefinitions(ctx);
    for (const row of placed) commitPiece(ctx, instance, row, defs);
    ctx.db.ship.id.update({ ...ship, revision: ship.revision + 1n });
    markShipFlightDirty(ctx, instance.id);
  }
  ctx.db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({
      fitId: args.fitId,
      characterId: actor.id,
      characterName: actor.name,
      shipId: instance.id,
      instanceRevision: instance.revision,
      ...(alreadyFittedBy ? { alreadyFittedBy } : {}),
      refusals,
      capacityChanges,
      containers: placed.map((r) => ({
        // Dry runs reserve nothing, so their ids are not reported.
        ...(args.dryRun ? {} : { id: r.id }),
        sizeClass: r.sizeClass,
        label: r.label,
        x: r.x,
        y: r.y,
        baseZM: r.baseZM,
        quarterTurns: r.quarterTurns,
      })),
    }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
