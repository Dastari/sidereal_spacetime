import {
  cornerPoints,
  resolveControlStyle,
  uiTheme,
  type ControlState,
} from "@sidereal/ui/theme";
import type { GlassInputModality } from "./glass-focus";

/** Legacy accent means an amber action; explicit variants take precedence. */
export type CanvasControlState = ControlState & { accent?: boolean };

export type GlassInteractionState = CanvasControlState & {
  /** Input modality driving focus (`"pointer"` | `"keyboard"` | `"gamepad"`). */
  modality?: GlassInputModality;
  /** Override focus-visible ring visibility (defaults to `focused && modality !== "pointer"`). */
  focusVisible?: boolean;
};

export interface GlassResolvedInteraction {
  readonly style: ReturnType<typeof resolveControlStyle>;
  readonly interactive: boolean;
  readonly disabled: boolean;
  readonly pending: boolean;
  readonly selected: boolean;
  readonly hovered: boolean;
  readonly pressed: boolean;
  readonly focused: boolean;
  readonly focusVisible: boolean;
  readonly modality: GlassInputModality;
}

export function canvasControlState(options: CanvasControlState = {}) {
  return resolveControlStyle({
    ...options,
    variant: options.variant ?? (options.accent ? "warning" : "primary"),
  });
}

/**
 * Resolve complete interaction & focus-visible state for reusable glass primitives.
 * Guarantees disabled and pending controls never report `hovered` / `pressed` / `interactive`.
 */
export function resolveGlassInteractionState(
  options: GlassInteractionState = {},
): GlassResolvedInteraction {
  const style = canvasControlState(options);
  const modality: GlassInputModality = options.modality ?? "pointer";
  const interactive = style.interactive;
  const focused = !!options.focused && !options.disabled;
  const focusVisible =
    options.focusVisible !== undefined
      ? options.focusVisible && focused
      : focused && modality !== "pointer";
  return {
    style,
    interactive,
    disabled: !!options.disabled,
    pending: !!options.pending,
    selected: !!options.selected,
    hovered: interactive && !!options.hovered,
    pressed: interactive && !!options.pressed,
    focused,
    focusVisible,
    modality,
  };
}

export function isGlassControlInteractive(options: CanvasControlState = {}) {
  return canvasControlState(options).interactive;
}

/** The callback guard also protects direct callers, not only the hit registry. */
export function controlAction(
  action: () => void,
  options: () => CanvasControlState,
) {
  return () => {
    if (canvasControlState(options()).interactive) action();
  };
}

/** Corner cuts stay inside even the compact close/key controls. */
export function controlCornerCut(width: number, height: number, cut: number) {
  return Math.max(0, Math.min(cut, width / 4, height / 4));
}

/** How large this theme draws a corner, beside the look of the game. Small parts
 * have a corner of their own and follow it. */
export const cornerShare = () => uiTheme.frame.cornerCut / 8;
/** The outline of every control: cut corners, or round ones where the theme asks. */
export function outlinePath(
  c: Pick<
    CanvasRenderingContext2D,
    "beginPath" | "moveTo" | "lineTo" | "closePath" | "roundRect"
  >,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: number,
) {
  c.beginPath();
  addOutline(c, x, y, w, h, cut);
}
/** The same outline as a part of a longer path. */
export function addOutline(
  c: Pick<
    CanvasRenderingContext2D,
    "moveTo" | "lineTo" | "closePath" | "roundRect"
  >,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: number,
) {
  const { corner } = uiTheme.frame;
  if (corner === "round") {
    c.roundRect(x, y, w, h, cut);
    return;
  }
  if (corner !== "cut") {
    cornerPoints(w, h, cut)
      .flat()
      .forEach(([px, py], i) => c[i ? "lineTo" : "moveTo"](x + px, y + py));
    c.closePath();
    return;
  }
  c.moveTo(x + cut, y);
  c.lineTo(x + w - cut, y);
  c.lineTo(x + w, y + cut);
  c.lineTo(x + w, y + h - cut);
  c.lineTo(x + w - cut, y + h);
  c.lineTo(x + cut, y + h);
  c.lineTo(x, y + h - cut);
  c.lineTo(x, y + cut);
  c.closePath();
}
