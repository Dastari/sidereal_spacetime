import { canistersInReach, runFillQuantumTank } from "./quantum-tank";
import { goesToFreight } from "@sidereal/content/factory";
import { batchLimits } from "@sidereal/content/grade-settings";
import { SKILL_RANKS } from "@sidereal/content/progression";
import { economyFactors } from "@sidereal/content/economy-factors";
import { orderChoice, gradeHint } from "@sidereal/content/material-grades";
import { levelProgress } from "@sidereal/sim/progression";
import { itemKey } from "@sidereal/content/material-stock";
/**
 * Machines and belts of a station or a ship in the client (#565): the machine beside the
 * character, its window, and the request that brings the crates up to now. The
 * server works out every change; this shows it.
 */
import { actionText } from "@sidereal/canvas-ui/kit";
import { lineDesign, machineGapM } from "@sidereal/sim/factory-line-designs";
import {
  machineCells,
  storeCells,
  type FactoryLayout,
} from "@sidereal/sim/conveyor-layout";
import {
  MACHINE_MAX_HP,
  MACHINE_REPAIR_HP_PER_KIT,
  lanesOf,
  recipeOf,
  type Floor,
} from "@sidereal/sim/factory-floor";
import { isMachineBox, machineBoxId } from "@sidereal/sim/machine-box";
import type { LineStock } from "@sidereal/sim/factory-line";
import {
  MAX_BATCHES,
  ofHands,
  routesOf,
  orderLimit,
  limitsAt,
  workChoices,
  offeredStock,
  orderOpen,
} from "@sidereal/sim/factory-orders";
import {
  createLiveLines,
  type FactoryLineRow,
} from "@sidereal/sim/factory-line-client";
import { sharedCatalog } from "@sidereal/content/manufacturing";
import {
  inventoryDefinition,
  isInventoryItem,
} from "@sidereal/content/inventory";
import { madeIn } from "@sidereal/content/industry-core";
import {
  itemDefinitionOf,
  itemHoldOf,
  itemRollOf,
} from "@sidereal/content/item-presentation";
import { SCRAP, scrapOf } from "@sidereal/content/recycling";
import { itemModelIcon, shipPartIcon } from "@sidereal/content/item-models";
import { FIXTURE_REACH_M } from "@sidereal/sim/station-armoury";
import {
  createFloorLine,
  createMachineService,
  type MachineArt,
  type MachineServiceState,
  machineName,
  productItem,
  type CarriedStack,
  type MachineActions,
  type MachineSnapshot,
} from "@sidereal/canvas-ui/machines";
import {
  type CanvasUI,
  createMachineSource,
} from "@sidereal/canvas-ui/screens";
import { requestImage } from "@sidereal/canvas-ui/service-window";
import type { DbConnection } from "@sidereal/net";
import { carriedStacks } from "./carried-goods";
import { createOperationId } from "./operation-id";
import { readStationDeckId } from "@sidereal/sim/station-structure";
import { watchRoomCrates } from "./room-crates";
import { stationThingId } from "@sidereal/content/station-things";
import type { TipObject } from "./object-tip";
import type { PageOptions } from "./page-screens";
import type { FixtureAction } from "./station-arena";

const layouts = new Map<string, FactoryLayout>();
export function layoutOf({ layoutJson }: Pick<FactoryLineRow, "layoutJson">) {
  let layout = layouts.get(layoutJson);
  if (!layout) {
    if (layouts.size > 32) layouts.clear();
    layouts.set(layoutJson, (layout = JSON.parse(layoutJson) as FactoryLayout));
  }
  return layout;
}

/** What the large crate at the end of a line is called. The ones that players build have no names
 * of their own. */
export const storeName = (designId: string, storeId: string) =>
  lineDesign(designId)?.crates.find(({ store }) => store === storeId)?.name ??
  "Line crate";
/** A large crate of a line, as the picture and the storage window know it (#1732). */
export interface LineStore {
  id: string;
  containerId: string;
  name: string;
  box: TipObject["box"];
}
export function lineStores(
  deckId: string,
  rows: Iterable<FactoryLineRow>,
): LineStore[] {
  return [...rows].flatMap((row) => {
    if (row.deckId !== deckId) return [];
    const crates = JSON.parse(row.cratesJson) as Record<string, string>;
    return layoutOf(row).stores.flatMap((spot): LineStore[] => {
      const containerId = crates[spot.id];
      if (!containerId) return [];
      const cells = storeCells(spot),
        xs = cells.map(({ x }) => row.x + x),
        ys = cells.map(({ y }) => row.y + y);
      return [
        {
          id: stationThingId("store", `${row.id}#${spot.id}`),
          containerId,
          name: storeName(row.designId, spot.id),
          box: [
            Math.min(...xs),
            Math.min(...ys),
            0,
            Math.max(...xs) + 1,
            Math.max(...ys) + 1,
            1.2,
          ],
        },
      ];
    });
  });
}

/** The machines of the lines on a deck, with what each offers (#864). */
export function machineTips(
  here: { deckId: string; x: number; y: number },
  rows: Iterable<FactoryLineRow>,
): TipObject[] {
  return [...rows].flatMap((row) => {
    if (row.deckId !== here.deckId) return [];
    const layout = layoutOf(row);
    const state = (() => {
      try {
        return JSON.parse(row.stateJson) as {
          broken?: string[];
          status?: Record<string, string>;
          health?: Record<string, number>;
        };
      } catch {
        return {};
      }
    })();
    const broken = new Set([
      ...(state.broken ?? []),
      ...Object.entries(state.status ?? {})
        .filter(([, s]) => s === "damaged")
        .map(([id]) => id),
    ]);
    return layout.machines.map((machine): TipObject => {
      const name = machineName(machine.facility, machine.size),
        id = `${row.id}#${machine.id}`,
        cells = machineCells(machine),
        xs = cells.map((c) => row.x + c.x),
        ys = cells.map((c) => row.y + c.y),
        distanceM = machineGapM(layout, machine.id, [
          here.x - row.x,
          here.y - row.y,
        ]);
      const maxHp = MACHINE_MAX_HP[machine.size] ?? MACHINE_MAX_HP.sm;
      const hp = state.health?.[machine.id] ?? maxHp;
      const kits =
        hp < maxHp ? Math.ceil((maxHp - hp) / MACHINE_REPAIR_HP_PER_KIT) : 1;
      return {
        id: stationThingId("machine", id),
        name,
        box: [
          Math.min(...xs),
          Math.min(...ys),
          0,
          Math.max(...xs) + 1,
          Math.max(...ys) + 1,
          1.4,
        ],
        offers: [
          ...(broken.has(machine.id)
            ? [
                {
                  id: "repair",
                  verb: "screen" as const,
                  label: `${actionText("Repair", name)} (${kits} ${kits === 1 ? "kit" : "kits"})`,
                  distanceM,
                  reachM: FIXTURE_REACH_M,
                  run: {
                    kind: "repair-machine" as const,
                    lineId: row.id,
                    machineId: machine.id,
                  },
                },
              ]
            : []),
          {
            id: "open",
            verb: "screen",
            label: actionText("Open", name),
            distanceM,
            reachM: FIXTURE_REACH_M,
            run: {
              kind: "fixture",
              action: {
                ...{ id, service: "machine", label: name },
                ...(machine.size === "sm" && { byHand: true }),
              },
            },
          },
        ],
      };
    });
  });
}

/** While somebody stands at a line, its crates are brought up to now this often.
 * The line itself moves on the screen without it. */
const LOOK_MS = 10_000;
/** While a machine is open as a storage, whose things do not move without it. */
const BOX_LOOK_MS = 2_000;
export function lookAtFactory(connection: DbConnection) {
  if (connection.isActive && connection.db.visibleFactoryLines.count())
    void connection.reducers.lookAtFactory({}).catch(() => {});
}
/** Looks now and then until the returned function is called. */
export function watchFactory(connection: DbConnection) {
  lookAtFactory(connection);
  let last = Date.now();
  const timer = setInterval(() => {
    const open = [...connection.db.ownReachableCargoContainers.iter()].some(
      ({ id }) => isMachineBox(id),
    );
    if (!open && Date.now() - last < LOOK_MS) return;
    last = Date.now();
    lookAtFactory(connection);
  }, BOX_LOOK_MS);
  return () => clearInterval(timer);
}

/** What lies ready in the crates that feed a machine, as the window reads it. */
const stacksFor = (
  { links = [] }: MachineSnapshot,
  floor: Floor,
  crates: LineStock,
) =>
  [
    ...new Set(
      links.flatMap(({ port, other }) =>
        port.includes("_in") ? [other.id] : [],
      ),
    ),
  ].flatMap((store) =>
    Object.entries({
      ...crates[store]?.other,
      ...floor.state.bins[store]?.stock,
    }).map(([definitionId, quantity]) => ({
      id: `${store}-${definitionId}`,
      definitionId,
      quantity,
      width: 1,
      height: 1,
    })),
  );
/** Something in the bag as a recycler takes it. What nobody can make again is left out, and so is
 * what belongs to somebody else; the server checks the rest. */
function scrapStack(
  item: ReturnType<typeof carriedStacks>[number],
): CarriedStack {
  const { id, definitionId } = item,
    quantity = item.quantity ?? 1;
  const units =
    ["legendary", "unique"].includes(itemRollOf(item)?.quality ?? "") ||
    itemHoldOf(item) === "test"
      ? 0
      : scrapOf(definitionId, quantity);
  return {
    ...{ id, definitionId, quantity },
    ...(units && {
      name: itemDefinitionOf(item)?.name,
      scrap: { id: SCRAP, units },
    }),
  };
}
/** An order as somebody is putting it together, before Start. */
interface Draft {
  product?: string;
  batches: number;
  endless: boolean;
}
/** The machine as it will be with a drafted order: the same belts, other goods. */
function withDraft(
  { catalog, plant, links, order: last, recipes }: MachineSnapshot,
  draft: Draft,
): Partial<MachineSnapshot> {
  const order = {
    batches: draft.batches,
    endless: draft.endless,
    done: last?.done ?? 0,
    active: false,
    limit: MAX_BATCHES,
  };
  if (!draft.product) return { order };
  const work = draft.product.includes("|")
    ? recipes?.find((p) => orderChoice(p) === draft.product)
    : undefined;
  const target = work?.id ?? draft.product.split("|")[0]!;
  if (target === plant.target && work === plant.work) return { order };
  const parts = Object.keys(
    recipeOf(catalog, { ...plant, target, work })?.inputs ?? {},
  );
  return {
    order: { ...order, done: 0 },
    plant: { ...plant, target, work },
    links: links?.map((link, i) => ({
      ...link,
      state: link.port.includes("_in") ? ("empty" as const) : link.state,
      items: [
        productItem(
          catalog,
          link.port.includes("_in") ? parts[i % parts.length]! : target,
        ),
      ],
    })),
  };
}

/** A line with the names of its machines and crates. */
export const namedLine = (
  floor: Floor,
  { designId, mayUse }: Pick<FactoryLineRow, "designId" | "mayUse">,
) =>
  createFloorLine(
    floor,
    {
      ...Object.fromEntries(
        floor.state.layout.machines.map((m) => [
          m.id,
          machineName(m.facility, m.size) +
            (m.technology ? " T" + m.technology : ""),
        ]),
      ),
      // What a player built has no names of its own.
      ...Object.fromEntries(
        floor.state.layout.stores.map(({ id }, i, { length }) => [
          id,
          length > 1 ? `Crate ${i + 1}` : "Crate",
        ]),
      ),
      ...Object.fromEntries(
        (lineDesign(designId)?.crates ?? []).map((c) => [c.store, c.name]),
      ),
    },
    mayUse !== false,
  );

/** What somebody who may not give orders can do at a machine. */
export function machineAccess(
  row: Pick<FactoryLineRow, "deckId" | "mayOrder" | "mayUse">,
  small: boolean,
) {
  if (row.mayOrder) return;
  if (!row.mayUse)
    return readStationDeckId(row.deckId)
      ? "Only the people of this station use this machine."
      : "Ask the owner to let you use the storages and machines.";
  return small
    ? "You may load and collect here. Only the owner gives orders."
    : "You may open its storage. Only the owner gives orders.";
}

export function openMachineService(
  connection: DbConnection,
  close: () => void,
  /** `line#machine` that the character opened. */
  open: () => string,
  localMs: () => number = Date.now,
  /** Show what lies in a machine in the storage window. */
  openStorage?: (containerId: string) => Promise<void>,
) {
  const live = createLiveLines(sharedCatalog());
  const history = (made: number[], output: number) =>
    made.map((batches) => ({ made: batches * output }));
  let last = performance.now();
  let line: ReturnType<typeof createFloorLine> | undefined;
  let hint: string | undefined;
  let recipes: MachineSnapshot["recipes"],
    recipesOf = "",
    recipeFactors = economyFactors();
  let draft: Draft | undefined;
  let of = "",
    /** The lane of the machine that the window is about. */
    lane = "";
  let pending: string | undefined;
  let refused: string | undefined;
  let crates: ReturnType<typeof watchRoomCrates> | undefined;
  const send = (what: string, request: () => Promise<unknown>) => {
    if (pending || !connection.isActive) return;
    pending = what;
    refused = undefined;
    request()
      .catch((error: unknown) => {
        refused = error instanceof Error ? error.message : String(error);
      })
      .finally(() => {
        pending = undefined;
      });
  };
  const read = (): MachineServiceState | undefined => {
    if (of !== open()) {
      of = open();
      lane = "";
      draft = line = refused = undefined;
    }
    const [lineId, machine] = of.split("#");
    const row = connection.db.visibleFactoryLines.id.find(lineId ?? "");
    if (!row || !machine) return undefined;
    const now = performance.now();
    const state = live
      .update([row], localMs(), (now - last) / 1000)
      .get(row.id)!;
    last = now;
    const { floor } = state;
    if (!lanesOf(floor.state, machine).includes(lane)) lane = machine;
    // Orders are for one lane; what lies in the machine is one storage.
    const laneId = lane;
    if (
      line?.floor !== floor ||
      recipesOf !== laneId ||
      recipeFactors !== economyFactors()
    ) {
      recipeFactors = economyFactors();
      recipesOf = laneId;
      const own = floor.state.plants[laneId];
      const limits = limitsAt(
        floor,
        laneId,
        connection.db.ownSkills?.iter() ?? [],
        SKILL_RANKS,
      );
      hint =
        own &&
        (own.facility === "smelter" || own.facility === "chemical_refinery")
          ? gradeHint(limits.grade)
          : undefined;
      const held =
        own?.size === "sm" && connection.db.ownInventoryItems
          ? offeredStock(own, carriedStacks(connection.db))
          : undefined;
      recipes = [...floor.catalog.values()]
        .flatMap((p) => workChoices(p, floor.catalog, limits, held))
        .filter(
          (p) =>
            (p.id === own?.target && !p.recipe?.id.startsWith("workshop/")) ||
            (p.recipe && !orderLimit(floor, laneId, p.id, isInventoryItem, p)),
        )
        .map((p) => (own ? madeIn(p, own.facility) : p));
      line = namedLine(floor, row);
    }
    const { powered, cooled, plants, tick, orders } = floor.state;
    const order = orders?.[laneId];
    const plant = plants[laneId];
    // What it is doing comes before what somebody is putting together.
    const waits = !!plant && !plant.job && !orderOpen(order);
    const set: Draft = draft ?? {
      batches:
        order?.batches || (plant?.target === "item:station-core" ? 1 : 10),
      endless: false,
    };
    // Two presses can come between two pictures.
    const chosen = () => draft ?? set;
    const change = (part: Partial<Draft>) => (draft = { ...chosen(), ...part });
    const command = (change: string) => () =>
      send("One moment", () =>
        connection.reducers.changeFactoryOrder({
          lineId: row.id,
          machineId: laneId,
          change,
        }),
      );
    const canister =
      floor.state.fuel &&
      row.mayOrder &&
      canistersInReach(connection.db).canisterId;
    const actions: Omit<MachineActions, "showLine"> = {
      refuel: canister
        ? () =>
            send("Filling the station tank", () =>
              runFillQuantumTank(connection, canister),
            )
        : undefined,
      choose: (product) => {
        change(
          product.includes("workshop/accept/")
            ? { product, batches: 1, endless: false }
            : { product },
        );
        // Now, not at Start: the hand slot takes only goods for what it makes.
        if (
          waits &&
          product !== (plant.work ? orderChoice(plant.work) : plant.target)
        )
          send("Choosing", async () => {
            try {
              await connection.reducers.setFactoryRecipe({
                lineId: row.id,
                machineId: laneId,
                productId: product,
              });
            } catch (error) {
              // The window shows what the machine is set to.
              change({ product: undefined });
              throw error;
            }
          });
      },
      setBatches: (batches) => change({ batches }),
      setEndless: (endless) => change({ endless }),
      start: () =>
        send("Giving the order", async () => {
          const { product, batches, endless } = chosen();
          await connection.reducers.orderFactoryMachine({
            lineId: row.id,
            machineId: laneId,
            productId:
              product ??
              (plant!.work ? orderChoice(plant!.work) : plant!.target),
            batches: endless ? 0 : batches,
          });
          draft = undefined;
        }),
      pause: (paused) => command(paused ? "pause" : "resume")(),
      stop: command("stop"),
      dismissRefusal: () => (refused = undefined),
    };
    const stock = JSON.parse(row.stockJson) as LineStock;
    // Whoever may use the cargo of a ship feeds a small machine by hand.
    const byHand = row.mayUse && plant?.size === "sm";
    const stationId = readStationDeckId(row.deckId)?.stationId;
    const workshop = !!stationId && !!lineDesign(row.designId)?.public;
    if (byHand && (!stationId || workshop))
      crates ??= watchRoomCrates(connection);
    const myBatch =
      byHand &&
      connection.db.ownFactoryBatches?.id.find(
        JSON.stringify([row.id, laneId]),
      );
    const choice =
      set.product ?? (plant?.work ? orderChoice(plant.work) : plant?.target);
    const selected = choice && floor.catalog.get(choice.split("|")[0]!);
    const grid =
      byHand &&
      row.mayOrder &&
      (!stationId || workshop) &&
      selected &&
      choice &&
      !choice.includes("workshop/accept/") &&
      (!ofHands(selected.id) || goesToFreight(selected)) &&
      !routesOf(floor.net).some(
        ({ from, to }) =>
          from.owner === machine || to.some((p) => p.owner === machine),
      )
        ? {
            batches: set.batches,
            limit: batchLimits.runs(),
            start: (all: boolean) =>
              send("Ordering from crates", async () => {
                await connection.reducers.queueFactoryBatch({
                  lineId: row.id,
                  machineId: laneId,
                  productId: choice,
                  batches: all ? 0 : chosen().batches,
                });
                draft = undefined;
              }),
          }
        : undefined;
    const nearby = () =>
      stationId && !workshop ? {} : (crates?.goods(row) ?? {});
    /** Common goods that wait for the player at the Freight exchange of this station. */
    const waiting = () =>
      Object.fromEntries(
        [...connection.db.ownStationFreight.iter()]
          .filter((f) => f.stationId === stationId && f.quality === "common")
          .map((f) => [itemKey(f), f.quantity]),
      );
    const hand = (
      what: string,
      request: (once: {
        lineId: string;
        machineId: string;
        expectedRevision: bigint;
        operationId: string;
      }) => Promise<void>,
    ) =>
      send(what, async () => {
        const [mine] = [...connection.db.ownInventoryState.iter()];
        if (mine)
          await request({
            lineId: row.id,
            machineId: machine,
            expectedRevision: mine.revision,
            operationId: createOperationId(),
          });
      });
    const { reducers } = connection;
    // Everybody who may use the machine takes things out, whatever its size.
    const storage: Omit<MachineActions, "showLine"> = {
      toGrid:
        workshop ||
        connection.db.visibleOwnStations?.shipId.find(row.instanceId)
          ? () =>
              hand("Sending it to the cargo grid", (once) =>
                reducers.unloadFactoryMachine({ ...once, slot: "grid" }),
              )
          : undefined,
      openStorage:
        openStorage &&
        (() =>
          send("Opening it", async () => {
            await reducers.openFactoryMachine({
              lineId: row.id,
              machineId: machine,
            });
            await openStorage(machineBoxId(row.id, machine));
          })),
      dismissRefusal: () => (refused = undefined),
    };
    const hands: Omit<MachineActions, "showLine"> = {
      // All of these goods in the bag and the crates here: the server takes what fits.
      load: ({ id, definitionId, quantity = 1, scrap }) =>
        hand("Putting it in", (once) =>
          scrap
            ? reducers.scrapInMachine({ ...once, itemId: id })
            : reducers.loadFactoryMachine({
                ...once,
                productId: definitionId,
                units: Math.max(
                  quantity,
                  carriedStacks(connection.db)
                    .filter((s) => itemKey(s) === definitionId)
                    .reduce((sum, s) => sum + (s.quantity ?? 1), 0) +
                    (nearby()[definitionId] ?? 0) +
                    (waiting()[definitionId] ?? 0),
                ),
              }),
        ),
      unload: () =>
        hand("Taking it out", (once) =>
          reducers.unloadFactoryMachine({ ...once, slot: "in" }),
        ),
      collect: () =>
        hand("Taking it out", (once) =>
          reducers.unloadFactoryMachine({ ...once, slot: "out" }),
        ),
      // A gun gets its quality in the hands of whoever takes it.
      toExchange:
        stationId &&
        (!plant?.target.startsWith("item:") ||
          (workshop && plant.target === "item:station-core"))
          ? () =>
              hand("Sending it", (once) =>
                reducers.unloadFactoryMachine({ ...once, slot: "freight" }),
              )
          : undefined,
      dismissRefusal: () => (refused = undefined),
    };
    return {
      name: row.name,
      machine,
      lane: laneId,
      pickLane: (id) => {
        lane = id;
        draft = refused = undefined;
      },
      actions: myBatch
        ? {
            cancel: () =>
              send("Cancelling", () =>
                connection.reducers.cancelFactoryBatch({
                  lineId: row.id,
                  machineId: laneId,
                }),
              ),
            dismissRefusal: actions.dismissRefusal,
            refuel: actions.refuel,
          }
        : plant && (row.mayOrder || row.mayUse)
          ? {
              ...(row.mayOrder && actions),
              ...(byHand && hands),
              ...(row.mayUse && storage),
              grid,
            }
          : undefined,
      line: line.read(
        Object.fromEntries(
          Object.entries(plants).map(([id, of]) => [
            id,
            (own: MachineSnapshot): Partial<MachineSnapshot> => ({
              history: history(
                state.lastMinute(id),
                recipeOf(floor.catalog, of)?.output ?? 1,
              ),
              aboard: !readStationDeckId(row.deckId),
              cratesShut: !row.mayUse,
              elapsedMs: ((tick % 20) + state.ahead) * 50,
              stationFuel: floor.state.fuel,
              taps: {
                power: powered,
                coolant: cooled !== false,
                fuel: true,
              },
              ...(id === laneId && {
                recipes,
                gradeHint: hint,
                makerLevel: levelProgress(
                  Number(
                    [...(connection.db.ownProgress?.iter() ?? [])][0]
                      ?.experience ?? 0n,
                  ),
                ).level,
                pending,
                refused,
                guest: machineAccess(row, plant.size === "sm"),
                keeps: lineDesign(row.designId)?.public
                  ? "Kept for you for 24 hours, then at the Freight exchange"
                  : undefined,
                carried: byHand
                  ? [
                      ...carriedStacks(connection.db).map((item) =>
                        plant.facility === "recycler"
                          ? scrapStack(item)
                          : {
                              id: item.id,
                              definitionId: itemKey(item),
                              quantity: item.quantity,
                            },
                      ),
                      ...Object.entries(nearby()).map(
                        ([definitionId, quantity]) => ({
                          id: "crates:" + definitionId,
                          definitionId,
                          quantity,
                        }),
                      ),
                      ...Object.entries(waiting()).map(
                        ([definitionId, quantity]) => ({
                          id: "freight:" + definitionId,
                          definitionId,
                          quantity,
                          exchange: true,
                        }),
                      ),
                    ].map((stack): CarriedStack => ({
                      ...stack,
                      width: 1,
                      height: 1,
                    }))
                  : row.mayUse === false
                    ? []
                    : stacksFor(own, floor, stock),
                crates: workshop || (!stationId && !!crates),
                exchange: !!stationId,
                ...(waits && withDraft({ ...own, recipes }, set)),
                ...(myBatch && {
                  order: {
                    active: true,
                    done: myBatch.done,
                    batches: myBatch.total,
                    grid: myBatch,
                  },
                }),
              }),
            }),
          ]),
        ),
      ),
    };
  };
  const art = (ui: CanvasUI): MachineArt => ({
    item: (id) => {
      // The catalogue of the machines knows ship parts that are no goods of a bag.
      const known = id.replace(/^item:/, ""),
        d = isInventoryItem(known) ? inventoryDefinition(known) : undefined,
        url = id.startsWith("component:")
          ? shipPartIcon(id.slice("component:".length))
          : d && (itemModelIcon(d) ?? d.iconUrl);
      const image = url ? requestImage(ui, url) : undefined;
      return image?.complete && image.naturalWidth ? { image } : undefined;
    },
  });
  /** The machine and what this person may do with it, for its panel. */
  const look = () => {
    const state = read(),
      stop = state?.line.stops.find(({ id }) => id === state.machine);
    if (stop?.kind !== "machine") return undefined;
    const views = stop.lanes ?? [stop.view],
      shown = Math.max(
        0,
        views.findIndex(({ id }) => id === state!.lane),
      );
    return {
      view: views[shown]!,
      actions: state!.actions ?? {},
      lanes: {
        views,
        shown,
        pick: (i: number) => state!.pickLane!(views[i]!.id),
      },
    };
  };
  return {
    display: createMachineService(read, close, { art }),
    page({ window, change }: PageOptions) {
      let last = look();
      return (
        last &&
        createMachineSource(() => (last = look() ?? last!), art, {
          ...{ window, change },
        })
      );
    },
    dispose: () => crates?.dispose(),
  };
}
