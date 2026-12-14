import { resolveControlStyle, type ControlState } from "@sidereal/ui/theme";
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
