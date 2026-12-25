/**
 * The Vessels room of developer mode (#876): lets an admin browse published ship designs and open
 * drafts, launch the shared 3D ship bench on a draft, inspect live validation checks and property
 * deltas, compare changes against the published revision, and publish a new immutable revision.
 * Uses only existing canvas kit primitives.
 */
import { createChangeList, type ChangeItem } from "../kit/data/diff-view";
import {
  createPropertyGrid,
  type PropertyGroup,
} from "../kit/data/property-grid";
import { createScrollArea } from "../kit/data/scroll-area";
import { drawSegmented } from "../kit/choices/toggles";
import { drawStatusMessage, type CollectionStatus } from "../kit/data/paint";
import { drawBadge } from "../kit/display/badge";
import { drawButton } from "../kit/display/button";
import { drawPlate } from "../kit/display/hud";
import { drawIcon } from "../kit/display/icon";
import {
  alpha,
  clampLines,
  drawSectionHeading,
  drawText,
  textWidth,
} from "../kit/display/text";
import { drawToolbar, type ToolbarItem } from "../kit/overlays/toolbar";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import {
  createDeveloperOutliner,
  type DeveloperOutlinerProps,
} from "./outliner";
import { drawDeveloperPanel } from "./panel";
import {
  createDeveloperStationPlanView,
  type StationPlanViewProps,
} from "./station-plan-view";

export interface VesselCheckLine {
  readonly id: string;
  readonly severity: "error" | "warning";
  readonly text: string;
  readonly piece?: string;
}
export interface VesselStatCard {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly delta?: string;
  readonly tone?: "neutral" | "success" | "warning" | "danger";
}
export interface VesselInspectorProps {
  readonly title: string;
  readonly detail: string;
  readonly badge?: {
    readonly label: string;
    readonly tone: "neutral" | "accent" | "success" | "warning" | "danger";
  };
  readonly groups: readonly PropertyGroup[];
  readonly changes: readonly ChangeItem[];
  readonly changesStatus?: CollectionStatus;
  readonly primary?: {
    readonly label: string;
    readonly disabled?: boolean;
    readonly pending?: boolean;
    readonly run: () => void;
  };
  readonly secondary?: {
    readonly label: string;
    readonly danger?: boolean;
    readonly disabled?: boolean;
    readonly run: () => void;
  };
  readonly blocker?: string;
}
export interface VesselStageProps {
  readonly title: string;
  readonly detail: string;
  readonly badge?: {
    readonly label: string;
    readonly tone: "neutral" | "accent" | "success" | "warning" | "danger";
  };
  readonly tools: readonly ToolbarItem[];
  readonly stats: readonly VesselStatCard[];
  readonly checks: readonly VesselCheckLine[];
  /** Clear reminder of design-vs-live-ship separation. */
  readonly note: string;
  /** Interactive station floor plan drawn in the center stage (reuses `deckScene` + `createMapView`). */
  readonly stationMap?: StationPlanViewProps;
  /** Primary call to action inside the stage (e.g. "Open on 3D bench" or "Open as draft"). */
  readonly launch?: {
    readonly label: string;
    readonly detail: string;
    readonly disabled?: boolean;
    readonly run: () => void;
  };
  readonly empty?: CollectionStatus;
}
export interface DeveloperVesselsProps {
  readonly outliner: DeveloperOutlinerProps;
  readonly stage: VesselStageProps;
  readonly inspector?: VesselInspectorProps;
}

const GAP = 12;

export interface VesselsLayout {
  readonly list: Rect;
  readonly stage: Rect;
  readonly checks: Rect;
  readonly inspector: Rect;
  /** Without room for all, the other three share one place, and this chooses. */
  readonly tabs?: Rect;
}
export function vesselsLayout(r: Rect, hasMap = false): VesselsLayout {
  const narrow = r.w < 980;
  if (narrow) {
    if (hasMap) {
      const upright = r.w < 620,
        stage = upright
          ? { x: r.x, y: r.y, w: r.w, h: Math.round(r.h * 0.56) }
          : { x: r.x, y: r.y, w: Math.round(r.w * 0.62), h: r.h },
        x = upright ? r.x : stage.x + stage.w + GAP,
        y = upright ? stage.y + stage.h + GAP : r.y,
        w = r.x + r.w - x,
        side = { x, y: y + 40, w, h: r.y + r.h - y - 40 };
      return {
        ...{ stage, tabs: { x, y, w, h: 32 } },
        ...{ list: side, checks: side, inspector: side },
      };
    }
    const listW = Math.min(280, Math.max(210, Math.round(r.w * 0.32)));
    const rightX = r.x + listW + GAP;
    const rightW = Math.max(220, r.w - listW - GAP);
    const stageH = Math.round(r.h * 0.52);
    const checksH = Math.max(120, Math.round(stageH * 0.42));
    return {
      list: { x: r.x, y: r.y, w: listW, h: r.h },
      stage: {
        x: rightX,
        y: r.y,
        w: rightW,
        h: Math.max(140, stageH - checksH - GAP),
      },
      checks: {
        x: rightX,
        y: r.y + stageH - checksH,
        w: rightW,
        h: checksH,
      },
      inspector: {
        x: rightX,
        y: r.y + stageH + GAP,
        w: rightW,
        h: Math.max(140, r.h - stageH - GAP),
      },
    };
  }
  const listW = Math.min(300, Math.max(240, Math.round(r.w * 0.22)));
  const inspectorW = Math.min(380, Math.max(310, Math.round(r.w * 0.28)));
  const centerX = r.x + listW + GAP;
  const centerW = Math.max(260, r.w - listW - inspectorW - GAP * 2);
  const checksH = hasMap
    ? Math.min(172, Math.max(124, Math.round(r.h * 0.19)))
    : Math.min(280, Math.max(185, Math.round(r.h * 0.38)));
  return {
    list: { x: r.x, y: r.y, w: listW, h: r.h },
    stage: {
      x: centerX,
      y: r.y,
      w: centerW,
      h: Math.max(180, r.h - checksH - GAP),
    },
    checks: {
      x: centerX,
      y: r.y + r.h - checksH,
      w: centerW,
      h: checksH,
    },
    inspector: {
      x: centerX + centerW + GAP,
      y: r.y,
      w: inspectorW,
      h: r.h,
    },
  };
}

const toneColor = (tone: VesselStatCard["tone"]) =>
  tone === "success"
    ? palette.green
    : tone === "warning"
      ? palette.gold
      : tone === "danger"
        ? palette.red
        : palette.text;

export function createDeveloperVessels(ui: CanvasUI, id: string) {
  const outliner = createDeveloperOutliner(ui, id + "-list", {
      expanded: [
        "group-drafts",
        "group-published",
        "group-stations",
        "group-authored",
      ],
    }),
    grid = createPropertyGrid(ui, id + "-fields", { label: "Ship properties" }),
    changes = createChangeList(ui, id + "-changes", {
      label: "Compared with published",
    }),
    checksScroll = createScrollArea(ui, id + "-checks-scroll", {
      label: "Design checks",
    }),
    stationPlan = createDeveloperStationPlanView(ui, id + "-station-plan");
  /** What a small screen shows beside the plan. */
  let side = "list",
    before = "";

  return {
    outliner,
    /** Shows a room of the plan as large as it fits. */
    showRoom: stationPlan.show,
    stationDeck: () => ({
      wing: stationPlan.wing,
      deck: stationPlan.deck ?? 1,
    }),
    draw(r: Rect, p: DeveloperVesselsProps) {
      const at = vesselsLayout(r, !!p.stage.stationMap);
      ui.panels.push(at.list, at.stage, at.checks, at.inspector);
      if (at.tabs) {
        const pick = p.stage.stationMap?.selected,
          now = [
            p.outliner.selected,
            pick?.kind,
            pick?.id,
            pick?.kind === "piece" && pick.piece,
          ].join();
        // Whatever somebody picks, its details are what they want to see.
        if (now !== before) side = p.outliner.selected ? "details" : "list";
        before = now;
        const wrong = p.stage.checks.length;
        ui.panels.push(at.tabs);
        drawSegmented(ui, id + "-side", at.tabs, {
          label: "Beside the plan",
          value: side,
          options: [
            { value: "details", label: "Details" },
            { value: "checks", label: wrong ? `Checks ${wrong}` : "Checks" },
            { value: "list", label: "List" },
          ],
          change: (value) => {
            side = value;
            ui.invalidate();
          },
        });
      }
      const shows = (part: string) => !at.tabs || part === side;
      if (shows("list")) outliner.draw(at.list, p.outliner);

      // ----------------------------------------------------------- center top
      const stageBody = drawDeveloperPanel(ui, id + "-stage", at.stage, {
        title: p.stage.title,
        detail: p.stage.detail,
        icon: "ship",
      });
      const compactStage = !!p.stage.stationMap && stageBody.h < 300;
      if (p.stage.empty) {
        drawStatusMessage(ui, id + "-stage-empty", stageBody, p.stage.empty);
      } else {
        let y = stageBody.y;
        if (p.stage.badge && !compactStage) {
          drawBadge(ui, stageBody.x, y, p.stage.badge.label, {
            tone: p.stage.badge.tone,
          });
          y += 26;
        }
        if (p.stage.tools.length) {
          drawToolbar(
            ui,
            id + "-tools",
            { x: stageBody.x, y, w: stageBody.w, h: 34 },
            p.stage.tools,
            { frame: false },
          );
          y += 40;
        }

        if (p.stage.stationMap) {
          const noteReserve = p.stage.note && !compactStage ? 36 : 0;
          const mapH = Math.max(
            120,
            stageBody.y + stageBody.h - noteReserve - y,
          );
          stationPlan.draw(
            { x: stageBody.x, y, w: stageBody.w, h: mapH },
            p.stage.stationMap,
          );
        } else {
          // Launch card (3D bench or open draft)
          if (p.stage.launch) {
            const cardH = 66;
            const card: Rect = { x: stageBody.x, y, w: stageBody.w, h: cardH };
            drawPlate(ui, card, { opacity: 0.92 });
            const btnW = Math.min(
              200,
              Math.max(132, Math.round(card.w * 0.34)),
            );
            const btnRect: Rect = {
              x: card.x + card.w - btnW - 12,
              y: card.y + 15,
              w: btnW,
              h: 36,
            };
            drawButton(
              ui,
              id + "-launch",
              p.stage.launch.label,
              btnRect,
              p.stage.launch.run,
              {
                variant: "primary",
                icon: "ship",
                disabled: p.stage.launch.disabled,
              },
            );
            const infoW = Math.max(80, btnRect.x - card.x - 28);
            const lines = clampLines(ui, p.stage.launch.detail, infoW, 2, 13);
            let ly = card.y + (lines.lines.length > 1 ? 14 : 24);
            for (const line of lines.lines) {
              drawText(ui, line, card.x + 14, ly, {
                size: 13,
                color: palette.text,
                width: infoW,
              });
              ly += 18;
            }
            y += cardH + 12;
          }

          // Stat cards grid (2 or 3 columns depending on available width)
          if (p.stage.stats.length) {
            const cols = stageBody.w >= 480 ? 3 : 2;
            const cardGap = 8;
            const cardW = Math.floor(
              (stageBody.w - cardGap * (cols - 1)) / cols,
            );
            const cardH = 56;
            for (let i = 0; i < p.stage.stats.length; i++) {
              const stat = p.stage.stats[i]!;
              const col = i % cols;
              const row = Math.floor(i / cols);
              const sx = stageBody.x + col * (cardW + cardGap);
              const sy = y + row * (cardH + cardGap);
              if (sy + cardH > stageBody.y + stageBody.h - 38) break;
              drawPlate(
                ui,
                { x: sx, y: sy, w: cardW, h: cardH },
                { opacity: 0.72 },
              );
              drawText(ui, stat.label.toUpperCase(), sx + 10, sy + 8, {
                size: 11,
                color: palette.muted,
                width: cardW - 20,
              });
              drawText(ui, stat.value, sx + 10, sy + 26, {
                size: 15,
                color: toneColor(stat.tone),
                width: cardW - 20,
              });
              if (stat.delta) {
                const dw = textWidth(ui, stat.delta, 12);
                drawText(ui, stat.delta, sx + cardW - 10 - dw, sy + 28, {
                  size: 12,
                  color: toneColor(stat.tone),
                });
              }
            }
          }
        }

        // Separation reminder pinned cleanly at bottom of stage body
        if (p.stage.note && !compactStage) {
          const noteH = 30;
          const noteRect: Rect = {
            x: stageBody.x,
            y: stageBody.y + stageBody.h - noteH,
            w: stageBody.w,
            h: noteH,
          };
          const c = ui.ctx;
          c.fillStyle = alpha(palette.well, 0.72);
          c.fillRect(noteRect.x, noteRect.y, noteRect.w, noteRect.h);
          drawIcon(
            ui,
            { x: noteRect.x + 8, y: noteRect.y + 7, w: 15, h: 15 },
            "shield",
            { color: palette.blue },
          );
          const line =
            clampLines(ui, p.stage.note, noteRect.w - 34, 1, 12).lines[0] ?? "";
          drawText(ui, line, noteRect.x + 28, noteRect.y + 8, {
            size: 12,
            color: palette.muted,
            width: noteRect.w - 34,
          });
        }
      }

      if (shows("checks")) drawChecks(at.checks, p);
      if (shows("details")) drawInspector(at.inspector, p.inspector);
    },
  };
  function drawChecks(r: Rect, p: DeveloperVesselsProps) {
    const errors = p.stage.checks.filter((c) => c.severity === "error");
    const warnings = p.stage.checks.filter((c) => c.severity === "warning");
    const checkDetail = p.stage.empty
      ? "Select a design to run checks"
      : errors.length
        ? `${errors.length} must fix${warnings.length ? ` · ${warnings.length} to look at` : ""}`
        : warnings.length
          ? `0 errors · ${warnings.length} to look at`
          : "All checks pass";
    const checksBody = drawDeveloperPanel(ui, id + "-checks", r, {
      title: "CHECKS",
      detail: checkDetail,
      icon: errors.length ? "warning" : "check",
    });
    if (p.stage.empty) {
      drawStatusMessage(ui, id + "-checks-empty", checksBody, {
        kind: "empty",
        title: "No design selected",
      });
    } else if (!p.stage.checks.length) {
      drawStatusMessage(ui, id + "-checks-clear", checksBody, {
        kind: "empty",
        title: "All checks pass",
        detail:
          checksBody.h >= 54
            ? "Ready to publish a new design revision."
            : undefined,
      });
    } else {
      const ordered = [...errors, ...warnings];
      const rowH = 38;
      checksScroll.draw(
        checksBody,
        (view) => {
          let cy = view.y;
          for (const item of ordered) {
            const color =
              item.severity === "error" ? palette.red : palette.gold;
            const c = ui.ctx;
            c.fillStyle = alpha(color, 0.08);
            c.fillRect(view.x, cy, view.w, rowH - 4);
            drawIcon(
              ui,
              { x: view.x + 8, y: cy + 9, w: 16, h: 16 },
              "warning",
              { color },
            );
            const tag = item.severity === "error" ? "Must fix" : "Look at";
            const tagW = textWidth(ui, tag, 11) + 18;
            drawBadge(ui, view.x + 30, cy + 8, tag, {
              tone: item.severity === "error" ? "danger" : "warning",
            });
            const textX = view.x + 38 + tagW;
            const textW = Math.max(60, view.w - (textX - view.x) - 10);
            const msg = clampLines(ui, item.text, textW, 1, 13).lines[0] ?? "";
            drawText(ui, msg, textX, cy + 10, {
              size: 13,
              color: palette.text,
              width: textW,
            });
            cy += rowH;
          }
        },
        { h: ordered.length * rowH },
      );
    }
  }
  function drawInspector(r: Rect, insp: VesselInspectorProps | undefined) {
    const inspBody = drawDeveloperPanel(ui, id + "-inspector", r, {
      title: insp ? insp.title : "INSPECTOR",
      detail: insp ? insp.detail : "Select a draft or published design",
      icon: "wrench",
    });
    if (!insp) {
      drawStatusMessage(ui, id + "-insp-empty", inspBody, {
        kind: "empty",
        title: "Nothing selected",
        detail: "Choose a draft or published ship design on the left.",
      });
      return;
    }

    const footerH =
      insp.primary || insp.secondary ? (insp.blocker ? 60 : 40) : 0;
    const contentH = Math.max(60, inspBody.h - footerH);
    const showDiff = contentH >= 175;
    const propsH = showDiff
      ? Math.min(268, Math.max(100, Math.round(contentH * 0.5)))
      : contentH;
    const diffTitleH = 24;
    const diffY = inspBody.y + propsH + 6;
    const diffH = Math.max(40, contentH - propsH - diffTitleH - 8);

    grid.draw(
      { x: inspBody.x, y: inspBody.y, w: inspBody.w, h: propsH },
      { groups: insp.groups },
    );

    if (showDiff) {
      drawSectionHeading(
        ui,
        { x: inspBody.x, y: diffY, w: inspBody.w, h: diffTitleH },
        "Compared with published",
      );
      changes.draw(
        { x: inspBody.x, y: diffY + diffTitleH, w: inspBody.w, h: diffH },
        {
          changes: insp.changes,
          status: insp.changesStatus,
        },
      );
    }

    if (footerH > 0) {
      let fy = inspBody.y + inspBody.h - footerH + 6;
      if (insp.blocker) {
        const line =
          clampLines(ui, insp.blocker, inspBody.w, 1, 12).lines[0] ?? "";
        drawText(ui, line, inspBody.x, fy, {
          size: 12,
          color: palette.gold,
          width: inspBody.w,
        });
        fy += 20;
      }
      const btnH = 34;
      if (insp.secondary && insp.primary) {
        const secW = Math.min(148, Math.round(inspBody.w * 0.44));
        const priW = inspBody.w - secW - 8;
        drawButton(
          ui,
          id + "-secondary",
          insp.secondary.label,
          { x: inspBody.x, y: fy, w: secW, h: btnH },
          insp.secondary.run,
          {
            variant: insp.secondary.danger ? "danger" : "secondary",
            disabled: insp.secondary.disabled,
          },
        );
        drawButton(
          ui,
          id + "-primary",
          insp.primary.label,
          { x: inspBody.x + secW + 8, y: fy, w: priW, h: btnH },
          insp.primary.run,
          {
            variant: "primary",
            disabled: insp.primary.disabled,
            pending: insp.primary.pending,
          },
        );
      } else if (insp.primary) {
        drawButton(
          ui,
          id + "-primary",
          insp.primary.label,
          { x: inspBody.x, y: fy, w: inspBody.w, h: btnH },
          insp.primary.run,
          {
            variant: "primary",
            disabled: insp.primary.disabled,
            pending: insp.primary.pending,
          },
        );
      } else if (insp.secondary) {
        drawButton(
          ui,
          id + "-secondary",
          insp.secondary.label,
          { x: inspBody.x, y: fy, w: inspBody.w, h: btnH },
          insp.secondary.run,
          {
            variant: insp.secondary.danger ? "danger" : "secondary",
            disabled: insp.secondary.disabled,
          },
        );
      }
    }
  }
}
