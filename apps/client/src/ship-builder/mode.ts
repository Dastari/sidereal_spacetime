/**
 * The ship builder in the game (#985). Downloaded when a player opens it at the counter of the Ship
 * Hall. It shows the player's own ship with the game's renderer, from a camera of its own. The design
 * is only here until it is paid for: then the server gets the difference and does the work.
 */
import { nameText } from "@sidereal/canvas-ui/kit";
import { createDesignerReview } from "@sidereal/canvas-ui/vessel-designer";
import {
  readShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { SharedWorldStore } from "@sidereal/net";
import type { SceneState } from "@sidereal/render";
import { shipBuildCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  prefabConstructionDocument,
  prefabDocumentAsShip,
} from "@sidereal/sim/prefab-construction";
import { newBuildProblem } from "@sidereal/sim/ship-build-check";
import type { ShipsAtCounter } from "@sidereal/sim/ship-build-quote";
import { orderCommands } from "@sidereal/sim/ship-order";
import { editVessel, PLAYER_PROFILE } from "@sidereal/sim/vessel-edit";
import { vesselPlan } from "@sidereal/sim/vessel-plan";
import { developerScene, vesselInputOf } from "../developer/scene";
import { openShipBench, type BenchShip, type ShipBenchHost } from "./bench";
import { createShipDesign } from "./design";
import { counterPrices, createReviewLock } from "./prices";
import {
  queueConfirmView,
  queuePanelView,
  queueRepairBays,
  type ShipBuildQueueRow,
} from "./queue-view";
import { credits, orderView } from "./view";

export interface ShipBuilderCalls {
  /** `ShipsAtCounter` as text. */
  ships(): Promise<string>;
  change(args: {
    shipId: string;
    expectedInstanceRevision: bigint;
    commandsJson: string;
    expectedCredits: bigint;
    operationId: string;
  }): Promise<unknown>;
  upgrade?(args: {
    shipId: string;
    expectedInstanceRevision: bigint;
    operationId: string;
  }): Promise<unknown>;
  startQueue?(args: {
    shipId: string;
    expectedInstanceRevision: bigint;
    commandsJson: string;
    operationId: string;
  }): Promise<unknown>;
  cancelQueue?(args: { shipId: string; operationId: string }): Promise<unknown>;
}
export interface ShipBuilderHost {
  /** Undefined while the connection is down. */
  readonly calls: () => ShipBuilderCalls | undefined;
  readonly renderer: () => ShipBenchHost["renderer"] | undefined;
  readonly covered: HTMLCanvasElement;
  /** What the game itself would draw now. */
  readonly game: () => SceneState;
  /** The renderer has built the ship. */
  readonly built: () => boolean;
  /** How many of a good wait for this player at the Freight exchange. */
  readonly own: (definitionId: string) => number;
  /** Credits of the player; undefined while they are not known. */
  readonly purse: () => number | undefined;
  /** Live active/paused build queue row for this ship, when subscribed (#986). */
  readonly queue?: () => ShipBuildQueueRow | undefined;
  readonly newOperation: () => string;
  /** `place`: also which vessel the renderer builds. */
  readonly changed: (what: "scene" | "place") => void;
  readonly closed: () => void;
}
type CounterShip = ShipsAtCounter["ships"][number];

/** Prices and shelves move on; what the server says when it is paid counts. */
const REFRESH_MS = 60_000;
const readShips = (text: string) => JSON.parse(text) as ShipsAtCounter;
const reason = (error: unknown) => {
  const text = (error instanceof Error ? error.message : String(error)).trim();
  return text ? text[0]!.toUpperCase() + text.slice(1) : "This did not work";
};

/** The first ship here that can be changed, or why there is none. */
export function shipToChange(answer: ShipsAtCounter) {
  const ship = answer.ships.find(({ problem }) => !problem);
  return ship
    ? { ship }
    : {
        why:
          answer.ships[0]?.problem ??
          "Your ship has to lie at a berth of this station",
      };
}
const designOf = (ship: CounterShip) => {
  const { prefab } = JSON.parse(ship.documentJson) as {
    prefab: { catalog: string; document: ShipPrefabDocumentV1 };
  };
  return createShipDesign(
    readShipPrefab(prefab.document),
    shipBuildCatalogFor(prefab.catalog),
  );
};

const structureSignature = (doc: ShipPrefabDocumentV1) => {
  const hull = (
    doc.volumes.find((v) => v.kind === "hull" && v.deck === 0)?.tiles ?? []
  )
    .map((t) => `${t.shape}:${t.x},${t.y},${t.rot},${t.reflected ? 1 : 0}`)
    .sort()
    .join(";");
  const rooms = doc.rooms
    .filter((r) => (r.deck ?? 0) === 0)
    .map(
      (r) =>
        `${r.id}:${r.type}:${r.rect.join(",")}:${r.finish?.use ?? ""}:${r.finish?.tone ?? ""}`,
    )
    .sort()
    .join(";");
  const edges = doc.edges
    .filter((e) => (e.deck ?? 0) === 0)
    .map((e) => `${e.id}:${e.type}:${e.a.join(",")}-${e.b.join(",")}`)
    .sort()
    .join(";");
  const mounts = (doc.mountTiles ?? [])
    .map((t) => `${t.id}:${t.at.join(",")}:${t.kind}:${t.facing}`)
    .sort()
    .join(";");
  return `${hull}|${rooms}|${edges}|${mounts}`;
};

/** The changed design as the renderer takes it: in the place of the ship itself, with its ids. */
export const previewDocument = (
  doc: ShipPrefabDocumentV1,
  catalog: Parameters<typeof prefabConstructionDocument>[1],
  { shipId, deckId }: Pick<CounterShip, "shipId" | "deckId">,
) =>
  JSON.stringify(
    prefabDocumentAsShip(
      prefabConstructionDocument(doc, catalog),
      shipId,
      deckId,
    ),
  );

export function openShipBuilder(
  host: ShipBuilderHost,
  first: ShipsAtCounter,
  firstShip: CounterShip,
) {
  // Nothing of the world around is shown while the ship is on the bench.
  const store = new SharedWorldStore(() => performance.now());
  let closed = false,
    answer = first,
    ship = firstShip,
    design = designOf(ship),
    previewHullSig = structureSignature(design.original),
    previewDoc = design.original,
    previewDocJson = ship.documentJson,
    answeredAt = performance.now(),
    pending = false,
    reading = false,
    cancelledByUser = false;
  const syncPreviewHull = (nextDoc: ShipPrefabDocumentV1) => {
    const nextSig = structureSignature(nextDoc);
    if (nextSig === previewHullSig) return;
    previewHullSig = nextSig;
    if (nextSig === structureSignature(design.original)) {
      previewDoc = design.original;
      previewDocJson = ship.documentJson;
    } else {
      try {
        previewDocJson = previewDocument(nextDoc, design.catalog, ship);
        previewDoc = nextDoc;
      } catch {
        // Not a whole ship at this moment: the last picture stays until it is one again.
        return;
      }
    }
    host.changed("place");
  };
  const activeQueue = () => host.queue?.();
  const isQueueMode = () => answer.buildMode === "queue";
  const serverNowMicros = () => {
    const base = BigInt(answer.nowMicros || "0");
    const elapsedMs = Math.max(0, Math.floor(performance.now() - answeredAt));
    return base + BigInt(elapsedMs) * 1000n;
  };
  const pricesOf = (next: ShipsAtCounter) =>
    counterPrices(
      next,
      design.catalog,
      host.own,
      () => performance.now() - answeredAt,
    );
  let prices = pricesOf(first);
  const onBench = (): BenchShip => ({ name: ship.name, design, pose: ship });
  const readAgain = async () => {
    const calls = host.calls();
    if (!calls || closed || reading) return;
    reading = true;
    answeredAt = performance.now();
    try {
      const next = readShips(await calls.ships());
      if (closed) return;
      const now = next.ships.find(({ shipId }) => shipId === ship.shipId);
      if (now && now.revision !== ship.revision) {
        // Built. Or somebody else changed it, and then this design has no ship.
        review.close();
        reviewLock.close();
        ship = now;
        design = designOf(ship);
        previewHullSig = structureSignature(design.original);
        previewDoc = design.original;
        previewDocJson = ship.documentJson;
        bench.show(onBench());
        host.changed("place");
      }
      answer = next;
      answeredAt = performance.now();
      prices = pricesOf(next);
      bench.refresh();
    } catch {
      // The old prices stay. The server checks them again before it takes money.
    } finally {
      reading = false;
    }
  };
  const pay = async (total: number) => {
    const calls = host.calls();
    if (!calls || pending) return;
    pending = true;
    bench.ui.invalidate();
    try {
      await calls.change({
        shipId: ship.shipId,
        expectedInstanceRevision: BigInt(ship.revision),
        commandsJson: JSON.stringify(
          orderCommands(design.original, design.ship, design.catalog),
        ),
        expectedCredits: BigInt(total),
        operationId: host.newOperation(),
      });
      review.close();
      reviewLock.close();
      bench.toasts.push({
        ...{ tone: "success", title: `${nameText(ship.name)} is rebuilt` },
        detail: "What came out waits at the Freight exchange.",
      });
      answeredAt = -Infinity;
      await readAgain();
    } catch (error) {
      review.close();
      reviewLock.close();
      bench.toasts.push({
        ...{ id: "why", tone: "danger", title: "Nothing was changed" },
        detail: reason(error),
      });
      void readAgain();
    } finally {
      pending = false;
      bench.ui.invalidate();
    }
  };

  const startQueueBuild = async () => {
    const calls = host.calls();
    if (!calls?.startQueue || pending) return;
    pending = true;
    bench.ui.invalidate();
    const waits = !!queueConfirmView(design, ship, host.own, prices.part)
      .missingReason;
    try {
      await calls.startQueue({
        shipId: ship.shipId,
        expectedInstanceRevision: BigInt(ship.revision),
        commandsJson: JSON.stringify(
          orderCommands(design.original, design.ship, design.catalog),
        ),
        operationId: host.newOperation(),
      });
      review.close();
      reviewLock.close();
      // Reset the local draft to the live ship so unbuilt pieces appear only when finished.
      design = designOf(ship);
      previewHullSig = structureSignature(design.original);
      previewDoc = design.original;
      previewDocJson = ship.documentJson;
      bench.show(onBench());
      host.changed("place");
      bench.toasts.push({
        tone: "success",
        title: waits
          ? "The drones wait for material"
          : `Drones started building ${nameText(ship.name)}`,
        detail: waits
          ? "They start by themselves when it is in station storage or in a crate on the ship's cargo grid."
          : "Pieces appear as they finish. Cancel anytime to get everything back.",
      });
      answeredAt = -Infinity;
      await readAgain();
    } catch (error) {
      review.close();
      reviewLock.close();
      bench.toasts.push({
        id: "why",
        tone: "danger",
        title: "Build could not start",
        detail: reason(error),
      });
      void readAgain();
    } finally {
      pending = false;
      bench.ui.invalidate();
    }
  };

  const cancelQueueBuild = async () => {
    const calls = host.calls();
    if (!calls?.cancelQueue || pending) return;
    pending = true;
    cancelledByUser = true;
    bench.ui.invalidate();
    try {
      await calls.cancelQueue({
        shipId: ship.shipId,
        operationId: host.newOperation(),
      });
      bench.toasts.push({
        tone: "primary",
        title: "Build cancelled",
        detail: "You get everything back that was not built yet.",
      });
      answeredAt = -Infinity;
      await readAgain();
    } catch (error) {
      cancelledByUser = false;
      bench.toasts.push({
        id: "why",
        tone: "danger",
        title: "Build could not be cancelled",
        detail: reason(error),
      });
      void readAgain();
    } finally {
      pending = false;
      bench.ui.invalidate();
    }
  };

  const applyUpgrade = async () => {
    const calls = host.calls();
    if (!calls?.upgrade || pending || design.changed) return;
    pending = true;
    bench.ui.invalidate();
    try {
      await calls.upgrade({
        shipId: ship.shipId,
        expectedInstanceRevision: BigInt(ship.revision),
        operationId: host.newOperation(),
      });
      bench.toasts.push({
        tone: "success",
        title: `${nameText(ship.name)} updated to the newer design`,
        detail: "Your changes were carried over.",
      });
      answeredAt = -Infinity;
      await readAgain();
    } catch (error) {
      bench.toasts.push({
        id: "why",
        tone: "danger",
        title: "Design update could not be applied",
        detail: reason(error),
      });
      void readAgain();
    } finally {
      pending = false;
      bench.ui.invalidate();
    }
  };
  const designNotice = () => {
    const update = ship.designUpdate;
    if (!update)
      return ship.keepsMaterial
        ? {
            tone: "primary" as const,
            title: "A free ship keeps its material",
            detail:
              "What this ship came with stays with it and is used first when you change it. What you add is yours.",
          }
        : undefined;
    const summary = update.whatsNew.join(" · ");
    if (update.canApply) {
      return {
        tone: "primary" as const,
        title: `Newer design available (r${update.toRevision})`,
        detail: design.changed
          ? `${summary}. Finish or undo your edits before applying.`
          : summary,
        action: host.calls()?.upgrade
          ? {
              label: "Apply update",
              disabled: pending || design.changed,
              run: () => void applyUpgrade(),
            }
          : undefined,
      };
    }
    const why = [
      ...update.conflicts.map((c) => `${c.label}: ${c.reason}`),
      ...(update.buildProblem ? [update.buildProblem] : []),
    ]
      .slice(0, 2)
      .join(" ");
    return {
      tone: "warning" as const,
      title: `Newer design (r${update.toRevision}) does not fit`,
      detail: why || summary,
    };
  };

  let wrong: string | undefined;
  /** The walk through the whole ship takes too long for every click, so it waits until the design
   * has rested for a second (#940). */
  let seen = design.ship,
    walked: { ship: ShipPrefabDocumentV1; why?: string } | undefined;
  /** The server gets the difference, not the design, and has to come to the same ship with it. */
  const orderProblem = (now: ShipPrefabDocumentV1) => {
    const built = editVessel(
      design.original,
      orderCommands(design.original, now, design.catalog),
      { catalog: design.catalog, profile: PLAYER_PROFILE },
    );
    return built.ok ? undefined : built.problems[0]?.text;
  };
  const walkWhenResting = () => {
    const now = design.ship,
      rests = seen === now;
    seen = now;
    if (!rests || design.held || !design.changed || walked?.ship === now)
      return;
    if (design.problems.length) return;
    walked = {
      ship: now,
      why:
        newBuildProblem(design.original, now, design.catalog) ??
        orderProblem(now),
    };
    if (walked.why) bench.ui.invalidate();
  };
  const reviewLock = createReviewLock();
  // Read once for each picture: the panel first, then the page before paying.
  let order = orderView(design, prices.quote, ship.contents);
  const bench = openShipBench(
    {
      renderer: host.renderer()!,
      ...{ covered: host.covered, built: host.built },
      builtChanged: () => host.changed("scene"),
      onDesignChange: syncPreviewHull,
      builtDocument: () => previewDoc,
      ...{ title: "Ship builder", place: () => "AT THE SHIP HALL" },
      shop: () => prices,
      queueShelf: () =>
        isQueueMode()
          ? {
              ownPart: (itemId) => {
                const s = ship.materialSources?.[itemId];
                return s
                  ? s.station + s.crates + s.inventory
                  : host.own(itemId);
              },
            }
          : undefined,
      border: vesselPlan,
      notice: () => {
        const q = activeQueue();
        if (q) {
          return queuePanelView(q, serverNowMicros(), {
            cancel: () => void cancelQueueBuild(),
            pending,
          }).notice;
        }
        return designNotice();
      },
      order: () => {
        const q = activeQueue();
        if (q) {
          return queuePanelView(q, serverNowMicros(), {
            cancel: () => void cancelQueueBuild(),
            pending,
          }).order;
        }
        if (isQueueMode()) {
          const confirm = queueConfirmView(design, ship, host.own, prices.part);
          return {
            heading: "Materials",
            prices: confirm.lines,
            totalLabel: "Build time",
            total: confirm.totalTimeText,
            label: "Check and start",
            review: design.changed
              ? () => {
                  design.drop();
                  wrong = newBuildProblem(
                    design.original,
                    design.ship,
                    design.catalog,
                  );
                  order = orderView(design, prices.quote, ship.contents);
                  review.open();
                  bench.refresh();
                }
              : undefined,
          };
        }
        order = orderView(design, prices.quote, ship.contents);
        return {
          ...{ prices: order.prices, total: credits(order.total) },
          label: "Check and pay",
          review: design.changed
            ? () => {
                design.drop();
                // Walks through the whole ship, so only once and not for every step.
                wrong = newBuildProblem(
                  design.original,
                  design.ship,
                  design.catalog,
                );
                order = orderView(design, prices.quote, ship.contents);
                reviewLock.open(order.total);
                review.open();
                bench.refresh();
              }
            : undefined,
        };
      },
      leaving: () =>
        !activeQueue() && design.changed
          ? {
              title: "Leave without rebuilding?",
              message: "Your design is lost. Your ship stays as it is.",
            }
          : undefined,
      busy: () => pending,
      slowProblem: () =>
        design.changed && walked?.ship === design.ship ? walked.why : undefined,
      locked: () => !!activeQueue(),
      over: drawReview,
      closed() {
        closed = true;
        clearInterval(timer);
        clearInterval(droneTimer);
        host.closed();
      },
    },
    onBench(),
  );
  const review = createDesignerReview(bench.ui);
  function drawReview() {
    if (isQueueMode()) {
      const confirm = queueConfirmView(design, ship, host.own, prices.part);
      review.draw({
        ...confirm.reviewPatch,
        changes: order.changes,
        lost: order.lost,
        blocked: !host.calls()?.startQueue ? "The connection is down" : wrong,
        pending,
        accept: () => {
          void startQueueBuild();
        },
        closed: () => {
          bench.ui.invalidate();
        },
      });
      return;
    }
    const purse = host.purse();
    const lock = reviewLock.view(order.total);
    review.draw({
      changes: order.changes,
      prices: order.prices,
      total: credits(order.total),
      purse: purse === undefined ? "—" : credits(purse),
      note: {
        title: "What comes out is still yours",
        detail:
          "A machine waits for you at the Freight exchange, and so does its ammunition. Furniture comes back as its material, all of it.",
      },
      lost: order.lost,
      changed: lock.changed,
      acceptLabel: lock.acceptLabel,
      blocked: !host.calls()
        ? "The connection is down"
        : (wrong ??
          order.missing ??
          (purse !== undefined && purse < order.total
            ? "You do not have enough credits"
            : undefined)),
      pending,
      accept: () => {
        order = orderView(design, prices.quote, ship.contents);
        const confirmed = reviewLock.click(order.total);
        if (confirmed === undefined) {
          bench.ui.invalidate();
          return;
        }
        void pay(confirmed);
      },
      closed: () => {
        reviewLock.close();
        bench.ui.invalidate();
      },
    });
  }
  let lastPurse = host.purse();
  let lastQueueKey = "";
  let hadQueue = !!activeQueue();
  const timer = setInterval(() => {
    if (!pending && !activeQueue() && !document.hidden) walkWhenResting();
    const nextPurse = host.purse();
    if (nextPurse !== lastPurse) {
      lastPurse = nextPurse;
      bench.ui.invalidate();
    }
    const q = activeQueue();
    const qKey = q
      ? `${q.revision}:${q.currentStep}:${q.status}:${q.statusReason}`
      : "";
    if (q) {
      if (qKey !== lastQueueKey) {
        const stepChanged = lastQueueKey !== "";
        lastQueueKey = qKey;
        bench.ui.invalidate();
        if (stepChanged) void readAgain();
      } else {
        // Keep countdown ticking smoothly every second.
        bench.ui.invalidate();
      }
      hadQueue = true;
    } else if (hadQueue) {
      hadQueue = false;
      lastQueueKey = "";
      if (!cancelledByUser) {
        bench.toasts.push({
          tone: "success",
          title: `${nameText(ship.name)} is built`,
          detail: "All pieces are finished.",
        });
      }
      cancelledByUser = false;
      host.changed("scene");
      void readAgain();
    }
    if (
      performance.now() - answeredAt > REFRESH_MS &&
      !pending &&
      !document.hidden
    )
      void readAgain();
  }, 1_000);
  // Keep active or waiting build drones flying/hovering smoothly with welding arcs alive (<160 ms interval).
  const droneTimer = setInterval(() => {
    if (closed || document.hidden) return;
    const st = activeQueue()?.status;
    if (st === "active" || st === "paused_missing_material")
      host.changed("scene");
  }, 100);

  const place = () => ({
    ...{ kind: "ship" as const, id: ship.shipId },
    ship: {
      ...{ instanceId: ship.shipId, name: ship.name, revision: 0 },
      ...{ documentJson: previewDocJson, deckId: ship.deckId },
      ...{ floorM: ship.floorM, furnishingsJson: "{}", furnishingRevision: 0 },
    },
  });
  return {
    close: bench.close,
    store,
    vessel: () => ({
      key:
        previewDoc === design.original
          ? `build:${ship.shipId}:${ship.revision}`
          : `build:${ship.shipId}:${ship.revision}:${previewHullSig}`,
      input: vesselInputOf(place(), []),
    }),
    builtVesselId: () => ship.shipId,
    scene: (game: SceneState): SceneState => {
      const base = developerScene(
        game,
        place(),
        {
          ...{ tick: "0", micros: "0", stations: [], people: [], outside: [] },
          ships: [
            {
              ...{ id: ship.shipId, name: ship.name, heading: ship.heading },
              ...{ x: ship.x, y: ship.y, vx: 0, vy: 0, omega: 0 },
              ...{ asset: "", assetRevision: 0 },
            },
          ],
        } as unknown as Parameters<typeof developerScene>[2],
        { built: host.built(), rooms: !bench.roof, at: bench.pose },
      );
      const q = activeQueue();
      return q
        ? {
            ...base,
            repairBays: queueRepairBays(
              [q],
              performance.now(),
              serverNowMicros(),
            ),
          }
        : base;
    },
    /** For tests and reviews. */
    state: () => ({ design, answer, pose: { ...bench.pose } }),
  };
}
export type ShipBuilder = ReturnType<typeof openShipBuilder>;
