/**
 * The ship builder in the game (#985). Downloaded when a player opens it at the counter of the Ship
 * Hall. It shows the player's own ship with the game's renderer, from a camera of its own. The design
 * is only here until it is paid for: then the server gets the difference and does the work.
 */
import { nameText } from "@sidereal/canvas-ui/kit";
import {
  createDesignerReview,
  createShipChooser,
  type ChooserGroup,
} from "@sidereal/canvas-ui/vessel-designer";
import {
  readShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { SharedWorldStore } from "@sidereal/net";
import type { SceneState } from "@sidereal/render";
import { shipBuildCatalogFor } from "@sidereal/sim/prefab-catalog";
import { readServerAnswer } from "@sidereal/sim/server-answer";
import { newBuildProblem } from "@sidereal/sim/ship-build-check";
import type { ShipsAtCounter } from "@sidereal/sim/ship-build-quote";
import { namedShip, shipLookOf } from "@sidereal/sim/ship-look";
import { newShipProblem, flightNeeds } from "@sidereal/sim/ship-new";
import { crateInTheWork } from "@sidereal/sim/ship-crates-aboard";
import { orderCommands } from "@sidereal/sim/ship-order";
import {
  editVessel,
  NEW_SHIP_PROFILE,
  PLAYER_PROFILE,
} from "@sidereal/sim/vessel-edit";
import { vesselPlan } from "@sidereal/sim/vessel-plan";
import type { FactoryLineRow } from "@sidereal/sim/factory-line-client";
import { developerScene, vesselInputOf } from "../developer/scene";
import { openShipBench, type BenchShip, type ShipBenchHost } from "./bench";
import { createShipDesign, type ShipDesign } from "./design";
import { counterPrices, createReviewLock } from "./prices";
import {
  REFIT_REFUND,
  queueChange,
  queueConfirmView,
  queuePanelView,
  type ShipBuildQueueRow,
} from "./queue-view";
import { queueRepairBays } from "./queue-bays";
import {
  canBegin,
  chooserGroups,
  flightChecklist,
  linesDrawn,
  previewDocument,
  shipById,
  type BuilderShip,
} from "./ships";
import {
  flightReport,
  trialHelm,
  type TrialHelm,
  type FlightView,
} from "./trial";
import type { DraftControls } from "@sidereal/sim/draft-flight";
import { plannedControls, SMALL_CORE } from "./controls";
import { controlWarning, credits, orderView } from "./view";
export { shipToBuild } from "./ships";

export interface ShipBuilderCalls {
  /** `ShipsAtCounter` as text. */
  ships(): Promise<string>;
  stampPad?(args: {
    shipId: string;
    expectedRevision: bigint;
    quote: string;
    operationId: string;
  }): Promise<unknown>;
  choose(args: { stationId: string; shipId: string }): Promise<unknown>;
  bring(args: {
    shipId: string;
    fromShipId: string;
    definitionId: string;
    quantity: number;
    operationId: string;
  }): Promise<unknown>;
  connected(): boolean;
  tryDraft(args: {
    trialId: string;
    shipId: string;
    startId: string;
    expectedInstanceRevision: bigint;
    commandsJson: string;
  }): Promise<unknown>;
  fly(args: DraftControls & { trialId: string }): Promise<string>;
  leaveTrial(args: { trialId: string }): Promise<unknown>;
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
  /** A new ship from the bare hull of a plan (#1491). */
  startNew?(args: {
    startId: string;
    commandsJson: string;
    operationId: string;
  }): Promise<unknown>;
  cancelQueue?(args: { shipId: string; operationId: string }): Promise<unknown>;
}
export interface ShipBuilderHost {
  /** Undefined while the connection is down. */
  readonly calls: () => ShipBuilderCalls | undefined;
  readonly renderer: () => (ShipBenchHost["renderer"] & FlightView) | undefined;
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
  readonly queue?: (shipId: string) => ShipBuildQueueRow | undefined;
  readonly newOperation: () => string;
  /** `place`: also which vessel the renderer builds. */
  readonly changed: (what: "scene" | "place") => void;
  readonly closed: () => void;
}

/** Prices and shelves move on; what the server says when it is paid counts. */
const REFRESH_MS = 60_000;
const readShips = readServerAnswer<ShipsAtCounter>;
const reason = (error: unknown) => {
  const text = (error instanceof Error ? error.message : String(error)).trim();
  return text ? text[0]!.toUpperCase() + text.slice(1) : "This did not work";
};

const designOf = (ship: BuilderShip) => {
  const { prefab } = JSON.parse(ship.documentJson) as {
    prefab: { catalog: string; document: ShipPrefabDocumentV1 };
  };
  const document = readShipPrefab(prefab.document);
  if (ship.stationPlan && document.id === "ind.s.station-core")
    document.sizeClass = ship.stationPlan;
  return createShipDesign(
    // As the server reads it: with the name that its owner gave the ship.
    ship.startId ? document : namedShip(document, ship.name),
    shipBuildCatalogFor(prefab.catalog),
    ship.startId ? NEW_SHIP_PROFILE : PLAYER_PROFILE,
    undefined,
    ship.locks,
  );
};

const structureSignature = (doc: ShipPrefabDocumentV1) => {
  const hull = doc.volumes
    .filter((v) => v.deck === 0)
    .flatMap((v) => v.tiles)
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
  const { theme, cockpit = "", name, number, emblem } = shipLookOf(doc);
  return `${hull}|${rooms}|${edges}|${mounts}|${[theme, cockpit, name, number, emblem].join(":")}`;
};

export function openShipBuilder(
  host: ShipBuilderHost,
  first: ShipsAtCounter,
  { ship: firstShip, choose }: { ship: BuilderShip; choose: boolean },
) {
  // Nothing of the world around is shown while the ship is on the bench.
  const store = new SharedWorldStore(() => performance.now());
  let closed = false,
    answer = first,
    ship: BuilderShip = firstShip,
    design = designOf(ship),
    previewHullSig = structureSignature(design.original),
    previewDoc = design.original,
    previewDocJson = ship.documentJson,
    answeredAt = performance.now(),
    pending = false,
    reading = false,
    cancelledByUser = false;
  /** What somebody began on another ship here is still there when they come back to it. */
  const designs = new Map<string, { revision: string; design: ShipDesign }>();
  /** Puts a ship on the bench. */
  const take = (next: BuilderShip) => {
    designs.set(ship.shipId, { revision: ship.revision, design });
    const kept = designs.get(next.shipId);
    if (ship.shipId !== next.shipId) cancelledByUser = false;
    ship = next;
    design = kept?.revision === next.revision ? kept.design : designOf(next);
    designs.set(next.shipId, { revision: next.revision, design });
    previewHullSig = structureSignature(design.original);
    previewDoc = design.original;
    previewDocJson = ship.documentJson;
    walked = undefined;
    seen = design.ship;
    syncPreviewHull(design.ship);
    prices = pricesOf(answer);
    bench.show(onBench());
    host.changed("place");
  };
  /** It is a design only: nothing of it is built. */
  const isNew = () => !!ship.startId && !ship.building;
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
  const activeQueue = () => host.queue?.(ship.shipId);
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
      answer = next;
      groups = undefined;
      const now: BuilderShip | undefined =
        shipById(next, ship.shipId) ??
        // The new ship was cancelled: back to the hull it began with, and to its design.
        (ship.building && next.newShip?.home && !cancelledByUser
          ? next.ships[0]
          : undefined) ??
        (ship.building ? shipById(next, `new:${ship.startId}`) : undefined);
      if (
        now &&
        (now.revision !== ship.revision || now.shipId !== ship.shipId)
      ) {
        // Built. Or somebody else changed it, and then this design has no ship.
        review.close();
        reviewLock.close();
        if (ship.building && !now.startId)
          designs.delete(`new:${ship.startId}`);
        take(now);
      } else if (now) ship = now;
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
        commandsJson: JSON.stringify(commandsOf()),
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

  /** The new ship that has just been ordered is what one wants to see now. */
  const showWorks = () => {
    const id = answer.newShip?.building?.shipId,
      works = id && shipById(answer, id);
    if (works) take(works);
  };
  const startNewShip = async () => {
    const calls = host.calls(),
      { startId } = ship;
    if (!calls?.startNew || !startId || pending) return;
    pending = true;
    bench.ui.invalidate();
    const waits = !!confirmView().missingReason;
    try {
      await calls.startNew({
        startId,
        commandsJson: JSON.stringify(commandsOf()),
        operationId: host.newOperation(),
      });
      bench.toasts.push({
        tone: "success",
        title: waits
          ? "The drones wait for material"
          : "The drones build your new ship",
        detail: answer.newShip?.home
          ? waits
            ? "Put missing material on the station cargo grid or on a docked ship you own."
            : "Your ship will dock at a free collar or wait beside the station for EVA boarding."
          : waits
            ? "They start by themselves when it is in station storage."
            : "You can leave. The ship stands at a free berth of this station when it is done.",
      });
      answeredAt = -Infinity;
      await readAgain();
      showWorks();
    } catch (error) {
      bench.toasts.push({
        ...{ id: "why", tone: "danger", title: "The ship was not begun" },
        detail: reason(error),
      });
      void readAgain();
    } finally {
      review.close();
      pending = false;
      bench.ui.invalidate();
    }
  };

  const startQueueBuild = async () => {
    if (isNew()) return startNewShip();
    const calls = host.calls();
    if (!calls?.startQueue || pending) return;
    pending = true;
    bench.ui.invalidate();
    const waits = !!confirmView().missingReason;
    try {
      await calls.startQueue({
        shipId: ship.shipId,
        expectedInstanceRevision: BigInt(ship.revision),
        commandsJson: JSON.stringify(commandsOf()),
        operationId: host.newOperation(),
      });
      review.close();
      reviewLock.close();
      // Back to the live ship, so that unbuilt pieces appear only when finished.
      design = designOf(ship);
      take(ship);
      bench.toasts.push({
        tone: "success",
        title: design.ship.station
          ? waits
            ? "Waiting for materials"
            : "Station build started"
          : waits
            ? "The drones wait for material"
            : `Drones started building ${nameText(ship.name)}`,
        detail: design.ship.station
          ? ship.droneCount === 0
            ? "Stay aboard to build by hand. Supply your cargo grid."
            : REFIT_REFUND
          : waits
            ? "They start by themselves when it is in station storage or in a crate on the ship's cargo grid."
            : `Pieces appear as they finish. ${REFIT_REFUND}`,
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
    const built = editVessel(design.original, commandsOf(), {
      ...{ catalog: design.catalog, profile: design.profile },
    });
    return built.ok ? undefined : built.problems[0]?.text;
  };
  const buildProblem = (now: ShipPrefabDocumentV1) =>
    isNew()
      ? (newShipProblem(now, design.catalog) ??
        (answer.newShip?.home
          ? flightNeeds(now, design.catalog).find((n) => !n.done)?.hint
          : undefined))
      : (newBuildProblem(design.original, now, design.catalog) ??
        (ship.crates &&
          crateInTheWork(
            ship.crates,
            design.original,
            confirmView().steps,
            design.catalog,
          )));
  const walkWhenResting = () => {
    const now = design.ship,
      rests = seen === now;
    seen = now;
    if (!rests || design.held || !design.changed || walked?.ship === now)
      return;
    if (design.problems.length) return;
    // What it still needs to be begun is on the list beside it.
    if (isNew() && !canBegin(now, design.catalog)) return;
    walked = {
      ship: now,
      why: buildProblem(now) ?? orderProblem(now),
    };
    if (walked.why) bench.ui.invalidate();
  };
  const commandsOf = () => design.commands();
  /** The bill and the time of the design. Worked out once for each design and each second. */
  let confirmed:
    | {
        ship: ShipPrefabDocumentV1;
        from: BuilderShip;
        at: number;
        view: ReturnType<typeof queueConfirmView>;
      }
    | undefined;
  const confirmView = () => {
    const at = performance.now();
    if (
      confirmed?.ship !== design.ship ||
      confirmed.from !== ship ||
      at - confirmed.at > 1_000
    )
      confirmed = {
        ...{ ship: design.ship, from: ship, at },
        view: queueConfirmView(
          design,
          ship,
          answer.newShip?.home ? undefined : host.own,
          prices.part,
          ship.startId
            ? []
            : answer.ships.filter((s) => s.shipId !== ship.shipId),
        ),
      };
    return confirmed.view;
  };
  const mayReview = () =>
    isNew()
      ? !answer.newShip?.problem && canBegin(design.ship, design.catalog)
      : design.changed;
  let groups: ChooserGroup[] | undefined;
  const reviewLock = createReviewLock();
  // Read once for each picture: the panel first, then the page before paying.
  let order = orderView(design, prices.quote, ship.contents);
  let failedCore: { doc: ShipPrefabDocumentV1; reason: string } | undefined;
  const lacksControls = () =>
    !design.ship.station &&
    plannedControls(design.ship, design.catalog.revision).add > 0;
  const ownBuildPart = (itemId: string) => {
    const s = ship.materialSources?.[itemId];
    return s
      ? s.station + s.crates + s.inventory
      : answer.newShip?.home
        ? 0
        : host.own(itemId);
  };
  function warning() {
    if (!lacksControls() || activeQueue()) return;
    const doc = design.ship;
    const add = () => {
      if (pending || activeQueue() || design.ship !== doc) return;
      const reason = design.addComputer();
      failedCore = reason ? { doc, reason } : undefined;
      if (!reason) {
        order = orderView(design, prices.quote, ship.contents);
        if (review.isOpen()) {
          wrong = buildProblem(design.ship);
          if (!isQueueMode()) reviewLock.open(order.total);
        }
      }
      bench.refresh();
    };
    const offer = answer.newShip?.home ? undefined : prices.part(SMALL_CORE);
    const own = ownBuildPart("part." + SMALL_CORE);
    return controlWarning(
      design,
      isQueueMode() ? { price: 0, left: 0, ...offer, own } : offer,
      pending ? undefined : add,
      isQueueMode(),
      failedCore?.doc === doc ? failedCore.reason : undefined,
    );
  }
  let trial: TrialHelm | undefined;
  let copyJson = "";
  async function tryDraft() {
    if (pending || reading || activeQueue() || ship.building) return;
    design.drop();
    pending = true;
    try {
      const calls = host.calls();
      if (!calls) throw Error("The connection is down");
      const why = design.problems[0]?.text ?? buildProblem(design.ship);
      if (why) throw Error(why);
      const trialId = host.newOperation();
      copyJson = previewDocument(design.ship, design.catalog, ship);
      await calls.tryDraft({
        trialId,
        shipId: isNew() ? "" : ship.shipId,
        startId: ship.startId ?? "",
        expectedInstanceRevision: BigInt(ship.revision),
        commandsJson: JSON.stringify(commandsOf()),
      });
      if (closed) return void calls.leaveTrial({ trialId }).catch(() => {});
      trial = trialHelm(
        bench,
        host.renderer()!,
        calls,
        trialId,
        copyJson,
        ship.name,
        (reason, frame) => {
          trial = undefined;
          pending = false;
          if (closed) return;
          bench.endFlight();
          if (frame) report.show(reason, frame);
          else bench.toasts.push({ title: reason });
          host.changed("place");
          bench.refresh();
        },
        () => host.changed("scene"),
      );
      bench.beginFlight();
      host.changed("place");
    } catch (error) {
      pending = false;
      bench.toasts.push({
        title: "Cannot fly yet",
        detail: reason(error),
        tone: "warning",
      });
    }
    bench.ui.invalidate();
  }
  const bench = openShipBench(
    {
      renderer: host.renderer()!,
      ...{ covered: host.covered, built: host.built },
      builtChanged: () => host.changed("scene"),
      flight: () => trial,
      tryDraft: () =>
        answer.newShip?.home ||
        design.ship.station ||
        activeQueue() ||
        ship.building
          ? undefined
          : () => void tryDraft(),
      onDesignChange: syncPreviewHull,
      builtDocument: () => previewDoc,
      title: design.ship.station ? "Station builder" : "Ship builder",
      place: () =>
        answer.newShip?.home || design.ship.station
          ? "AT THE BUILD CONSOLE"
          : "AT THE SHIP HALL",
      look: true,
      stationThemes: () => ship.stationThemes,
      shop: () => prices,
      queueShelf: () =>
        isQueueMode()
          ? {
              aboard: (itemId) =>
                ship.startId
                  ? undefined
                  : answer.ships.find(
                      (s) =>
                        s.shipId !== ship.shipId &&
                        s.materialSources?.[itemId]?.crates,
                    )?.name,
              ownPart: ownBuildPart,
            }
          : undefined,
      border: vesselPlan,
      notice: () => {
        const q = activeQueue();
        if (q) {
          return queuePanelView(
            ...([q, serverNowMicros()] as const),
            {
              cancel: () => void cancelQueueBuild(),
              pending,
              home: !!ship.building && !!answer.newShip?.home,
            },
            !!ship.building,
          ).notice;
        }
        if (isNew() && answer.newShip?.problem)
          return {
            ...{ tone: "warning" as const, title: "No new ship now" },
            detail: answer.newShip.problem,
          };
        return warning() ?? designNotice();
      },
      checklist: () =>
        design.ship.station || activeQueue() || ship.building
          ? undefined
          : flightChecklist(
              design.ship,
              design.original,
              design.catalog,
              isNew(),
            ),
      ships: () =>
        answer.newShip || answer.ships.length > 1 ? openChooser : undefined,
      order: () => {
        const q = activeQueue();
        if (q) {
          return queuePanelView(q, serverNowMicros(), {
            home: !!ship.building && !!answer.newShip?.home,
            cancel: () => void cancelQueueBuild(),
            pending,
          }).order;
        }
        if (isQueueMode()) {
          const confirm = confirmView();
          return {
            heading: "Materials",
            prices: confirm.lines,
            totalLabel: "Build time",
            total: confirm.totalTimeText,
            label: lacksControls()
              ? "Check · parts without control"
              : "Check and start",
            review: mayReview()
              ? () => {
                  design.drop();
                  wrong = buildProblem(design.ship);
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
          label: lacksControls()
            ? "Check · parts without control"
            : "Check and pay",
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
        (!activeQueue() && design.changed) ||
        [...designs].some(
          ([id, kept]) =>
            kept.design !== design &&
            kept.design.changed &&
            // The drones build it already.
            !(id.startsWith("new:") && answer.newShip?.building),
        )
          ? {
              title: isNew()
                ? "Leave without building?"
                : "Leave without rebuilding?",
              message: isNew()
                ? "Your design of the new ship is lost."
                : "Your design is lost. Your ship stays as it is.",
            }
          : undefined,
      busy: () => pending,
      slowProblem: () =>
        design.changed && walked?.ship === design.ship ? walked.why : undefined,
      locked: () => !!activeQueue(),
      over: drawReview,
      closed() {
        closed = true;
        trial?.stop();
        clearInterval(timer);
        clearInterval(droneTimer);
        host.closed();
      },
    },
    onBench(),
  );
  const report = flightReport(bench);
  const review = createDesignerReview(bench.ui),
    chooser = createShipChooser(bench.ui);
  function openChooser() {
    if (pending) return;
    design.drop();
    chooser.open(ship.shipId);
    bench.refresh();
  }
  async function chooseShip(id: string) {
    if (pending) return;
    const next = shipById(answer, id);
    const calls = host.calls();
    if (id === "home-pad") {
      const core = answer.ships.find((s) => s.pad);
      if (!calls?.stampPad || !core?.pad || core.pad.problem) return;
      pending = true;
      try {
        await calls.stampPad({
          shipId: core.shipId,
          expectedRevision: BigInt(core.revision),
          quote: JSON.stringify(core.pad),
          operationId: host.newOperation(),
        });
        bench.toasts.push({
          tone: "success",
          title: "Landing pad built",
          detail:
            "Walk to the forward starboard corner of Build Control to reach the hangar lift.",
        });
      } catch (error) {
        bench.toasts.push({
          tone: "danger",
          title: "Could not build the pad",
          detail: reason(error),
        });
      } finally {
        pending = false;
        await readAgain();
        bench.ui.invalidate();
      }
      return;
    }
    if (!next || !calls) return;
    pending = true;
    try {
      if (!next.startId && !answer.newShip?.home)
        await calls.choose({ stationId: answer.stationId, shipId: id });
      if (!closed && id !== ship.shipId) take(next);
    } catch (error) {
      bench.toasts.push({
        tone: "danger",
        title: "Could not choose that ship",
        detail: reason(error),
      });
      void readAgain();
    } finally {
      pending = false;
      bench.ui.invalidate();
    }
  }
  async function bringParts({
    fromShipId,
    definitionId,
    quantity,
  }: NonNullable<ReturnType<typeof queueConfirmView>["bring"]>) {
    const calls = host.calls();
    if (!calls || pending) return;
    pending = true;
    bench.ui.invalidate();
    try {
      await calls.bring({
        shipId: ship.shipId,
        fromShipId,
        definitionId,
        quantity,
        operationId: host.newOperation(),
      });
      await readAgain();
    } catch (error) {
      bench.toasts.push({
        tone: "danger",
        title: "Could not bring those parts",
        detail: reason(error),
      });
      void readAgain();
    } finally {
      pending = false;
      bench.ui.invalidate();
    }
  }
  function drawChooser() {
    if (!chooser.isOpen()) return;
    chooser.draw({
      groups: (groups ??= chooserGroups(answer)),
      accept: (id) => void chooseShip(id),
      closed: () => bench.ui.invalidate(),
    });
  }
  function drawReview() {
    report.draw();
    drawChooser();
    if (isQueueMode()) {
      const confirm = confirmView();
      review.draw({
        ...confirm.reviewPatch,
        warning: warning(),
        ...(lacksControls() && {
          acceptLabel: confirm.missingReason
            ? "Queue · parts without control"
            : "Start · parts without control",
        }),
        bring: confirm.bring
          ? () => void bringParts(confirm.bring!)
          : undefined,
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
      warning: warning(),
      acceptLabel:
        lock.acceptLabel ??
        (lacksControls() ? "Pay · parts without control" : undefined),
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
  let previousQueue = activeQueue();
  const timer = setInterval(() => {
    if (!pending && !activeQueue() && !document.hidden) walkWhenResting();
    const nextPurse = host.purse();
    if (nextPurse !== lastPurse) {
      lastPurse = nextPurse;
      bench.ui.invalidate();
    }
    const q = activeQueue();
    const change = queueChange(previousQueue, ship.shipId, q);
    previousQueue = q;
    if (q) {
      // Keep the countdown ticking even when the step has not changed.
      bench.ui.invalidate();
      if (change === "changed") void readAgain();
    } else if (change === "ended") {
      if (!cancelledByUser) {
        bench.toasts.push({
          tone: "success",
          title: `${nameText(ship.name)} is built`,
          detail:
            ship.building && answer.newShip?.home
              ? "Board at the collar or by EVA alongside. Refuel before flying."
              : ship.building
                ? "It stands at a berth of this station. What it still needs before it can fly is on the list."
                : "All pieces are finished.",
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

  if (choose) openChooser();

  /** The production lines aboard (#1673); the same rows until the picture is another. */
  let lineRows:
    | { of: BuilderShip; doc: ShipPrefabDocumentV1; rows: FactoryLineRow[] }
    | undefined;
  const lines = () => {
    if (lineRows?.of !== ship || lineRows.doc !== previewDoc)
      lineRows = {
        ...{ of: ship, doc: previewDoc },
        rows: linesDrawn(ship, design.original, previewDoc),
      };
    return lineRows.rows;
  };
  const place = () => ({
    ...{ kind: "ship" as const, id: ship.shipId },
    ship: {
      ...{ instanceId: ship.shipId, revision: 0 },
      // As it stands on the hull with this design.
      name: shipLookOf(previewDoc).name || ship.name,
      ...{
        documentJson: trial ? copyJson : previewDocJson,
        deckId: ship.deckId,
      },
      ...{ floorM: ship.floorM, furnishingsJson: "{}", furnishingRevision: 0 },
    },
  });
  return {
    close: bench.close,
    store,
    vessel: () => ({
      key: trial
        ? "trial:" + ship.shipId + ":" + ship.revision
        : previewDoc === design.original
          ? `build:${ship.shipId}:${ship.revision}`
          : `build:${ship.shipId}:${ship.revision}:${previewHullSig}`,
      input: { ...vesselInputOf(place(), []), authoredFlightEffects: !!trial },
    }),
    builtVesselId: () => ship.shipId,
    practice: () => trial,
    scene: (game: SceneState): SceneState => {
      if (trial)
        return { ...trial.scene(game), constructionDeckId: ship.deckId };
      const bare = developerScene(
        game,
        place(),
        {
          ...{ tick: "0", micros: "0", stations: [], people: [], outside: [] },
          ships: [
            {
              ...{ id: ship.shipId, heading: ship.heading },
              name: shipLookOf(previewDoc).name || ship.name,
              ...{ x: ship.x, y: ship.y, vx: 0, vy: 0, omega: 0 },

              ...{ asset: "", assetRevision: 0 },
            },
          ],
        } as unknown as Parameters<typeof developerScene>[2],
        { built: host.built(), rooms: !bench.roof, at: bench.pose },
      );

      const base = { ...bare, factoryLines: lines() };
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
    state: () => ({ design, answer, ship, pose: { ...bench.pose } }),
  };
}
export type ShipBuilder = ReturnType<typeof openShipBuilder>;
