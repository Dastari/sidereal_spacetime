import type { TractorTargetKind } from "@sidereal/sim/tractor-beam";
import { drawMeter } from "./kit/charts/meters";
import { drawSegmented } from "./kit/choices/toggles";
import { drawFactList } from "./kit/data/facts";
import { drawListRow } from "./kit/data/list-row";
import { createScrollArea } from "./kit/data/scroll-area";
import {
  drawBadge,
  drawButton,
  drawCallout,
  drawEmptyState,
  drawIcon,
  drawSectionHeading,
  drawSeparator,
  drawText,
  nameText,
  type KitIcon,
} from "./kit/display";
import { controlHeight, row } from "./kit/display/layout";
import type { Rect } from "./layout";
import type { CanvasServiceView } from "./ship-systems";
import { palette, type CanvasUI } from "./toolkit";
import { createWindowManager } from "./window-manager";

export interface TractorTargetItem {
  readonly kind: TractorTargetKind;
  readonly id: string;
  readonly name: string;
  readonly distanceM: number;
  readonly massKg?: number;
  readonly heldByOther?: boolean;
  /** Exact refusal if this target cannot be gripped now. */
  readonly refusal?: string;
}

export interface TractorHeldState {
  readonly kind: TractorTargetKind;
  readonly id: string;
  readonly name: string;
  readonly distanceM: number;
  readonly holdX: number;
  readonly holdY: number;
  readonly holdZ: number;
  readonly quarterTurns: 0 | 1 | 2 | 3;
  readonly canSnapToGrid: boolean;
  readonly snapGridX?: number;
  readonly snapGridY?: number;
  /** Exact refusal if the proposed hold or deck grid landing spot is invalid. */
  readonly landingRefusal?: string;
  readonly landingValid?: boolean;
}

export interface TractorBeamState {
  readonly connected: boolean;
  readonly pending: boolean;
  readonly mode: "aboard" | "eva";
  readonly maxRangeM: number;
  readonly maxMassKg: number;
  readonly suitPowerJ?: number;
  readonly suitMaxPowerJ?: number;
  /** Global refusal preventing beam engagement (e.g. seated, dead, no suit power). */
  readonly refusal?: string;
  readonly error: string;
  readonly notice: string;
  readonly held?: TractorHeldState;
  readonly targets: readonly TractorTargetItem[];
}

export interface TractorBeamActions {
  engage(kind: TractorTargetKind, id: string): void;
  pullCloser(): void;
  nudge(dx: number, dy: number): void;
  rotate(quarterTurns: 0 | 1 | 2 | 3): void;
  snapToGrid(): void;
  release(): void;
  close(): void;
}

const ID = "tractor-beam";
const WINDOW = { w: 540, h: 620 };
const KIND_LABEL: Record<TractorTargetKind, string> = {
  cargo_crate: "CRATE",
  salvage_container: "SALVAGE",
  ground_item: "ITEM",
};
const KIND_ICON: Record<TractorTargetKind, KitIcon> = {
  cargo_crate: "crate",
  salvage_container: "package",
  ground_item: "toolbox",
};
const TURNS = ["0°", "90°", "180°", "270°"] as const;
const equalCols = (n: number) =>
  Array.from({ length: n }, () => ({ grow: 1 as const }));

export function paintTractorBeamContent(
  ui: CanvasUI,
  r: Pick<Rect, "x" | "y" | "w">,
  state: TractorBeamState,
  actions: TractorBeamActions,
): number {
  const touch = ui.pointerType === "touch";
  const btnH = controlHeight(ui);
  let y = r.y;

  if (state.error) {
    y +=
      drawCallout(
        ui,
        "tractor-error",
        { x: r.x, y, w: r.w, h: 52 },
        { tone: "danger", title: "Refused", detail: state.error },
      ) + 10;
  } else if (state.notice) {
    y +=
      drawCallout(
        ui,
        "tractor-notice",
        { x: r.x, y, w: r.w, h: 46 },
        { tone: "success", title: state.notice },
      ) + 10;
  }

  const activeDistance = state.held?.distanceM ?? 0;
  y +=
    drawMeter(
      ui,
      { x: r.x, y, w: r.w, h: 36 },
      {
        label: state.held ? "BEAM RANGE" : "MAX RANGE",
        value: state.held ? activeDistance : 0,
        max: state.maxRangeM,
        valueText: state.held
          ? `${activeDistance.toFixed(1)} / ${state.maxRangeM.toFixed(0)} m`
          : `${state.maxRangeM.toFixed(0)} m · max ${state.maxMassKg} kg`,
        warnAt: 0.85,
        dangerAt: 0.99,
        direction: "high-bad",
      },
    ) + 10;

  if (
    state.suitPowerJ !== undefined &&
    state.suitMaxPowerJ !== undefined &&
    state.suitMaxPowerJ > 0
  ) {
    y +=
      drawMeter(
        ui,
        { x: r.x, y, w: r.w, h: 36 },
        {
          label: "SUIT POWER",
          value: state.suitPowerJ,
          max: state.suitMaxPowerJ,
          valueText: `${Math.round(state.suitPowerJ)} / ${Math.round(state.suitMaxPowerJ)} J`,
          warnAt: 0.25,
          dangerAt: 0.05,
          direction: "low-bad",
        },
      ) + 10;
  }

  if (state.refusal) {
    y +=
      drawCallout(
        ui,
        "tractor-global-refusal",
        { x: r.x, y, w: r.w, h: 48 },
        { tone: "warning", title: "Beam unavailable", detail: state.refusal },
      ) + 10;
  }

  if (state.held) {
    const held = state.held;
    drawSectionHeading(
      ui,
      { x: r.x, y, w: r.w - 96, h: 24 },
      nameText(held.name),
      { icon: KIND_ICON[held.kind] },
    );
    drawBadge(ui, r.x + r.w, y + 2, KIND_LABEL[held.kind], {
      tone: "primary",
      align: "right",
    });
    y += 30;

    const facts = [
      {
        label: "Hold position",
        value: `${held.holdX.toFixed(1)} m, ${held.holdY.toFixed(1)} m`,
      },
      { label: "Rotation", value: TURNS[held.quarterTurns] },
      ...(held.canSnapToGrid &&
      held.snapGridX !== undefined &&
      held.snapGridY !== undefined
        ? [
            {
              label: "Grid slot",
              value: `${held.snapGridX.toFixed(1)} m, ${held.snapGridY.toFixed(1)} m`,
            },
          ]
        : []),
    ];
    y +=
      drawFactList(ui, { x: r.x, y, w: r.w, h: facts.length * 24 }, facts) + 10;

    if (held.landingRefusal) {
      y +=
        drawCallout(
          ui,
          "tractor-landing-refusal",
          { x: r.x, y, w: r.w, h: 48 },
          {
            tone: "danger",
            title: "Cannot set down here",
            detail: held.landingRefusal,
          },
        ) + 10;
    } else if (held.canSnapToGrid && held.landingValid) {
      y +=
        drawCallout(
          ui,
          "tractor-landing-ok",
          { x: r.x, y, w: r.w, h: 44 },
          {
            tone: "success",
            title: "Deck grid slot clear — ready to set down.",
          },
        ) + 10;
    }

    const busy = !state.connected || state.pending;
    const stepRow = row({ x: r.x, y, w: r.w, h: btnH }, equalCols(4), 8);
    drawButton(
      ui,
      "tractor-nudge-w",
      "← 0.5 m",
      stepRow[0]!,
      () => actions.nudge(-0.5, 0),
      { disabled: busy, fontSize: 13 },
    );
    drawButton(
      ui,
      "tractor-nudge-e",
      "→ 0.5 m",
      stepRow[1]!,
      () => actions.nudge(0.5, 0),
      { disabled: busy, fontSize: 13 },
    );
    drawButton(
      ui,
      "tractor-nudge-n",
      "↑ 0.5 m",
      stepRow[2]!,
      () => actions.nudge(0, 0.5),
      { disabled: busy, fontSize: 13 },
    );
    drawButton(
      ui,
      "tractor-nudge-s",
      "↓ 0.5 m",
      stepRow[3]!,
      () => actions.nudge(0, -0.5),
      { disabled: busy, fontSize: 13 },
    );
    y += btnH + 10;

    if (held.canSnapToGrid) {
      drawText(ui, "Orientation", r.x, y + 6, {
        size: 13,
        color: palette.muted,
      });
      drawSegmented(
        ui,
        "tractor-rotate",
        { x: r.x + 92, y, w: r.w - 92, h: btnH },
        {
          label: "Crate orientation",
          options: TURNS.map((label, i) => ({
            value: String(i),
            label,
          })),
          value: String(held.quarterTurns),
          disabled: busy,
          change: (value) => actions.rotate(Number(value) as 0 | 1 | 2 | 3),
        },
      );
      y += btnH + 12;
    }

    const actionCols = held.canSnapToGrid ? 3 : 2;
    const narrow = r.w < 380;
    const btns = row({ x: r.x, y, w: r.w, h: btnH }, equalCols(actionCols), 6);
    drawButton(
      ui,
      "tractor-pull-in",
      narrow ? "Pull" : "Pull closer",
      btns[0]!,
      () => actions.pullCloser(),
      { icon: "move", disabled: busy, fontSize: narrow ? 13 : 14 },
    );
    if (held.canSnapToGrid) {
      drawButton(
        ui,
        "tractor-snap-grid",
        narrow ? "Place" : "Set down",
        btns[1]!,
        () => actions.snapToGrid(),
        {
          variant: "primary",
          icon: "grid",
          disabled: busy || !held.landingValid,
          fontSize: narrow ? 13 : 14,
        },
      );
      drawButton(
        ui,
        "tractor-release",
        "Let go",
        btns[2]!,
        () => actions.release(),
        {
          variant: "danger",
          icon: "close",
          disabled: busy,
          fontSize: narrow ? 13 : 14,
        },
      );
    } else {
      drawButton(
        ui,
        "tractor-release",
        "Let go",
        btns[1]!,
        () => actions.release(),
        {
          variant: "danger",
          icon: "close",
          disabled: busy,
          fontSize: narrow ? 13 : 14,
        },
      );
    }
    y += btnH + 14;
    drawSeparator(ui, { x: r.x, y, w: r.w, h: 2 });
    y += 12;
  }

  drawSectionHeading(ui, { x: r.x, y, w: r.w, h: 24 }, "NEARBY TARGETS", {
    icon: "target-lock",
  });
  y += 30;

  if (!state.targets.length) {
    drawEmptyState(
      ui,
      "tractor-empty",
      { x: r.x, y, w: r.w, h: 112 },
      {
        icon: "target-lock",
        title: "No targets in view",
        detail:
          state.mode === "eva"
            ? "Move near a ship wreck or body in space to pull it in."
            : "Move near a ship cargo crate, ground item, or body on this deck.",
      },
    );
    return y + 120 - r.y;
  }

  const rowH = touch ? 64 : 56;
  const busy = !state.connected || state.pending || Boolean(state.refusal);
  for (const target of state.targets) {
    const blocked =
      busy ||
      Boolean(target.refusal) ||
      Boolean(target.heldByOther) ||
      Boolean(state.held);
    const detail = target.refusal
      ? target.refusal
      : target.heldByOther
        ? "Held by another tractor beam"
        : target.massKg !== undefined
          ? `${target.distanceM.toFixed(1)} m · ${Math.round(target.massKg)} kg`
          : `${target.distanceM.toFixed(1)} m`;
    drawListRow(
      ui,
      `tractor-target-${target.kind}-${target.id}`,
      { x: r.x, y, w: r.w, h: rowH },
      {
        title: nameText(target.name),
        detail,
        badge: {
          label: KIND_LABEL[target.kind],
          tone: target.refusal || target.heldByOther ? "danger" : "neutral",
        },
        meta:
          state.held?.id === target.id
            ? "Held"
            : blocked
              ? "Unavailable"
              : "Hold",
        card: true,
        selected: state.held?.id === target.id,
        disabled: blocked,
        onPress: () => actions.engage(target.kind, target.id),
      },
    );
    y += rowH + 6;
  }

  return y - r.y + 8;
}

export function createTractorBeamWindow(
  read: () => TractorBeamState,
  actions: TractorBeamActions,
): CanvasServiceView {
  let parts:
    | {
        ui: CanvasUI;
        manager: ReturnType<typeof createWindowManager>;
        scroll: ReturnType<typeof createScrollArea>;
      }
    | undefined;

  const kit = (ui: CanvasUI) => {
    if (parts?.ui === ui) return parts;
    parts = {
      ui,
      manager: createWindowManager(ui),
      scroll: createScrollArea(ui, "tractor-beam-scroll"),
    };
    return parts;
  };

  return {
    allowWalking: true,
    close() {
      actions.close();
      return true;
    },
    scroll(delta) {
      return parts?.scroll.scrollBy(0, delta) ?? false;
    },
    draw(ui) {
      const { manager, scroll } = kit(ui);
      const state = read();
      const rect = {
        x: Math.max(8, ui.width - WINDOW.w - 16),
        y: ui.height < 480 ? 6 : 64,
        w: Math.min(WINDOW.w, ui.width - 16),
        h: Math.max(260, Math.min(WINDOW.h, ui.height - 16)),
      };
      if (!manager.isOpen(ID)) manager.open(ID, rect);
      manager.draw([
        {
          id: ID,
          title: nameText("Personal tractor beam"),
          icon: (target, box, color) =>
            drawIcon(target, box, "crane", { color }),
          rect,
          minimumWidth: 320,
          minimumHeight: 260,
          minimizable: false,
          onClose: actions.close,
          draw: ({ viewport }) => {
            scroll.draw(viewport, ({ x, y, w }) =>
              paintTractorBeamContent(
                ui,
                { x: x + 2, y, w: w - 6 },
                state,
                actions,
              ),
            );
          },
        },
      ]);
    },
  };
}
