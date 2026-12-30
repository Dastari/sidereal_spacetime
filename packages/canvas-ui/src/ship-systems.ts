import { nameText } from "./kit/display/text";
import { createSystemsMapView, type SystemsMap } from "./systems-map";
export type { MapPoint, MapLine, SystemsMap } from "./systems-map";
import {
  drawFuelSale,
  drawShipFuel,
  fuelRowHeight,
  type ShipFuelCanister,
  type ShipFuelState,
} from "./ship-refuel";
import {
  drawStationRepair,
  lastJob,
  type RepairResult,
  type StationRepair,
} from "./station-repair";
import {
  drawQuantumTank,
  quantumTankRowHeight,
  type QuantumTankState,
} from "./quantum-tank";
export type { ShipFuelCanister, ShipFuelState };
import {
  drawPartRepair,
  drawPatchButton,
  type PartRepairInfo,
} from "./ship-part-repair";
import { drawMeter } from "./kit/charts/meters";
import { choiceRowHeight, drawSwitch } from "./kit/choices/toggles";
import { drawFactList } from "./kit/data/facts";
import { drawRowContent } from "./kit/data/list-row";
import { drawStatusMessage } from "./kit/data/paint";
import { createScrollArea } from "./kit/data/scroll-area";
import { createVirtualList, type VirtualList } from "./kit/data/virtual-list";
import {
  drawButton,
  drawCallout,
  drawIcon,
  drawSectionHeading,
  drawSeparator,
  drawText,
  type KitIcon,
} from "./kit/display";
import { drawTabs } from "./kit/overlays/tabs";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";
import { createWindowManager } from "./window-manager";
export type CanvasServiceView = {
  allowWalking?: boolean;
  /** A glass in the world, seen from close by. Its keys reach far to the sides. */
  glass?: boolean;
  close?: () => boolean;
  draw: (ui: CanvasUI) => void;
  scroll: (delta: number, x?: number, y?: number) => boolean;
};
export interface HullRepairInfo {
  readonly spotId: string;
  readonly deckIndex: number;
  readonly integrity: number;
  readonly distanceM: number;
  readonly reachM: number;
  readonly inReach: boolean;
  readonly refusal?: string;
  readonly materialNote: string;
  /** An open hole: seconds that a patch without material takes. */
  readonly patchS?: number;
}
export interface RouteRepairInfo {
  readonly routeId: string;
  readonly networkLabel: string;
  readonly refusal?: string;
  readonly materialNote: string;
}
export interface MountBagPart {
  readonly itemId: string;
  readonly name: string;
  readonly compatible: boolean;
  readonly refusal?: string;
}
export interface MountFittingInfo {
  readonly mountId: string;
  readonly deckId: string;
  readonly frameKind: string;
  readonly frameLabel?: string;
  readonly frameInstalled: boolean;
  readonly socketedItemId?: string;
  readonly socketedName?: string;
  readonly canEdit: boolean;
  readonly refusal?: string;
  readonly bagParts: readonly MountBagPart[];
}
/** A drone bay stands on the roof, which is cut away for whoever is aboard: it is opened from here. */
export interface RepairBayInfo {
  readonly deviceId: string;
  readonly enabled: boolean;
  readonly patches: number;
  /** One stands below or beside it. */
  readonly inReach: boolean;
}
export type ComponentDirectory = readonly {
  id: string;
  definition?: string;
  buttonId?: string;
  group: "Hull" | "Mounts" | "Logic" | "Cargo";
  name: string;
  /** Where it is, in words. Tells two entries with one name apart; an id is never shown. */
  place?: string;
  status: string;
  details: readonly string[];
  links: readonly string[];
  ports: readonly string[];
  hullRepair?: HullRepairInfo;
  partRepair?: PartRepairInfo;
  routeRepair?: RouteRepairInfo;
  mountFit?: MountFittingInfo;
  repairBay?: RepairBayInfo;
}[];
export interface ShipReading {
  label: string;
  value: string;
  /** The same measurement without capacity or service advice, for a small screen. */
  short?: string;
  meter?: number;
}
export type ShipSystemsState = {
  directory?: ComponentDirectory;
  directoryKey?: string;
  power?: string;
  ready: boolean;
  name: string;
  status: string;
  error: string;
  pending: string;
  readings?: readonly ShipReading[];
  instruments?: readonly {
    id: string;
    mountId: string;
    name: string;
    figures: readonly ShipReading[];
    warning?: boolean;
  }[];
  budget: readonly { label: string; value: string }[];
  issues: readonly string[];
  /** The first of them that is about power, for the page that shows only that. */
  powerIssue?: string;
  engines: readonly {
    id: string;
    label: string;
    connected: boolean;
    enabled: boolean;
  }[];
  /** Looks for the outside parts, only the kinds that this ship has a place for. */
  covers?: readonly {
    kind: string;
    label: string;
    on: boolean;
    /** On the ship, or carried. */
    owned: boolean;
    enabled: boolean;
  }[];
  /** Ship propellant tank status and reachable fuel canisters for hand refuelling. */
  fuel?: ShipFuelState;
  /** At the berth of a station, as long as something on the ship is damaged. */
  repair?: StationRepair;
  repairProgress?: string;
  repairReport?: RepairResult;
  /** Only on a ship with a jump drive. */
  quantum?: QuantumTankState;
  canInspect: boolean;
};
type Entry = ComponentDirectory[number];
type Group = Entry["group"];
type Row = Pick<Rect, "x" | "y" | "w">;
const PAGES = ["Overview", "Hull", "Mounts", "Logic", "Cargo"] as const;
const groupIcons: Record<Group, KitIcon> = {
  Hull: "repair",
  Mounts: "plug",
  Logic: "network",
  Cargo: "crate",
};
const ID = "ship-systems";
const WINDOW = { w: 780, h: 640 };
/** Below this width the list and the details take turns. */
const BESIDE = 560;
const none: ComponentDirectory = [];
/** Keep a number and its unit on one line. */
const budgetFacts = (budget: ShipSystemsState["budget"]) =>
  budget.map(({ label, value }) => ({
    label,
    value: value.replace(/(\d) (?=\S)/g, "$1\u00a0"),
  }));

/** Service content is a typed read model; paint/controls remain part of the shared kit. */
export function createShipSystemsWindow(
  read: () => ShipSystemsState,
  actions: {
    close: () => void;
    inspect: () => void;
    rights?: () => void;
    /** Cargo, name and the other services: the page of the ship in the menu. */
    services?: () => void;
    map?: () => SystemsMap | undefined;
    press?: (deviceId: string) => void;
    power: (id: string, connected: boolean) => void;
    cover?: (kind: string, on: boolean) => void;
    repairVoxel?: (spotId: string, amount: number) => void;
    /** Start work by hand; without kits it is an emergency patch. */
    workByHand?: (targetId: string, withKits: boolean) => void;
    stripPart?: (targetId: string, donorId: string) => void;
    /** Drone Foreman: repair drones fix this part first, or choose again. */
    aimDrones?: (targetId: string, first: boolean) => void;
    repairRoute?: (routeId: string) => void;
    installFrame?: (mountId: string, deckId: string, frameKind: string) => void;
    socketPart?: (mountId: string, itemId: string) => void;
    unsocketPart?: (mountId: string) => void;
    openRepairBay?: (deviceId: string) => void;
    /** Send its drones out, or call them back. */
    switchRepairBay?: (deviceId: string, on: boolean) => void;
    refuel?: (containerId: string, litres: number) => void;
    /** At a station or depot, for the credits that the button showed. */
    buyFuel?: (litres: number, credits: number) => void;
    /** The station mends the ship for the credits that the button showed. */
    buyRepair?: (credits: number) => void;
    fillQuantum?: (canisterId: string) => void;
  },
  options?: { initialGroup?: Group; frame?: () => Rect },
): CanvasServiceView {
  let parts:
    | {
        ui: CanvasUI;
        manager: ReturnType<typeof createWindowManager>;
        page: ReturnType<typeof createScrollArea>;
        details: ReturnType<typeof createScrollArea>;
        /** One each, so every list keeps its own place. */
        lists: Record<Group, VirtualList<Entry>>;
        map: ReturnType<typeof createSystemsMapView>;
      }
    | undefined;
  let group: Group | undefined = options?.initialGroup;
  let selected = "";
  /** Without room for both, the details cover the list until the player returns. */
  let reading = false,
    together = true;
  let key: string | undefined;
  let source: ComponentDirectory | undefined,
    shown: ComponentDirectory = none;
  let showingMap = false,
    fueling = false;

  const list = (ui: CanvasUI, kind: Group) =>
    createVirtualList<Entry>(ui, "systems-" + kind.toLowerCase(), {
      label: kind,
    });
  const kit = (ui: CanvasUI) =>
    parts?.ui === ui
      ? parts
      : (parts = {
          ui,
          manager: createWindowManager(ui),
          page: createScrollArea(ui, "systems-page", {
            label: "ship systems",
          }),
          details: createScrollArea(ui, "systems-details", {
            label: "entry details",
          }),
          lists: {
            Hull: list(ui, "Hull"),
            Mounts: list(ui, "Mounts"),
            Logic: list(ui, "Logic"),
            Cargo: list(ui, "Cargo"),
          },
          map: createSystemsMapView(ui),
        });
  const back = () => {
    showingMap = false;
  };
  function open(next: Group | undefined) {
    group = next;
    selected = "";
    reading = false;
    source = undefined;
    parts?.page.scrollTo({ y: 0 });
    parts?.details.scrollTo({ y: 0 });
  }
  const heading = (ui: CanvasUI, r: Row, title: string, trailing?: string) =>
    drawSectionHeading(ui, { ...r, h: 20 }, title, { trailing }) + 10;

  function status(ui: CanvasUI, r: Row, state: ShipSystemsState) {
    let y = r.y;
    if (state.error)
      y +=
        drawCallout(
          ui,
          "systems-error",
          { ...r, y, h: 0 },
          { tone: "danger", title: state.error },
        ) + 10;
    // The budget is what the ship was built for; a brownout is happening now.
    const brownout = state.power?.startsWith("Too little power");
    if (brownout)
      y +=
        drawCallout(
          ui,
          "systems-brownout",
          { ...r, y, h: 0 },
          {
            tone: "danger",
            icon: "bolt",
            title: "Too little power",
            detail:
              "Equipment asks for more power than the ship generates. Switch something off, or start another reactor.",
          },
        ) + 16;
    const [title, ...rest] = state.status.split(": ");
    const sound = !rest.length && !state.issues.length;
    // "Within budget" would read as "all is well" under a brownout.
    if (state.status && !(brownout && sound))
      y +=
        drawCallout(
          ui,
          "systems-status",
          { ...r, y, h: 0 },
          {
            // The report names its own problems; none means it is in budget.
            tone: sound ? "primary" : "warning",
            title: rest.length ? `${title}: ${rest.join(": ")}` : title,
            detail: state.issues.join("\n") || undefined,
          },
        ) + 16;
    return y - r.y;
  }

  function budget(ui: CanvasUI, r: Row, state: ShipSystemsState) {
    let y = r.y;
    function facts(title: string, lines: ShipSystemsState["budget"]) {
      if (!lines.length) return;
      y += heading(ui, { ...r, y }, title);
      y +=
        drawFactList(ui, { ...r, y, h: 0 }, budgetFacts(lines), { size: 14 }) +
        18;
    }
    if (state.readings) facts("Live readings", state.readings);
    // Crew have no design directory. Keep their visible meters here without
    // inventing any of the owner's connections, switches or repair actions.
    if (!state.canInspect)
      for (const instrument of state.instruments ?? [])
        facts(instrument.name, instrument.figures);
    facts("Design budget", state.budget);
    return y - r.y;
  }

  function connections(ui: CanvasUI, r: Row, state: ShipSystemsState) {
    if (!state.engines.length) return 0;
    let y =
      r.y +
      heading(
        ui,
        r,
        "Engine power",
        `${state.engines.filter((e) => e.connected).length} of ${state.engines.length} on`,
      );
    for (const engine of state.engines) {
      const row = {
        label: engine.label,
        on: engine.connected,
        offText: "Off",
        pending: state.pending === engine.id,
        disabled: !state.ready || !!state.pending || !engine.enabled,
        change: (on: boolean) => actions.power(engine.id, on),
      };
      drawSwitch(
        ui,
        `power-${engine.id}`,
        { x: r.x - 8, y, w: r.w + 16, h: 0 },
        row,
      );
      y += choiceRowHeight(ui, row, r.w + 16) + (ui.phone ? 8 : 2);
    }
    return y + 16 - r.y;
  }

  function covers(ui: CanvasUI, r: Row, state: ShipSystemsState) {
    if (!state.covers?.length) return 0;
    let y = r.y + heading(ui, r, "Covers");
    for (const { kind, label, on, owned, enabled } of state.covers) {
      const row = {
        label,
        description: owned
          ? undefined
          : "None carried. Engine shops sell them.",
        on,
        pending: state.pending === `cover:${kind}`,
        disabled: !state.ready || !!state.pending || !enabled || !owned,
        change: (next: boolean) => actions.cover?.(kind, next),
      };
      drawSwitch(
        ui,
        `cover-${kind}`,
        { x: r.x - 8, y, w: r.w + 16, h: 0 },
        row,
      );
      y += choiceRowHeight(ui, row, r.w + 16) + (ui.phone ? 8 : 2);
    }
    return y + 16 - r.y;
  }

  function fuel(ui: CanvasUI, r: Row, state: ShipSystemsState) {
    if (!state.fuel) return 0;
    const trailing = !state.fuel.hasTank
      ? "No tank"
      : state.fuel.tankDestroyed
        ? "Destroyed"
        : `${Math.round((state.fuel.remainingL / state.fuel.capacityL) * 100)}%`;
    let y = r.y + heading(ui, r, "Fuel", trailing);
    if (ui.phone && !fueling) return y - r.y + 4;
    const h = ui.phone ? (r.w < 550 ? 108 : 68) : fuelRowHeight(r.w);
    drawShipFuel(ui, { x: r.x, y, w: r.w, h }, state.fuel, actions.refuel, {
      disabled: !state.ready || !!state.pending,
      pending: state.pending === "ship-refuel",
    });
    y += h + (ui.phone ? 10 : 6);
    y +=
      drawFuelSale(ui, { x: r.x, y, w: r.w }, state.fuel, actions.buyFuel, {
        disabled: !state.ready || !!state.pending,
        pending: state.pending === "ship-fuel",
      }) + 16;
    return y - r.y;
  }

  function repair(ui: CanvasUI, r: Row, state: ShipSystemsState) {
    const offer = state.repair;
    const result =
      state.repairReport && !state.repairProgress
        ? drawCallout(
            ui,
            "repair-result",
            { ...r, h: 0 },
            {
              tone: "primary",
              title: "Station repair",
              detail: lastJob(state.repairReport),
            },
          ) + 12
        : 0;
    if (!offer)
      return state.repairProgress
        ? drawCallout(
            ui,
            "repair-progress",
            { ...r, h: 0 },
            { tone: "warning", title: state.repairProgress },
          ) + 16
        : result;
    const y =
      r.y +
      result +
      heading(
        ui,
        { ...r, y: r.y + result },
        "Repair",
        `${offer.repairs} damaged`,
      );
    return (
      y +
      drawStationRepair(
        ui,
        { x: r.x, y, w: r.w },
        offer,
        actions.buyRepair && (() => actions.buyRepair!(offer.credits)),
        {
          disabled: !state.ready || !!state.pending,
          pending: state.pending === "ship-repair",
        },
      ) +
      16 -
      r.y
    );
  }

  function quantum(ui: CanvasUI, r: Row, state: ShipSystemsState) {
    if (!state.quantum) return 0;
    const y = r.y + heading(ui, r, "Quantum fuel"),
      h = quantumTankRowHeight(r.w);
    drawQuantumTank(
      ui,
      { x: r.x, y, w: r.w, h },
      state.quantum,
      actions.fillQuantum,
      {
        disabled: !state.ready || !!state.pending,
        pending: state.pending === "quantum-fill",
      },
    );
    return y + h + 16 - r.y;
  }

  function overview(ui: CanvasUI, r: Row, state: ShipSystemsState) {
    let y = r.y + status(ui, r, state);
    if (actions.rights) {
      drawButton(
        ui,
        "ship-rights",
        "Rights aboard",
        { x: r.x, y, w: r.w, h: 44 },
        actions.rights,
        { icon: "users" },
      );
      y += 56;
    }
    y += repair(ui, { ...r, y }, state);
    y += fuel(ui, { ...r, y }, state);
    y += quantum(ui, { ...r, y }, state);
    if (r.w < BESIDE) {
      y += connections(ui, { ...r, y }, state);
      y += covers(ui, { ...r, y }, state);
      y += budget(ui, { ...r, y }, state);
      return y - r.y;
    }
    const w = (r.w - 28) / 2,
      right = { x: r.x + w + 28, y, w };
    const power = connections(ui, right, state);
    return (
      y +
      Math.max(
        budget(ui, { x: r.x, y, w }, state),
        power + covers(ui, { ...right, y: y + power }, state),
      ) -
      r.y
    );
  }

  function describe(
    ui: CanvasUI,
    r: Row,
    entry: Entry,
    state: ShipSystemsState,
  ) {
    const lines = (y: number, items: readonly string[], empty: string) => {
      let used = 0;
      for (const item of items.length ? items : [empty]) {
        const broken = item.startsWith("Severed");
        if (broken)
          drawIcon(ui, { x: r.x, y: y + used + 1, w: 14, h: 14 }, "error", {
            color: palette.red,
          });
        for (const line of ui.wrap(item, r.w - (broken ? 20 : 0), 14, "body")) {
          drawText(ui, line.trimEnd(), r.x + (broken ? 20 : 0), y + used, {
            size: 14,
            face: "body",
            color: broken
              ? palette.red
              : items.length
                ? palette.text
                : palette.muted,
          });
          used += 20;
        }
        used += 3;
      }
      return used + 12;
    };
    const ready = state.ready && !state.pending;
    let y = r.y;
    for (const line of ui.wrap(nameText(entry.name), r.w, 20)) {
      drawText(ui, line.trimEnd(), r.x, y, { size: 20 });
      y += 25;
    }
    if (entry.place) {
      drawText(ui, entry.place, r.x, y, {
        size: 13,
        color: palette.muted,
        width: r.w,
      });
      y += 26;
    } else {
      y += 4;
    }
    if (!entry.hullRepair && !entry.partRepair) {
      for (const reading of entry.status.split(" · "))
        for (const line of ui.wrap(reading, r.w, 15)) {
          drawText(ui, line.trimEnd(), r.x, y, {
            size: 15,
            color: /^No |^Unoccupied/.test(reading)
              ? palette.muted
              : palette.text,
          });
          y += 21;
        }
      y += 8;
    }
    if (entry.hullRepair) {
      const repair = entry.hullRepair;
      const pct = Math.round(repair.integrity * 100);
      const missing = Math.max(0, 1 - repair.integrity);
      y +=
        drawMeter(
          ui,
          { x: r.x, y, w: r.w, h: 36 },
          {
            label: "HULL INTEGRITY",
            value: pct,
            max: 100,
            valueText: `${pct} %`,
            warnAt: 0.7,
            dangerAt: 0.35,
            direction: "low-bad",
          },
        ) + 10;
      y +=
        drawFactList(
          ui,
          { x: r.x, y, w: r.w, h: 0 },
          [
            {
              label: "Reach",
              value: `${repair.distanceM.toFixed(1)} / ${repair.reachM.toFixed(1)} m`,
            },
            { label: "Materials", value: repair.materialNote },
          ],
          { size: 14 },
        ) + 12;
      if (repair.refusal) {
        y +=
          drawCallout(
            ui,
            "hull-repair-refusal-" + repair.spotId,
            { x: r.x, y, w: r.w, h: 0 },
            { tone: "warning", title: repair.refusal },
          ) + 10;
      }
      if (actions.repairVoxel) {
        const disabled =
          !state.ready ||
          !!state.pending ||
          !repair.inReach ||
          !!repair.refusal;
        drawButton(
          ui,
          "hull-repair-full-" + repair.spotId,
          "Repair hull",
          { x: r.x, y, w: Math.min(200, r.w), h: 36 },
          () => actions.repairVoxel!(repair.spotId, Math.max(0.01, missing)),
          { variant: "primary", icon: "weld", disabled, fontSize: 14 },
        );
        y += 46;
      }
      if (repair.patchS && actions.workByHand) {
        y += drawPatchButton(
          ui,
          { ...r, y },
          { targetId: repair.spotId, seconds: repair.patchS },
          "Airtight, but the next hit opens it again. Needs no material.",
          { ready, inReach: repair.inReach, work: actions.workByHand },
        );
      }
      if (entry.details.length) y += lines(y, entry.details, "");
      return y + 8 - r.y;
    }
    if (entry.partRepair)
      return (
        y +
        drawPartRepair(ui, { ...r, y }, entry.partRepair, {
          ready,
          work: actions.workByHand,
          strip: actions.stripPart,
          aimDrones: actions.aimDrones,
        }) -
        r.y
      );
    if (entry.routeRepair) {
      const repair = entry.routeRepair;
      y +=
        drawFactList(
          ui,
          { x: r.x, y, w: r.w, h: 0 },
          [
            { label: "Network", value: repair.networkLabel },
            { label: "Materials", value: repair.materialNote },
          ],
          { size: 14 },
        ) + 12;
      if (repair.refusal) {
        y +=
          drawCallout(
            ui,
            "route-repair-refusal-" + repair.routeId,
            { x: r.x, y, w: r.w, h: 0 },
            { tone: "warning", title: repair.refusal },
          ) + 10;
      }
      if (actions.repairRoute) {
        const disabled = !state.ready || !!state.pending || !!repair.refusal;
        drawButton(
          ui,
          "route-repair-" + repair.routeId,
          "Splice conduit",
          { x: r.x, y, w: Math.min(200, r.w), h: 36 },
          () => actions.repairRoute!(repair.routeId),
          { variant: "primary", icon: "weld", disabled, fontSize: 14 },
        );
        y += 46;
      }
      if (entry.details.length) y += lines(y, entry.details, "");
      return y + 8 - r.y;
    }
    y += lines(y, entry.details, "No further details");
    if (entry.repairBay) {
      const bay = entry.repairBay,
        busy = !state.ready || !!state.pending;
      y += heading(ui, { ...r, y }, "Repairs", "");
      y +=
        drawFactList(
          ui,
          { x: r.x, y, w: r.w, h: 0 },
          [
            { label: "Drones", value: bay.enabled ? "Repair" : "Paused" },
            { label: "Patch kits", value: String(bay.patches) },
          ],
          { size: 14 },
        ) + 12;
      if (actions.openRepairBay) {
        drawButton(
          ui,
          "repair-bay-open-" + bay.deviceId,
          "Open repair fabricator",
          { x: r.x, y, w: Math.min(240, r.w), h: 36 },
          () => actions.openRepairBay!(bay.deviceId),
          {
            variant: "primary",
            icon: "crate",
            disabled: busy || !bay.inReach,
            fontSize: 14,
          },
        );
        y += 42;
        if (!bay.inReach) {
          drawText(ui, "Stand below or beside the bay to open it.", r.x, y, {
            size: 13,
            color: palette.muted,
            width: r.w,
          });
          y += 24;
        }
      }
      if (actions.switchRepairBay) {
        drawButton(
          ui,
          "repair-bay-switch-" + bay.deviceId,
          bay.enabled ? "Recall and pause repairs" : "Resume repairs",
          { x: r.x, y, w: Math.min(240, r.w), h: 36 },
          () => actions.switchRepairBay!(bay.deviceId, !bay.enabled),
          { icon: "power", disabled: busy, fontSize: 14 },
        );
        y += 46;
      }
    }
    if (entry.mountFit) {
      const fit = entry.mountFit;
      const busy = !state.ready || !!state.pending || !fit.canEdit;
      y += heading(ui, { ...r, y }, "Fitting", fit.frameLabel ?? "");
      if (fit.refusal) {
        y +=
          drawCallout(
            ui,
            "mount-fit-refusal-" + fit.mountId,
            { x: r.x, y, w: r.w, h: 0 },
            { tone: "warning", title: fit.refusal },
          ) + 10;
      }
      if (!fit.frameInstalled) {
        drawText(ui, "No mount frame installed on this slot yet.", r.x, y, {
          size: 14,
          color: palette.muted,
          width: r.w,
        });
        y += 24;
        if (actions.installFrame) {
          drawButton(
            ui,
            "mount-install-frame-" + fit.mountId,
            "Install mount frame",
            { x: r.x, y, w: Math.min(220, r.w), h: 36 },
            () => actions.installFrame!(fit.mountId, fit.deckId, fit.frameKind),
            {
              variant: "primary",
              icon: "wrench",
              disabled: busy || !!fit.refusal,
              fontSize: 14,
            },
          );
          y += 46;
        }
      } else if (fit.socketedItemId) {
        drawText(
          ui,
          "Fitted: " + nameText(fit.socketedName ?? "Installed part"),
          r.x,
          y,
          { size: 15, color: palette.text, width: r.w },
        );
        y += 24;
        if (actions.unsocketPart) {
          drawButton(
            ui,
            "mount-unsocket-" + fit.mountId,
            "Remove part to bag",
            { x: r.x, y, w: Math.min(220, r.w), h: 36 },
            () => actions.unsocketPart!(fit.mountId),
            {
              variant: "danger",
              icon: "upload",
              disabled: busy || !!fit.refusal,
              fontSize: 14,
            },
          );
          y += 46;
        }
      } else if (!fit.bagParts.length) {
        drawText(
          ui,
          "No ship parts in your carried bag. Carry a part to fit it here.",
          r.x,
          y,
          { size: 14, color: palette.muted, width: r.w },
        );
        y += 28;
      } else {
        for (const part of fit.bagParts) {
          const btnW = 92;
          drawText(ui, nameText(part.name), r.x, y + 2, {
            size: 14,
            color: part.compatible ? palette.text : palette.muted,
            width: r.w - btnW - 8,
          });
          if (part.refusal) {
            drawText(ui, part.refusal, r.x, y + 20, {
              size: 12,
              color: palette.red,
              width: r.w - btnW - 8,
            });
          }
          if (actions.socketPart) {
            drawButton(
              ui,
              `mount-socket-${fit.mountId}-${part.itemId}`,
              part.compatible ? "Fit part" : "Does not fit",
              { x: r.x + r.w - btnW, y, w: btnW, h: 32 },
              () => actions.socketPart!(fit.mountId, part.itemId),
              {
                variant: part.compatible ? "primary" : "ghost",
                disabled: busy || !part.compatible || !!fit.refusal,
                fontSize: 13,
              },
            );
          }
          y += part.refusal ? 44 : 38;
        }
      }
      y += 6;
    }
    if (entry.group !== "Cargo" && entry.group !== "Hull") {
      y += heading(ui, { ...r, y }, "Connections", String(entry.links.length));
      y += lines(y, entry.links, "Connected to nothing");
      if (entry.ports.length) {
        y += heading(ui, { ...r, y }, "Ports");
        y += lines(y, entry.ports, "");
      }
    }
    if (!entry.mountFit && !entry.repairBay) {
      drawText(ui, "Inspection only", r.x, y, {
        size: 13,
        color: palette.muted,
        width: r.w,
      });
      return y + 18 - r.y;
    }
    return y + 8 - r.y;
  }

  function directory(
    ui: CanvasUI,
    r: Rect,
    rows: ComponentDirectory,
    kind: Group,
    state: ShipSystemsState,
  ) {
    const { lists, details } = kit(ui);
    // The virtual list keeps its layout for as long as the array is the same.
    if (source !== rows) {
      source = rows;
      shown = rows.filter((entry) => entry.group === kind);
    }
    const current = shown.find((entry) => entry.id === selected) ?? shown[0];
    selected = current?.id ?? "";
    together = !ui.phone && r.w >= BESIDE;
    const width = together ? Math.min(330, r.w * 0.46) : r.w;
    if (together || !reading || !current)
      lists[kind].draw(
        { ...r, w: width },
        {
          items: shown,
          keyOf: (entry) => entry.id,
          labelOf: (entry) => entry.name,
          rowHeight: 52,
          gap: ui.phone ? 8 : 4,
          mode: "single",
          selected: new Set(together ? [selected] : []),
          status: shown.length
            ? undefined
            : {
                kind: "empty",
                title: `No ${kind.toLowerCase()} entries`,
                detail: "This ship reports none.",
              },
          onSelect: (_, id) => {
            selected = id;
            reading = true;
            details.scrollTo({ y: 0 });
          },
          render: (entry, box, state) =>
            drawRowContent(
              ui,
              "systems-entry-" + entry.id,
              box,
              {
                title: nameText(entry.name),
                detail: [entry.status, entry.place].filter(Boolean).join(" · "),
                icon: (ui, at, color) =>
                  drawIcon(
                    ui,
                    { x: at.x + 6, y: at.y + 6, w: at.w - 12, h: at.h - 12 },
                    groupIcons[kind],
                    { color },
                  ),
                tone: entry.links.some((l) => l.startsWith("Severed"))
                  ? "danger"
                  : undefined,
                card: true,
              },
              state,
            ),
        },
      );
    if (!current || !(together || reading)) return;
    const side = { ...r };
    if (together) {
      side.x += width + 24;
      side.w -= width + 24;
      drawSeparator(
        ui,
        { x: side.x - 13, y: r.y, w: 1, h: r.h },
        { vertical: true },
      );
    } else if (!ui.phone) {
      drawButton(
        ui,
        "systems-back",
        "All " + kind.toLowerCase(),
        { x: r.x, y: r.y, w: Math.min(180, r.w), h: 40 },
        () => {
          reading = false;
        },
        { icon: "chevron-left", align: "start", variant: "ghost" },
      );
      side.y += 48;
      side.h -= 48;
    }
    details.draw(side, ({ x, y, w }) =>
      describe(ui, { x: x + 2, y, w: w - 8 }, current, state),
    );
  }

  return {
    close() {
      if (fueling) fueling = false;
      else if (showingMap) back();
      else if (reading && !together) reading = false;
      else return false;
      return true;
    },
    scroll(delta, x, y) {
      if (!parts) return false;
      if (showingMap) return parts.map.scroll(delta, x);
      // Under a pointer the areas take the wheel themselves.
      if (x !== undefined) return parts.manager.scroll(0, x, y);
      (group ? parts.details : parts.page).scrollBy(0, delta);
      return true;
    },
    draw(ui) {
      const state = read();
      const live = !!state.ready && !!state.directory?.length;
      if (showingMap) {
        const map =
          key === state.directoryKey && live ? actions.map?.() : undefined;
        if (map && state.directory) {
          const directory = state.directory;
          ui.dress("place", () =>
            kit(ui).map.draw(
              state,
              map,
              directory,
              back,
              (id) => actions.press?.(id),
              actions.inspect,
            ),
          );
          return;
        }
        back();
      }
      const { manager, page } = kit(ui);
      if (key !== state.directoryKey || !state.ready) {
        open(
          key === undefined && state.ready ? options?.initialGroup : undefined,
        );
        key = state.directoryKey;
      }
      const rect = options?.frame?.() ?? {
        x: 12,
        y: ui.height < 480 ? 6 : 64,
        w: WINDOW.w,
        h: Math.max(320, Math.min(WINDOW.h, ui.height - 12)),
      };
      if (!manager.isOpen(ID)) manager.open(ID, rect);
      manager.draw([
        {
          id: ID,
          look: "place",
          title:
            ui.phone && fueling
              ? "Refuel"
              : ui.phone && ui.width < 500 && state.fuel?.hasTank
                ? "Ship"
                : "Ship systems",
          headerActions: [
            ...(ui.phone && !fueling && state.ready && state.fuel?.hasTank
              ? [
                  {
                    id: "systems-refuel",
                    label: "Refuel",
                    onActivate: () => {
                      fueling = true;
                      ui.invalidate();
                    },
                  },
                ]
              : []),
            // The list of the phone has them beside this window.
            ...(actions.services && !ui.phone
              ? [
                  {
                    id: "systems-services",
                    label: "Cargo, name and services",
                    compactLabel: "Services",
                    onActivate: actions.services,
                  },
                ]
              : []),
          ],
          icon: (ui, r, color) => drawIcon(ui, r, "gauge", { color }),
          rect,
          minimumWidth: 320,
          minimumHeight: 300,
          minimizable: false,
          onClose: () => {
            if (ui.phone && fueling) {
              fueling = false;
              ui.invalidate();
            } else if (ui.phone && reading) {
              reading = false;
              ui.invalidate();
            } else actions.close();
          },
          draw: ({ viewport: v }) => {
            if (!state.ready) {
              if (state.error) status(ui, v, state);
              else
                drawStatusMessage(ui, ID, v, {
                  kind: "loading",
                  label: "Loading ship connections…",
                });
              return;
            }
            if (ui.phone) {
              if (fueling && state.fuel)
                return ui.phone.fuelPage(ui, v, state.name, (r) => {
                  const used = status(ui, r, state);
                  return used + fuel(ui, { ...r, y: r.y + used }, state);
                });
              fueling = false;
              let body = live
                ? ui.phone.pageLinks(
                    ui,
                    "systems-tab",
                    v,
                    PAGES,
                    group ?? "Overview",
                    (id) => open(id === "Overview" ? undefined : (id as Group)),
                  )
                : v;
              if (live && group)
                return directory(ui, body, state.directory!, group, state);
              body = ui.phone.overview(
                ui,
                body,
                state.name,
                state.power ?? "Grid reading unavailable",
                (choice) => {
                  if (choice === "plans") {
                    if (state.canInspect) actions.inspect();
                    return;
                  }
                  if (!actions.map?.()) return;
                  kit(ui).map.reset();
                  showingMap = true;
                },
                live && !!actions.map,
                !!state.canInspect,
              );
              page.draw(body, ({ x, y, w }) =>
                overview(ui, { x: x + 2, y, w: w - 6 }, state),
              );
              return;
            }
            const wide = v.w >= BESIDE;
            const buttons = wide ? 316 : 0;
            drawText(ui, state.name, v.x, v.y, {
              name: true,
              size: 20,
              width: v.w - buttons,
            });
            drawText(
              ui,
              state.power ?? "Grid reading unavailable",
              v.x,
              v.y + 27,
              { size: 14, color: palette.muted, width: v.w - buttons },
            );
            const mapped = live && !!actions.map;
            const each = wide ? 150 : (v.w - 8) / 2;
            const at = (i: number) => ({
              x: v.x + v.w - (2 - i) * each - (1 - i) * 8,
              y: wide ? v.y + 2 : v.y + 52,
              w: each,
              h: 38,
            });
            if (mapped)
              drawButton(
                ui,
                "systems-map-open",
                "Systems map",
                at(0),
                () => {
                  if (!actions.map?.()) return;
                  kit(ui).map.reset();
                  showingMap = true;
                },
                { variant: "primary", icon: "route", fontSize: 15 },
              );
            drawButton(
              ui,
              "systems-design-open",
              "Planning deck",
              at(1),
              actions.inspect,
              {
                icon: "layers",
                fontSize: 15,
                disabled: !state.canInspect,
                reason: "No plan is available for this ship.",
              },
            );
            let y = v.y + (wide ? 56 : 100);
            if (live) {
              drawTabs(
                ui,
                "systems-tab",
                { x: v.x, y, w: v.w, h: 38 },
                {
                  items: PAGES.map((id) => ({
                    id,
                    label: id,
                    count:
                      id === "Overview" || v.w < 440
                        ? undefined
                        : state.directory!.filter((d) => d.group === id).length,
                  })),
                  value: group ?? "Overview",
                  change: (id) =>
                    open(id === "Overview" ? undefined : (id as Group)),
                },
              );
              y += 50;
            }
            const body = { x: v.x, y, w: v.w, h: v.y + v.h - y };
            if (live && group)
              directory(ui, body, state.directory!, group, state);
            else
              page.draw(body, ({ x, y, w }) =>
                overview(ui, { x: x + 2, y, w: w - 6 }, state),
              );
          },
        },
      ]);
    },
  };
}
