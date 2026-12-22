import { drawButton } from "./kit/display/button";
import { drawText } from "./kit/display/text";
import { drawStepper } from "./glass-controls";
import { CanvasUI, palette } from "./toolkit";
import {
  createWindowManager,
  type ManagedWindowRenderContext,
} from "./window-manager";
import { drawGlassMedia, type GlassMediaSource } from "./glass-media";
import { paintedCellLimit, paintedIcon } from "./gear-paint";
import type { Rect } from "./layout";
import type { CanvasServiceView } from "./ship-systems";
export {
  createDeckPlacementToolbar,
  type DeckPlacementToolbarState,
} from "./deck-placement";
export interface ServiceChoice {
  id: string;
  text: string;
  detail: string;
  badge: string;
  media?: GlassMediaSource;
  thumbnail?: string;
  thumbnailPaint?: {
    mask: string;
    key: string;
    weights?: readonly number[];
  };
  disabled?: boolean;
  run: () => void;
}

// Two sources per painted tile. Retain only a working set for this canvas,
// including failed requests so a missing mask does not retry on every frame.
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
    if (cache.size >= paintedCellLimit * 2) {
      const oldest = cache.keys().next().value!;
      const stale = cache.get(oldest)!;
      stale.onload = stale.onerror = null;
      cache.delete(oldest);
    }
    image = new Image();
    image.onload = image.onerror = () => ui.invalidate();
    image.src = url;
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
          paint.weights,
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
    description: [text, badge, detail].join(". "),
  });
  const media =
    r.w >= 258 ? (choice.media ?? thumbnail(ui, choice)) : undefined;
  const thumb = Math.min(56, r.h - 6);
  const x = r.x + 10 + (media ? thumb + 8 : 0),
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
  const compact = w < 258;
  ui.text(
    text,
    x,
    r.y + (compact ? 4 : 9),
    16,
    disabled ? palette.muted : palette.text,
    compact ? w : w - 78,
  );
  ui.ctx.save();
  if (!compact) ui.ctx.textAlign = "right";
  ui.text(
    badge,
    compact ? x : x + w,
    r.y + (compact ? 23 : 10),
    14,
    disabled ? palette.muted : palette.blue,
    compact ? w : 72,
  );
  ui.ctx.restore();
  ui.text(
    detail,
    x,
    r.y + (compact ? 42 : 34),
    compact ? 12 : 14,
    palette.muted,
    w,
  );
}

export type ServiceRow =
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
const textSize = (row: ServiceRow & { kind: "text" }) =>
  row.tone === "normal" ? 16 : 14;
function rowHeight(
  ui: CanvasUI,
  row: ServiceRow,
  width: number,
  controlHeight: number,
) {
  if (row.kind === "choice") return 72;
  if (row.kind === "button") return controlHeight + 10;
  if (row.kind === "input") return controlHeight + 34;
  const size = textSize(row);
  return ui.wrap(row.text, width, size, "body").length * (size + 6) + 12;
}
type ServiceState = {
  title: string;
  rows: readonly ServiceRow[];
  pending?: boolean;
};

function measureRows(
  ui: CanvasUI,
  rows: readonly ServiceRow[],
  width: number,
  controlHeight: number,
) {
  return rows.reduce(
    (sum, row) => sum + rowHeight(ui, row, width, controlHeight),
    0,
  );
}

function drawRows(
  { ui, viewport, content }: ManagedWindowRenderContext,
  state: ServiceState,
  controlHeight: number,
) {
  let y = content.y;
  for (const row of state.rows) {
    const height = rowHeight(ui, row, content.w, controlHeight);
    // Rows just outside stay in the tab order, which scrolls to them.
    if (y > viewport.y + viewport.h + 160 || y + height < viewport.y - 160) {
      y += height;
      continue;
    }
    if (row.kind === "choice") {
      drawServiceChoice(
        ui,
        { x: content.x, y, w: content.w, h: height - 8 },
        row,
      );
    } else if (row.kind === "button") {
      drawButton(
        ui,
        row.id,
        row.text,
        { x: content.x, y, w: content.w, h: controlHeight },
        row.run,
        {
          disabled: row.disabled,
          pending: row.pending,
          fontSize: 16,
          variant: row.danger ? "danger" : row.primary ? "primary" : undefined,
        },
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
      const size = textSize(row);
      ui.paragraph(
        row.text,
        { x: content.x, y, w: content.w, h: height - 12 },
        size,
        row.tone === "error"
          ? palette.red
          : row.tone === "warning"
            ? palette.gold
            : row.tone === "normal"
              ? palette.text
              : palette.muted,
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
        manager = createWindowManager(ui, { layout: "free" });
        fitted = 0;
      }
      const state = read();
      const touch = ui.pointerType === "touch" || ui.width < 540;
      const controlHeight = touch ? 44 : 36;
      const w = 460;
      // A tall screen shows more of a long list, clear of the readings below.
      const h = Math.min(
        Math.max(650, ui.height * 0.8),
        Math.max(170, measureRows(ui, state.rows, w - 38, controlHeight) + 74),
      );
      const rect = { x: 12, y: 64, w, h };
      if (!manager.isOpen("service")) manager.open("service", rect);
      // Follow the content until the player picks a height.
      const place = manager.desktop?.place("service");
      if (place && place.free.h === fitted) place.free = { ...place.free, h };
      fitted = h;
      manager.draw(
        [
          {
            id: "service",
            title: state.title,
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
