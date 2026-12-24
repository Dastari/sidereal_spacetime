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
import type { SceneState } from "@sidereal/render";
import {
  liveDraftId,
  type DraftChange,
  type DraftDesign,
  type DraftList,
  type DraftRow,
} from "@sidereal/sim/developer-draft";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { shipOrder } from "@sidereal/sim/ship-order";
import type { VesselDraftDetail } from "@sidereal/sim/vessel-draft";
import {
  DEVELOPER_PROFILE,
  vesselPieces,
  type VesselCommand,
} from "@sidereal/sim/vessel-edit";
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

type Ui = Parameters<typeof createDeveloperVessels>[0];
type Rect = { x: number; y: number; w: number; h: number };

const STORAGE_KEY = "sidereal.developer.vessels.last";
const BENCH_SHIP_ID = "developer-vessel-draft";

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
  readonly files?: SystemFiles;
  readonly storage?: Pick<Storage, "getItem" | "setItem">;
  readonly openBench?: typeof openShipBench;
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

const fmtSigned = (delta: number, unit: string, digits = 1) => {
  if (Math.abs(delta) < Math.pow(10, -(digits + 1))) return undefined;
  const sign = delta > 0 ? "+" : "";
  return `${sign}${delta.toFixed(digits)} ${unit}`;
};

/** Pure comparison between a published ship design and a working draft. */
export function vesselComparison(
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
  }

  const totalDiffs =
    order.goesIn.length +
    order.comesOut.length +
    order.moves.length +
    (before.name !== after.name ? 1 : 0) +
    (before.role !== after.role ? 1 : 0);

  if (totalDiffs > 0) {
    const sBefore = prefabStats(before, catalog);
    const sAfter = prefabStats(after, catalog);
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
  return validateShipPrefabDraft(doc, catalog).map((issue, idx) => ({
    id: `${issue.code}-${idx}`,
    severity: issue.severity,
    text: issue.message,
    piece: "id" in issue.ref ? issue.ref.id : undefined,
  }));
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
    publishReview = createDeveloperReview(ui, "dev-vessels-publish"),
    files = host.files ?? browserFiles("Ship design"),
    catalog = defaultPrefabComponentCatalog();

  let list: DraftList | undefined,
    loading = false,
    trouble = "",
    selectedKey = "",
    draftDetail: VesselDraftDetail | undefined,
    designDetail: VesselDraftDetail | undefined,
    baselineDoc: ShipPrefabDocumentV1 | undefined,
    busy = false,
    publishing = false,
    renaming = "";

  // Active shared 3D bench state (when developer clicked "Open on 3D bench")
  let bench: ShipBench | undefined,
    benchDesign: ReturnType<typeof createShipDesign> | undefined,
    benchReview: ReturnType<typeof createDeveloperReview> | undefined,
    benchInstanceId = BENCH_SHIP_ID,
    benchDocJson = "",
    benchDeckId = "deck-0",
    benchKey = "",
    benchCommitChain: Promise<void> = Promise.resolve();

  const say = (
    title: string,
    error?: unknown,
    tone: "warning" | "success" = "warning",
  ) => {
    toasts.push({
      tone,
      title,
      detail: error ? errMessage(error) : undefined,
      duration: 5000,
    });
    bench?.toasts.push({
      tone,
      title,
      detail: error ? errMessage(error) : undefined,
      duration: 5000,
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
      if (exact) return exact;
      designKey = detail.document.id;
    }
    return designs
      .filter((d) => d.published && d.designId === designKey)
      .sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0))[0];
  };

  const loadBaseline = async (
    fromId: string,
  ): Promise<ShipPrefabDocumentV1 | undefined> => {
    if (!fromId) return undefined;
    try {
      const got = await host.ask<VesselDraftDetail>((c) =>
        c.draft({ id: liveDraftId("vessel", fromId) }),
      );
      return got?.document;
    } catch {
      return undefined;
    }
  };

  const readSelected = async (key = selectedKey) => {
    if (!key) {
      draftDetail = undefined;
      designDetail = undefined;
      baselineDoc = undefined;
      ui.invalidate();
      return;
    }
    if (key.startsWith("draft:")) {
      const id = key.slice("draft:".length);
      try {
        const got = await host.ask<VesselDraftDetail>((c) => c.draft({ id }));
        if (!got || selectedKey !== key) return;
        draftDetail = got;
        designDetail = undefined;
        baselineDoc = got.from ? await loadBaseline(got.from) : undefined;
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
        designDetail = got;
        draftDetail = undefined;
        baselineDoc = got.document;
        trouble = "";
      } catch (error) {
        if (selectedKey === key) trouble = errMessage(error);
      } finally {
        ui.invalidate();
      }
    }
  };

  const refresh = async (selectAfter?: string) => {
    if (!host.may() || loading) return;
    loading = true;
    ui.invalidate();
    try {
      const got = await host.ask<DraftList>((c) =>
        c.draftList({ kind: "vessel" }),
      );
      if (!got) return;
      list = got;
      trouble = "";
      const desired = selectAfter ?? (selectedKey || recalled());
      const validKeys = new Set([
        ...got.drafts.map((d) => `draft:${d.id}`),
        ...got.designs.map((d) => `design:${d.id}`),
      ]);
      if (desired && validKeys.has(desired)) {
        selectedKey = desired;
      } else {
        const firstActive = got.drafts.find((d) => !d.dropped);
        selectedKey = firstActive
          ? `draft:${firstActive.id}`
          : got.designs[0]
            ? `design:${got.designs[0].id}`
            : "";
      }
      if (selectedKey) remember(selectedKey);
      await readSelected(selectedKey);
    } catch (error) {
      trouble = errMessage(error);
    } finally {
      loading = false;
      ui.invalidate();
    }
  };

  const sendDraftChange = async (
    draftId: string,
    expectedRevision: bigint,
    change: DraftChange<ShipPrefabDocumentV1, VesselCommand>,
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

  const askNewDraft = () => {
    const designs = list?.designs ?? [];
    if (!designs.length) {
      say("No ship designs available yet");
      return;
    }
    host.choose(
      "Choose a published ship design to start a draft",
      designs.map((d) => ({
        id: d.id,
        label: d.name,
        group: d.published ? "Published revisions" : "Ship designs",
        detail: d.detail,
        icon: iconPainter("ship"),
        run: () => void openDraftFromDesign(d),
      })),
    );
  };

  const doStep = async (kind: "undo" | "redo" | "drop" | "bring") => {
    if (!draftDetail || busy) return;
    busy = true;
    ui.invalidate();
    try {
      await sendDraftChange(draftDetail.id, BigInt(draftDetail.revision), {
        do: kind,
      });
      await refresh(`draft:${draftDetail.id}`);
    } catch (error) {
      say(`Could not ${kind} draft`, error);
    } finally {
      busy = false;
      ui.invalidate();
    }
  };

  const doRename = async (nextName: string) => {
    if (!draftDetail || busy) return;
    busy = true;
    ui.invalidate();
    try {
      await sendDraftChange(draftDetail.id, BigInt(draftDetail.revision), {
        do: "rename",
        name: nextName.trim(),
      });
      await refresh(`draft:${draftDetail.id}`);
      say("Draft renamed", undefined, "success");
    } catch (error) {
      say("Could not rename draft", error);
    } finally {
      busy = false;
      ui.invalidate();
    }
  };

  const exportJson = async () => {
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
      const doc = parseShipPrefabJson(text);
      busy = true;
      ui.invalidate();
      const id = freshUuid();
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
      if (!wasClosed(error)) say("Could not import ship design", error);
    } finally {
      busy = false;
      ui.invalidate();
    }
  };

  const publishPlan = (detail: VesselDraftDetail) => {
    const doc = benchDesign ? benchDesign.ship : detail.document;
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
      "Live ships in the world are NOT changed (use World to refit or capture a live ship)",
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
        `Published revision ${nextRev} of ${nameText(current.document.name)}`,
        undefined,
        "success",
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

  const launch3DBench = () => {
    if (!draftDetail || draftDetail.dropped || bench) return;
    const renderer = host.renderer();
    if (!renderer) {
      say("3D renderer is not ready");
      return;
    }
    const detail = draftDetail;
    const compiled = prefabConstructionDocument(detail.document, catalog, {
      allowMultiDeck: true,
    });
    benchInstanceId = compiled.layout.id;
    benchDocJson = JSON.stringify(compiled);
    benchDeckId = compiled.layout.decks?.[0]?.id ?? "deck-0";
    benchKey = `dev-draft:${detail.id}:${detail.revision}`;

    const enqueue = (run: () => Promise<void>) => {
      benchCommitChain = benchCommitChain
        .then(run)
        .catch((error) => say("Draft step failed", error));
    };

    const keeper: DesignKeeper = {
      commit(commands) {
        enqueue(async () => {
          if (!draftDetail) return;
          await sendDraftChange(draftDetail.id, BigInt(draftDetail.revision), {
            do: "edit",
            commands,
          });
          const fresh = await host.ask<VesselDraftDetail>((c) =>
            c.draft({ id: draftDetail!.id }),
          );
          if (fresh && benchDesign) {
            draftDetail = fresh;
            benchDesign.take(
              fresh.document,
              fresh.problems.map((p) => ({
                code: p.code,
                text: p.text,
                piece: p.piece,
              })),
            );
            bench?.refresh();
            ui.invalidate();
          }
        });
      },
      undo() {
        enqueue(async () => {
          if (!draftDetail) return;
          await sendDraftChange(draftDetail.id, BigInt(draftDetail.revision), {
            do: "undo",
          });
          const fresh = await host.ask<VesselDraftDetail>((c) =>
            c.draft({ id: draftDetail!.id }),
          );
          if (fresh && benchDesign) {
            draftDetail = fresh;
            benchDesign.take(
              fresh.document,
              fresh.problems.map((p) => ({
                code: p.code,
                text: p.text,
                piece: p.piece,
              })),
            );
            bench?.refresh();
            ui.invalidate();
          }
        });
      },
      redo() {
        enqueue(async () => {
          if (!draftDetail) return;
          await sendDraftChange(draftDetail.id, BigInt(draftDetail.revision), {
            do: "redo",
          });
          const fresh = await host.ask<VesselDraftDetail>((c) =>
            c.draft({ id: draftDetail!.id }),
          );
          if (fresh && benchDesign) {
            draftDetail = fresh;
            benchDesign.take(
              fresh.document,
              fresh.problems.map((p) => ({
                code: p.code,
                text: p.text,
                piece: p.piece,
              })),
            );
            bench?.refresh();
            ui.invalidate();
          }
        });
      },
      undoLabel: () =>
        draftDetail?.steps.filter((s) => !s.undone).at(-1)?.words,
      redoLabel: () => draftDetail?.steps.find((s) => s.undone)?.words,
    };

    benchDesign = createShipDesign(
      detail.document,
      catalog,
      DEVELOPER_PROFILE,
      keeper,
    );

    const openFn = host.openBench ?? openShipBench;
    bench = openFn(
      {
        renderer,
        covered: host.covered,
        built: host.built,
        builtChanged: () => host.changed("scene"),
        title: "Ship design draft",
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

  const benchView = (): VesselBenchView | undefined => {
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
    const drafts = list?.drafts ?? [];
    const designs = list?.designs ?? [];
    const published = designs.filter((d) => d.published);
    const authored = designs.filter((d) => !d.published);
    const nodes: TreeItem[] = [
      {
        id: "group-drafts",
        label: "Drafts",
        icon: iconPainter("edit"),
        badge: { label: String(drafts.length) },
        children: drafts.map((d: DraftRow) => ({
          id: `draft:${d.id}`,
          label: d.name,
          detail: d.dropped
            ? "Removed"
            : `rev ${d.revision}${d.by ? ` · ${d.by}` : ""}`,
          badge: d.dropped
            ? { label: "Removed", tone: "danger" as const }
            : { label: "Draft", tone: "warning" as const },
        })),
      },
      ...(published.length
        ? [
            {
              id: "group-published",
              label: "Published revisions",
              icon: iconPainter("check"),
              badge: { label: String(published.length) },
              children: published.map((d) => ({
                id: `design:${d.id}`,
                label: d.name,
                detail: d.detail,
                badge: {
                  label: `Rev ${d.revision ?? 1}`,
                  tone: "success" as const,
                },
              })),
            },
          ]
        : []),
      {
        id: "group-authored",
        label: "Ship designs",
        icon: iconPainter("ship"),
        badge: { label: String(authored.length) },
        children: authored.map((d) => ({
          id: `design:${d.id}`,
          label: d.name,
          detail: d.detail,
          badge: d.plan ? { label: "Plan" } : undefined,
        })),
      },
    ];
    return { nodes, total: drafts.length + designs.length };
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
                  value: detail.from || "Imported file",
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
    onBench: () => !!bench,
    benchView,
    open() {
      void refresh();
    },
    rest() {
      closeBench();
    },
    close() {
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
      if (renameDialog.isOpen()) {
        renameDialog.close();
        return true;
      }
      if (bench) {
        closeBench();
        return true;
      }
      return false;
    },
    badge: (): Pick<DeveloperBarProps, "world" | "access"> => ({
      world: { label: "SHIP DRAFTS", tone: "warning" },
      access: "Design revisions only",
    }),
    steps: () => {
      if (!draftDetail || draftDetail.dropped || busy) return {};
      const undoStep = draftDetail.steps.filter((s) => !s.undone).at(-1);
      const redoStep = draftDetail.steps.find((s) => s.undone);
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
        value: String(list?.drafts.filter((d) => !d.dropped).length ?? 0),
      },
      {
        id: "vessel-published-count",
        label: "Published",
        value: String(list?.designs.filter((d) => d.published).length ?? 0),
        tone: "success",
      },
    ],
    draw(r: Rect) {
      const tree = treeNodes();
      const isDraft = !!draftDetail;
      const activeDetail = draftDetail ?? designDetail;
      const selectedDesign = selectedKey.startsWith("design:")
        ? list?.designs.find((d) => `design:${d.id}` === selectedKey)
        : undefined;

      const tools: ToolbarItem[] = activeDetail
        ? [
            ...(isDraft && !draftDetail!.dropped
              ? [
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
              ? `Draft · ${draftDetail!.dropped ? "Removed · " : ""}rev ${draftDetail!.revision} · ${draftDetail!.steps.filter((s) => !s.undone).length} steps`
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
                  run: launch3DBench,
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
      toasts.draw();
    },
    // Exposed for tests
    state: () => ({
      list,
      selectedKey,
      draftDetail,
      designDetail,
      baselineDoc,
      onBench: !!bench,
    }),
    openDraftFromDesign,
    launch3DBench,
    executePublish,
  };
}
