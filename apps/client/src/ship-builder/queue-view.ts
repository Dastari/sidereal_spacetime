/**
 * View models and drone-flight adapters for the Ship Hall build queue (#986).
 * Reuses existing canvas-ui vessel-designer props (`review.ts`, `screen.ts`) and
 * the existing `createRepairDroneView` (`packages/render/src/repair-drone-view.ts`).
 */
import { BAY_WITHOUT_POWER } from "@sidereal/sim/power-help";
import type {
  DesignerPriceLine,
  DesignerReviewProps,
  ShipDesignerProps,
} from "@sidereal/canvas-ui/vessel-designer";
import { nameText } from "@sidereal/canvas-ui/kit";
import { stationLenderFleet } from "@sidereal/sim/drone-rules";
import {
  droneQualityLabel,
  isDroneQuality,
  type DroneQuality,
} from "@sidereal/content/drone-rules";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { shipPartItemId } from "@sidereal/content/ship-part-items";
import {
  describeItemWhere,
  missingMaterialGuidance,
} from "@sidereal/content/item-sources";
import {
  STATION_BUILD_DRONES,
  buildDroneSpecFor,
  buildOrderMaterials,
  buildQueueSteps,
  formatBuildDuration,
  parseBuildTarget,
  type BuildQueueStep,
} from "@sidereal/sim/ship-build-queue";
import type { MaterialSourceBreakdown } from "@sidereal/sim/ship-build-quote";
import {
  orderCommands,
  shipOrder,
  type ShipOrder,
} from "@sidereal/sim/ship-order";
import { newShipOrder, newShipSteps } from "@sidereal/sim/ship-new";
import { vesselPieceName } from "@sidereal/sim/vessel-edit";
import type { ShipDesign } from "./design";
import { credits, type PartOffer } from "./view";

/** Client projection of an `own_ship_build_queue` row. */
export interface ShipBuildQueueRow {
  readonly shipId: string;
  readonly stationId: string;
  readonly droneTier: string;
  readonly droneCount: number;
  readonly currentStep: number;
  readonly totalSteps: number;
  readonly currentLabel: string;
  readonly nextLabel: string;
  readonly remainingSeconds: number;
  readonly currentTargetJson: string;
  readonly stepStartedMicros: bigint;
  readonly stepFinishesMicros: bigint;
  readonly workSecondsUsed: number;
  readonly status: string;
  readonly statusReason: string;
  readonly revision: bigint;
}

/** Compare consecutive observations of the build shown on the bench. */
export function queueChange(
  previous: ShipBuildQueueRow | undefined,
  shipId: string,
  current: ShipBuildQueueRow | undefined,
) {
  if (!previous || previous.shipId !== shipId) return;
  if (!current) return "ended";
  if (
    previous.revision !== current.revision ||
    previous.currentStep !== current.currentStep ||
    previous.status !== current.status ||
    previous.statusReason !== current.statusReason
  )
    return "changed";
}

const EMPTY_SOURCE: MaterialSourceBreakdown = {
  station: 0,
  crates: 0,
  inventory: 0,
};

const totalOf = (s: MaterialSourceBreakdown) =>
  s.station + s.crates + s.inventory;

const itemName = (definitionId: string) => {
  try {
    return nameText(inventoryDefinition(definitionId).name);
  } catch {
    return definitionId;
  }
};

/** Compact, plain-words list of where the player's stock of an item sits. */
export function describeSources(s: MaterialSourceBreakdown): string {
  const parts: string[] = [];
  if (s.station > 0) parts.push("station");
  if (s.crates > 0) parts.push("cargo grid");
  if (s.inventory > 0) parts.push("inventory");
  return parts.length ? parts.join(", ") : "none";
}

export function droneSummary(
  droneCount: number,
  droneTier: string,
  fromStation: boolean,
  droneLevel = 1,
): string {
  if (droneCount === 0) return "By hand · stay aboard";
  const quality: DroneQuality = isDroneQuality(droneTier)
    ? droneTier
    : droneTier === "medium"
      ? "uncommon"
      : "station";
  const label = droneQualityLabel(quality, droneLevel);
  const where = fromStation ? "station" : "drone bay";
  return `${droneCount} ${label} (${where})`;
}

/** Plain-words explanation when a build queue is paused. */
export function plainPauseReason(status: string, reason: string): string {
  const clean = reason.trim();
  if (clean) {
    const cap = clean[0]!.toUpperCase() + clean.slice(1);
    return /[.!?]$/.test(cap) ? cap : `${cap}.`;
  }
  if (status === "paused_missing_material")
    return "Waiting for missing material. Bring it to cargo or station storage to continue.";
  if (status === "paused_undocked")
    return "The ship left its berth. Dock there again, or power a drone bay on board.";
  if (status === "paused_combat")
    return "Combat nearby. Drones wait until it is safe, then resume automatically.";
  if (status === "paused_occupied")
    return "Leave the helm or step off the ship so drones can continue.";
  if (status === "paused_no_power") return `${BAY_WITHOUT_POWER}.`;
  if (status === "paused_no_berth")
    return "The ship is ready, but no berth is free. It is moored as soon as one is.";
  if (status === "paused_no_room")
    return "No room on board for removed materials. Make room to continue.";
  return "Building is paused.";
}

export interface QueueConfirmSummary {
  readonly bring?: {
    fromShipId: string;
    definitionId: string;
    quantity: number;
    description: string;
  };
  readonly lines: readonly DesignerPriceLine[];
  readonly totalTimeText: string;
  readonly dronesText: string;
  readonly missingReason?: string;
  /** What the drones do, piece by piece. */
  readonly steps: readonly BuildQueueStep[];
  readonly reviewPatch: Pick<
    DesignerReviewProps,
    | "title"
    | "subtitle"
    | "prices"
    | "totalLabel"
    | "total"
    | "balanceLabel"
    | "purse"
    | "acceptLabel"
    | "note"
  >;
}

/** The new parts that the player has no finished one of, and how many of each. */
function partsToMake(order: ShipOrder, have: (itemId: string) => number) {
  const wanted = new Map<string, number>();
  for (const { kind, what } of order.goesIn)
    if (kind !== "furniture") wanted.set(what, (wanted.get(what) ?? 0) + 1);
  return [...wanted]
    .map(([what, n]) => [what, n - have(shipPartItemId(what))] as const)
    .filter(([, n]) => n > 0);
}

/** Builds the confirm-step and right-panel summary when `buildMode === "queue"`. */
export function queueConfirmView(
  design: ShipDesign,
  ship: {
    readonly materialSources?: Readonly<
      Record<string, MaterialSourceBreakdown>
    >;
    readonly droneCount?: number;
    readonly fleet?: readonly import("@sidereal/sim/drone-rules").DroneSpec[];
    readonly droneSource?: "station" | "bay";
    readonly droneQuality?: DroneQuality;
    readonly droneLevel?: number;
  },
  fallbackOwn?: (definitionId: string) => number,
  /** What the shops here ask for a finished part. */
  offer?: (componentId: string) => PartOffer | undefined,
  otherShips: readonly {
    shipId: string;
    name: string;
    materialSources?: Readonly<Record<string, MaterialSourceBreakdown>>;
  }[] = [],
): QueueConfirmSummary {
  const fresh = !!design.profile.unbuilt;
  const order = fresh
    ? newShipOrder(design.ship, design.catalog)
    : shipOrder(design.original, design.ship, design.catalog);
  const sourcesOf = (id: string): MaterialSourceBreakdown => {
    const s = ship.materialSources?.[id];
    if (s) return s;
    const station = fallbackOwn?.(id) ?? 0;
    return station > 0 ? { ...EMPTY_SOURCE, station } : EMPTY_SOURCE;
  };
  const { required, missing } = buildOrderMaterials(
    order,
    design.catalog,
    (id) => totalOf(sourcesOf(id)),
  );
  const droneTier = ship.droneQuality ?? STATION_BUILD_DRONES.tier;
  const droneLevel = ship.droneLevel ?? STATION_BUILD_DRONES.itemLevel;
  const droneCount = ship.droneCount ?? STATION_BUILD_DRONES.count;
  const fromStation = (ship.droneSource ?? "station") === "station";
  const commands = design.commands();
  const work = [
    design.original,
    design.ship,
    commands,
    design.catalog,
    buildDroneSpecFor(droneTier, droneLevel),
    Math.max(1, droneCount),
    required,
  ] as const;
  const steps = fresh
    ? newShipSteps(...work, ship.fleet ?? stationLenderFleet())
    : commands.length
      ? buildQueueSteps(...work)
      : [];
  const totalMicros = steps.reduce(
    (sum, s) => sum + BigInt(s.durationMicros),
    0n,
  );
  const totalSeconds = Number(totalMicros / 1_000_000n);
  const totalTimeText = steps.length
    ? formatBuildDuration(totalSeconds)
    : "None";
  const dronesText = droneSummary(
    droneCount,
    droneTier,
    fromStation,
    droneLevel,
  );

  const entries = Object.entries(required).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const aboard = (id: string) =>
    otherShips.find((s) => s.materialSources?.[id]?.crates);
  const lines: DesignerPriceLine[] = entries.map(([id, needed]) => {
    const src = sourcesOf(id);
    const have = totalOf(src);
    const short = Math.max(0, needed - have);
    const source = short > 0 && aboard(id);
    const where = source
      ? "Aboard " + nameText(source.name)
      : short > 0
        ? (src.elsewhereAt ?? describeItemWhere(id))
        : describeSources(src);
    return {
      label: itemName(id),
      detail: where[0]!.toUpperCase() + where.slice(1),
      price: `${Math.min(have, needed)} of ${needed}`,
      ...(short > 0 ? { tone: "danger" as const } : {}),
    };
  });
  // The materials of a reactor are in no shop, but the finished one is.
  let bring: QueueConfirmSummary["bring"];
  const sold = partsToMake(order, (id) => totalOf(sourcesOf(id))).flatMap(
    ([what, n]): DesignerPriceLine[] => {
      const name = nameText(vesselPieceName(what, design.catalog));
      const definitionId = shipPartItemId(what);
      const source = aboard(definitionId);
      if (source) {
        const quantity = Math.min(
          n,
          source.materialSources![definitionId]!.crates,
        );
        const detail = "Aboard " + nameText(source.name);
        bring ??= {
          fromShipId: source.shipId,
          definitionId,
          quantity,
          description: `${quantity} × ${name} from ${nameText(source.name)}`,
        };
        // Advanced parts appear in the required bill themselves. Do not list or price them twice.
        if (missing.some((m) => m.definitionId === definitionId)) return [];
        return [{ label: name, detail, price: `${quantity} of ${n}` }];
      }
      const { shop, left, price } = offer?.(what) ?? { left: 0, price: 0 };
      if (!shop || left < n) return [];
      return [
        {
          label: `${name}${n > 1 ? ` × ${n}` : ""}`,
          detail: `Sold ready-made: ${shop}`,
          price: credits(price * n),
        },
      ];
    },
  );
  lines.unshift(...sold);
  if (!lines.length && commands.length) {
    lines.push({ label: "No extra material needed", price: "Ready" });
  }

  const missingReason =
    missing.length && bring
      ? "Bring " + bring.description
      : missing.length
        ? missingMaterialGuidance(missing)
        : undefined;

  return {
    lines,
    bring,
    steps,
    totalTimeText,
    dronesText,
    missingReason,
    reviewPatch: {
      title: missing.length
        ? "Queue build and wait for material?"
        : fresh
          ? "Build this new ship?"
          : design.ship.station
            ? "Extend this station?"
            : "Start building your ship?",
      subtitle:
        design.ship.station || ship.fleet
          ? [
              // What is missing, and where to get it, stands in the list.
              missing.length
                ? "Work starts when the missing material is on the cargo grid of the station or of a docked ship."
                : "Material comes from the cargo grid of the station or of a docked ship.",
              droneCount === 0
                ? "Stay aboard to work by hand."
                : "Your bay drones can work while you are away.",
            ]
              .filter(Boolean)
              .join(" ")
          : bring
            ? `Bring ${bring.description} to station freight to use here, then check the order again.`
            : missing.length
              ? "The drones wait and start as soon as the missing material is on the cargo grid or in station storage."
              : fresh
                ? "All material is set aside when the drones start. The ship stands at a free berth when they are done."
                : "Nothing has changed yet. All material is set aside when the drones start.",
      prices: lines,
      totalLabel: "Build time",
      total: totalTimeText,
      balanceLabel: droneCount === 0 ? "Work" : "Drones",
      purse: dronesText,
      acceptLabel: missing.length ? "Queue and wait" : "Start building",
      note: {
        title:
          fresh && !ship.fleet
            ? "You get everything back if you cancel"
            : "Cancelling returns unused material",
        detail: ship.fleet
          ? "Unused goods return to the cargo grid. Material in finished sections is spent."
          : fresh
            ? "Material on hand is set aside now. Cancel anytime before the ship is done and all of it comes back, also what is built already."
            : design.ship.station
              ? "Finished work stays. Removed parts go back to your cargo grid."
              : "Finished work stays on the ship. Removed parts wait at the Freight exchange.",
      },
    },
  };
}

/** Computes total remaining wall-clock seconds for an active queue at `nowMicros`. */
export function queueTimeLeftSeconds(
  queue: Pick<
    ShipBuildQueueRow,
    "stepFinishesMicros" | "remainingSeconds" | "status"
  >,
  nowMicros: bigint,
): number {
  const stepLeft =
    queue.stepFinishesMicros > nowMicros
      ? Number((queue.stepFinishesMicros - nowMicros) / 1_000_000n)
      : 0;
  return stepLeft + queue.remainingSeconds;
}

export const REFIT_REFUND =
  "Cancel to recover unused material. Finished work stays.";

/** Builds the right-panel `order` + `notice` props while a build queue is running or paused. */
export function queuePanelView(
  queue: ShipBuildQueueRow,
  nowMicros: bigint,
  actions: {
    readonly cancel: () => void;
    readonly pending?: boolean;
    readonly home?: boolean;
  },
  /** A ship that is not there before the last piece. */
  fresh = false,
): {
  readonly order: NonNullable<ShipDesignerProps["order"]>;
  readonly notice: NonNullable<ShipDesignerProps["notice"]>;
} {
  const home = actions.home;
  const paused = queue.status !== "active";
  const stepText = `${Math.min(queue.currentStep + 1, Math.max(1, queue.totalSteps))} of ${Math.max(1, queue.totalSteps)}`;
  const dronesText = paused
    ? "Paused"
    : droneSummary(
        queue.droneCount,
        queue.droneTier,
        !home && !!queue.stationId,
        parseBuildTarget(queue.currentTargetJson)?.droneLevel,
      );
  const timeLeftText = paused
    ? "Paused"
    : formatBuildDuration(queueTimeLeftSeconds(queue, nowMicros));

  const prices: DesignerPriceLine[] = [
    { label: "Now", price: queue.currentLabel || "Working" },
    { label: "Next", price: queue.nextLabel || "Last piece" },
    { label: "Pieces", price: stepText },
    { label: queue.droneCount === 0 ? "Work" : "Drones", price: dronesText },
  ];

  return {
    order: {
      heading: paused ? "Build paused" : "Building",
      prices,
      totalLabel: "Time left",
      total: timeLeftText,
      label: actions.pending ? "Cancelling..." : "Cancel build",
      danger: true,
      review: actions.pending ? undefined : actions.cancel,
    },
    notice: paused
      ? {
          tone: "warning",
          title: "Build paused",
          detail: `${home ? queue.statusReason : plainPauseReason(queue.status, queue.statusReason)} ${home ? "Cancel to return unused goods to the grid." : fresh ? "Cancel anytime. You get everything back." : REFIT_REFUND}`,
        }
      : {
          tone: "primary",
          title: queue.droneCount === 0 ? "Building by hand" : "Drones at work",
          detail: home
            ? "The ship will wait beside your station. Cancelling returns unused goods to the grid."
            : fresh
              ? "The ship stands at a free berth when they are done. Cancel anytime before and you get everything back."
              : `Pieces appear as they finish. ${REFIT_REFUND}`,
        },
  };
}
