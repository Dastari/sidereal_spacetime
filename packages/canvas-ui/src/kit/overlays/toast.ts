import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import type { SurfaceAction } from "./dialog";
import {
  alpha,
  chamfer,
  colors,
  drawIcon,
  glide,
  iconButton,
  type KitIcon,
  meter,
  narrow,
  type PopupTone,
  prose,
  proseHeight,
  rowHeight,
  textWidth,
  viewportOf,
} from "./parts";
import { framed } from "../../later-builds";
import { popupPanel } from "./place";

const toneIcon: Record<PopupTone, KitIcon> = {
  primary: "info",
  success: "check",
  warning: "warning",
  danger: "warning",
};
export interface ToastOptions {
  /** Pushing the same id again replaces that toast instead of adding one. */
  readonly id?: string;
  readonly title: string;
  readonly detail?: string;
  readonly tone?: PopupTone;
  readonly icon?: KitIcon;
  readonly action?: { readonly label: string; readonly run: () => void };
  /** Known progress from 0 to 1, or true while the amount is unknown. */
  readonly progress?: number | true;
  /** Milliseconds on screen. 0 stays until dismissed. Failures and running work
   * stay by default. */
  readonly duration?: number;
}
type Toast = ToastOptions & { id: string; left: number };

/** Messages about work that finished elsewhere. At most three show at once. */
export function createToasts(ui: CanvasUI, id = "toasts") {
  let list: Toast[] = [];
  let serial = 0,
    before = 0;
  let wake: ReturnType<typeof setTimeout> | undefined;
  const life = (t: ToastOptions) =>
    t.duration ??
    (t.progress !== undefined || t.tone === "danger"
      ? 0
      : t.action
        ? 9000
        : 5000);
  const dismiss = (key: string) => {
    list = list.filter((t) => t.id !== key);
    ui.invalidate();
  };
  const push = (t: ToastOptions) => {
    const key = t.id ?? `${id}-${++serial}`;
    const next: Toast = { ...t, id: key, left: life(t) };
    list = list.some((x) => x.id === key)
      ? list.map((x) => (x.id === key ? next : x))
      : [next, ...list];
    ui.invalidate();
    return key;
  };
  return {
    push,
    /** Offer to reverse something that already happened. */
    undo: (title: string, run: () => void, detail?: string) =>
      push({
        title,
        detail,
        icon: "undo",
        action: { label: "Undo", run },
      }),
    update(key: string, change: Partial<ToastOptions>) {
      const old = list.find((t) => t.id === key);
      if (old) push({ ...old, ...change, id: key });
    },
    dismiss,
    clear() {
      list = [];
      ui.invalidate();
    },
    get count() {
      return list.length;
    },
    /** Draw last, after the windows. */
    draw(bounds: Rect = viewportOf(ui)) {
      const now = performance.now();
      const elapsed = Math.min(1000, now - before);
      before = now;
      if (!list.length) return;
      const phone = narrow(ui);
      const w = Math.min(360, bounds.w - 20);
      const x = phone
        ? bounds.x + (bounds.w - w) / 2
        : bounds.x + bounds.w - w - 16;
      const shown = list.slice(0, 3);
      const hidden = list.length - shown.length;
      const heights = shown.map((t) => {
        const text = w - 86;
        return (
          22 +
          proseHeight(ui, t.title, text, 15, 2, "label") +
          proseHeight(ui, t.detail ?? "", text, 13, 3) +
          (t.progress !== undefined ? 14 : 0) +
          (t.action ? rowHeight(ui, 28) + 8 : 0)
        );
      });
      const more = hidden ? 30 : 0;
      const total = heights.reduce((a, b) => a + b + 8, 0) - 8 + more;
      let y = phone ? bounds.y + 10 : bounds.y + bounds.h - 16 - total;
      const area = { x, y, w, h: total };
      const p = ui.pointerPosition();
      // Reading or reaching for a toast stops the clock for all of them.
      const held =
        ui.passiveHover(area) ||
        (ui.keyboard && ui.focus.startsWith(`${id}:`)) ||
        (ui.pointerType === "touch" &&
          p.y >= area.y &&
          p.y < y + total &&
          !!ui["active"]);
      if (!held)
        for (const t of [...shown])
          if (t.left > 0 && (t.left -= elapsed) <= 0) dismiss(t.id);
      const soonest = Math.min(
        ...shown.filter((t) => t.left > 0).map((t) => t.left),
      );
      clearTimeout(wake);
      if (Number.isFinite(soonest))
        wake = setTimeout(() => ui.invalidate(), Math.min(900, soonest + 5));
      if (more) {
        const label = `${hidden} more`;
        const clear = { x: x + w - 92, y, w: 92, h: 24 };
        const layer = { x, y, w, h: 24 };
        const top = y;
        ui.overlay({
          id: `${id}-more`,
          capture: false,
          interactive: true,
          above: true,
          rect: layer,
          dismiss: () => {},
          draw: () => {
            ui.text(label, x + 6, top + 4, 14, colors.textSecondary, w - 110);
            ui.button(
              `${id}:clear`,
              "Dismiss all",
              clear,
              () => {
                list = [];
                ui.invalidate();
              },
              { variant: "ghost" },
            );
          },
        });
        y += more;
      }
      // Newest nearest the screen edge the stack grows from.
      const order = phone ? shown : [...shown].reverse();
      order.forEach((t) => {
        const h = heights[shown.indexOf(t)];
        const r = { x, y: Math.round(glide(ui, `${id}:${t.id}`, y)), w, h };
        y += h + 8;
        const tone = colors[t.tone ?? "primary"];
        ui.overlay({
          id: `${id}-${t.id}`,
          capture: false,
          interactive: true,
          above: true,
          rect: r,
          dismiss: () => {},
          draw: () => {
            popupPanel(ui, r, { tone });
            const icon = { x: r.x + 14, y: r.y + 11, w: 20, h: 20 };
            drawIcon(ui, icon, t.icon ?? toneIcon[t.tone ?? "primary"], tone);
            const tx = r.x + 44,
              tw = w - 86;
            let ty = r.y + 11;
            ty += prose(ui, t.title, tx, ty, tw, 15, colors.text, 2, "label");
            ty += prose(
              ui,
              t.detail ?? "",
              tx,
              ty,
              tw,
              13,
              colors.textSecondary,
              3,
            );
            if (t.progress !== undefined) {
              const bar = { x: tx, y: ty + 4, w: r.x + w - 16 - tx, h: 4 };
              if (t.progress === true) {
                meter(ui, bar, 0);
                const lap = ui.still() ? 0.5 : ((now / 1400) % 1.4) - 0.2;
                const from = Math.max(0, lap - 0.2),
                  to = Math.min(1, lap + 0.2);
                if (to > from) {
                  ui.ctx.fillStyle = tone;
                  ui.ctx.fillRect(
                    bar.x + from * bar.w,
                    bar.y,
                    (to - from) * bar.w,
                    bar.h,
                  );
                }
                if (!ui.still()) ui.invalidate();
              } else meter(ui, bar, t.progress, tone);
              ty += 14;
            }
            if (t.action) {
              const action = t.action;
              ui.button(
                `${id}:${t.id}-action`,
                action.label,
                {
                  x: tx,
                  y: ty + 2,
                  w: Math.max(72, textWidth(ui, action.label, 14) + 28),
                  h: rowHeight(ui, 28),
                },
                () => {
                  dismiss(t.id);
                  action.run();
                },
                { variant: "secondary" },
              );
            }
            const size = rowHeight(ui, 28);
            iconButton(
              ui,
              `${id}:${t.id}-close`,
              `Dismiss ${t.title}`,
              "close",
              { x: r.x + w - size - 6, y: r.y + 7, w: size, h: size },
              () => dismiss(t.id),
            );
          },
        });
      });
    },
    dispose: () => clearTimeout(wake),
  };
}

export interface BannerProps {
  readonly title: string;
  readonly text?: string;
  readonly tone?: PopupTone;
  readonly icon?: KitIcon;
  readonly actions?: readonly SurfaceAction[];
  readonly dismiss?: () => void;
  /** Letters of the title; the text is a little smaller. */
  readonly size?: number;
}
function bannerLayout(ui: CanvasUI, w: number, p: BannerProps) {
  const h0 = rowHeight(ui, 30),
    size = p.size ?? 15;
  const widths = (p.actions ?? []).map((a) =>
    Math.max(76, textWidth(ui, a.label, 14) + 28),
  );
  const actionsW = widths.reduce((a, b) => a + b + 8, 0);
  const closeW = p.dismiss ? h0 + 4 : 0;
  const inline = w - actionsW - closeW - 56 > 240;
  const textW = w - 56 - closeW - (inline ? actionsW : 0);
  const textH = size + 5 + proseHeight(ui, p.text ?? "", textW, size - 2);
  const h =
    20 + Math.max(textH, inline ? h0 : 0) + (!inline && actionsW ? h0 + 6 : 0);
  return { h, h0, widths, actionsW, closeW, inline, textW, size };
}
/** The height `drawBanner` will use at this width. */
export const bannerHeight = (ui: CanvasUI, w: number, p: BannerProps) =>
  bannerLayout(ui, w, p).h;
/** A standing condition for the whole screen, in the page rather than over it.
 * Returns the height used. */
export function drawBanner(ui: CanvasUI, id: string, r: Rect, p: BannerProps) {
  const tone = colors[p.tone ?? "primary"];
  const { h, h0, widths, actionsW, closeW, inline, textW, size } = bannerLayout(
    ui,
    r.w,
    p,
  );
  const box = { ...r, h };
  const c = ui.ctx;
  c.save();
  chamfer(ui, box, 8);
  c.fillStyle = colors.panel;
  c.fill();
  c.fillStyle = alpha(tone, 0.13);
  c.fill();
  c.strokeStyle = alpha(tone, 0.75);
  c.lineWidth = 1;
  if (framed()) c.stroke();
  c.fillStyle = tone;
  c.fillRect(r.x, r.y + 10, 3, h - 20);
  c.restore();
  drawIcon(
    ui,
    { x: r.x + 15, y: r.y + 10, w: 20, h: 20 },
    p.icon ?? toneIcon[p.tone ?? "primary"],
    tone,
  );
  ui.text(p.title, r.x + 46, r.y + 11, size, colors.text, textW);
  prose(ui, p.text ?? "", r.x + 46, r.y + 16 + size, textW, size - 2);
  let x = inline ? r.x + r.w - closeW - actionsW : r.x + 46;
  const y = inline ? r.y + (h - h0) / 2 : r.y + h - h0 - 10;
  (p.actions ?? []).forEach((a, i) => {
    ui.button(
      `${id}-${a.id}`,
      a.label,
      { x, y, w: widths[i], h: h0 },
      a.action,
      {
        variant: a.variant ?? "secondary",
        disabled: a.disabled,
        pending: a.pending,
      },
    );
    x += widths[i] + 8;
  });
  if (p.dismiss)
    iconButton(
      ui,
      `${id}-dismiss`,
      `Dismiss ${p.title}`,
      "close",
      {
        x: r.x + r.w - h0 - 4,
        y: inline ? r.y + (h - h0) / 2 : r.y + 5,
        w: h0,
        h: h0,
      },
      p.dismiss,
    );
  return h;
}
