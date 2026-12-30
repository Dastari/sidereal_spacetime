import { downloads } from "@sidereal/render/asset-downloads";
import { drawSlotPlan, slotPlanHeight, type SlotPlan } from "./slot-plan";
import { drawButton } from "./kit/display/button";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { drawText, textWidth } from "./kit/display/text";
import { drawStepper } from "./glass-controls";
import { CanvasUI, palette } from "./toolkit";
import {
  createWindowManager,
  type ManagedWindowRenderContext,
} from "./window-manager";
import { drawGlassMedia, type GlassMediaSource } from "./glass-media";
import { paintedIcon } from "./gear-paint";
import type { Rect } from "./layout";
import {
  drawStateRow,
  isStateRow,
  stateRowHeight,
  type ServiceStateRow,
} from "./service-rows";
import type { CanvasServiceView } from "./ship-systems";
export {
  createDeckPlacementToolbar,
  drawDeckDragNote,
  openDeck,
  type DeckPlacementToolbarState,
} from "./deck-placement";
export interface ServiceChoice {
  id: string;
  text: string;
  detail: string;
  badge: string;
  media?: GlassMediaSource;
  /** Draws its own picture, for example an item with its paint. */
  icon?: (ui: CanvasUI, r: Rect) => void;
  thumbnail?: string;
  thumbnailPaint?: {
    mask: string;
    key: string;
  };
  disabled?: boolean;
  run: () => void;
}

// Two sources per painted tile. Retain only a working set for this canvas,
// including failed requests so a missing mask does not retry on every frame.
const IMAGES = 48;
const images = new WeakMap<CanvasUI, Map<string, HTMLImageElement>>();
export function requestImage(ui: CanvasUI, url: string) {
  let cache = images.get(ui);
  if (!cache) {
    cache = new Map();
    images.set(ui, cache);
  }
  let image = cache.get(url);
  if (image) cache.delete(url);
  else {
    if (cache.size >= IMAGES) {
      const oldest = cache.keys().next().value!;
      const stale = cache.get(oldest)!;
      stale.onload = stale.onerror = null;
      cache.delete(oldest);
    }
    image = new Image();
    image.onload = image.onerror = () => ui.invalidate();
    image.src = downloads.address(url);
  }
  cache.set(url, image);
  return image;
}

function thumbnail(
  ui: CanvasUI,
  choice: ServiceChoice,
): GlassMediaSource | undefined {
  if (!choice.thumbnail || typeof Image === "undefined") return;
  const base = requestImage(ui, choice.thumbnail);
  const paint = choice.thumbnailPaint;
  const size = base.naturalWidth;
  const tinted =
    paint?.key && base.complete && size > 0 && size === base.naturalHeight
      ? paintedIcon(
          ui,
          base,
          requestImage(ui, paint.mask),
          0,
          0,
          size,
          paint.key,
        )
      : undefined;
  return { image: tinted ?? base, fit: "contain", fallback: "◇" };
}

/** The entire card shares one hit region, including the thumbnail and metadata. */
export function drawServiceChoice(
  ui: CanvasUI,
  r: Rect,
  choice: ServiceChoice,
) {
  const { text, detail, badge, run, disabled } = choice;
  ui.button(choice.id, "", r, run, {
    disabled,
    part: "row",
    description: [text, badge, detail].filter(Boolean).join(". "),
  });
  ui.onButton(() => {
    const media =
      r.w >= 258 ? (choice.media ?? thumbnail(ui, choice)) : undefined;
    const icon = r.w >= 258 && !media ? choice.icon : undefined;
    const thumb = Math.min(56, r.h - 6);
    const x = r.x + 10 + (media || icon ? thumb + 8 : 0),
      w = r.x + r.w - x - 10;
    if (media) {
      // A painted tile is a canvas rather than a decoded PNG. Use the same
      // high quality minification for both so fine rails and lettering survive.
      ui.ctx.save();
      ui.ctx.imageSmoothingEnabled = true;
      ui.ctx.imageSmoothingQuality = "high";
      drawGlassMedia(
        ui,
        { x: r.x + 8, y: r.y + (r.h - thumb) / 2, w: thumb, h: thumb },
        media,
        { disabled },
      );
      ui.ctx.restore();
    }
    icon?.(ui, { x: r.x + 8, y: r.y + (r.h - thumb) / 2, w: thumb, h: thumb });
    const compact = w < 258 && !!badge;
    // The words on the right ("In your backpack") get the room they need, up to half the row.
    const badgeWidth = !badge
      ? 0
      : compact
        ? w
        : Math.min(w / 2, Math.max(72, textWidth(ui, badge, 14) + 1));
    ui.text(
      text,
      x,
      r.y + (compact ? 4 : detail ? 10 : (r.h - 17) / 2),
      17,
      disabled ? palette.muted : palette.text,
      compact ? w : w - badgeWidth - 6,
    );
    ui.ctx.save();
    if (!compact) ui.ctx.textAlign = "right";
    ui.text(
      badge,
      compact ? x : x + w,
      r.y + (compact ? 24 : detail ? 12 : (r.h - 14) / 2),
      14,
      disabled ? palette.muted : palette.blue,
      badgeWidth,
    );
    ui.ctx.restore();
    ui.text(
      detail,
      x,
      r.y + (compact ? 43 : 35),
      compact ? 13 : 14,
      palette.muted,
      w,
    );
  });
}

export type ServiceRow =
  | ServiceStateRow
  | ({ kind: "slots" } & SlotPlan)
  | (ServiceChoice & { kind: "choice" })
  | {
      kind: "text";
      text: string;
      tone?: "normal" | "muted" | "error" | "warning";
    }
  | {
      kind: "button";
      id: string;
      text: string;
      run: () => void;
      disabled?: boolean;
      pending?: boolean;
      danger?: boolean;
      primary?: boolean;
      icon?: KitIcon;
      /** Shares a line with the `beside` buttons next to it when they fit. */
      beside?: boolean;
      /** Why it is disabled. */
      reason?: string;
    }
  | {
      kind: "input";
      id: string;
      label: string;
      value: string;
      change: (value: string) => void;
      /** Maximum text length. */
      max?: number;
      /** Optional whole-item range from 1 to the supplied inclusive upper bound. */
      maxQuantity?: number;
    };
type ServiceText = Extract<ServiceRow, { kind: "text" }>;
const textSize = (row: ServiceText) => (row.tone === "normal" ? 16 : 14);
const textInset = (row: ServiceText) =>
  row.tone === "warning" || row.tone === "error" ? 26 : 0;
type Line = {
  readonly row: ServiceRow;
  /** Buttons that share this line. */
  readonly buttons?: readonly Extract<ServiceRow, { kind: "button" }>[];
};
/** Put neighbouring `beside` buttons on one line where their labels fit. */
function layoutLines(
  ui: CanvasUI,
  rows: readonly ServiceRow[],
  width: number,
): readonly Line[] {
  const lines: Line[] = [];
  let group: Extract<ServiceRow, { kind: "button" }>[] = [];
  const flush = () => {
    if (!group.length) return;
    const each = (width - BESIDE_GAP * (group.length - 1)) / group.length;
    const fits = group.every(
      (b) => buttonLabelWidth(ui, b.text, !!b.icon || !!b.pending) <= each,
    );
    if (fits) lines.push({ row: group[0], buttons: group });
    else for (const button of group) lines.push({ row: button });
    group = [];
  };
  for (const row of rows) {
    if (row.kind === "button" && row.beside) {
      group.push(row);
      continue;
    }
    flush();
    lines.push({ row });
  }
  flush();
  return lines;
}
const BESIDE_GAP = 8;
const buttonLabelWidth = (ui: CanvasUI, label: string, icon: boolean) =>
  textWidth(ui, label, 16) + 28 + (icon ? 26 : 0);

function rowHeight(
  ui: CanvasUI,
  row: ServiceRow,
  width: number,
  controlHeight: number,
  first: boolean,
) {
  if (row.kind === "slots") return slotPlanHeight(width, row, !!ui.phone);
  if (isStateRow(row)) return stateRowHeight(ui, row, width, first);
  if (row.kind === "choice") return 72;
  if (row.kind === "button") return controlHeight + 10;
  if (row.kind === "input") return controlHeight + 34;
  const size = textSize(row);
  return (
    ui.wrap(row.text, width - textInset(row), size, "body").length *
      (size + 6) +
    12
  );
}
type ServiceState = {
  title: string;
  icon?: KitIcon;
  rows: readonly ServiceRow[];
  pending?: boolean;
};

function measureRows(
  ui: CanvasUI,
  rows: readonly ServiceRow[],
  width: number,
  controlHeight: number,
) {
  return layoutLines(ui, rows, width).reduce(
    (sum, { row }, i) => sum + rowHeight(ui, row, width, controlHeight, !i),
    0,
  );
}

function drawRows(
  { ui, viewport, content }: ManagedWindowRenderContext,
  state: ServiceState,
  controlHeight: number,
) {
  let y = content.y;
  for (const [i, { row, buttons }] of layoutLines(
    ui,
    state.rows,
    content.w,
  ).entries()) {
    const height = rowHeight(ui, row, content.w, controlHeight, !i);
    // Rows just outside stay in the tab order, which scrolls to them.
    if (y > viewport.y + viewport.h + 160 || y + height < viewport.y - 160) {
      y += height;
      continue;
    }
    if (row.kind === "slots")
      drawSlotPlan(ui, { x: content.x, y, w: content.w, h: height }, row);
    else if (isStateRow(row)) {
      drawStateRow(ui, row, { x: content.x, y, w: content.w, h: height }, !i);
    } else if (row.kind === "choice") {
      drawServiceChoice(
        ui,
        { x: content.x, y, w: content.w, h: height - 8 },
        row,
      );
    } else if (row.kind === "button") {
      const shown = buttons ?? [row];
      const w = (content.w - BESIDE_GAP * (shown.length - 1)) / shown.length;
      shown.forEach((button, i) =>
        drawButton(
          ui,
          button.id,
          button.text,
          { x: content.x + i * (w + BESIDE_GAP), y, w, h: controlHeight },
          button.run,
          {
            icon: button.icon,
            disabled: button.disabled,
            reason: button.reason,
            pending: button.pending,
            fontSize: 16,
            variant: button.danger
              ? "danger"
              : button.primary
                ? "primary"
                : undefined,
          },
        ),
      );
    } else if (row.kind === "input") {
      drawText(ui, row.label, content.x, y, {
        size: 14,
        color: palette.muted,
        width: content.w,
      });
      const field = {
        x: content.x,
        y: y + 20,
        w: content.w,
        h: controlHeight,
      };
      if (row.maxQuantity !== undefined)
        drawStepper(
          ui,
          row.id,
          field,
          Number(row.value),
          1,
          row.maxQuantity,
          (n) => row.change(String(n)),
          {
            label: row.label,
            disabled: state.pending,
            input: {
              value: row.value,
              change: row.change,
              maxLength: row.max ?? 40,
            },
          },
        );
      else
        ui.input(
          row.id,
          row.label,
          row.value,
          field,
          row.change,
          row.max ?? 40,
          { disabled: state.pending },
        );
    } else {
      const size = textSize(row),
        inset = textInset(row);
      const color =
        row.tone === "error"
          ? palette.red
          : row.tone === "warning"
            ? palette.gold
            : row.tone === "normal"
              ? palette.text
              : palette.muted;
      if (inset)
        drawIcon(
          ui,
          { x: content.x, y: y + 1, w: 18, h: 18 },
          row.tone === "error" ? "error" : "warning",
          { color },
        );
      ui.paragraph(
        row.text,
        {
          x: content.x + inset,
          y: y + 2,
          w: content.w - inset,
          h: height - 12,
        },
        size,
        color,
      );
    }
    y += height;
  }

  return y - content.y - 8;
}

export function createServiceWindow(
  read: () => ServiceState,
  close: () => void,
): CanvasServiceView & { close: () => boolean } {
  let manager: ReturnType<typeof createWindowManager> | undefined;
  let owner: CanvasUI | undefined;
  let fitted = 0;
  const requestClose = () => {
    if (!read().pending) close();
    return true;
  };
  return {
    close: requestClose,
    scroll(delta, x, y) {
      return manager?.scroll(delta, x, y) ?? false;
    },
    draw(ui: CanvasUI) {
      if (!manager || owner !== ui) {
        manager?.closeContextMenu();
        owner = ui;
        manager = createWindowManager(ui);
        fitted = 0;
      }
      const state = read();
      const touch = ui.pointerType === "touch" || ui.width < 540;
      const controlHeight = ui.phone ? 50 : touch ? 44 : 36;
      const w = 460;
      // A tall screen shows more of a long list, clear of the readings below.
      const h = Math.min(
        Math.max(650, ui.height * 0.8),
        Math.max(170, measureRows(ui, state.rows, w - 38, controlHeight) + 74),
      );
      const rect = { x: 12, y: 64, w, h };
      if (!manager.isOpen("service")) manager.open("service", rect);
      // Follow the content until the player picks a height.
      const place = manager.desktop.place("service");
      if (place && place.free.h === fitted) place.free = { ...place.free, h };
      fitted = h;
      manager.draw(
        [
          {
            id: "service",
            title: state.title,
            icon:
              state.icon &&
              ((ui, r, color) => drawIcon(ui, r, state.icon!, { color })),
            rect,
            minimumWidth: 300,
            minimizable: false,
            closeDisabled: state.pending,
            onClose: requestClose,
            draw: (ctx) => drawRows(ctx, state, controlHeight),
          },
        ],
        { touch },
      );
    },
  };
}
