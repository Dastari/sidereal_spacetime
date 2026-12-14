import { drawStepper } from "./glass-controls";
import { CanvasUI, palette } from "./toolkit";
import { WindowStack } from "./windows";
import { drawGlassMedia, type GlassMediaSource } from "./glass-media";
import { paintedCellLimit, paintedIcon } from "./gear-paint";
import { contains, type Rect } from "./layout";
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
  ui.text(
    badge,
    compact ? x : x + w - 72,
    r.y + (compact ? 23 : 10),
    14,
    disabled ? palette.muted : palette.blue,
    compact ? w : 72,
  );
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
function rowHeight(row: ServiceRow, width: number) {
  if (row.kind === "choice") return 72;
  if (row.kind === "button") return 46;
  if (row.kind === "input") return 70;
  const size = row.tone === "normal" ? 17 : 14;
  const lines = Math.max(
    1,
    Math.ceil(row.text.length / Math.max(12, width / (size * 0.48))),
  );
  return lines * (size + 6) + 12;
}
export function createServiceWindow(
  read: () => { title: string; rows: readonly ServiceRow[]; pending?: boolean },
  close: () => void,
): CanvasServiceView & { close: () => boolean } {
  const stack = new WindowStack();

  return {
    close() {
      if (!read().pending) close();
      return true;
    },
    scroll(delta, x, y) {
      const window = stack.windows[0];
      if (!window || (x !== undefined && !contains(window.rect, x, y ?? 0)))
        return false;
      window.scroll = Math.max(
        0,
        Math.min(window.limit, window.scroll + delta),
      );
      return true;
    },
    draw(ui: CanvasUI) {
      const state = read();
      if (!stack.windows.length)
        stack.open("service", {
          x: Math.max(8, ui.width - 480),
          y: 64,
          w: 460,
          h: Math.min(650, ui.height - 100),
        });
      const window = stack.windows[0];
      const width = Math.min(460, ui.width - 16) - 28;
      const height = state.rows.reduce(
        (sum, row) => sum + rowHeight(row, width),
        0,
      );
      window.preferredSize = {
        w: 460,
        h: Math.min(650, Math.max(162, height + 70)),
      };
      stack.clamp(ui.width, ui.height);
      const r = window.rect;
      const overflow = height > r.h - 70;
      const content = {
        x: r.x + 14,
        y: r.y + 56,
        w: r.w - (overflow ? 54 : 28),
        h: r.h - 70,
      };
      const limit = overflow
        ? state.rows.reduce((sum, row) => sum + rowHeight(row, content.w), 0) -
          content.h
        : 0;
      window.limit = Math.max(0, limit);
      window.scroll = Math.min(window.scroll, window.limit);
      ui.windowFrame(
        "service",
        state.title,
        r,
        true,
        (dx, dy) => stack.move(window.id, dx, dy, ui.width, ui.height),
        () => {
          if (!state.pending) close();
        },
      );
      let y = content.y - window.scroll;
      ui.scrollRegion(content, () => {
        for (const row of state.rows) {
          const height = rowHeight(row, content.w);
          if (y >= content.y + content.h) break;
          if (y + height <= content.y) {
            y += height;
            continue;
          }
          if (row.kind === "choice") {
            drawServiceChoice(
              ui,
              { x: content.x, y, w: content.w, h: height - 8 },
              row,
            );
            y += height;
          } else if (row.kind === "button") {
            ui.button(
              row.id,
              row.text,
              { x: content.x, y, w: content.w, h: 36 },
              row.run,
              {
                disabled: row.disabled,
                pending: row.pending,
                variant: row.danger
                  ? "danger"
                  : row.primary
                    ? "primary"
                    : undefined,
              },
            );
            y += 46;
          } else if (row.kind === "input") {
            ui.text(row.label, content.x, y, 14, palette.muted, content.w);
            y += 22;
            const field = { x: content.x, y, w: content.w, h: 36 };
            if (row.maxQuantity !== undefined) {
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
            } else {
              ui.input(
                row.id,
                row.label,
                row.value,
                field,
                row.change,
                row.max ?? 40,
                { disabled: state.pending },
              );
            }
            y += 48;
          } else {
            const size = row.tone === "normal" ? 17 : 14;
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
            y += height;
          }
        }
      });
      if (window.limit) {
        const delta = Math.max(40, content.h - 46);
        for (const direction of [-1, 1]) {
          const up = direction < 0;
          ui.button(
            up ? "service-up" : "service-down",
            up ? "↑" : "↓",
            {
              x: r.x + r.w - 33,
              y: up ? content.y : content.y + content.h - 29,
              w: 25,
              h: 29,
            },
            () => {
              window.scroll = Math.max(
                0,
                Math.min(window.limit, window.scroll + delta * direction),
              );
              ui.invalidate();
            },
            {
              disabled: up ? window.scroll <= 0 : window.scroll >= window.limit,
              description: up ? "Scroll up" : "Scroll down",
            },
          );
        }
      }
    },
  };
}
