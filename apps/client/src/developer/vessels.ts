/**
 * The Vessels room in developer mode (#876): browse published ship designs and drafts,
 * open any design as a draft, edit it in 3D on the shared ship bench (`openShipBench`),
 * inspect live validation checks and property deltas, compare against the published
 * revision, and publish a new immutable revision with operationId + expectedRevision.
 * Publishing a design, refitting a live ship, and capturing a live ship stay three
 * separate actions; this room never modifies live ships.
 */
import {
  createDeveloperNameDialog,
  createDeveloperWordsDialog,
  createDeveloperReview,
  createDeveloperVessels,
  type DeveloperBarProps,
  type VesselCheckLine,
  type VesselStatCard,
} from "@sidereal/canvas-ui/developer";
import {
  createToasts,
  iconPainter,
  nameText,
  type ChangeItem,
  type PaletteCommand,
  type PropertyGroup,
  type StatusItem,
  type ToolbarItem,
  type TreeItem,
} from "@sidereal/canvas-ui/kit";
import {
  canonicalShipPrefabJson,
  parseShipPrefabJson,
  prefabStats,
  validateShipPrefabDraft,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { StationPlan } from "@sidereal/content/station-plan";
import type { SceneState } from "@sidereal/render";
import {
  liveDraftId,
  type DraftChange,
  type DraftDesign,
  type DraftList,
  type DraftRow,
} from "@sidereal/sim/developer-draft";
import type { StationFurnishRow } from "@sidereal/content/station-furnish";
import { roomRows } from "@sidereal/sim/station-dress";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { lookLabel } from "@sidereal/sim/ship-look";
import { shipOrder } from "@sidereal/sim/ship-order";
import {
  canonicalStationPlanJson,
  DEVELOPER_STATION_REVISION_BASE,
  editStation,
  formatStationRevision,
  isServiceFixture,
  parseStationPlanJson,
  stationComparison,
  stationDoorName,
  stationFixtureKindLabel,
  stationProtectedIds,
  stationWingName,
  type StationCommand,
  type StationDraftDetail,
} from "@sidereal/sim/station-draft";
import type {
  DeveloperChange,
  DeveloperShops,
} from "@sidereal/sim/developer-change";
import { chooseDeck } from "./vessel-decks";
import type { VesselDraftDetail } from "@sidereal/sim/vessel-draft";
import {
  DEVELOPER_PROFILE,
  vesselPieces,
  type VesselCommand,
} from "@sidereal/sim/vessel-edit";
import {
  projectDeck,
  UPPER_DECK_PROFILE,
  type VesselDeckCommand,
  VESSEL_ABOUT_MAX,
  type VesselAbout,
  type VesselAboutCommand,
} from "@sidereal/sim/vessel-draft";
import type { VesselLineCommand } from "@sidereal/sim/vessel-lines";
import {
  wallButtons,
  type VesselFittingCommand,
} from "@sidereal/sim/vessel-fittings";
import { bringStation, stationsBehind } from "./bring-station";
import type { StationSpot } from "./spot";
import {
  openShipBench,
  type ShipBench,
  type ShipBenchHost,
} from "../ship-builder/bench";
import { createShipDesign, type DesignKeeper } from "../ship-builder/design";
import {
  developerScene,
  vesselInputOf,
  type DeveloperPlace,
  type DeveloperVesselInput,
} from "./scene";
import {
  browserFiles,
  wasClosed,
  type DraftCalls,
  type SystemFiles,
} from "./systems";
import {
  checksForStation,
  stationPropertyGroups,
  stationSummaryText,
  type StationSelection,
} from "./vessels-station";
import { createStationDesigner } from "./station-designer";
import { chooseAirlock } from "./vessel-airlocks";
import { createDesignFittings } from "./vessel-fittings";
import { createDesignLines, unjoined } from "./vessel-lines";
import {
  openDraftWalk,
  shipDraftToWalk,
  stationDraftToWalk,
  type OpenDraftWalk,
} from "./walk";

type Ui = Parameters<typeof createDeveloperVessels>[0];
type Rect = { x: number; y: number; w: number; h: number };

const STORAGE_KEY = "sidereal.developer.vessels.last";
const BENCH_SHIP_ID = "developer-vessel-draft";

export interface LiveVesselChoice {
  readonly kind: "ship" | "station";
  readonly id: string;
  readonly name: string;
  readonly detail: string;
}

export interface VesselsHost {
  readonly ask: <T>(
    question: (calls: DraftCalls) => Promise<string>,
  ) => Promise<T | undefined>;
  readonly may: () => boolean;
  readonly calls: () => DraftCalls | undefined;
  readonly renderer: () => ShipBenchHost["renderer"] | undefined;
  readonly covered: HTMLCanvasElement;
  readonly built: () => boolean;
  readonly changed: (what: "scene" | "place") => void;
  readonly benchStateChanged: (open: boolean) => void;
  readonly choose: (
    placeholder: string,
    items: readonly PaletteCommand[],
  ) => void;
  /** Tries a change of the world out and asks; undefined without the right to change it. */
  readonly live?: (change: DeveloperChange, title: string, ok: string) => void;
  /** Goes to the People room, for one more in this room of a plan. */
  readonly addPerson?: (planId: string, room: string) => void;
  /** The stations of the world and the revision each one has. */
  readonly shops?: () => Promise<DeveloperShops | undefined>;
  readonly liveVessels?: () => readonly LiveVesselChoice[];
  readonly files?: SystemFiles;
  readonly storage?: Pick<Storage, "getItem" | "setItem">;
  readonly openBench?: typeof openShipBench;
  readonly openWalk?: typeof openDraftWalk;
}

export interface VesselBenchView {
  readonly vessel: () => { key: string; input: DeveloperVesselInput };
  readonly builtVesselId: () => string;
  readonly scene: (game: SceneState) => SceneState;
}

export interface VesselComparison {
  readonly changes: ChangeItem[];
  readonly lines: string[];
  readonly totalDiffs: number;
}

const freshUuid = (): string => {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

const errMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const fmtMW = (watts: number) => `${(watts / 1e6).toFixed(2)} MW`;
const fmtTons = (kg: number) => `${(kg / 1000).toFixed(1)} t`;
const fmtKN = (n: number) => `${Math.round(n / 1000)} kN`;
const fmtPos = (at: readonly [number, number]) =>
  `(${at[0].toFixed(1)}, ${at[1].toFixed(1)})`;

/** How many changes a draft holds, without those taken back. */
const stepCount = (steps: readonly { readonly undone?: boolean }[]) => {
  const count = steps.filter((s) => !s.undone).length;
  return `${count} ${count === 1 ? "step" : "steps"}`;
};
const fmtSigned = (delta: number, unit: string, digits = 1) => {
  if (Math.abs(delta) < Math.pow(10, -(digits + 1))) return undefined;
  const sign = delta > 0 ? "+" : "";
  return `${sign}${delta.toFixed(digits)} ${unit}`;
};

/** The server writes the fields of a design in another order than its author did. */
const written = (value: unknown) =>
  JSON.stringify(value, (_key, part: unknown) =>
    part && typeof part === "object" && !Array.isArray(part)
      ? Object.fromEntries(
          Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : part,
  );
const compared = new WeakMap<
  ShipPrefabDocumentV1,
  { before?: ShipPrefabDocumentV1; revision: string; said: VesselComparison }
>();
/** Between a published ship design and a working draft. The room asks for it at every picture. */
export function vesselComparison(
  before: ShipPrefabDocumentV1 | undefined,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): VesselComparison {
  const { revision } = catalog,
    last = compared.get(after);
  if (last?.before === before && last?.revision === revision) return last!.said;
  const said = compareVessels(before, after, catalog);
  compared.set(after, { before, revision, said });
  return said;
}
function compareVessels(
  before: ShipPrefabDocumentV1 | undefined,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): VesselComparison {
  if (!before) {
    return {
      changes: [
        {
          id: "new-design",
          group: "Design",
          label: "New ship design",
          after: `${nameText(after.name)} (${vesselPieces(after, catalog).length} pieces)`,
        },
      ],
      lines: [
        `Publishes ${nameText(after.name)} as a new ship design revision`,
      ],
      totalDiffs: 1,
    };
  }
  const order = shipOrder(before, after, catalog);
  const changes: ChangeItem[] = [];
  const lines: string[] = [];

  for (const p of order.goesIn) {
    const group =
      p.kind === "roof" || p.kind === "side" ? "Exterior mounts" : "Interior";
    changes.push({
      id: `add:${p.id}`,
      group,
      label: `Added ${nameText(p.name)}`,
      after: `${nameText(p.name)} at ${fmtPos(p.at)}`,
    });
    lines.push(`Adds ${nameText(p.name)} at ${fmtPos(p.at)}`);
  }
  for (const p of order.comesOut) {
    const group =
      p.kind === "roof" || p.kind === "side" ? "Exterior mounts" : "Interior";
    changes.push({
      id: `rem:${p.id}`,
      group,
      label: `Removed ${nameText(p.name)}`,
      before: `${nameText(p.name)} at ${fmtPos(p.at)}`,
    });
    lines.push(`Removes ${nameText(p.name)}`);
  }
  for (const { from, to } of order.moves) {
    const group =
      to.kind === "roof" || to.kind === "side" ? "Exterior mounts" : "Interior";
    const turned =
      from.turn !== to.turn &&
      from.at[0] === to.at[0] &&
      from.at[1] === to.at[1];
    changes.push({
      id: `mov:${to.id}`,
      group,
      label: turned
        ? `Turned ${nameText(to.name)}`
        : `Moved ${nameText(to.name)}`,
      before: turned ? (from.turn ?? "fore") : fmtPos(from.at),
      after: turned ? (to.turn ?? "fore") : fmtPos(to.at),
    });
    lines.push(
      turned
        ? `Turns ${nameText(to.name)} to ${to.turn ?? "fore"}`
        : `Moves ${nameText(to.name)} from ${fmtPos(from.at)} to ${fmtPos(to.at)}`,
    );
  }

  if (before.name !== after.name) {
    changes.push({
      id: "meta:name",
      group: "Design",
      label: "Name",
      before: before.name,
      after: after.name,
    });
    lines.push(`Renames design from ${before.name} to ${after.name}`);
  }
  if (before.role !== after.role) {
    changes.push({
      id: "meta:role",
      group: "Design",
      label: "Role",
      before: before.role || "—",
      after: after.role || "—",
    });
    lines.push(`Changes the role to ${after.role || "none"}`);
  }

  const newLines = written(before.serviceLines) !== written(after.serviceLines);
  if (newLines) {
    const said = ({ serviceLines }: ShipPrefabDocumentV1) =>
      serviceLines ? `${serviceLines.length} laid by hand` : "Standard lines";
    changes.push({
      ...{ id: "lines", group: "Under the floor", label: "Pipes and cables" },
      ...{ before: said(before), after: said(after) },
    });
    lines.push(
      after.serviceLines
        ? "Ships of this design run on pipes and cables laid by hand"
        : "Ships of this design run on the standard pipes and cables",
    );
  }

  const tell = (item: ChangeItem, line: string) => {
      changes.push(item);
      lines.push(line);
    },
    differ = (what: (d: ShipPrefabDocumentV1) => unknown) =>
      written(what(before)) !== written(what(after)),
    sBefore = prefabStats(before, catalog),
    sAfter = prefabStats(after, catalog),
    squareM = (n: number) => `${Math.round(n)} m²`,
    made = "Hull and rooms";
  if (differ((d) => d.decks))
    tell(
      {
        id: "decks",
        group: made,
        label: "Decks",
        before: String(before.decks.length),
        after: String(after.decks.length),
      },
      "Changes the deck layout of this design",
    );
  if (differ((d) => d.volumes))
    tell(
      {
        ...{ id: "hull", group: made, label: "Shape of the hull" },
        before: squareM(sBefore.hullAreaM2),
        after: squareM(sAfter.hullAreaM2),
      },
      `Changes the hull from ${squareM(sBefore.hullAreaM2)} to ${squareM(sAfter.hullAreaM2)}`,
    );
  const had = new Map(before.rooms.map((r) => [r.id, r])),
    has = new Set(after.rooms.map((r) => r.id));
  for (const room of after.rooms) {
    const old = had.get(room.id),
      label = nameText(room.label);
    if (!old)
      tell(
        { id: `room:${room.id}`, group: made, label: `Added ${label}` },
        `Adds the room ${label}`,
      );
    else if (written(old) !== written(room))
      tell(
        { id: `room:${room.id}`, group: made, label: `Changed ${label}` },
        `Changes the room ${label}`,
      );
  }
  for (const room of before.rooms)
    if (!has.has(room.id)) {
      const label = nameText(room.label);
      tell(
        { id: `room:${room.id}`, group: made, label: `Removed ${label}` },
        `Removes the room ${label}`,
      );
    }
  if (differ((d) => d.logic)) {
    const was = wallButtons(before, catalog).length,
      now = wallButtons(after, catalog).length;
    tell(
      {
        ...{ id: "buttons", group: made, label: "Buttons and wiring" },
        ...(was === now
          ? { after: "Placement, wiring or timing changed" }
          : { before: String(was), after: String(now) }),
      },
      "Changes wall buttons or airlock wiring",
    );
  }
  if (differ((d) => d.skylights))
    tell(
      {
        ...{ id: "skylights", group: made, label: "Skylights" },
        before: String(before.skylights.length),
        after: String(after.skylights.length),
      },
      "Changes the skylights",
    );
  if (differ((d) => d.edges))
    tell(
      { id: "walls", group: made, label: "Walls and doors changed" },
      "Changes walls and doors",
    );
  // A new name is told as one already.
  const look = (order.look ?? []).filter(
    (l) => l !== "lettering" || differ((d) => d.markings),
  );
  if (look.length)
    tell(
      { id: "look", group: "Design", label: lookLabel(look) },
      `${lookLabel(look)} for ships of this design`,
    );
  if (order.modules)
    tell(
      { id: "modules", group: "Design", label: "Nose, wings or drive changed" },
      "Changes the nose, wings or drive",
    );
  if (before.faction !== after.faction)
    tell(
      {
        ...{ id: "meta:faction", group: "Design", label: "Maker" },
        ...{ before: before.faction || "—", after: after.faction || "—" },
      },
      `Changes the maker to ${after.faction || "none"}`,
    );
  if (before.description !== after.description)
    tell(
      { id: "meta:description", group: "Design", label: "New description" },
      "Changes the description",
    );
  // Whatever has no words of its own yet is still a change that can be published.
  if (
    !changes.length &&
    differ((d) => ({ ...d, id: "", name: "", revision: 0 }))
  )
    tell(
      { id: "other", group: "Design", label: "Other parts of the design" },
      "Changes other parts of the design",
    );

  const totalDiffs = changes.length;

  if (totalDiffs > 0) {
    const massDelta = (sAfter.massKg - sBefore.massKg) / 1000;
    if (Math.abs(massDelta) >= 0.05) {
      changes.push({
        id: "stat:mass",
        group: "Performance",
        label: "Total mass",
        before: fmtTons(sBefore.massKg),
        after: fmtTons(sAfter.massKg),
        delta: fmtSigned(massDelta, "t"),
        better: massDelta < 0,
      });
    }
    const powerDelta = (sAfter.powerBalanceW - sBefore.powerBalanceW) / 1e6;
    if (Math.abs(powerDelta) >= 0.01) {
      changes.push({
        id: "stat:power",
        group: "Performance",
        label: "Power margin",
        before: fmtMW(sBefore.powerBalanceW),
        after: fmtMW(sAfter.powerBalanceW),
        delta: fmtSigned(powerDelta, "MW", 2),
        better: powerDelta > 0,
      });
    }
  }

  return { changes, lines, totalDiffs };
}

export function checksForVessel(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): VesselCheckLine[] {
  return [
    ...validateShipPrefabDraft(doc, catalog).map((issue, idx) => ({
      id: `${issue.code}-${idx}`,
      severity: issue.severity,
      text: issue.message,
      piece: "id" in issue.ref ? issue.ref.id : undefined,
    })),
    ...unjoined(doc, catalog).map((e) => ({
      ...{ id: `line-${e.id}`, severity: "warning" as const },
      text: `${nameText(e.name)}: ${e.why}`,
      piece: e.id.slice("mount:".length),
    })),
  ];
}

export function statsCardsForVessel(
  doc: ShipPrefabDocumentV1,
  baseline: ShipPrefabDocumentV1 | undefined,
  catalog: PrefabComponentCatalog,
): VesselStatCard[] {
  const now = prefabStats(doc, catalog);
  const prev = baseline ? prefabStats(baseline, catalog) : undefined;
  const piecesNow = vesselPieces(doc, catalog).length;
  const piecesPrev =
    prev && baseline ? vesselPieces(baseline, catalog).length : piecesNow;
  const pieceDelta = piecesNow - piecesPrev;
  const powerOk = now.powerBalanceW >= 0;
  const heatOk = now.heatBalanceW <= 0;
  return [
    {
      id: "power",
      label: "Power draw / gen",
      value: `${(now.powerDrawW / 1e6).toFixed(2)} / ${(now.powerGenerationW / 1e6).toFixed(2)} MW`,
      delta: prev
        ? fmtSigned((now.powerBalanceW - prev.powerBalanceW) / 1e6, "MW", 2)
        : undefined,
      tone: powerOk ? "success" : "danger",
    },
    {
      id: "thrust",
      label: "Thrust",
      value: fmtKN(now.thrustN),
      delta: prev
        ? fmtSigned((now.thrustN - prev.thrustN) / 1000, "kN", 0)
        : undefined,
      tone: now.thrustN > 0 ? "neutral" : "warning",
    },
    {
      id: "mass",
      label: "Mass",
      value: fmtTons(now.massKg),
      delta: prev
        ? fmtSigned((now.massKg - prev.massKg) / 1000, "t")
        : undefined,
    },
    {
      id: "heat",
      label: "Thermal",
      value: heatOk ? "Balanced" : `+${(now.heatBalanceW / 1e3).toFixed(0)} kW`,
      tone: heatOk ? "success" : "warning",
    },
    {
      id: "crew",
      label: "Crew / Cargo",
      value: `${now.crew} crew · ${now.cargoCells} m²`,
    },
    {
      id: "pieces",
      label: "Pieces",
      value: String(piecesNow),
      delta:
        pieceDelta !== 0
          ? `${pieceDelta > 0 ? "+" : ""}${pieceDelta}`
          : undefined,
    },
  ];
}

export function createVesselsRoom(ui: Ui, host: VesselsHost) {
  const screen = createDeveloperVessels(ui, "dev-vessels"),
    toasts = createToasts(ui, "dev-vessels-notes"),
    renameDialog = createDeveloperNameDialog(ui, "dev-vessels-rename"),
    aboutDialog = createDeveloperWordsDialog(ui, "dev-vessels-about"),
    publishReview = createDeveloperReview(ui, "dev-vessels-publish"),
    files = host.files ?? browserFiles("Ship design"),
    catalog = defaultPrefabComponentCatalog();

  let list: DraftList | undefined,
    stationList: DraftList | undefined,
    stations: DeveloperShops["stations"] | undefined,
    loading = false,
    trouble = "",
    selectedKey = "",
    draftDetail: VesselDraftDetail | undefined,
    designDetail: VesselDraftDetail | undefined,
    baselineDoc: ShipPrefabDocumentV1 | undefined,
    stationDraftDetail: StationDraftDetail | undefined,
    stationDesignDetail: StationDraftDetail | undefined,
    stationBaselineDoc: StationPlan | undefined,
    stationPick: StationSelection | undefined,
    stationDragRefusal: string | undefined,
    busy = false,
    publishing = false,
    renaming = "";
  let about: VesselAbout | undefined;

  // Active shared 3D bench state (when developer clicked "Open on 3D bench")
  let bench: ShipBench | undefined,
    benchDesign: ReturnType<typeof createShipDesign> | undefined,
    benchReview: ReturnType<typeof createDeveloperReview> | undefined,
    benchInstanceId = BENCH_SHIP_ID,
    benchDocJson = "",
    benchDeckId = "deck-0",
    benchKey = "",
    benchCommitChain: Promise<void> = Promise.resolve();

  /** Somebody walks through the draft. */
  let walk: OpenDraftWalk | undefined;

  const say = (
    title: string,
    error?: unknown,
    tone: "warning" | "success" = "warning",
    next?: { detail: string; label?: string; run?: () => void },
  ) => {
    toasts.push({
      tone,
      title,
      detail: error ? errMessage(error) : next?.detail,
      duration: next ? 12000 : 5000,
      ...(next?.label && next.run
        ? { action: { label: next.label, run: next.run } }
        : {}),
    });
    bench?.toasts.push({
      tone,
      title,
      detail: error ? errMessage(error) : next?.detail,
      duration: next ? 12000 : 5000,
    });
    ui.invalidate();
    bench?.ui.invalidate();
  };

  const remember = (key: string) => {
    try {
      host.storage?.setItem(STORAGE_KEY, key);
    } catch {
      // Storage may be unavailable in private browsing or tests.
    }
  };

  const recalled = () => {
    try {
      return host.storage?.getItem(STORAGE_KEY) ?? "";
    } catch {
      return "";
    }
  };

  const nextRevisionFor = (detail: VesselDraftDetail): number => {
    let designKey = detail.from || detail.document.id;
    const designs = list?.designs ?? [];
    if (designKey.startsWith("bp:")) {
      const origin = designs.find((d) => d.id === designKey);
      designKey = origin?.designId || detail.document.id;
    } else if (designKey.startsWith("ship:")) {
      designKey = detail.document.id;
    }
    const maxRev = designs
      .filter((d) => d.published && d.designId === designKey)
      .reduce((best, d) => Math.max(best, d.revision ?? 0), 0);
    return maxRev + 1;
  };

  const latestPublishedFor = (
    detail: VesselDraftDetail,
  ): DraftDesign | undefined => {
    const designs = list?.designs ?? [];
    let designKey = detail.from || detail.document.id;
    if (designKey.startsWith("bp:")) {
      const exact = designs.find((d) => d.id === designKey);
      designKey = exact?.designId || detail.document.id;
    } else if (designKey.startsWith("ship:")) {
      designKey = detail.document.id;
    }
    return designs
      .filter((d) => d.published && d.designId === designKey)
      .sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0))[0];
  };

  const nextStationRevisionFor = (detail: StationDraftDetail): number => {
    let designKey = detail.from || detail.document.id;
    const designs = stationList?.designs ?? [];
    if (designKey.startsWith("bp:")) {
      const origin = designs.find((d) => d.id === designKey);
      designKey = origin?.designId || detail.document.id;
    } else if (designKey.startsWith("station:")) {
      designKey = detail.document.id;
    }
    const maxPub = designs
      .filter((d) => d.published && d.designId === designKey)
      .reduce((best, d) => Math.max(best, d.revision ?? 0), 0);
    return Math.max(DEVELOPER_STATION_REVISION_BASE, maxPub) + 1;
  };

  const formatDraftSource = (from: string): string => {
    if (from.startsWith("ship:")) {
      const id = from.slice("ship:".length);
      const found = host
        .liveVessels?.()
        .find((v) => v.kind === "ship" && v.id === id);
      return found ? `Live ship · ${found.name}` : `Live ship (${id})`;
    }
    if (from.startsWith("station:")) {
      const id = from.slice("station:".length);
      const found = host
        .liveVessels?.()
        .find((v) => v.kind === "station" && v.id === id);
      return found ? `Live station · ${found.name}` : `Live station (${id})`;
    }
    return from || "Imported file";
  };

  const loadBaseline = async (
    fromId: string,
    fallbackId?: string,
  ): Promise<ShipPrefabDocumentV1 | undefined> => {
    const candidates = [fromId, fallbackId].filter(
      (id, idx, all): id is string => !!id && all.indexOf(id) === idx,
    );
    for (const candidate of candidates) {
      try {
        const got = await host.ask<VesselDraftDetail>((c) =>
          c.draft({ id: liveDraftId("vessel", candidate) }),
        );
        if (got?.document) return got.document;
      } catch {
        // Fall back to authored/published design if the live ship is no longer present.
      }
    }
    return undefined;
  };

  const loadStationBaseline = async (
    fromId: string,
    fallbackId?: string,
  ): Promise<StationPlan | undefined> => {
    const candidates = [fromId, fallbackId].filter(
      (id, idx, all): id is string => !!id && all.indexOf(id) === idx,
    );
    for (const candidate of candidates) {
      try {
        const got = await host.ask<StationDraftDetail>((c) =>
          c.draft({ id: liveDraftId("station", candidate) }),
        );
        if (got?.document) return got.document;
      } catch {
        // Fall back to authored/published station plan if the live station is gone.
      }
    }
    return undefined;
  };

  const clearSelectionState = (next?: string) => {
    if (next !== draftDetail?.id) underFloor = undefined;
    draftDetail = undefined;
    designDetail = undefined;
    baselineDoc = undefined;
    stationDraftDetail = undefined;
    stationDesignDetail = undefined;
    stationBaselineDoc = undefined;
    stationDragRefusal = undefined;
  };

  /** What somebody worked on stays chosen when the plan comes back changed. */
  const ensureStationPick = (plan: StationPlan) => {
    const pick = stationPick,
      among = (all: readonly { readonly id: string }[]) =>
        all.some(({ id }) => id === pick!.id);
    if (
      pick?.kind === "door"
        ? among(plan.doors)
        : pick?.kind === "fixture"
          ? among(plan.fixtures)
          : pick && among(plan.rooms)
    )
      return;
    const [first] = plan.rooms;
    stationPick = first && { kind: "room", id: first.id };
  };

  const readSelected = async (key = selectedKey) => {
    if (!key) {
      clearSelectionState();
      ui.invalidate();
      return;
    }
    if (key.startsWith("station-draft:")) {
      const id = key.slice("station-draft:".length);
      try {
        const got = await host.ask<StationDraftDetail>((c) => c.draft({ id }));
        const base =
          got?.from && (await loadStationBaseline(got.from, got.document.id));
        if (!got || selectedKey !== key) return;
        clearSelectionState();
        stationDraftDetail = got;
        stationBaselineDoc = base || undefined;
        ensureStationPick(got.document);
        trouble = "";
      } catch (error) {
        if (selectedKey === key) trouble = errMessage(error);
      } finally {
        ui.invalidate();
      }
      return;
    }
    if (key.startsWith("station-design:")) {
      const id = key.slice("station-design:".length);
      try {
        const got = await host.ask<StationDraftDetail>((c) =>
          c.draft({ id: liveDraftId("station", id) }),
        );
        if (!got || selectedKey !== key) return;
        clearSelectionState();
        stationDesignDetail = got;
        stationBaselineDoc = got.document;
        ensureStationPick(got.document);
        trouble = "";
      } catch (error) {
        if (selectedKey === key) trouble = errMessage(error);
      } finally {
        ui.invalidate();
      }
      return;
    }
    if (key.startsWith("draft:")) {
      const id = key.slice("draft:".length);
      try {
        const got = await host.ask<VesselDraftDetail>((c) => c.draft({ id }));
        if (!got || selectedKey !== key) return;
        clearSelectionState(got.id);
        draftDetail = got;
        // What this design is published as now; only without one, what the draft was made from.
        const published = latestPublishedFor(got)?.id;
        baselineDoc =
          published || got.from
            ? await loadBaseline(published ?? got.from, got.document.id)
            : undefined;
        trouble = "";
      } catch (error) {
        if (selectedKey === key) trouble = errMessage(error);
      } finally {
        ui.invalidate();
      }
      return;
    }
    if (key.startsWith("design:")) {
      const id = key.slice("design:".length);
      try {
        const got = await host.ask<VesselDraftDetail>((c) =>
          c.draft({ id: liveDraftId("vessel", id) }),
        );
        if (!got || selectedKey !== key) return;
        clearSelectionState();
        designDetail = got;
        baselineDoc = got.document;
        trouble = "";
      } catch (error) {
        if (selectedKey === key) trouble = errMessage(error);
      } finally {
        ui.invalidate();
      }
    }
  };

  let refreshInFlight: Promise<void> | undefined;

  const refresh = async (selectAfter?: string): Promise<void> => {
    if (!host.may()) return;
    if (refreshInFlight) {
      if (!selectAfter) return refreshInFlight;
      await refreshInFlight;
    }
    const run = (async () => {
      loading = true;
      ui.invalidate();
      try {
        const [got, gotStations, shops] = await Promise.all([
          host.ask<DraftList>((c) => c.draftList({ kind: "vessel" })),
          host
            .ask<DraftList>((c) => c.draftList({ kind: "station" }))
            .catch(() => undefined),
          host.shops?.().catch(() => undefined),
        ]);
        if (!got) return;
        list = got;
        stations = shops?.stations;
        stationList = gotStations;
        trouble = "";
        const desired = selectAfter ?? (selectedKey || recalled());
        const validKeys = new Set([
          ...got.drafts.map((d) => `draft:${d.id}`),
          ...got.designs.map((d) => `design:${d.id}`),
          ...(gotStations?.drafts.map((d) => `station-draft:${d.id}`) ?? []),
          ...(gotStations?.designs.map((d) => `station-design:${d.id}`) ?? []),
        ]);
        if (desired && validKeys.has(desired)) {
          selectedKey = desired;
        } else {
          const firstActive = got.drafts.find((d) => !d.dropped);
          const firstStationActive = gotStations?.drafts.find(
            (d) => !d.dropped,
          );
          selectedKey = firstActive
            ? `draft:${firstActive.id}`
            : firstStationActive
              ? `station-draft:${firstStationActive.id}`
              : got.designs[0]
                ? `design:${got.designs[0].id}`
                : gotStations?.designs[0]
                  ? `station-design:${gotStations.designs[0].id}`
                  : "";
        }
        if (selectedKey) remember(selectedKey);
        await readSelected(selectedKey);
      } catch (error) {
        trouble = errMessage(error);
      } finally {
        loading = false;
        refreshInFlight = undefined;
        ui.invalidate();
      }
    })();
    refreshInFlight = run;
    return run;
  };

  const sendDraftChange = async (
    draftId: string,
    expectedRevision: bigint,
    change:
      | DraftChange<
          ShipPrefabDocumentV1,
          | VesselCommand
          | VesselLineCommand
          | VesselFittingCommand
          | VesselDeckCommand
          | VesselAboutCommand
        >
      | DraftChange<StationPlan, StationCommand>,
    operationId = freshUuid(),
  ) => {
    const calls = host.calls();
    if (!calls) throw new Error("The connection is down");
    await calls.draftChange({
      draftId,
      operationId,
      expectedRevision,
      changeJson: JSON.stringify(change),
    });
  };

  const openDraftFromDesign = async (
    design: DraftDesign,
    launchBench = false,
  ): Promise<string | undefined> => {
    if (busy) return undefined;
    busy = true;
    ui.invalidate();
    try {
      const id = freshUuid();
      const baseName = design.name.replace(/\s*\(rev \d+\)$/, "");
      const name = `${baseName} draft`.slice(0, 48);
      await sendDraftChange(id, 0n, {
        do: "open",
        kind: "vessel",
        name,
        design: design.id,
      });
      await refresh(`draft:${id}`);
      say(`Opened draft "${name}"`, undefined, "success");
      if (launchBench) launch3DBench();
      return id;
    } catch (error) {
      say("Could not open draft", error);
      return undefined;
    } finally {
      busy = false;
      ui.invalidate();
    }
  };

  const openStationDraftFromDesign = async (
    design: DraftDesign,
  ): Promise<string | undefined> => {
    if (busy) return undefined;
    busy = true;
    ui.invalidate();
    try {
      const id = freshUuid();
      const baseName = design.name.replace(/\s*\(rev \d+\)$/, "");
      const name = `${baseName} draft`.slice(0, 48);
      await sendDraftChange(id, 0n, {
        do: "open",
        kind: "station",
        name,
        design: design.id,
      });
      await refresh(`station-draft:${id}`);
      say(`Opened station draft "${name}"`, undefined, "success");
      return id;
    } catch (error) {
      say("Could not open station draft", error);
      return undefined;
    } finally {
      busy = false;
      ui.invalidate();
    }
  };

  const commitStationCommands = async (commands: readonly StationCommand[]) => {
    if (!stationDraftDetail || stationDraftDetail.dropped || busy) return;
    busy = true;
    ui.invalidate();
    try {
      await sendDraftChange(
        stationDraftDetail.id,
        BigInt(stationDraftDetail.revision),
        { do: "edit", commands },
      );
      await refresh(`station-draft:${stationDraftDetail.id}`);
    } catch (error) {
      say("Station edit refused", error);
    } finally {
      busy = false;
      ui.invalidate();
    }
  };

  const designer = createStationDesigner({
    commit: (commands) => void commitStationCommands(commands),
    pick(pick) {
      stationPick = pick;
      ui.invalidate();
    },
    refuse(reason) {
      stationDragRefusal = reason;
      ui.invalidate();
    },
    choose: host.choose,
    deck: () => screen.stationDeck(),
    changed: () => ui.invalidate(),
    addPerson: host.addPerson,
  });

  const openDraftFromLive = async (
    kind: "ship" | "station",
    liveId: string,
    draftName?: string,
    launchBench = false,
  ): Promise<string | undefined> => {
    if (busy) return undefined;
    busy = true;
    ui.invalidate();
    try {
      const id = freshUuid();
      const chosen =
        host.liveVessels?.().find((v) => v.kind === kind && v.id === liveId)
          ?.name ?? liveId;
      const name = (draftName?.trim() || `${chosen} draft`).slice(0, 48);
      const draftKind = kind === "ship" ? "vessel" : "station";
      const design = kind === "ship" ? `ship:${liveId}` : `station:${liveId}`;
      await sendDraftChange(id, 0n, {
        do: "open",
        kind: draftKind,
        name,
        design,
      });
      await refresh(kind === "ship" ? `draft:${id}` : `station-draft:${id}`);
      say(
        `Took over "${name}" into a draft — live world unchanged`,
        undefined,
        "success",
      );
      if (kind === "ship" && launchBench) launch3DBench();
      return id;
    } catch (error) {
      say(`Could not take over live ${kind}`, error);
      return undefined;
    } finally {
      busy = false;
      ui.invalidate();
    }
  };

  /** Opens the designer on a station in the world, or on one thing of it: the draft that is there already goes on. */
  const workOn = async (
    station: { readonly id: string; readonly name: string },
    {
      pick,
      row,
    }: Partial<Pick<StationSpot, "pick">> & { row?: StationFurnishRow } = {},
  ) => {
    await refresh();
    const mine = stationList?.drafts.find(
      (d) => !d.dropped && d.from === `station:${station.id}`,
    );
    if (mine) {
      await refresh(`station-draft:${mine.id}`);
      say(
        `Your work goes on in "${nameText(mine.name)}"`,
        undefined,
        "success",
        {
          detail: "It can be older than the station is now",
          label: "Begin again from the station",
          run: () => void openDraftFromLive("station", station.id),
        },
      );
    } else await openDraftFromLive("station", station.id, station.name);
    const plan = stationDraftDetail?.document;
    if (!plan || !pick || !plan.rooms.some(({ id }) => id === pick.id)) return;
    const piece = row
      ? roomRows(plan, pick.id).findIndex((r) => String(r) === String(row))
      : -1;
    stationPick =
      piece < 0
        ? { kind: "room", id: pick.id }
        : { kind: "piece", id: pick.id, piece };
    screen.showRoom(pick.id);
    ui.invalidate();
  };

  const askTakeOverLive = () => {
    const live = host.liveVessels?.() ?? [];
    if (!live.length) {
      say("No live ships or stations are in view yet");
      return;
    }
    host.choose(
      "Take over a live ship or station into a new draft (read-only)",
      live.map((v) => ({
        id: `live:${v.kind}:${v.id}`,
        label: v.name,
        group: v.kind === "station" ? "Live stations" : "Live ships",
        detail: v.detail,
        icon: iconPainter(v.kind === "station" ? "station" : "ship"),
        run: () => void openDraftFromLive(v.kind, v.id),
      })),
    );
  };

  const askNewDraft = () => {
    const shipDesigns = list?.designs ?? [];
    const stationDesigns = stationList?.designs ?? [];
    const live = host.liveVessels?.() ?? [];
    if (!shipDesigns.length && !stationDesigns.length && !live.length) {
      say("No ship or station designs available yet");
      return;
    }
    host.choose("Choose a design or live vessel to start a draft", [
      ...live.map((v) => ({
        id: `takeover:${v.kind}:${v.id}`,
        label: `${v.name} (live)`,
        group:
          v.kind === "station"
            ? "Take over live station"
            : "Take over live ship",
        detail: v.detail,
        icon: iconPainter(v.kind === "station" ? "station" : "ship"),
        run: () => void openDraftFromLive(v.kind, v.id),
      })),
      ...stationDesigns.map((d) => ({
        id: `station:${d.id}`,
        label: d.name,
        group: d.published ? "Published stations" : "Station plans",
        detail: d.detail,
        icon: iconPainter("station"),
        run: () => void openStationDraftFromDesign(d),
      })),
      ...shipDesigns.map((d) => ({
        id: `ship:${d.id}`,
        label: d.name,
        group: d.published ? "Published ships" : "Ship designs",
        detail: d.detail,
        icon: iconPainter("ship"),
        run: () => void openDraftFromDesign(d),
      })),
    ]);
  };

  const doStep = async (kind: "undo" | "redo" | "drop" | "bring") => {
    const target = draftDetail ?? stationDraftDetail;
    if (!target || busy) return;
    const keyPrefix = stationDraftDetail ? "station-draft:" : "draft:";
    busy = true;
    ui.invalidate();
    try {
      await sendDraftChange(target.id, BigInt(target.revision), {
        do: kind,
      });
      await refresh(`${keyPrefix}${target.id}`);
    } catch (error) {
      say(`Could not ${kind} draft`, error);
    } finally {
      busy = false;
      ui.invalidate();
    }
  };

  // ------------------------------------------------- pipes and cables
  /** One of the two plans of the draft, over the room. */
  let underFloor:
      | ReturnType<typeof createDesignLines | typeof createDesignFittings>
      | undefined,
    room: Rect;
  const closeLines = () => {
    underFloor = undefined;
    ui.invalidate();
  };
  const planHost = (wrong: string) => {
    const done = () => draftDetail?.steps.filter((s) => !s.undone).length ?? 0,
      before = done();
    return {
      ...{ catalog, busy: () => busy, close: closeLines },
      ...{ document: () => draftDetail?.document, bounds: () => room },
      changed: () => ui.invalidate(),
      // Only what was done here, not the steps from before.
      undo: () =>
        done() > before && !busy ? () => void doStep("undo") : undefined,
      step: (command: VesselLineCommand | VesselFittingCommand) =>
        void planStep(command, wrong),
    };
  };
  const openLines = () => {
    underFloor = createDesignLines(planHost("The line could not be laid"));
    ui.invalidate();
  };
  const openFittings = () => {
    underFloor = createDesignFittings(planHost("That could not be changed"));
    ui.invalidate();
  };
  const openAirlocks = () => {
    const draft = draftDetail;
    if (!draft || busy || draft.dropped) return;
    chooseAirlock(draft.document, catalog, host.choose, (command) => {
      if (
        draftDetail?.id !== draft.id ||
        draftDetail.revision !== draft.revision
      )
        return say("The draft changed. Choose the airlock again");
      void planStep(command, "Could not change the airlock");
    });
  };
  const planStep = async (
    command: VesselLineCommand | VesselFittingCommand | VesselDeckCommand,
    wrong: string,
  ) => {
    if (!draftDetail || busy) return;
    const { id, revision } = draftDetail;
    busy = true;
    ui.invalidate();
    try {
      await sendDraftChange(id, BigInt(revision), {
        ...{ do: "edit", commands: [command] },
      });
      await refresh(`draft:${id}`);
    } catch (error) {
      say(wrong, error);
    } finally {
      busy = false;
      ui.invalidate();
    }
  };

  const openDecks = () => {
    const draft = draftDetail;
    if (!draft || busy || draft.dropped) return;
    const current = () =>
      draftDetail?.id === draft.id && draftDetail.revision === draft.revision;
    chooseDeck(
      draft.document,
      host.choose,
      (index) => {
        if (!current()) return say("The draft changed. Choose a deck again");
        launch3DBench(index);
      },
      (command) => {
        if (!current()) return say("The draft changed. Choose a deck again");
        void planStep(command, "Could not change the decks");
      },
    );
  };

  const doRename = async (nextName: string) => {
    const target = draftDetail ?? stationDraftDetail;
    if (!target || busy) return;
    const keyPrefix = stationDraftDetail ? "station-draft:" : "draft:";
    busy = true;
    ui.invalidate();
    try {
      await sendDraftChange(target.id, BigInt(target.revision), {
        do: "rename",
        name: nextName.trim(),
      });
      await refresh(`${keyPrefix}${target.id}`);
      say("Draft renamed", undefined, "success");
    } catch (error) {
      say("Could not rename draft", error);
    } finally {
      busy = false;
      ui.invalidate();
    }
  };

  const askAbout = () => {
    if (!draftDetail) return;
    const { role, faction, description } = draftDetail.document;
    about = { role, faction, description };
    aboutDialog.open();
    ui.invalidate();
  };
  const saveAbout = async () => {
    const target = draftDetail,
      words = about;
    if (!target || !words || busy) return;
    busy = true;
    ui.invalidate();
    try {
      await sendDraftChange(target.id, BigInt(target.revision), {
        do: "edit",
        commands: [{ do: "about", ...words }],
      });
      await refresh(`draft:${target.id}`);
      say("The design says it now", undefined, "success");
    } catch (error) {
      say("Could not change the words of the design", error);
    } finally {
      busy = false;
      ui.invalidate();
    }
  };

  const exportJson = async () => {
    const stationDoc =
      stationDraftDetail?.document ?? stationDesignDetail?.document;
    if (stationDoc) {
      try {
        await files.save(
          `${stationDoc.id}.station.json`,
          canonicalStationPlanJson(stationDoc),
        );
        say("Exported station plan JSON", undefined, "success");
      } catch (error) {
        if (!wasClosed(error)) say("Could not export file", error);
      }
      return;
    }
    const doc = draftDetail?.document ?? designDetail?.document;
    if (!doc) return;
    try {
      await files.save(`${doc.id}.ship.json`, canonicalShipPrefabJson(doc));
      say("Exported ship design JSON", undefined, "success");
    } catch (error) {
      if (!wasClosed(error)) say("Could not export file", error);
    }
  };

  const importJson = async () => {
    if (busy) return;
    try {
      const text = await files.pick();
      if (!text) return;
      const raw = JSON.parse(text) as { schema?: string } | null;
      busy = true;
      ui.invalidate();
      const id = freshUuid();
      if (raw?.schema === "sidereal.station-plan.v1") {
        const plan = parseStationPlanJson(text);
        const name = `${plan.name || "Imported station"} draft`.slice(0, 48);
        await sendDraftChange(id, 0n, {
          do: "open",
          kind: "station",
          name,
          document: plan,
        });
        await refresh(`station-draft:${id}`);
        say(`Imported "${name}" as a station draft`, undefined, "success");
        return;
      }
      const doc = parseShipPrefabJson(text);
      const name = `${doc.name || "Imported ship"} draft`.slice(0, 48);
      await sendDraftChange(id, 0n, {
        do: "open",
        kind: "vessel",
        name,
        document: doc,
      });
      await refresh(`draft:${id}`);
      say(`Imported "${name}" as a draft`, undefined, "success");
    } catch (error) {
      if (!wasClosed(error)) say("Could not import design", error);
    } finally {
      busy = false;
      ui.invalidate();
    }
  };

  const publishStationPlan = (detail: StationDraftDetail) => {
    const plan = detail.document;
    const checks = checksForStation(plan, stationBaselineDoc);
    const errors = checks.filter((c) => c.severity === "error");
    const diff = stationComparison(stationBaselineDoc, plan);
    const nextRev = nextStationRevisionFor(detail);
    const nextLabel = formatStationRevision(nextRev);
    let blocked: string | undefined;
    if (!host.calls()) blocked = "The connection is down";
    else if (detail.dropped)
      blocked = "Bring this draft back before publishing";
    else if (errors.length)
      blocked = `${errors.length} error${errors.length === 1 ? "" : "s"} must be fixed: ${errors[0]!.text}`;
    else if (diff.totalDiffs === 0)
      blocked = `No changes since ${formatStationRevision(stationBaselineDoc?.revision ?? 1)}`;
    const lines = [
      `Writes immutable ${nextLabel} of ${nameText(plan.name)} to published station plans`,
      "No station in the world changes yet. After this you can bring it to one",
      ...diff.lines.slice(0, 8),
      ...(diff.lines.length > 8
        ? [`…and ${diff.lines.length - 8} more changes`]
        : []),
    ];
    return {
      nextRev,
      blocked,
      plan: {
        lines,
        warnings: [],
        blocked,
      },
    };
  };

  /** What the world does not have yet of a station plan: its newest published revision. */
  const waiting = (planId: string) => {
    const newest = Math.max(
      0,
      ...(stationList?.designs ?? [])
        .filter((d) => d.published && d.designId === planId)
        .map((d) => d.revision ?? 0),
    );
    return stationsBehind(host, stations, planId, newest) ? newest : undefined;
  };
  const bringTo = (planId: string, revision: number) =>
    bringStation(host, stations, planId, revision);
  const executePublishStation = async () => {
    if (!stationDraftDetail || publishing) return;
    publishing = true;
    ui.invalidate();
    try {
      const current = stationDraftDetail;
      const nextRev = nextStationRevisionFor(current);
      await sendDraftChange(current.id, BigInt(current.revision), {
        do: "publish",
      });
      publishReview.close();
      await refresh(`station-draft:${current.id}`);
      const planId = current.document.id;
      say(
        `Saved ${formatStationRevision(nextRev)} of ${nameText(current.document.name)}`,
        undefined,
        "success",
        host.live && stations?.some((s) => s.planId === planId)
          ? {
              detail: "No station has changed yet",
              label: "Bring it to a station",
              run: () => bringTo(planId, nextRev),
            }
          : undefined,
      );
    } catch (error) {
      say("Publish failed", error);
    } finally {
      publishing = false;
      ui.invalidate();
    }
  };

  const publishPlan = (detail: VesselDraftDetail) => {
    const doc =
      detail.document.decks.length === 1 && benchDesign
        ? benchDesign.ship
        : detail.document;
    const checks = checksForVessel(doc, catalog);
    const errors = checks.filter((c) => c.severity === "error");
    const warnings = checks.filter((c) => c.severity === "warning");
    const diff = vesselComparison(baselineDoc, doc, catalog);
    const nextRev = nextRevisionFor(detail);
    const latest = latestPublishedFor(detail);
    let blocked: string | undefined;
    if (!host.calls()) blocked = "The connection is down";
    else if (detail.dropped)
      blocked = "Bring this draft back before publishing";
    else if (errors.length)
      blocked = `${errors.length} error${errors.length === 1 ? "" : "s"} must be fixed: ${errors[0]!.text}`;
    else if (latest && diff.totalDiffs === 0)
      blocked = `No changes since published revision ${latest.revision ?? 1}`;
    const lines = [
      `Writes immutable revision ${nextRev} of ${nameText(doc.name)} to published ship designs`,
      "No ship in the world changes. To give one this design, choose it under World",
      ...diff.lines.slice(0, 8),
      ...(diff.lines.length > 8
        ? [`…and ${diff.lines.length - 8} more changes`]
        : []),
    ];
    return {
      nextRev,
      blocked,
      plan: {
        lines,
        warnings: warnings.map((w) => w.text),
        blocked,
      },
    };
  };

  const executePublish = async () => {
    if (!draftDetail || publishing) return;
    publishing = true;
    ui.invalidate();
    bench?.ui.invalidate();
    try {
      await benchCommitChain;
      const current = draftDetail;
      const nextRev = nextRevisionFor(current);
      await sendDraftChange(current.id, BigInt(current.revision), {
        do: "publish",
      });
      publishReview.close();
      benchReview?.close();
      await refresh(`draft:${current.id}`);
      say(
        `Published rev ${nextRev} of ${nameText(current.document.name)}`,
        undefined,
        "success",
        {
          detail:
            "No ship has changed yet. Choose a ship under World to give it this design",
        },
      );
    } catch (error) {
      say("Publish failed", error);
    } finally {
      publishing = false;
      ui.invalidate();
      bench?.ui.invalidate();
    }
  };

  // --------------------------------------------------- shared 3D ship bench
  const closeBench = () => {
    if (!bench) return;
    const b = bench;
    bench = undefined;
    benchDesign = undefined;
    benchReview = undefined;
    b.close();
  };

  const launch3DBench = (index = 0) => {
    if (!draftDetail || draftDetail.dropped || bench) return;
    const renderer = host.renderer();
    if (!renderer) {
      say("3D renderer is not ready");
      return;
    }
    const detail = draftDetail;
    if (!detail.document.decks.some((d) => d.index === index))
      return say("This deck is gone");
    let built = projectDeck(detail.document, index);
    const showDeck = (doc: ShipPrefabDocumentV1, revision: string) => {
      const compiled = prefabConstructionDocument(doc, catalog, {
        unbuilt: true,
      });
      built = doc;
      benchInstanceId = compiled.layout.id;
      benchDocJson = JSON.stringify(compiled);
      benchDeckId = compiled.layout.decks?.[0]?.id ?? "deck-0";
      benchKey = `dev-draft:${detail.id}:${revision}:${index}`;
    };
    try {
      showDeck(built, detail.revision);
    } catch (error) {
      return say("Could not show this deck", error);
    }
    const enqueue = (run: () => Promise<void>) => {
      benchCommitChain = benchCommitChain
        .then(run)
        .catch((error) => say("Draft step failed", error));
    };

    const save = (
      change:
        | { do: "undo" | "redo" }
        | {
            do: "edit";
            commands: readonly (VesselCommand | VesselDeckCommand)[];
          },
    ) => {
      enqueue(async () => {
        if (!draftDetail || draftDetail.id !== detail.id || !benchDesign)
          return;
        try {
          await sendDraftChange(
            detail.id,
            BigInt(draftDetail.revision),
            change,
          );
        } catch (error) {
          // A refused step must not leave a locally predicted edit on screen.
          if (draftDetail?.id === detail.id && benchDesign) {
            benchDesign.take(
              projectDeck(draftDetail.document, index),
              draftDetail.problems,
            );
            bench?.refresh();
          }
          throw error;
        }
        const fresh = await host.ask<VesselDraftDetail>((c) =>
          c.draft({ id: detail.id }),
        );
        if (!fresh || !benchDesign || draftDetail?.id !== detail.id) return;
        draftDetail = fresh;
        if (!fresh.document.decks.some((d) => d.index === index)) {
          closeBench();
          return;
        }
        const slice = projectDeck(fresh.document, index);
        benchDesign.take(
          slice,
          fresh.problems.map(({ code, text, piece }) => ({
            code,
            text,
            piece,
          })),
        );
        if (index || fresh.document.decks.length > 1) {
          showDeck(slice, fresh.revision);
          host.changed("place");
        }
        bench?.refresh();
        ui.invalidate();
      });
    };
    const keeper: DesignKeeper = {
      commit: (commands) =>
        save({
          do: "edit",
          commands: index ? [{ do: "deck-edit", index, commands }] : commands,
        }),
      undo: () => save({ do: "undo" }),
      redo: () => save({ do: "redo" }),
      undoLabel: () =>
        draftDetail?.steps.filter((s) => !s.undone).at(-1)?.words,
      redoLabel: () => draftDetail?.steps.find((s) => s.undone)?.words,
    };

    benchDesign = createShipDesign(
      built,
      catalog,
      index ? UPPER_DECK_PROFILE : DEVELOPER_PROFILE,
      keeper,
      index ? [{ lines: true, why: "Services belong on the main deck" }] : [],
    );

    const openFn = host.openBench ?? openShipBench;
    bench = openFn(
      {
        renderer,
        covered: host.covered,
        built: host.built,
        builtChanged: () => host.changed("scene"),
        builtDocument: () => built,
        notice: index
          ? () => ({
              tone: "primary",
              title: "Deck " + (index + 1) + " · Structure only",
              detail: "Equipment and services stay on deck 1.",
            })
          : undefined,
        title:
          detail.document.decks.length > 1
            ? "Ship design · Deck " + (index + 1)
            : "Ship design draft",
        place: () =>
          `DEVELOPER DRAFT · ${draftDetail ? `REV ${draftDetail.revision}` : ""}`,
        order: () => {
          const current = draftDetail;
          const info = current ? publishPlan(current) : undefined;
          return {
            heading: "Design publication",
            prices: [
              {
                label: "Target",
                price: info ? `Publish rev ${info.nextRev}` : "Publish",
              },
              { label: "Live ships", price: "Untouched" },
            ],
            totalLabel: "Status",
            total: info?.blocked ? "Blocked" : "Ready",
            label: info ? `Publish rev ${info.nextRev}…` : "Publish…",
            review:
              !info?.blocked && !publishing
                ? () => {
                    if (!benchReview) return;
                    benchReview.open();
                    bench?.ui.invalidate();
                  }
                : undefined,
          };
        },
        busy: () => publishing,
        over: () => {
          if (!benchReview || !draftDetail) return;
          const info = publishPlan(draftDetail);
          benchReview.draw({
            title: `Publish ${nameText(draftDetail.document.name)}`,
            plan: info.plan,
            acceptLabel: `Publish rev ${info.nextRev}`,
            pending: publishing,
            accept: () => void executePublish(),
            again: () => bench?.ui.invalidate(),
            closed: () => bench?.ui.invalidate(),
          });
        },
        closed: () => {
          bench = undefined;
          benchDesign = undefined;
          benchReview = undefined;
          host.benchStateChanged(false);
          host.changed("place");
          void refresh(selectedKey);
        },
      },
      {
        name: detail.name,
        design: benchDesign,
        pose: { x: 0, y: 0, heading: 0, floorM: 0 },
      },
    );
    benchReview = createDeveloperReview(bench.ui, "dev-bench-publish");
    host.benchStateChanged(true);
    host.changed("place");
  };

  // -------------------------------------------------- walking through a draft
  const walkThrough = () => {
    const renderer = host.renderer(),
      station = stationDraftDetail ?? stationDesignDetail,
      ship = draftDetail ?? designDetail;
    if (bench || walk || !(station ?? ship)) return;
    if (!renderer) return say("3D renderer is not ready");
    const isDraft = !!(stationDraftDetail ?? draftDetail);
    try {
      const draft = station
        ? stationDraftToWalk(
            station.document,
            stationPick?.kind === "room" || stationPick?.kind === "piece"
              ? stationPick.id
              : undefined,
          )
        : shipDraftToWalk(ship!.document, catalog);
      walk = (host.openWalk ?? openDraftWalk)(
        {
          renderer,
          covered: host.covered,
          built: host.built,
          changed: host.changed,
          closed: () => {
            walk = undefined;
            host.benchStateChanged(false);
            host.changed("place");
          },
        },
        draft,
        {
          name: (station ?? ship)!.document.name,
          detail: isDraft
            ? `Draft · rev ${(station ?? ship)!.revision}`
            : "Published design",
        },
      );
      host.benchStateChanged(true);
      host.changed("place");
    } catch (error) {
      say("Nobody can walk through this", error);
    }
  };
  const walkTool: ToolbarItem = {
    id: "walk",
    label: "Walk through",
    text: true,
    icon: iconPainter("user"),
    action: walkThrough,
  };

  const benchView = (): VesselBenchView | undefined => {
    if (walk) return walk;
    if (!bench || !draftDetail) return undefined;
    const place: DeveloperPlace = {
      kind: "ship",
      id: benchInstanceId,
      ship: {
        instanceId: benchInstanceId,
        name: draftDetail.name,
        revision: Number(draftDetail.revision),
        documentJson: benchDocJson,
        deckId: benchDeckId,
        floorM: 0,
        furnishingsJson: "{}",
        furnishingRevision: 0,
      },
    };
    return {
      vessel: () => ({
        key: benchKey,
        input: vesselInputOf(place, []),
      }),
      builtVesselId: () => benchInstanceId,
      scene: (game: SceneState) =>
        developerScene(
          game,
          place,
          {
            tick: "0",
            micros: "0",
            stations: [],
            people: [],
            outside: [],
            ships: [
              {
                id: benchInstanceId,
                name: draftDetail!.name,
                heading: 0,
                x: 0,
                y: 0,
                vx: 0,
                vy: 0,
                omega: 0,
                asset: "",
                assetRevision: 0,
              },
            ],
          } as unknown as Parameters<typeof developerScene>[2],
          { built: host.built(), rooms: true, at: bench!.pose },
        ),
    };
  };

  const treeNodes = (): { nodes: TreeItem[]; total: number } => {
    const shipDrafts = list?.drafts ?? [];
    const stationDrafts = stationList?.drafts ?? [];
    const shipDesigns = list?.designs ?? [];
    const stationDesigns = stationList?.designs ?? [];
    const publishedShips = shipDesigns.filter((d) => d.published);
    const publishedStations = stationDesigns.filter((d) => d.published);
    const authoredShips = shipDesigns.filter((d) => !d.published);
    const authoredStations = stationDesigns.filter((d) => !d.published);
    const allDraftNodes: TreeItem[] = [
      ...stationDrafts.map((d: DraftRow) => ({
        id: `station-draft:${d.id}`,
        label: d.name,
        icon: iconPainter("station"),
        detail: d.dropped
          ? "Removed · station"
          : `Station · rev ${d.revision}${d.by ? ` · ${d.by}` : ""}`,
        badge: d.dropped
          ? { label: "Removed", tone: "danger" as const }
          : { label: "Draft", tone: "warning" as const },
      })),
      ...shipDrafts.map((d: DraftRow) => ({
        id: `draft:${d.id}`,
        label: d.name,
        icon: iconPainter("ship"),
        detail: d.dropped
          ? "Removed"
          : `rev ${d.revision}${d.by ? ` · ${d.by}` : ""}`,
        badge: d.dropped
          ? { label: "Removed", tone: "danger" as const }
          : { label: "Draft", tone: "warning" as const },
      })),
    ];
    const allPublishedNodes: TreeItem[] = [
      ...publishedStations.map((d) => ({
        id: `station-design:${d.id}`,
        label: d.name,
        icon: iconPainter("station"),
        detail: d.detail,
        badge: {
          label: formatStationRevision(
            d.revision ?? DEVELOPER_STATION_REVISION_BASE + 1,
          ),
          tone: "success" as const,
        },
      })),
      ...publishedShips.map((d) => ({
        id: `design:${d.id}`,
        label: d.name,
        icon: iconPainter("ship"),
        detail: d.detail,
        badge: { label: `Rev ${d.revision ?? 1}`, tone: "success" as const },
      })),
    ];
    const nodes: TreeItem[] = [
      {
        id: "group-drafts",
        label: "Drafts",
        icon: iconPainter("edit"),
        badge: { label: String(allDraftNodes.length) },
        children: allDraftNodes,
      },
      ...(allPublishedNodes.length
        ? [
            {
              id: "group-published",
              label: "Published revisions",
              icon: iconPainter("check"),
              badge: { label: String(allPublishedNodes.length) },
              children: allPublishedNodes,
            },
          ]
        : []),
      ...(authoredStations.length
        ? [
            {
              id: "group-stations",
              label: "Station plans",
              icon: iconPainter("station"),
              badge: { label: String(authoredStations.length) },
              children: authoredStations.map((d) => ({
                id: `station-design:${d.id}`,
                label: d.name,
                detail: d.detail,
              })),
            },
          ]
        : []),
      {
        id: "group-authored",
        label: "Ship designs",
        icon: iconPainter("ship"),
        badge: { label: String(authoredShips.length) },
        children: authoredShips.map((d) => ({
          id: `design:${d.id}`,
          label: d.name,
          detail: d.detail,
          badge: d.plan ? { label: "Plan" } : undefined,
        })),
      },
    ];
    return {
      nodes,
      total:
        shipDrafts.length +
        stationDrafts.length +
        shipDesigns.length +
        stationDesigns.length,
    };
  };

  const propertyGroups = (
    doc: ShipPrefabDocumentV1,
    detail: VesselDraftDetail,
    isDraft: boolean,
  ): PropertyGroup[] => {
    const stats = prefabStats(doc, catalog);
    return [
      {
        id: "design",
        title: "Design",
        fields: [
          { id: "id", label: "ID", kind: "fact", value: doc.id },
          { id: "role", label: "Role", kind: "fact", value: doc.role || "—" },
          {
            ...{ id: "faction", label: "Maker", kind: "fact" as const },
            value: doc.faction || "—",
          },
          {
            id: "size",
            label: "Size class",
            kind: "fact",
            value: doc.sizeClass,
          },
          {
            id: "hull",
            label: "Dimensions",
            kind: "fact",
            value: `${stats.lengthM.toFixed(1)} × ${stats.beamM.toFixed(1)} m`,
          },
          ...(isDraft
            ? [
                {
                  id: "from",
                  label: "Based on",
                  kind: "fact" as const,
                  value: formatDraftSource(detail.from),
                },
                {
                  id: "rev",
                  label: "Draft rev",
                  kind: "fact" as const,
                  value: `${detail.revision}${detail.by ? ` · ${detail.by}` : ""}`,
                },
              ]
            : []),
        ],
      },
    ];
  };

  return {
    any: () => host.may(),
    onBench: () => !!bench || !!walk,
    benchView,
    /** `at`: `draft:id` or `station-draft:id` of the one to show. */
    open(at?: string) {
      void refresh(at);
    },
    rest() {
      walk?.close();
      closeBench();
    },
    close() {
      walk?.close();
      closeBench();
    },
    refresh() {
      if (host.may()) void refresh(selectedKey);
    },
    stop() {
      if (publishReview.isOpen()) {
        publishReview.close();
        return true;
      }
      if (aboutDialog.isOpen()) {
        aboutDialog.close();
        return true;
      }
      if (renameDialog.isOpen()) {
        renameDialog.close();
        return true;
      }
      if (underFloor) {
        if (!underFloor.close?.()) closeLines();
        ui.invalidate();
        return true;
      }
      if (bench) {
        closeBench();
        return true;
      }
      return designer.stop();
    },
    key: (e: KeyboardEvent) =>
      !publishReview.isOpen() &&
      !renameDialog.isOpen() &&
      !aboutDialog.isOpen() &&
      designer.key(e),
    badge: (): Pick<DeveloperBarProps, "world" | "access"> => ({
      world: {
        label:
          stationDraftDetail || stationDesignDetail
            ? "STATION DRAFTS"
            : "SHIP DRAFTS",
        tone: "warning",
      },
      access: "Design revisions only",
    }),
    steps: () => {
      const active = draftDetail ?? stationDraftDetail;
      if (!active || active.dropped || busy) return {};
      const undoStep = active.steps.filter((s) => !s.undone).at(-1);
      const redoStep = active.steps.find((s) => s.undone);
      return {
        undo: undoStep
          ? { label: undoStep.words, run: () => void doStep("undo") }
          : undefined,
        redo: redoStep
          ? { label: redoStep.words, run: () => void doStep("redo") }
          : undefined,
      };
    },
    status: (): StatusItem[] => [
      {
        id: "vessel-drafts-count",
        icon: "ship",
        label: "Drafts",
        value: String(
          (list?.drafts.filter((d) => !d.dropped).length ?? 0) +
            (stationList?.drafts.filter((d) => !d.dropped).length ?? 0),
        ),
      },
      {
        id: "vessel-published-count",
        label: "Published",
        value: String(
          (list?.designs.filter((d) => d.published).length ?? 0) +
            (stationList?.designs.filter((d) => d.published).length ?? 0),
        ),
        tone: "success",
      },
    ],
    draw(r: Rect) {
      room = r;
      const tree = treeNodes();
      const activeStation = stationDraftDetail ?? stationDesignDetail;
      if (!stationDraftDetail) designer.take(undefined);
      if (activeStation) {
        const isStationDraft = !!stationDraftDetail;
        const plan = activeStation.document;
        const selectedStationDesign = selectedKey.startsWith("station-design:")
          ? stationList?.designs.find(
              (d) => `station-design:${d.id}` === selectedKey,
            )
          : undefined;
        const checks = checksForStation(plan, stationBaselineDoc);
        const diff = isStationDraft
          ? stationComparison(stationBaselineDoc, plan)
          : undefined;
        const pubInfo = stationDraftDetail
          ? publishStationPlan(stationDraftDetail)
          : undefined;
        // Nothing left to publish, and a station in the world has an older layout.
        const toBring =
          isStationDraft && !stationDraftDetail!.dropped && !diff?.totalDiffs
            ? waiting(plan.id)
            : undefined;
        const designOnOffer =
          selectedStationDesign?.published &&
          stations?.some(
            (s) =>
              s.planId === plan.id &&
              s.planRevision !== selectedStationDesign.revision,
          )
            ? selectedStationDesign.revision
            : undefined;
        const prot = stationProtectedIds(plan, stationBaselineDoc ?? plan);
        const editable = isStationDraft && !stationDraftDetail!.dropped;
        designer.take({
          ...{ plan, baseline: stationBaselineDoc ?? plan },
          ...{ pick: stationPick, busy: busy || publishing },
        });

        const find = () => {
          const go = (pick: StationSelection, room: string) => () => {
            stationPick = pick;
            screen.showRoom(room);
          };
          host.choose("Find a room, a door or a prop", [
            ...plan.rooms.map((rm) => ({
              id: rm.id,
              label: `${rm.name} (${rm.code})`,
              group: `Rooms on deck ${rm.deck}`,
              detail: `${rm.access}${prot.rooms.has(rm.id) ? " · kept for the live station" : ""}`,
              icon: iconPainter("station"),
              run: go({ kind: "room", id: rm.id }, rm.id),
            })),
            ...plan.doors.map((dr) => ({
              id: dr.id,
              label: stationDoorName(plan, dr),
              group: `Doors on deck ${dr.deck}`,
              detail: `${dr.kind} · ${dr.width} m`,
              icon: iconPainter("door"),
              run: go({ kind: "door", id: dr.id }, dr.a),
            })),
            ...plan.fixtures
              .filter((f) => !isServiceFixture(f))
              .map((f) => ({
                id: f.id,
                label: f.text ?? stationFixtureKindLabel(f.kind),
                group: `Props on deck ${f.deck}`,
                detail: plan.rooms.find((rm) => rm.id === f.room)?.name,
                icon: iconPainter("wrench"),
                run: go({ kind: "fixture", id: f.id }, f.room),
              })),
          ]);
        };

        const tools: ToolbarItem[] = [
          walkTool,
          {
            ...{ id: "find", label: "Find…", text: true },
            ...{ icon: iconPainter("search"), action: find },
          },
          ...(editable
            ? [
                ...designer.tools(),
                {
                  id: "rename",
                  label: "Rename",
                  text: true,
                  icon: iconPainter("edit"),
                  action: () => {
                    renaming = stationDraftDetail!.name;
                    renameDialog.open();
                    ui.invalidate();
                  },
                },
              ]
            : []),
          ...(host.liveVessels
            ? [
                {
                  id: "take-over-live",
                  label: "Take over live…",
                  text: true,
                  icon: iconPainter("copy"),
                  action: askTakeOverLive,
                },
              ]
            : []),
          {
            id: "export",
            label: "Export JSON",
            text: true,
            icon: iconPainter("download"),
            action: () => void exportJson(),
          },
          {
            id: "import",
            label: "Import JSON",
            text: true,
            icon: iconPainter("upload"),
            action: () => void importJson(),
          },
        ];

        screen.draw(r, {
          outliner: {
            title: "Vessels",
            icon: "ship",
            nodes: tree.nodes,
            total: tree.total,
            selected: selectedKey || undefined,
            select: (next) => {
              if (!next || next.startsWith("group-")) return;
              selectedKey = next;
              remember(next);
              void readSelected(next);
            },
            goTo: (next) => {
              if (!next || next.startsWith("group-")) return;
              selectedKey = next;
              remember(next);
              void readSelected(next);
            },
            add: { label: "New draft", run: askNewDraft },
          },
          stage: {
            title: nameText(
              isStationDraft ? stationDraftDetail!.name : plan.name,
            ).toUpperCase(),
            detail: isStationDraft
              ? `Station draft · ${stationDraftDetail!.dropped ? "Removed · " : ""}rev ${stationDraftDetail!.revision} · ${stepCount(stationDraftDetail!.steps)}`
              : selectedStationDesign?.detail ||
                `Station plan · rev ${plan.revision}`,
            badge: isStationDraft
              ? stationDraftDetail!.dropped
                ? { label: "Removed draft", tone: "danger" }
                : {
                    label: `Station draft · ${diff?.totalDiffs ?? 0} change${diff?.totalDiffs === 1 ? "" : "s"} vs published`,
                    tone: "warning",
                  }
              : selectedStationDesign?.published
                ? {
                    label: formatStationRevision(
                      selectedStationDesign.revision ?? plan.revision,
                    ),
                    tone: "success",
                  }
                : { label: "Authored station plan", tone: "accent" },
            tools,
            stats: [],
            stationMap: {
              plan,
              selected: stationPick,
              editable: editable && !busy,
              summary: stationSummaryText(plan),
              wingName: (wing) => stationWingName(plan, wing),
              refusal: stationDragRefusal,
              onClearRefusal: () => {
                stationDragRefusal = undefined;
                ui.invalidate();
              },
              onSelect: (pick) => {
                stationPick = pick;
                stationDragRefusal = undefined;
                ui.invalidate();
              },
              checkResize: designer.checkResize,
              onResizeRoom: designer.resize,
              furniture: designer.furniture(editable && !busy),
              placing: editable ? designer.place() : undefined,
            },
            checks,
            note: "Publishing saves a new station revision only; live stations are never changed here.",
          },
          inspector: {
            title: nameText(
              isStationDraft ? stationDraftDetail!.name : plan.name,
            ).toUpperCase(),
            detail: isStationDraft
              ? `Station draft · rev ${stationDraftDetail!.revision}`
              : formatStationRevision(
                  selectedStationDesign?.revision ?? plan.revision,
                ),
            groups: [
              ...designer.groups(editable),
              ...stationPropertyGroups(
                plan,
                activeStation,
                editable,
                stationPick,
                (cmds) => {
                  stationDragRefusal = undefined;
                  void commitStationCommands(cmds);
                },
                busy || publishing,
                stationBaselineDoc,
                formatDraftSource(activeStation.from),
              ),
            ],
            changes: diff ? diff.changes : [],
            changesStatus: isStationDraft
              ? diff && diff.changes.length === 0
                ? {
                    kind: "empty",
                    title: "Matches published plan",
                    detail:
                      "Click a room, door, or prop on the map to edit it.",
                  }
                : undefined
              : {
                  kind: "empty",
                  title: "Published baseline",
                  detail: "Open as a draft to edit and compare changes.",
                },
            blocker: isStationDraft && !toBring ? pubInfo?.blocked : undefined,
            primary: isStationDraft
              ? toBring
                ? {
                    label: `Bring ${formatStationRevision(toBring)} to a station…`,
                    run: () => bringTo(plan.id, toBring),
                  }
                : {
                    label: `Publish ${formatStationRevision(pubInfo?.nextRev ?? DEVELOPER_STATION_REVISION_BASE + 1)}…`,
                    disabled: !!pubInfo?.blocked || busy || publishing,
                    pending: publishing,
                    run: () => {
                      publishReview.open();
                      ui.invalidate();
                    },
                  }
              : selectedStationDesign
                ? {
                    label: "Open station draft",
                    disabled: busy,
                    run: () =>
                      void openStationDraftFromDesign(selectedStationDesign),
                  }
                : undefined,
            secondary: isStationDraft
              ? stationDraftDetail!.dropped
                ? {
                    label: "Bring back",
                    disabled: busy,
                    run: () => void doStep("bring"),
                  }
                : {
                    label: "Remove draft",
                    danger: true,
                    disabled: busy,
                    run: () => void doStep("drop"),
                  }
              : host.live && designOnOffer
                ? {
                    label: "Bring it to a station…",
                    run: () => bringTo(plan.id, designOnOffer),
                  }
                : undefined,
          },
        });

        if (stationDraftDetail && pubInfo) {
          publishReview.draw({
            title: `Publish ${nameText(stationDraftDetail.document.name)}`,
            plan: pubInfo.plan,
            acceptLabel: `Publish ${formatStationRevision(pubInfo.nextRev)}`,
            pending: publishing,
            accept: () => void executePublishStation(),
            again: () =>
              void refresh(`station-draft:${stationDraftDetail!.id}`),
            closed: () => ui.invalidate(),
          });
        }
        renameDialog.draw({
          title: "Rename station draft",
          value: renaming,
          max: 48,
          acceptLabel: "Rename",
          change: (v) => {
            renaming = v;
            ui.invalidate();
          },
          accept: () => void doRename(renaming),
          closed: () => ui.invalidate(),
        });
        toasts.draw();
        return;
      }

      const isDraft = !!draftDetail;
      const activeDetail = draftDetail ?? designDetail;
      const selectedDesign = selectedKey.startsWith("design:")
        ? list?.designs.find((d) => `design:${d.id}` === selectedKey)
        : undefined;

      const tools: ToolbarItem[] = activeDetail
        ? [
            walkTool,
            ...(isDraft && !draftDetail!.dropped
              ? [
                  {
                    ...{ id: "lines", label: "Under the floor", text: true },
                    ...{ icon: iconPainter("route"), action: openLines },
                  },
                  {
                    ...{ id: "fittings", label: "Buttons and skylights" },
                    ...{ text: true, icon: iconPainter("door-open") },
                    action: openFittings,
                  },
                  {
                    ...{ id: "airlocks", label: "Airlock wiring", text: true },
                    ...{ icon: iconPainter("route"), action: openAirlocks },
                  },
                  {
                    id: "rename",
                    label: "Rename",
                    text: true,
                    icon: iconPainter("edit"),
                    action: () => {
                      renaming = draftDetail!.name;
                      renameDialog.open();
                      ui.invalidate();
                    },
                  },
                  {
                    id: "decks",
                    label: "Decks",
                    text: true,
                    icon: iconPainter("layers"),
                    action: openDecks,
                  },
                  {
                    ...{ id: "about", label: "Role and text", text: true },
                    ...{ icon: iconPainter("info"), action: askAbout },
                  },
                ]
              : []),
            ...(host.liveVessels
              ? [
                  {
                    id: "take-over-live",
                    label: "Take over live…",
                    text: true,
                    icon: iconPainter("copy"),
                    action: askTakeOverLive,
                  },
                ]
              : []),
            {
              id: "export",
              label: "Export JSON",
              text: true,
              icon: iconPainter("download"),
              action: () => void exportJson(),
            },
            {
              id: "import",
              label: "Import JSON",
              text: true,
              icon: iconPainter("upload"),
              action: () => void importJson(),
            },
          ]
        : [
            ...(host.liveVessels
              ? [
                  {
                    id: "take-over-live",
                    label: "Take over live…",
                    text: true,
                    icon: iconPainter("copy"),
                    action: askTakeOverLive,
                  },
                ]
              : []),
            {
              id: "import",
              label: "Import JSON",
              text: true,
              icon: iconPainter("upload"),
              action: () => void importJson(),
            },
          ];

      const doc = activeDetail?.document;
      const checks = doc ? checksForVessel(doc, catalog) : [];
      const diff =
        doc && isDraft
          ? vesselComparison(baselineDoc, doc, catalog)
          : undefined;
      const pubInfo = draftDetail ? publishPlan(draftDetail) : undefined;

      screen.draw(r, {
        outliner: {
          title: "Vessels",
          icon: "ship",
          nodes: tree.nodes,
          total: tree.total,
          selected: selectedKey || undefined,
          select: (next) => {
            if (!next || next.startsWith("group-")) return;
            selectedKey = next;
            remember(next);
            void readSelected(next);
          },
          goTo: (next) => {
            if (!next || next.startsWith("group-")) return;
            selectedKey = next;
            remember(next);
            void readSelected(next);
          },
          add: { label: "New draft", run: askNewDraft },
          status:
            !list && loading
              ? { kind: "loading", label: "Reading ship designs" }
              : !list && trouble
                ? {
                    kind: "error",
                    title: "Ship designs could not be read",
                    detail: trouble,
                  }
                : undefined,
        },
        stage: {
          title: doc
            ? nameText(isDraft ? draftDetail!.name : doc.name).toUpperCase()
            : "VESSELS",
          detail: activeDetail
            ? isDraft
              ? `Draft · ${draftDetail!.dropped ? "Removed · " : ""}rev ${draftDetail!.revision} · ${stepCount(draftDetail!.steps)}`
              : selectedDesign?.detail || "Published ship design"
            : "Open any published ship design as a draft",
          badge: activeDetail
            ? isDraft
              ? draftDetail!.dropped
                ? { label: "Removed draft", tone: "danger" }
                : {
                    label: `Draft · ${diff?.totalDiffs ?? 0} change${diff?.totalDiffs === 1 ? "" : "s"} vs published`,
                    tone: "warning",
                  }
              : selectedDesign?.published
                ? {
                    label: `Published rev ${selectedDesign.revision ?? 1}`,
                    tone: "success",
                  }
                : { label: "Authored design", tone: "accent" }
            : undefined,
          tools,
          launch: activeDetail
            ? isDraft
              ? {
                  label: "Open on 3D bench",
                  detail: draftDetail!.dropped
                    ? "Bring this draft back before opening it on the 3D ship bench."
                    : "Place, move, swap, or remove modules and cabin pieces on the shared 3D bench.",
                  disabled: draftDetail!.dropped || busy,
                  run: () => launch3DBench(),
                }
              : selectedDesign
                ? {
                    label: "Open as draft",
                    detail:
                      "Create an isolated draft from this design so you can edit it on the 3D bench and publish a new revision.",
                    disabled: busy,
                    run: () => void openDraftFromDesign(selectedDesign, false),
                  }
                : undefined
            : undefined,
          stats: doc
            ? statsCardsForVessel(
                doc,
                isDraft ? baselineDoc : undefined,
                catalog,
              )
            : [],
          checks,
          note: "Publishing writes a new immutable design revision. Refitting or capturing a live ship stays in World.",
          empty: !activeDetail
            ? loading
              ? { kind: "loading", label: "Loading ship design" }
              : {
                  kind: "empty",
                  title: "Choose a draft or published ship design",
                  detail: "Select a ship on the left, or start a new draft.",
                }
            : undefined,
        },
        inspector:
          activeDetail && doc
            ? {
                title: nameText(
                  isDraft ? draftDetail!.name : doc.name,
                ).toUpperCase(),
                detail: isDraft
                  ? `Draft · rev ${draftDetail!.revision}`
                  : selectedDesign?.published
                    ? `Published rev ${selectedDesign.revision ?? 1}`
                    : "Authored design",
                groups: propertyGroups(doc, activeDetail, isDraft),
                changes: diff ? diff.changes : [],
                changesStatus: isDraft
                  ? diff && diff.changes.length === 0
                    ? {
                        kind: "empty",
                        title: "Matches published design",
                        detail: "Open on the 3D bench to make changes.",
                      }
                    : undefined
                  : {
                      kind: "empty",
                      title: "Published baseline",
                      detail: "Open as a draft to edit and compare changes.",
                    },
                blocker: isDraft ? pubInfo?.blocked : undefined,
                primary: isDraft
                  ? {
                      label: `Publish rev ${pubInfo?.nextRev ?? 1}…`,
                      disabled: !!pubInfo?.blocked || busy || publishing,
                      pending: publishing,
                      run: () => {
                        publishReview.open();
                        ui.invalidate();
                      },
                    }
                  : selectedDesign
                    ? {
                        label: "Draft & edit in 3D",
                        disabled: busy,
                        run: () =>
                          void openDraftFromDesign(selectedDesign, true),
                      }
                    : undefined,
                secondary: isDraft
                  ? draftDetail!.dropped
                    ? {
                        label: "Bring back",
                        disabled: busy,
                        run: () => void doStep("bring"),
                      }
                    : {
                        label: "Remove draft",
                        danger: true,
                        disabled: busy,
                        run: () => void doStep("drop"),
                      }
                  : undefined,
              }
            : undefined,
      });

      if (underFloor && draftDetail && !draftDetail.dropped)
        underFloor.draw(ui);
      if (draftDetail && pubInfo) {
        publishReview.draw({
          title: `Publish ${nameText(draftDetail.document.name)}`,
          plan: pubInfo.plan,
          acceptLabel: `Publish rev ${pubInfo.nextRev}`,
          pending: publishing,
          accept: () => void executePublish(),
          again: () => void refresh(`draft:${draftDetail!.id}`),
          closed: () => ui.invalidate(),
        });
      }
      renameDialog.draw({
        title: "Rename ship draft",
        value: renaming,
        max: 48,
        acceptLabel: "Rename",
        change: (v) => {
          renaming = v;
          ui.invalidate();
        },
        accept: () => void doRename(renaming),
        closed: () => ui.invalidate(),
      });
      const field = (id: keyof VesselAbout, label: string, long = false) => ({
        ...{ id, label, long, max: VESSEL_ABOUT_MAX[id] },
        value: about?.[id] ?? "",
        change: (value: string) => {
          if (about) about = { ...about, [id]: value };
          ui.invalidate();
        },
      });
      aboutDialog.draw({
        title: "What the design says",
        fields: [
          field("role", "Role"),
          field("faction", "Maker"),
          field("description", "Description", true),
        ],
        acceptLabel: "Save",
        accept: () => void saveAbout(),
        closed: () => ui.invalidate(),
      });
      toasts.draw();
    },
    // Exposed for tests
    state: () => ({
      list,
      stationList,
      selectedKey,
      draftDetail,
      designDetail,
      baselineDoc,
      stationDraftDetail,
      stationDesignDetail,
      stationBaselineDoc,
      stationPick,
      onBench: !!bench,
    }),
    openDraftFromDesign,
    openDraftFromLive,
    openStationDraftFromDesign,
    workOn,
    askTakeOverLive,
    commitStationCommands,
    launch3DBench,
    walkThrough,
    executePublish,
    executePublishStation,
  };
}
