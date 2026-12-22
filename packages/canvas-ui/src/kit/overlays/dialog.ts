import type { ControlVariant } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI } from "../../toolkit";
import {
  alpha,
  chamfer,
  clamp,
  colors,
  drawIcon,
  iconButton,
  type KitIcon,
  measureHeight,
  narrow,
  overline,
  type PopupTone,
  press,
  prose,
  rowHeight,
  rule,
  scrollState,
  type ScrollState,
  scrollView,
  textWidth,
} from "./parts";
import { popupPanel } from "./place";

export interface SurfaceAction {
  readonly id: string;
  readonly label: string;
  readonly variant?: ControlVariant;
  readonly disabled?: boolean;
  readonly pending?: boolean;
  /** Keep the surface open after the action. */
  readonly stay?: boolean;
  /** Put this action at the start of the footer, apart from the others. */
  readonly leading?: boolean;
  readonly action: () => void;
}
export interface SurfaceProps {
  readonly title: string;
  readonly subtitle?: string;
  readonly icon?: KitIcon;
  readonly tone?: PopupTone;
  /** Draw the content and return the height it used. Taller content scrolls. */
  readonly draw: (r: Rect) => number;
  readonly actions?: readonly SurfaceAction[];
  /** Ask before closing. A string says what would be lost. */
  readonly unsaved?: boolean | string;
  readonly initialFocus?: string;
  readonly onClose?: () => void;
  readonly key?: (e: CanvasKey) => boolean;
  /** Draw the body edge to edge and without scrolling. */
  readonly flush?: boolean;
}
const PAD = 18;
const headHeight = (p: SurfaceProps) => (p.subtitle ? 62 : 50);

/** Footer buttons keep their natural width, and share the row when it is tight. */
function footer(
  ui: CanvasUI,
  w: number,
  actions: readonly SurfaceAction[] = [],
) {
  const h = rowHeight(ui, 36);
  const natural = actions.map((a) =>
    Math.max(96, Math.ceil(textWidth(ui, a.label, 16)) + 36),
  );
  const total = natural.reduce((a, b) => a + b, 0) + (actions.length - 1) * 10;
  const stacked = total > w && actions.length > 2;
  return {
    h,
    natural,
    fits: total <= w && !narrow(ui),
    stacked,
    height: !actions.length
      ? 0
      : (stacked ? actions.length * (h + 8) - 8 : h) + 28,
  };
}

/** Header, scrolling body and pinned footer shared by dialogs and sheets. */
function paintSurface(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: SurfaceProps,
  scroll: ScrollState,
  close: () => void,
  options: { closable: boolean; top?: number; measured?: (h: number) => void },
) {
  const tone = colors[p.tone ?? "primary"];
  const c = ui.ctx;
  const y0 = r.y + (options.top ?? 0);
  let x = r.x + PAD;
  if (p.icon) {
    const box = { x, y: y0 + 12, w: 34, h: 34 };
    chamfer(ui, box, 6);
    c.fillStyle = alpha(tone, 0.16);
    c.fill();
    c.strokeStyle = alpha(tone, 0.7);
    c.lineWidth = 1;
    c.stroke();
    drawIcon(ui, { x: box.x + 7, y: box.y + 7, w: 20, h: 20 }, p.icon, tone);
    x += 46;
  }
  const w = r.x + r.w - x - (options.closable ? 52 : PAD);
  ui.text(p.title, x, y0 + (p.subtitle ? 12 : 16), 20, colors.text, w);
  if (p.subtitle) ui.text(p.subtitle, x, y0 + 35, 13, colors.textSecondary, w);
  if (options.closable) {
    const size = ui.pointerType === "touch" ? 44 : 30;
    iconButton(
      ui,
      `${id}-close`,
      `Close ${p.title}`,
      "close",
      { x: r.x + r.w - size - 9, y: y0 + 9, w: size, h: size },
      close,
    );
  }
  const head = headHeight(p) + (options.top ?? 0);
  rule(ui, r.x + 1, r.y + head, r.w - 2);
  const foot = footer(ui, r.w - PAD * 2, p.actions);
  const body = {
    x: r.x + (p.flush ? 1 : PAD),
    y: r.y + head + (p.flush ? 1 : 14),
    w: r.w - (p.flush ? 2 : PAD * 2),
    h: r.h - head - foot.height - (p.flush ? 2 : 14 + (foot.height ? 8 : 16)),
  };
  if (p.flush) ui.scrollRegion(body, () => void p.draw(body));
  else
    scrollView(ui, id, body, scroll, (content) => {
      const used = p.draw(content);
      options.measured?.(used);
      return used;
    });
  if (!foot.height || !p.actions) return;
  const top = r.y + r.h - foot.height;
  rule(ui, r.x + 1, top, r.w - 2);
  const list = p.actions;
  const button = (a: SurfaceAction, rect: Rect) =>
    ui.button(
      `${id}-${a.id}`,
      a.label,
      rect,
      () => {
        if (!a.stay) close();
        a.action();
      },
      {
        variant: a.variant ?? "secondary",
        disabled: a.disabled,
        pending: a.pending,
      },
    );
  const width = r.w - PAD * 2;
  if (foot.stacked)
    // The main action is last in reading order and nearest the thumb.
    list.forEach((a, i) =>
      button(a, {
        x: r.x + PAD,
        y: top + 14 + i * (foot.h + 8),
        w: width,
        h: foot.h,
      }),
    );
  else if (!foot.fits) {
    const each = (width - (list.length - 1) * 10) / list.length;
    list.forEach((a, i) =>
      button(a, {
        x: r.x + PAD + i * (each + 10),
        y: top + 14,
        w: each,
        h: foot.h,
      }),
    );
  } else {
    let left = r.x + PAD;
    let right =
      r.x +
      r.w -
      PAD -
      list.reduce(
        (sum, a, i) => sum + (a.leading ? 0 : foot.natural[i] + 10),
        -10,
      );
    list.forEach((a, i) => {
      const at = a.leading ? left : right;
      if (a.leading) left += foot.natural[i] + 10;
      else right += foot.natural[i] + 10;
      button(a, { x: at, y: top + 14, w: foot.natural[i], h: foot.h });
    });
  }
}

/** Close now, or ask first when the surface holds unsaved changes. */
function guardedClose(ui: CanvasUI, p: SurfaceProps, close: () => void) {
  if (!p.unsaved) return close();
  ui.openDialog({
    title: "Discard changes?",
    message:
      typeof p.unsaved === "string"
        ? p.unsaved
        : `Changes in ${p.title} have not been saved.`,
    tone: "warning",
    acceptLabel: "Discard",
    acceptVariant: "danger",
    cancelLabel: "Keep editing",
    onAccept: close,
  });
}

export type DialogSize = "sm" | "md" | "lg" | "xl" | "full";
export const dialogWidths: Record<DialogSize, number> = {
  sm: 400,
  md: 560,
  lg: 760,
  xl: 1000,
  full: 10_000,
};
export interface DialogProps extends SurfaceProps {
  readonly size?: DialogSize;
  /** Fixed height, so switching sections inside never resizes the dialog. */
  readonly height?: number;
  /** A question that must be answered: no close button and no outside press. */
  readonly alert?: boolean;
}

/** A blocking dialog with any content. On a phone it is a bottom sheet. For a
 * plain question with two buttons use `ui.openDialog`. */
export function createDialog(ui: CanvasUI, id: string) {
  let open = false,
    measured = 0;
  const scroll = scrollState();
  let last: DialogProps | undefined;
  const close = () => {
    if (!open) return;
    open = false;
    last?.onClose?.();
    ui.invalidate();
  };
  return {
    isOpen: () => open,
    open() {
      open = true;
      measured = scroll.offset = 0;
      ui.invalidate();
    },
    /** Close without asking. */
    close,
    draw(p: DialogProps) {
      last = p;
      if (!open) return;
      const phone = narrow(ui);
      const w = phone
        ? ui.width
        : Math.min(dialogWidths[p.size ?? "md"], ui.width - 32);
      const foot = footer(ui, w - PAD * 2, p.actions).height;
      const chrome = headHeight(p) + 14 + (foot ? foot + 8 : 16);
      if (!p.flush && p.height === undefined)
        measured ||= measureHeight(ui, w - PAD * 2, p.draw);
      const most = phone ? ui.height * 0.92 : ui.height - 32;
      const h = Math.min(
        most,
        p.size === "full" && !phone
          ? most
          : (p.height ?? (p.flush ? 460 : measured + chrome)),
      );
      const r = {
        x: Math.round((ui.width - w) / 2),
        y: Math.round(phone ? ui.height - h : (ui.height - h) / 2),
        w,
        h: Math.round(h),
      };
      const ask = () => guardedClose(ui, p, close);
      ui.overlay({
        id,
        rect: r,
        backdrop: true,
        motion: { from: "bottom", distance: phone ? h : 14 },
        initialFocus: p.initialFocus,
        key: p.key,
        dismiss: (reason) => {
          // Switching to another program must not throw a form away.
          if (reason === "blur" || (p.alert && reason === "outside")) return;
          ask();
        },
        draw: () => {
          popupPanel(ui, r, { tone: p.tone && colors[p.tone] });
          paintSurface(ui, id, r, p, scroll, ask, {
            closable: !p.alert,
            measured: (used) => {
              if (Math.abs(used - measured) < 0.5) return;
              measured = used;
              ui.invalidate();
            },
          });
        },
      });
    },
  };
}

export interface AlertDialogProps {
  readonly title: string;
  readonly message: string;
  readonly tone?: PopupTone;
  readonly icon?: KitIcon;
  /** Facts about what the action affects. */
  readonly facts?: readonly { label: string; value: string }[];
  /** The player must type this before the action unlocks. */
  readonly phrase?: string;
  readonly acceptLabel: string;
  readonly cancelLabel?: string;
  readonly pending?: boolean;
  readonly accept: () => void;
}
/** Confirmation for actions that cannot be undone. */
export function createAlertDialog(ui: CanvasUI, id: string) {
  const dialog = createDialog(ui, id);
  let typed = "";
  return {
    isOpen: dialog.isOpen,
    close: dialog.close,
    open() {
      typed = "";
      dialog.open();
    },
    draw(p: AlertDialogProps) {
      const tone = p.tone ?? "danger";
      dialog.draw({
        size: "sm",
        alert: true,
        title: p.title,
        icon: p.icon ?? "warning",
        tone,
        initialFocus: p.phrase ? `${id}-phrase` : `${id}-cancel`,
        actions: [
          { id: "cancel", label: p.cancelLabel ?? "Cancel", action: () => {} },
          {
            id: "accept",
            label: p.acceptLabel,
            variant: tone,
            pending: p.pending,
            disabled: !!p.phrase && typed !== p.phrase,
            action: p.accept,
          },
        ],
        draw: (r) => {
          let y = r.y + prose(ui, p.message, r.x, r.y, r.w, 15);
          if (p.facts?.length) y += 8;
          for (const f of p.facts ?? []) {
            ui.text(f.label, r.x, y, 14, colors.textSecondary, r.w * 0.45);
            ui.text(f.value, r.x + r.w * 0.45, y, 14, colors.text, r.w * 0.55);
            y += 21;
          }
          if (p.phrase) {
            y += 8;
            ui.text(
              `Type ${p.phrase} to confirm`,
              r.x,
              y,
              14,
              colors.textSecondary,
              r.w,
            );
            const h = rowHeight(ui, 34);
            ui.input(
              `${id}-phrase`,
              `Type ${p.phrase} to confirm`,
              typed,
              { x: r.x, y: y + 21, w: r.w, h },
              (v) => {
                typed = v;
              },
            );
            y += 21 + h;
          }
          return y - r.y + 4;
        },
      });
    },
  };
}

export type SheetSide = "left" | "right" | "bottom" | "top";
export interface SheetProps extends SurfaceProps {
  readonly side?: SheetSide;
  /** Width of a side sheet, or height of a top or bottom one. */
  readonly size?: number;
  /** Heights a bottom sheet can rest at, as fractions of the screen. */
  readonly snapPoints?: readonly number[];
  /** Leave the rest of the screen usable. */
  readonly modal?: boolean;
}
/** A panel from a screen edge. Drag it toward that edge, or press Escape, to close. */
export function createSheet(ui: CanvasUI, id: string) {
  let open = false,
    snap = 0,
    pull = 0;
  const scroll = scrollState();
  let last: SheetProps | undefined;
  const close = () => {
    if (!open) return;
    open = false;
    last?.onClose?.();
    ui.invalidate();
  };
  return {
    isOpen: () => open,
    open() {
      open = true;
      snap = pull = scroll.offset = 0;
      ui.invalidate();
    },
    close,
    draw(p: SheetProps) {
      last = p;
      if (!open) return;
      const side = p.side ?? "right";
      const wide = side === "left" || side === "right";
      const modal = p.modal !== false;
      const points = side === "bottom" ? (p.snapPoints ?? []) : [];
      const room = wide ? ui.width : ui.height;
      const rest = points.length
        ? points[clamp(snap, 0, points.length - 1)] * room
        : (p.size ?? (wide ? 380 : 320));
      const settled = Math.min(
        rest,
        wide && room < 460 ? room - 40 : room - 12,
      );
      const size = clamp(settled - pull, 60, room - 12);
      const r: Rect = {
        x: side === "right" ? ui.width - size : 0,
        y: side === "bottom" ? ui.height - size : 0,
        w: wide ? size : ui.width,
        h: wide ? ui.height : size,
      };
      // A side sheet keeps its width and slides away under the finger.
      if (wide) {
        r.w = settled;
        r.x =
          side === "right"
            ? ui.width - settled + Math.max(0, pull)
            : Math.min(0, -pull);
      }
      const ask = () => guardedClose(ui, p, close);
      const settle = () => {
        if (points.length) {
          const want = (settled - pull) / room;
          if (want < points[0] * 0.6) ask();
          else
            snap = points.reduce(
              (best, v, i) =>
                Math.abs(v - want) < Math.abs(points[best] - want) ? i : best,
              0,
            );
        } else if (pull > Math.min(120, settled * 0.3)) ask();
        pull = 0;
        ui.invalidate();
      };
      const grip = !wide;
      ui.overlay({
        id,
        rect: r,
        capture: modal,
        interactive: true,
        backdrop: modal,
        motion: { from: side, distance: settled },
        initialFocus: p.initialFocus,
        key: p.key,
        dismiss: (reason) => {
          if (reason !== "blur") ask();
        },
        draw: () => {
          popupPanel(ui, r, { tone: p.tone && colors[p.tone] });
          const drag = (dx: number, dy: number) => {
            const d =
              side === "right"
                ? dx
                : side === "left"
                  ? -dx
                  : side === "top"
                    ? -dy
                    : dy;
            pull = points.length ? pull + d : Math.max(0, pull + d);
            ui.invalidate();
          };
          const handle = press(
            ui,
            `${id}-handle`,
            { x: r.x, y: r.y, w: r.w, h: grip ? 24 : headHeight(p) },
            {
              role: points.length ? "slider" : "region",
              label: points.length ? "Sheet height" : `Move ${p.title}`,
              valueText: points.length
                ? `${snap + 1} of ${points.length}`
                : undefined,
            },
            points.length
              ? () => {
                  snap = (snap + 1) % points.length;
                }
              : () => {},
            {
              skipTab: !points.length,
              cursor: wide ? "ew-resize" : "ns-resize",
              drag,
              drop: settle,
            },
          );
          if (points.length)
            handle.key = (e) => {
              const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
              if (!by) return false;
              snap = clamp(snap + by, 0, points.length - 1);
              return true;
            };
          if (grip) {
            const lit = ui.hover === handle.id || ui.focus === handle.id;
            ui.ctx.fillStyle = lit ? colors.primary : colors.border;
            ui.ctx.fillRect(r.x + r.w / 2 - 22, r.y + 9, 44, 4);
          }
          paintSurface(ui, id, r, p, scroll, ask, {
            closable: true,
            top: grip ? 14 : 0,
          });
        },
      });
    },
  };
}

/** A titled block inside a dialog or sheet body. Returns the title's height. */
export function drawSectionTitle(ui: CanvasUI, title: string, r: Rect) {
  overline(ui, title, r.x, r.y, r.w);
  return 24;
}
