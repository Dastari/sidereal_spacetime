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
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { newBuildProblem } from "@sidereal/sim/ship-build-check";
import type { ShipsAtCounter } from "@sidereal/sim/ship-build-quote";
import { orderCommands } from "@sidereal/sim/ship-order";
import { vesselPlan } from "@sidereal/sim/vessel-plan";
import { developerScene, vesselInputOf } from "../developer/scene";
import { openShipBench, type BenchShip, type ShipBenchHost } from "./bench";
import { createShipDesign } from "./design";
import { counterPrices, createReviewLock } from "./prices";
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
    prefabComponentCatalogFor(prefab.catalog),
  );
};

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
    answeredAt = performance.now(),
    pending = false,
    reading = false;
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
    if (!update) return undefined;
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
  const reviewLock = createReviewLock();
  // Read once for each picture: the panel first, then the page before paying.
  let order = orderView(design, prices.quote, ship.contents);
  const bench = openShipBench(
    {
      renderer: host.renderer()!,
      ...{ covered: host.covered, built: host.built },
      builtChanged: () => host.changed("scene"),
      ...{ title: "Ship builder", place: () => "AT THE SHIP HALL" },
      shop: () => prices,
      border: vesselPlan,
      notice: designNotice,
      order: () => {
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
        design.changed
          ? {
              title: "Leave without rebuilding?",
              message: "Your design is lost. Your ship stays as it is.",
            }
          : undefined,
      busy: () => pending,
      over: drawReview,
      closed() {
        closed = true;
        clearInterval(timer);
        host.closed();
      },
    },
    onBench(),
  );
  const review = createDesignerReview(bench.ui);
  function drawReview() {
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
  const timer = setInterval(() => {
    const nextPurse = host.purse();
    if (nextPurse !== lastPurse) {
      lastPurse = nextPurse;
      bench.ui.invalidate();
    }
    if (
      performance.now() - answeredAt > REFRESH_MS &&
      !pending &&
      !document.hidden
    )
      void readAgain();
  }, 1_000);

  const place = () => ({
    ...{ kind: "ship" as const, id: ship.shipId },
    ship: {
      ...{ instanceId: ship.shipId, name: ship.name, revision: 0 },
      ...{ documentJson: ship.documentJson, deckId: ship.deckId },
      ...{ floorM: ship.floorM, furnishingsJson: "{}", furnishingRevision: 0 },
    },
  });
  return {
    close: bench.close,
    store,
    vessel: () => ({
      key: `build:${ship.shipId}:${ship.revision}`,
      input: vesselInputOf(place(), []),
    }),
    builtVesselId: () => ship.shipId,
    scene: (game: SceneState): SceneState =>
      developerScene(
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
        { built: host.built(), rooms: true, at: bench.pose },
      ),
    /** For tests and reviews. */
    state: () => ({ design, answer, pose: { ...bench.pose } }),
  };
}
export type ShipBuilder = ReturnType<typeof openShipBuilder>;
