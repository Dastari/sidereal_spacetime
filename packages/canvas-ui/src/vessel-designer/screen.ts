import { createOnScreenKeyboard } from "../kit/forms/on-screen-keyboard";
import { buttonWidth, drawButton, drawIconButton } from "../kit/display/button";
import { calloutHeight, drawCallout } from "../kit/display/card";
import { drawPlate } from "../kit/display/hud";
import { drawIcon } from "../kit/display/icon";
import { hintWords } from "../kit/display/input-hint";
import {
  drawSectionHeading,
  drawSeparator,
  drawText,
  nameText,
  textWidth,
} from "../kit/display/text";
import {
  createPropertyGrid,
  type PropertyGroup,
} from "../kit/data/property-grid";
import { createScrollArea } from "../kit/data/scroll-area";
import { drawSegmented } from "../kit/choices/toggles";
import { drawDeveloperPanel } from "../developer/panel";
import type { Rect } from "../layout";
import { CanvasUI, palette } from "../toolkit";
import { designerLayout, type DesignerSide } from "./layout";
import {
  cameraRowHeight,
  drawDesignerCamera,
  type DesignerCameraProps,
} from "./camera-row";
import { drawDesignerPiece, type DesignerPieceProps } from "./piece";
import { drawDesignerWorld, type DesignerWorldProps } from "./overlay";
import {
  designerChecklistHeight,
  drawDesignerChecklist,
  type DesignerChecklistProps,
} from "./checklist";
import { createDesignerLook, type DesignerLookProps } from "./look";
import { createDesignerModules, type DesignerModulesProps } from "./modules";
import { createDesignerShelf, type DesignerShelfProps } from "./shelf";

export interface DesignerStep {
  readonly label: string;
  readonly run: () => void;
}
export interface DesignerPriceLine {
  readonly label: string;
  readonly price: string;
  /** A smaller line under it, such as where the thing is sold. */
  readonly detail?: string;
  /** Optional tone (e.g. "danger" for missing materials in queue mode). */
  readonly tone?: "danger";
}
export interface ShipDesignerProps {
  /** What this window is: "Ship builder". */
  readonly title: string;
  readonly shipName: string;
  readonly place: string;
  readonly undo?: DesignerStep;
  readonly redo?: DesignerStep;
  readonly leave: () => void;
  /** Another ship, or a new one. Left out while there is no choice. */
  readonly ships?: () => void;
  readonly shelf: DesignerShelfProps;
  /** Whole parts of a ship that is put together from them, on a page beside the parts (#434). */
  readonly modules?: DesignerModulesProps;
  /** Colours, cockpit and lettering, on a page beside the parts (#1493). */
  readonly look?: DesignerLookProps;
  /** The page that is open now, whenever another one is chosen. */
  readonly turned?: (side: DesignerSide) => void;
  /** The piece in the ship that is chosen, or the one in the hand. */
  readonly piece?: DesignerPieceProps;
  readonly numbers: readonly PropertyGroup[];
  /** What is wrong with the design as it stands. */
  readonly problems: readonly string[];
  /** Informational or warning notice in the ship panel (e.g. a newer design version, #1065, or queue status, #986). */
  readonly notice?: {
    readonly tone: "primary" | "warning" | "danger";
    readonly title: string;
    readonly detail: string;
    readonly action?: {
      readonly label: string;
      readonly disabled?: boolean;
      readonly run: () => void;
    };
  };
  /** What the ship still needs before it can fly (#1491). */
  readonly checklist?: DesignerChecklistProps;
  /** What has to be paid or built. Left out for somebody who builds without money. */
  readonly tryDraft?: () => void;
  readonly order?: {
    /** Section heading; defaults to "Changes". */
    readonly heading?: string;
    readonly prices: readonly DesignerPriceLine[];
    /** Summary row label; defaults to "To pay". */
    readonly totalLabel?: string;
    readonly total: string;
    /** On the button: "Check and pay", "Check and start", or "Cancel build". */
    readonly label: string;
    /** Danger button styling (e.g. Cancel build, #986). */
    readonly danger?: boolean;
    /** Left out while nothing has changed. */
    readonly review?: () => void;
  };
  readonly world?: DesignerWorldProps;
  readonly camera?: DesignerCameraProps;
}

/** The builder paints on a canvas of its own, over the ship that is drawn underneath. */
export function createShipDesignerCanvas(canvas: HTMLCanvasElement) {
  const ui = new CanvasUI(canvas, undefined, {
    label: "Ship builder",
    scopedInput: true,
  });
  createOnScreenKeyboard(ui).attach();
  return ui;
}

const LINE = 25,
  DETAIL = 16;
const hint = (ui: CanvasUI, { detail }: DesignerPriceLine, w: number) =>
  detail ? ui.wrap(detail, w, 13) : [];
const priceLineHeight = (ui: CanvasUI, line: DesignerPriceLine, w: number) =>
  LINE + hint(ui, line, w).length * DETAIL;
/** One line of the bill, and how much height it took. */
export function drawDesignerPriceLine(
  ui: CanvasUI,
  { x, y, w }: Pick<Rect, "x" | "y" | "w">,
  line: DesignerPriceLine,
) {
  const { label, price, tone } = line,
    color = tone === "danger" ? palette.red : undefined,
    taken = price ? textWidth(ui, price, 15) + 12 : 0;
  drawText(ui, label, x, y, { size: 15, width: w - taken, color });
  drawText(ui, price, x + w, y, { size: 15, align: "right", color });
  hint(ui, line, w).forEach((text, i) =>
    drawText(ui, text, x, y + 19 + i * DETAIL, {
      ...{ size: 13, width: w, color: palette.muted },
    }),
  );
  return priceLineHeight(ui, line, w);
}

/** Shelf, ship and price around the ship, which stays in the open middle. */
export function createShipDesigner(ui: CanvasUI) {
  const shelf = createDesignerShelf(ui),
    look = createDesignerLook(ui),
    modules = createDesignerModules(ui);
  const grid = createPropertyGrid(ui, "designer-numbers", {
    label: "Numbers of the ship",
  });
  let side: DesignerSide = "parts";

  const details = createScrollArea(ui, "designer-details", {
    label: "Ship requirements and materials",
  });
  const PAY = 48,
    TOTAL = 62;
  type Order = NonNullable<ShipDesignerProps["order"]>;
  const ship = (panel: Rect, p: ShipDesignerProps) => {
    // Keep tabs and the order action outside the scrollable bill.
    const body = { ...panel, h: panel.h - (p.order ? PAY + TOTAL : 0) };
    details.draw(body, ({ x, y, w }) => {
      const r = { x, y, w, h: body.h };
      const problem = p.problems.length
        ? ({
            tone: "danger",
            title:
              p.problems.length === 1
                ? "This has to be solved first"
                : `${p.problems.length} things have to be solved first`,
            detail: p.problems.slice(0, 2).join(" "),
          } as const)
        : undefined;
      // The full-width action below the callout also supports disabled state.
      const notice = p.notice && { ...p.notice, action: undefined };
      const warn = problem ? calloutHeight(ui, r.w, problem) + 14 : 0,
        noticeBox = notice
          ? calloutHeight(ui, r.w, notice) + (p.notice?.action ? 40 : 0) + 14
          : 0,
        needs = p.checklist
          ? designerChecklistHeight(ui, r.w, p.checklist) + 14
          : 0,
        bill = p.order
          ? 36 +
            Math.max(
              LINE,
              p.order.prices.reduce(
                (h, line) => h + priceLineHeight(ui, line, r.w),
                0,
              ),
            )
          : 0,
        // The property grid scrolls independently. Leave room for its heading and a few values.
        numbers = Math.max(
          p.numbers.length ? 116 : 0,
          r.h - warn - noticeBox - needs - bill - 10,
        ),
        priceY = r.y + numbers + 10 + needs + noticeBox + warn;
      if (p.numbers.length)
        grid.draw({ ...r, h: numbers }, { groups: p.numbers });
      if (p.checklist)
        drawDesignerChecklist(
          ui,
          { x: r.x, y: priceY - warn - noticeBox - needs, w: r.w },
          p.checklist,
        );
      if (notice && p.notice) {
        const boxH = calloutHeight(ui, r.w, notice),
          ny = priceY - warn - noticeBox;
        drawCallout(
          ui,
          "designer-notice",
          { x: r.x, y: ny, w: r.w, h: boxH },
          notice,
        );
        if (p.notice.action)
          drawButton(
            ui,
            "designer-notice-action",
            p.notice.action.label,
            { x: r.x, y: ny + boxH + 6, w: r.w, h: 32 },
            p.notice.action.run,
            { variant: "primary", disabled: p.notice.action.disabled },
          );
      }
      if (problem)
        drawCallout(
          ui,
          "designer-problem",
          { x: r.x, y: priceY - warn, w: r.w, h: warn },
          problem,
        );
      if (p.order) drawBill(r, priceY, p.order);
      return priceY - r.y + bill;
    });
    if (p.order) pay(panel, p.order, !!p.problems.length);
  };
  const drawBill = (
    r: Rect,
    priceY: number,
    { heading, prices: lines }: Order,
  ) => {
    drawSectionHeading(
      ui,
      { x: r.x, y: priceY, w: r.w, h: 24 },
      heading ?? "Changes",
    );
    let y = priceY + 34;
    if (!lines.length)
      drawText(ui, "Nothing changed yet", r.x, y, {
        size: 15,
        color: palette.muted,
      });
    for (const line of lines)
      y += drawDesignerPriceLine(ui, { x: r.x, y, w: r.w }, line);
  };
  const pay = (
    r: Rect,
    { totalLabel, total, label: button, danger, review }: Order,
    blocked: boolean,
  ) => {
    const foot = r.y + r.h - PAY,
      y = foot - TOTAL + 10;
    drawSeparator(ui, { x: r.x, y: y - 8, w: r.w, h: 1 });
    drawText(ui, totalLabel ?? "To pay", r.x, y + 4, {
      size: 18,
      face: "title",
    });
    drawText(ui, total, r.x + r.w, y + 2, {
      size: 21,
      face: "title",
      align: "right",
      color: palette.gold,
    });
    drawButton(
      ui,
      "designer-review",
      button,
      { x: r.x, y: foot, w: r.w, h: PAY },
      () => review?.(),
      {
        variant: danger ? "danger" : "primary",
        icon: danger ? "close" : "receipt",
        disabled: !review || (blocked && !danger),
      },
    );
  };

  const bar = (r: Rect, p: ShipDesignerProps) => {
    drawPlate(ui, r, { opacity: 0.96 });
    const h = 38,
      y = r.y + (r.h - h) / 2,
      wide = r.w >= 900;
    drawIcon(ui, { x: 18, y: y + 7, w: 24, h: 24 }, "wrench", {
      color: palette.gold,
    });
    let right = r.x + r.w - 14;
    const leaveW = wide
      ? buttonWidth(ui, "Leave", { icon: "sign-out", hint: "Esc", size: "md" })
      : h;
    right -= leaveW;
    const leave = { x: right, y, w: leaveW, h };
    if (wide)
      drawButton(ui, "designer-leave", "Leave", leave, p.leave, {
        icon: "sign-out",
        hint: "Esc",
      });
    else
      drawIconButton(ui, "designer-leave", "sign-out", "Leave", leave, p.leave);
    right -= 12;
    for (const [id, name, step, hint] of [
      ["redo", "Do again", p.redo, "Ctrl+Shift+Z"],
      ["undo", "Undo", p.undo, "Ctrl+Z"],
    ] as const) {
      const text = step
          ? `${name}: ${step.label}`
          : `Nothing to ${name.toLowerCase()}`,
        w =
          id === "undo" && step && r.w >= 1180
            ? Math.min(
                360,
                buttonWidth(ui, text, { icon: id, hint, size: "md" }),
              )
            : h;
      right -= w + 6;
      const at = { x: right, y, w, h };
      if (w > h)
        drawButton(ui, "designer-" + id, text, at, () => step?.run(), {
          icon: id,
          hint,
        });
      else
        drawIconButton(
          ui,
          "designer-" + id,
          id,
          step ? `${text} (${hintWords(ui, hint)})` : text,
          at,
          () => step?.run(),
          { disabled: !step },
        );
    }
    if (p.ships) {
      const w = wide
        ? buttonWidth(ui, "Ships", { icon: "ship", size: "md" })
        : h;
      right -= w + 6;
      const at = { x: right, y, w, h };
      if (wide)
        drawButton(ui, "designer-other-ship", "Ships", at, p.ships, {
          icon: "ship",
        });
      else
        drawIconButton(ui, "designer-other-ship", "ship", "Ships", at, p.ships);
    }
    if (p.tryDraft) {
      const w = wide ? 136 : 104;
      right -= w + 6;
      drawButton(
        ui,
        "designer-try",
        "Try it out",
        { x: right, y, w, h },
        p.tryDraft,
        { icon: wide ? "ship" : undefined },
      );
      if (right < 152) return;
    }
    drawText(ui, p.title, 54, y - 1, {
      size: 18,
      face: "title",
      width: right - 66,
    });
    drawText(ui, p.place, 54, y + 23, {
      size: 13,
      color: palette.muted,
      width: right - 66,
    });
  };

  return {
    draw(p: ShipDesignerProps) {
      const at = designerLayout(ui.width, ui.height);
      const top = p.camera ? cameraRowHeight(ui) : 0;
      if (p.world)
        drawDesignerWorld(
          ui,
          { x: 0, y: 0, w: ui.width, h: ui.height },
          p.world,
          { ...at.world, y: at.world.y + top, h: at.world.h - top },
        );
      if (p.camera) drawDesignerCamera(ui, at.world, p.camera);
      if (p.piece) drawDesignerPiece(ui, at.world, p.piece);
      const shipPanel = {
        title: nameText(p.shipName),
        detail: p.order && !p.order.prices.length ? "as it is now" : "",
        icon: "ship" as const,
      };
      if ((side === "look" || side === "modules") && !p[side]) side = "parts";
      const heads = {
        parts: { title: "Parts", icon: "grid" as const },
        modules: { title: "Modules", icon: "ship" as const },
        look: { title: "Look", icon: "eye" as const },
        ship: { title: shipPanel.title, icon: shipPanel.icon },
      };
      const pages = (r: Rect, value: DesignerSide, all: DesignerSide[]) => {
        if (all.length < 2) return r;
        const names = {
          ...{ parts: "Parts", modules: "Modules", look: "Look" },
          ship: p.order ? "Ship and price" : "Ship",
        };
        drawSegmented(
          ui,
          "designer-sides",
          { x: r.x, y: r.y, w: r.w, h: 38 },
          {
            ...{ label: "Show", value },
            change: (next: DesignerSide) => {
              side = next;
              p.turned?.(next);
              ui.invalidate();
            },
            options: all.map((id) => ({ value: id, label: names[id] })),
          },
        );
        return { ...r, y: r.y + 50, h: r.h - 50 };
      };
      const left: DesignerSide[] = [
        "parts",
        ...(p.modules ? ["modules" as const] : []),
        ...(p.look ? ["look" as const] : []),
      ];
      const page = (of: DesignerSide, r: Rect) => {
        if (of === "look") look.draw(r, p.look!);
        else if (of === "modules") modules.draw(r, p.modules!);
        else shelf.draw(r, p.shelf);
      };
      if (at.only) {
        const inner = pages(
          drawDeveloperPanel(ui, "designer-side", at.only, heads[side]),
          side,
          [...left, "ship"],
        );
        if (side === "ship") ship(inner, p);
        else page(side, inner);
      } else {
        const open = side === "ship" ? "parts" : side,
          inner = pages(
            drawDeveloperPanel(ui, "designer-shelf", at.parts!, heads[open]),
            ...([open, left] as const),
          );
        page(open, inner);
        ship(drawDeveloperPanel(ui, "designer-ship", at.ship!, shipPanel), p);
      }
      bar(at.bar, p);
      return at;
    },
  };
}
