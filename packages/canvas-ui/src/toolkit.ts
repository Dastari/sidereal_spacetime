import { scrollView, type ScrollState } from "./kit/overlays/parts";
import { lessMotion } from "./settings/saved";
import { phoneSize } from "./phone/layout";
import {
  canvasFont,
  watchCanvasFonts,
  type CanvasTypeface,
} from "./typography";
import type { Layer } from "@babylonjs/core/Layers/layer";
import type { PlacedPart } from "./band-layer";
import { contains, overlaps, type Rect } from "./layout";
import { screenPixels } from "@sidereal/render/screen-pixels";
import { measureInk, unite, widenBands } from "./ink";
import {
  createPadInput,
  padEvent,
  padKey,
  type PadCommand,
  type PadWorld,
} from "./gamepad";
import type { ActionId } from "./input/actions";
import { createPadPointer } from "./input/pad-pointer";
import { holdPointer } from "./canvas-overlay";
import {
  arrowDirection,
  nextInDirection,
  type FocusDirection,
} from "./input/focus-direction";
import type { InputHint } from "./kit/display/input-hint";
import { gameCursors } from "./cursors";
import { choiceIndex, choiceLayout, stepValue } from "./glass-controls";
import {
  TextInput,
  type TextCommand,
  type TextEdit,
  type TextKeyboard,
} from "./text-input";
import {
  formatGlassAriaLabel,
  type GlassA11yMeta,
  type GlassInputModality,
} from "./glass-focus";
import { builds, leanOf, onControl } from "./later-builds";
import { drawChosenMark, drawFormedBar } from "./form-marks";
import { canvasPen, type LinePen } from "./line-pen";
import type { HologramPicture } from "./hologram-model";
import { drawGlassMedia, type GlassMediaSource } from "./glass-media";
import {
  cornerPoints,
  panelFrameGeometry,
  themed,
  uiTheme,
  type ControlVariant,
  type PanelForm,
  type ControlStyle,
  type UiSkin,
  withSkin,
  wornSkin,
} from "@sidereal/ui/theme";
import {
  canvasControlState,
  controlAction,
  controlCornerCut,
  outlinePath,
  type CanvasControlState,
} from "./component-state";
/** Compatibility names used by existing HUD compositions; all resolve to shared tokens. */
export const palette: Record<
  "text" | "muted" | "line" | "blue" | "gold" | "red" | "green" | "well",
  string
> = themed(() => ({
  text: uiTheme.colors.text,
  muted: uiTheme.colors.textSecondary,
  line: uiTheme.colors.border,
  blue: uiTheme.colors.primary,
  gold: uiTheme.colors.warning,
  red: uiTheme.colors.danger,
  green: uiTheme.colors.success,
  well: uiTheme.colors.input,
}));
export const rgba = (hex: string, alpha: number) => {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${Math.max(0, Math.min(1, alpha))})`;
};
/** The thin dark line around letters and signs that stand straight on the picture. */
export const halo = () => {
  const { halo: color, haloStrength, haloWidth } = uiTheme.open;
  return { color: rgba(color, haloStrength), width: haloWidth };
};
/** Rim light falling off toward the middle of a lit control. */
const INNER_GLOW = [0.34, 0.2, 0.11, 0.05];
export type PointerAction = {
  x: number;
  y: number;
  button: number;
  shiftKey: boolean;
};
export type CanvasPointerType = "mouse" | "touch" | "pen";
export interface CanvasDialogAction {
  readonly id: string;
  readonly label: string;
  readonly variant?: ControlVariant;
  readonly disabled?: boolean;
  readonly pending?: boolean;
  /** Close the dialog before invoking `action` (default true). */
  readonly dismiss?: boolean;
  readonly action: () => void;
}
export interface CanvasDialogOptions {
  readonly id?: string;
  readonly title: string;
  readonly message: string;
  readonly tone?: "primary" | "danger" | "warning" | "success";
  readonly actions?: readonly CanvasDialogAction[];
  readonly acceptLabel?: string;
  readonly cancelLabel?: string;
  readonly acceptVariant?: ControlVariant;
  readonly onAccept?: () => void;
  readonly onCancel?: () => void;
  /** Re-evaluated on each paint; returning undefined or `valid: false` closes the dialog safely. */
  readonly read?: () =>
    | {
        title?: string;
        message?: string;
        pending?: boolean;
        acceptDisabled?: boolean;
        valid?: boolean;
        actions?: readonly CanvasDialogAction[];
      }
    | undefined;
  readonly dismissOnBackdrop?: boolean;
  readonly dismissible?: boolean;
  readonly touch?: boolean;
  readonly returnFocus?: string;
}
function dialogWidth(width: number) {
  const margin = Math.min(12, Math.max(4, Math.floor(width * 0.03)));
  return Math.max(1, Math.min(430, width - margin * 2));
}

export function dialogLayout(
  width: number,
  height: number,
  actionCount: number,
  touch = false,
  lines = 3,
) {
  const count = Math.max(1, actionCount);
  const marginY = Math.min(9, Math.max(4, Math.floor(height * 0.03)));
  const w = dialogWidth(width);
  const stacked = count > 2 || (count > 1 && w < 316);
  const desiredButtonH = touch || width < 480 ? 44 : 38;
  const gap = stacked ? 8 : 10;
  const desiredButtonsH = stacked
    ? count * desiredButtonH + (count - 1) * gap
    : desiredButtonH;
  // Leave the full warning above the actions, especially on narrow screens.
  const preferredH = 60 + Math.max(2, lines) * 22 + 16 + desiredButtonsH + 16;
  const h = Math.max(1, Math.min(preferredH, height - marginY * 2));
  const panel: Rect = {
    x: (width - w) / 2,
    y: (height - h) / 2,
    w,
    h,
  };
  const buttonH = Math.max(
    24,
    Math.min(
      desiredButtonH,
      Math.floor(
        (h - 76 - (stacked ? (count - 1) * gap : 0)) / (stacked ? count : 1),
      ),
    ),
  );
  const buttonsH = stacked ? count * buttonH + (count - 1) * gap : buttonH;
  const footerTop = panel.y + panel.h - 16 - buttonsH;
  const body: Rect = {
    x: panel.x + 17,
    y: panel.y + 60,
    w: Math.max(0, w - 34),
    h: Math.max(0, footerTop - (panel.y + 60) - 12),
  };
  const innerW = Math.max(1, w - 32);
  const buttons: Rect[] = stacked
    ? Array.from({ length: count }, (_, i) => ({
        x: panel.x + 16,
        y: footerTop + i * (buttonH + gap),
        w: innerW,
        h: buttonH,
      }))
    : Array.from({ length: count }, (_, i) => {
        const bw = (innerW - (count - 1) * gap) / count;
        return {
          x: panel.x + 16 + i * (bw + gap),
          y: footerTop,
          w: bw,
          h: buttonH,
        };
      });
  return { panel, body, buttons, stacked };
}
type Confirmation = { title: string; message: string; accept: string };
/** A whole grid is one Tab stop. Its spatial order includes offscreen cells. */
export interface GridNavigation {
  enter: (backward: boolean) => void;
  key: (code: string) => boolean;
  hint: string;
}
type Hit = {
  /** A page of its own lies in this frame and takes the pointer. */
  guest?: InputGuest;
  /** Where it would be if its scroll area showed everything. Set for a control
   * that is scrolled out of sight, so the arrow keys still find it. */
  home?: Rect;
  grid?: GridNavigation;
  /** A field with a list below it: A takes the marked line, X types. */
  picks?: boolean;
  skipTab?: boolean;
  a11y?: GlassA11yMeta;
  confirmation?: Confirmation & { run: () => void; skin?: UiSkin };
  id: string;
  rect: Rect;
  label: string;
  disabled?: boolean;
  action?: (event?: PointerAction) => void;
  context?: (event: PointerAction) => void;
  /** Drag stays available. Tap or keyboard/controller activation opens the item's actions. */
  actionsOnActivate?: boolean;
  press?: () => void;
  change?: (value: number) => void;
  value?: number;
  choices?: {
    skin?: UiSkin;
    labels: readonly string[];
    selected: number;
    choose: (index: number) => void;
  };
  edit?: TextEdit;
  /** A pointer press runs the control without moving keyboard focus to it. */
  keepFocus?: boolean;
  /** Which directions a controller sends as arrow keys instead of moving focus. */
  pad?: "slider" | "choice" | "grid";
  drag?: (dx: number, dy: number) => void;
  /** The same with Shift or the middle button held, where a plain drag does something else: it moves
   * a view that the other one turns. */
  slide?: (dx: number, dy: number) => void;
  drop?: (x: number, y: number) => void;
  cancel?: () => void;
  /** Names what lies under the pointer, for one control that shows many things: it is painted again
   * when that changes. Read it as `CanvasUI.under`. */
  part?: (x: number, y: number) => string | undefined;
  /** Keyboard behaviour while focused. Return true when the key was used. */
  key?: (event: CanvasKey) => boolean;
  /** Wheel behaviour under the pointer. Return true when the scroll was used. */
  wheel?: (dy: number, dx: number) => boolean;
  /** An opaque backing: a wheel over it must not reach a control underneath. */
  surface?: boolean;
  /** Browser cursor for handles whose direction matters, such as a splitter. */
  cursor?: string;
  /** The same while it is dragged. Without one the pointer shows that something is held. */
  dragCursor?: string;
};
/** The part of a key press that a canvas control may act on. */
export interface CanvasKey {
  readonly key: string;
  readonly code: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly repeat: boolean;
}
/** A panel painted above every window. The caller owns whether it is open and
 * submits it again on each paint; leaving it out closes it. */
export type OverlayDismissReason = "escape" | "outside" | "blur";
/** What belongs to a ship or a station, and what belongs to the player: bag, chat, map, settings. */
export interface WindowLooks {
  readonly place: UiSkin;
  readonly own: UiSkin;
}
export interface CanvasOverlay {
  readonly id: string;
  readonly rect: Rect;
  readonly draw: () => void;
  /** Escape, a press outside or lost window focus. Clear the caller's open state.
   * An overlay submitted again afterwards stays open, so a dialog can ask first. */
  readonly dismiss: (reason: OverlayDismissReason) => void;
  /** False for tooltips and toasts: they never take the pointer or keyboard. */
  readonly capture?: boolean;
  /** With `capture: false`, keep this layer's own controls usable while the rest
   * of the screen stays usable too: a toast action or a sheet beside the page. */
  readonly interactive?: boolean;
  /** Paint above every other overlay. For toasts. */
  readonly above?: boolean;
  /** Dim and block everything underneath. */
  readonly backdrop?: boolean;
  /** Focus this control when the overlay first opens. */
  readonly initialFocus?: string;
  /** Areas outside `rect` whose controls keep working while this is open, such
   * as the other titles of a menu bar. */
  readonly within?: readonly Rect[];
  /** Keys the focused control did not use. Return true when the key was used. */
  readonly key?: (event: CanvasKey) => boolean;
  /** Wheel over this surface that no inner control used. */
  readonly wheel?: (dy: number, dx: number) => boolean;
  /** Fade in, or slide in from an edge, and leave the same way. `draw` then runs
   * for a moment after closing, so it must not read state the close cleared. */
  readonly motion?:
    "fade" | { from: "top" | "right" | "bottom" | "left"; distance: number };
}
/** Options for a canvas text field. All text is drawn by the canvas. */
export interface CanvasInputOptions {
  submit?: () => void;
  disabled?: boolean;
  clearOnEscape?: boolean;
  step?: { min: number; max: number };
  placeholder?: string;
  /** Focusable, selectable and copyable, but not editable. */
  readOnly?: boolean;
  /** Draw bullets, and keep the value away from the clipboard. */
  masked?: boolean;
  invalid?: boolean;
  /** Draw the text only. The caller draws the frame around `rect`. */
  frameless?: boolean;
  /** Text area inside `rect`. Presses anywhere in `rect` still place the caret. */
  content?: Rect;
  multiline?: boolean;
  /** Multi-line only: Enter submits and Shift+Enter adds a line. */
  submitOnEnter?: boolean;
  lineHeight?: number;
  size?: number;
  face?: CanvasTypeface;
  color?: string;
  align?: "left" | "center" | "right";
  accept?: (text: string) => string;
  literal?: (character: string) => boolean;
  /** Keyboard a phone should open. */
  keyboard?: TextKeyboard;
  /** Keys the field wants before text editing sees them. */
  key?: (event: CanvasKey) => boolean;
  pad?: "slider" | "choice" | "grid";
  a11y?: Partial<GlassA11yMeta>;
}
export type FieldFrameState = {
  focused?: boolean;
  hovered?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  tone?: "danger" | "warning" | "success";
};
type LiveOverlay = CanvasOverlay & {
  returnFocus: string;
  returnKeyboard: boolean;
  start: number;
  end: number;
  openedAt: number;
};
const OVERLAY_ENTER_MS = 150,
  OVERLAY_LEAVE_MS = 110;
/** Repaint and skip telemetry for CanvasUI performance verification. */
export interface CanvasUIPaintMetrics {
  readonly repaints: number;
  readonly skippedUnchanged: number;
  readonly textureUploads: number;
  /** Full-panel uploads (`CanvasUI.send` without a partial clip rect). */
  readonly fullTextureUploads?: number;
  /** Paint passes where the interface had nothing left to paint or upload. */
  readonly idlePaintChecks?: number;
  /** Paints of the marks under the panels, which are not counted above. */
  readonly markPaints?: number;
  /** Parts painted alone: `repaint`. */
  readonly pieces?: number;
  /** Bytes of canvas sent to the graphics card, for panels and marks. */
  readonly uploadedBytes?: number;
  readonly panelPixels?: number;
  readonly markPixels?: number;
  /** Time spent on the interface since the start, also for looking whether
   * anything changed. */
  readonly paintMs?: number;
  /** What made it paint, and how often. Names of the code only, never what a player sees or writes. */
  readonly causes?: ReadonlyMap<string, number>;
}
/** A part of the last picture, with its place in the lists of that picture. */
interface Widget {
  readonly id: string;
  readonly order: number;
  readonly draw: () => void;
  readonly skin?: UiSkin;
  readonly begin: NonNullable<
    ReturnType<ReturnType<typeof measureInk>["setting"]>
  >;
  from: number;
  to: number;
  hit: number;
  hits: number;
  panel: number;
  panels: number;
  region: number;
  regions: number;
  paintedAt: number;
  /** When it is painted again. */
  due?: number;
}
const MAX_VISUAL_STATE_DEPTH = 32;
const MAX_MEASURE_CACHE_ENTRIES = 1024;
function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function visualStateEqualInternal(
  prev: unknown,
  next: unknown,
  depth: number,
  stackA: object[],
  stackB: object[],
): boolean {
  if (Object.is(prev, next)) return true;
  // Function references (callbacks/handlers) do not affect rendered pixels;
  // presence vs absence still matters (e.g. optional action enabling a button).
  if (typeof prev === "function" && typeof next === "function") return true;
  if (
    prev === null ||
    next === null ||
    typeof prev !== "object" ||
    typeof next !== "object"
  ) {
    return false;
  }
  if (depth >= MAX_VISUAL_STATE_DEPTH) return false;
  const indexA = stackA.indexOf(prev);
  const indexB = stackB.indexOf(next);
  if (indexA !== -1 || indexB !== -1) {
    return indexA !== -1 && indexA === indexB;
  }
  const prevIsArray = Array.isArray(prev);
  if (prevIsArray !== Array.isArray(next)) return false;
  if (prevIsArray) {
    const a = prev as readonly unknown[];
    const b = next as readonly unknown[];
    if (a.length !== b.length) return false;
    stackA.push(prev);
    stackB.push(next);
    let equal = true;
    for (let i = 0; i < a.length; i++) {
      if (!visualStateEqualInternal(a[i], b[i], depth + 1, stackA, stackB)) {
        equal = false;
        break;
      }
    }
    stackA.pop();
    stackB.pop();
    return equal;
  }
  if (prev instanceof Date || next instanceof Date) {
    return (
      prev instanceof Date &&
      next instanceof Date &&
      Object.is(prev.getTime(), next.getTime())
    );
  }
  if (prev instanceof RegExp || next instanceof RegExp) {
    return (
      prev instanceof RegExp &&
      next instanceof RegExp &&
      prev.source === next.source &&
      prev.flags === next.flags
    );
  }
  if (ArrayBuffer.isView(prev) || ArrayBuffer.isView(next)) {
    if (
      !ArrayBuffer.isView(prev) ||
      !ArrayBuffer.isView(next) ||
      prev.constructor !== next.constructor ||
      prev.byteLength !== next.byteLength
    ) {
      return false;
    }
    const bytesA = new Uint8Array(
      prev.buffer,
      prev.byteOffset,
      prev.byteLength,
    );
    const bytesB = new Uint8Array(
      next.buffer,
      next.byteOffset,
      next.byteLength,
    );
    for (let i = 0; i < bytesA.length; i++) {
      if (bytesA[i] !== bytesB[i]) return false;
    }
    return true;
  }
  if (prev instanceof Set || next instanceof Set) {
    if (
      !(prev instanceof Set) ||
      !(next instanceof Set) ||
      prev.size !== next.size
    ) {
      return false;
    }
    for (const value of prev) {
      if (!next.has(value)) return false;
    }
    return true;
  }
  if (prev instanceof Map || next instanceof Map) {
    if (
      !(prev instanceof Map) ||
      !(next instanceof Map) ||
      prev.size !== next.size
    ) {
      return false;
    }
    stackA.push(prev);
    stackB.push(next);
    let equal = true;
    for (const [key, value] of prev) {
      if (
        !next.has(key) ||
        !visualStateEqualInternal(
          value,
          next.get(key),
          depth + 1,
          stackA,
          stackB,
        )
      ) {
        equal = false;
        break;
      }
    }
    stackA.pop();
    stackB.pop();
    return equal;
  }
  if (!isPlainObject(prev) || !isPlainObject(next)) return false;
  if (Object.getPrototypeOf(prev) !== Object.getPrototypeOf(next)) return false;
  const a = prev as Record<string, unknown>;
  const b = next as Record<string, unknown>;
  stackA.push(prev);
  stackB.push(next);
  let equal = true;
  let prevCount = 0;
  for (const key in a) {
    if (!Object.prototype.hasOwnProperty.call(a, key)) continue;
    prevCount++;
    if (
      !Object.prototype.hasOwnProperty.call(b, key) ||
      !visualStateEqualInternal(a[key], b[key], depth + 1, stackA, stackB)
    ) {
      equal = false;
      break;
    }
  }
  if (equal) {
    let nextCount = 0;
    for (const key in b) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) continue;
      nextCount++;
    }
    if (prevCount !== nextCount) equal = false;
  }
  stackA.pop();
  stackB.pop();
  return equal;
}
/**
 * Fast, deterministic structural equality for CanvasUI state objects.
 * Compares all non-function data deeply (NaN- and bigint-safe via Object.is,
 * with strict cycle and depth guards) while ignoring function reference identity
 * so freshly allocated callback closures alone do not force repaints.
 */
export function visualStateEqual(prev: unknown, next: unknown): boolean {
  if (Object.is(prev, next)) return true;
  if (typeof prev === "function" && typeof next === "function") return true;
  return visualStateEqualInternal(prev, next, 0, [], []);
}
/** CPU raster backing texture, composited by Babylon in the sole visible WebGL canvas. */
/** A DOM text field or editable element owns its key presses. */
export function isEditableTarget(target: EventTarget | null) {
  if (!target || typeof (target as Element).tagName !== "string") return false;
  const element = target as HTMLElement;
  return (
    element.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName)
  );
}
interface SurfaceTexture {
  getContext: () => unknown;
  scaleTo: (width: number, height: number) => void;
  /** Send the canvas to the graphics card, or only `part` of it, in pixels. */
  send: (part?: Rect, bottomUp?: Uint8ClampedArray) => void;
  dispose: () => void;
  hasAlpha: boolean;
}
interface SurfaceLayer {
  texture: SurfaceTexture;
  /** Only its bands are drawn, or instead of them some parts at another place. */
  layer: Layer & { bands?: readonly Rect[]; placed?: readonly PlacedPart[] };
}
/** What the interface needs of the place it is on: the canvas of the page, or
 * the glass of a screen in the world, which has no element of its own. */
type Listens = Pick<HTMLElement, "addEventListener" | "removeEventListener">;
/** The page lies on a screen in the world, where the player's monitor has few
 * pixels for it. The limit holds for every part of the kit. */
export interface CanvasScreen {
  /** A text screen: frames of double lines, and lists that are typed out. */
  readonly text?: boolean;
  /** No text is drawn smaller than this. */
  readonly least: number;
  /** For tests: a text that asked for less, and one that lost letters. */
  small?(text: string, size: number): void;
  cut?(text: string): void;
}
interface SurfaceHologram {
  isEnabled: boolean;
  /** The shaders are there. */
  ready(): boolean;
  /** Draws it from now on, in an interface of this size, and tells the bytes that were sent. */
  show(picture: HologramPicture, width: number, height: number): number;
  hide(): void;
  dispose(): void;
}
interface SurfaceLines {
  readonly pen: LinePen & { clear(): void };
  isEnabled: boolean;
  /** Sends the lines of an interface of this size, and tells the bytes. */
  send(width: number, height: number): number;
  dispose(): void;
}
/** Where an interface is painted instead of straight on its canvas; see
 * `sceneSurface`. */
export type CanvasSurface = (
  paint: () => void,
  dispose: () => void,
) => Pick<SurfaceLayer, "texture"> & {
  /** A screen in the world has a glass instead of a layer. */
  layer?: Layer;
  /** A second canvas under the first one, for `CanvasUI.marks`. */
  marks?: SurfaceLayer;
  /** Lines under the marks, for `CanvasMarks.lines`. */
  lines?: SurfaceLines;
  /** One hologram under the panels, for `CanvasUI.hologram`. */
  hologram?: SurfaceHologram;
  /** True when the 3D camera transform changed since the previous painted frame. */
  cameraMoved?(): boolean;
  /** Gives the counters of the interface to the capture of a performance report. */
  measure?(read: () => CanvasUIPaintMetrics): void;
  stop(): void;
};
/** Drawings that follow the world, such as aim lines and markers. They change
 * with every movement of the pointer or the ship and take no clicks, so they
 * have a canvas of their own under the panels: the panels are painted again
 * only when they change themselves. */
export interface CanvasMarks {
  /** Changes when the marks must be painted again; empty for no marks. */
  revision(): string;
  draw(): void;
  /** All marks of now, while each of them stays as it is and only goes along with the world. Then
   * each is painted once and put at its places by the graphics card. Nothing: use `revision`. */
  moving?(): readonly MovingMark[] | undefined;
  /** Lines and areas under the marks that reach over the view and turn with the
   * ship. A scene draws them itself, so a turn sends no part of a canvas. */
  lines?: { revision(): string; draw(pen: LinePen): void };
}

/** A mark that is painted alone, with its middle in interface pixels. */
export interface MovingMark {
  readonly id: string;
  /** Changes when it looks different, wherever it stands. */
  readonly look: string;
  readonly x: number;
  readonly y: number;
  /** It always stands on whole pixels of the screen. Others are painted at their exact place as soon as
   * they are slow enough for the eye to see a difference. */
  readonly whole?: boolean;
  draw(): void;
}
/** So far does a mark move from one picture to the next, in pixels of the screen, when half a pixel
 * more or less cannot be seen. Placed on whole pixels it stays as sharp as it was painted. */
const FAST = 2;
/** What a mark was painted as, and its part of the canvas. */
interface PaintedMark {
  readonly x: number;
  readonly y: number;
  /** Left out where it has none for itself: then it is painted again when it moves. */
  readonly from?: Rect;
  /** In the last picture. */
  lastX: number;
  lastY: number;
}

/** Takes the input of whoever uses a thing in the world through the interface. */
export interface InputThrough {
  pointer(
    kind: "move" | "down" | "up" | "leave",
    e: Pick<PointerEvent, "clientX" | "clientY" | "button">,
  ): void;
  /** `by`: how far to scroll, in interface pixels. */
  wheel(e: Pick<WheelEvent, "clientX" | "clientY">, by: number): void;
  /** False: it has no use for this key. */
  key(e: KeyboardEvent): boolean;
  /** A button of the controller, all but the one for the menu. */
  pad?(command: PadCommand): void;
  cursor(): string;
}
/** A page of its own in a frame of a window: it has the pointer while that is over it,
 * and no keys. */
export type InputGuest = Omit<InputThrough, "key" | "pad">;
/** The same for a page on a glass in the world that is used without going close. */
export interface InputNear extends InputGuest {
  /** The pointer is on it, and nothing stands before it. */
  at(e: Pick<PointerEvent, "clientX" | "clientY">): boolean;
}
export class CanvasUI {
  readonly texture: SurfaceTexture;
  readonly layer?: Layer;
  /** Where controls draw. While the marks are painted, that is their canvas. */
  ctx: CanvasRenderingContext2D;
  width = 1;
  height = 1;
  private requestedScale = 1;
  phonePage = false;
  get scale() {
    return (
      this.phone?.pageScale(this.requestedScale, this.phonePage) ??
      this.requestedScale
    );
  }
  set scale(value: number) {
    this.requestedScale = value;
  }
  phone?: typeof import("./phone");
  private loadingPhone = false;
  private touched =
    globalThis.matchMedia?.("(pointer: coarse)").matches ?? false;
  private usePhoneLayout(w: number, h: number) {
    return (this.touched && phoneSize(w, h)) || (this.compact && w < 700);
  }
  private selectLayout(w: number, h: number) {
    if (this.onGlass || (this.scopedInput && !this.allowPhone)) return;
    if (!this.usePhoneLayout(w, h)) {
      this.phone = undefined;
      return;
    }
    if (this.phone || this.loadingPhone) return;
    this.loadingPhone = true;
    void import("./phone")
      .then((layout) => {
        this.loadingPhone = false;
        if (
          !this.disposed &&
          this.usePhoneLayout(this.canvas.clientWidth, this.canvas.clientHeight)
        ) {
          this.phone = layout;
          // Sizes and key marks as for a thumb, before the first touch too.
          if (this.touched) this.pointerType = "touch";
          this.invalidate();
        }
      })
      .catch(() => {
        /* Keep the current input path if the optional chunk is unavailable. */
      });
  }
  opacity = 0.94;
  hits: Hit[] = [];
  panels: Rect[] = [];
  focus = "";
  hover = "";
  keyboard = false;
  inputModality: GlassInputModality = "pointer";
  /** Until the first press: what the device says of itself. */
  pointerType: CanvasPointerType = this.touched ? "touch" : "mouse";
  /** What a player presses for an action of the game, on the device in use. */
  actionHints?: (id: ActionId) => readonly InputHint[];
  /** Who has the controller while no window is open. */
  padWorld?: PadWorld;
  /** Runs at the start of a controller poll in which a button changed. */
  beforePadButton?: () => void;
  private textInput?: TextInput;
  private get typing() {
    return (this.textInput ??= new TextInput(this));
  }
  /** The on-screen keyboard, for a controller. */
  textKeyboard?: {
    /** A controller confirmed a field. False keeps the ordinary Enter of the field. */
    open(id: string): boolean;
    /** Buttons that type while it is open. False: not taken. */
    pad(command: PadCommand): boolean;
    /** Queues its overlay, once in every paint. */
    draw(): void;
  };
  private dialog?:
    | {
        kind: "confirmation";
        scroll?: ScrollState;
        trigger: string;
        keyboard: boolean;
        rect?: Rect;
      }
    | {
        kind: "managed";
        scroll?: ScrollState;
        options: CanvasDialogOptions;
        trigger: string;
        keyboard: boolean;
        rect?: Rect;
        pending?: boolean;
        dismissible?: boolean;
        dismissOnBackdrop?: boolean;
      };
  private actionMenu?: { rect: Rect; dismiss: () => void; items: Hit[] };
  hasDialog() {
    return !!this.dialog;
  }
  hasActionMenu() {
    return !!this.actionMenu;
  }
  hasOverlay() {
    return !!(
      this.dialog ||
      this.actionMenu ||
      this.picker ||
      this.topOverlay()
    );
  }
  private overlayQueue: CanvasOverlay[] = [];
  private overlays: LiveOverlay[] = [];
  private topOverlay() {
    return this.overlays?.at(-1);
  }
  /** Submit an open overlay during draw. Nested overlays may be submitted while
   * another overlay draws, for example a list inside a sheet. */
  overlay(options: CanvasOverlay) {
    const skin = wornSkin();
    // It is painted after its window and wears the same.
    this.overlayQueue.push(
      skin === this.skin
        ? options
        : { ...options, draw: () => withSkin(skin, options.draw) },
    );
  }
  /** Paints a window, and what it opens, in the look of its kind. */
  dress<T>(kind: keyof WindowLooks, paint: () => T): T {
    return this.looks
      ? withSkin(this.looks[kind] ?? this.skin, paint)
      : paint();
  }
  /** True when nothing should move on its own. */
  still() {
    return this.reducedMotion?.() ?? false;
  }
  private floats: { rect: Rect; start: number; end: number }[] = [];
  private leaving: { overlay: LiveOverlay; at: number }[] = [];
  /** Controls that currently accept keyboard focus: those of the top overlay, if any. */
  private reachableHits() {
    const top = this.topOverlay();
    return top ? this.hits.slice(top.start, top.end) : this.hits;
  }
  /** The topmost control at a point. Covered controls behind an open overlay do
   * not react, except in the areas that overlay leaves open. */
  private hitAt(x: number, y: number) {
    const open = this.dialog || !this.overlays?.length ? [] : this.overlays;
    const blocking = open.map((o) => !!o.backdrop).lastIndexOf(true);
    const floor = open[Math.max(0, blocking)]?.start ?? 0;
    for (let i = this.hits.length - 1; i >= 0; i--) {
      if (!contains(this.hits[i].rect, x, y)) continue;
      return i >= floor || (blocking < 0 && this.opened(open, x, y))
        ? this.hits[i]
        : undefined;
    }
  }
  private opened(open: readonly LiveOverlay[], x: number, y: number) {
    return open.some((o) => o.within?.some((r) => contains(r, x, y)));
  }
  private paintLayer(
    { motion, draw, backdrop }: CanvasOverlay,
    /** 0 hidden, 1 settled. */
    progress: number,
  ) {
    const c = this.ctx;
    if (backdrop) {
      c.save();
      c.globalAlpha = progress;
      c.fillStyle = rgba(uiTheme.surface.scrim, 0.67);
      c.fillRect(0, 0, this.width, this.height);
      c.restore();
    }
    c.save();
    if (progress < 1) {
      // Ease out: quick to arrive, soft to settle.
      const travel = (1 - progress) ** 3;
      if (typeof motion === "object") {
        const { from, distance } = motion;
        const d = travel * distance;
        c.translate(
          from === "left" ? -d : from === "right" ? d : 0,
          from === "top" ? -d : from === "bottom" ? d : 0,
        );
        // A long slide reads as movement; a short one needs the fade.
        if (distance < 60) c.globalAlpha = progress;
      } else c.globalAlpha = progress;
    }
    draw();
    c.restore();
  }
  private paintOverlays() {
    this.floats = [];
    if (
      !this.overlayQueue?.length &&
      !this.overlays?.length &&
      !this.leaving?.length
    )
      return;
    const previous = this.overlays ?? [];
    const live: LiveOverlay[] = [];
    const now = performance.now();
    const still = this.still();
    const parted = previous.filter(
      (o) => !this.overlayQueue?.some((q) => q.id === o.id),
    );
    const paint = (item: CanvasOverlay) => {
      const start = this.hits.length;
      const known = previous.find((o) => o.id === item.id);
      if (item.capture === false && !item.interactive) {
        const panels = this.panels.length;
        this.paintLayer(item, 1);
        this.hits.length = start;
        this.panels.length = panels;
        return;
      }
      // Its own surface stops presses between controls from reaching the window below.
      this.panels.push(item.rect);
      this.hits.push({
        id: item.id + "-surface",
        label: "",
        rect: item.rect,
        skipTab: true,
        surface: true,
        wheel: item.wheel,
        action: () => {},
      });
      if (item.capture === false) {
        this.paintLayer(item, 1);
        this.floats.push({ rect: item.rect, start, end: this.hits.length });
        return;
      }
      // A menu command may open a sheet in the same frame. Focus then returns to
      // what opened the menu, not to the command that no longer exists.
      const heir =
        !known && !this.hits.some((h) => h.id === this.focus)
          ? parted[0]
          : undefined;
      const entry: LiveOverlay = {
        ...item,
        start,
        end: start,
        openedAt: known?.openedAt ?? now,
        returnFocus: (known ?? heir)?.returnFocus ?? this.focus,
        returnKeyboard: (known ?? heir)?.returnKeyboard ?? this.keyboard,
      };
      live.push(entry);
      const progress =
        item.motion && !still
          ? Math.min(1, (now - entry.openedAt + 16) / OVERLAY_ENTER_MS)
          : 1;
      if (progress < 1) this.dirty = this.fluid = true;
      this.paintLayer(item, progress);
      entry.end = this.hits.length;
      if (!known) {
        this.focus =
          item.initialFocus ??
          (this.keyboard
            ? (this.hits.slice(start).find((h) => !h.disabled && !h.skipTab)
                ?.id ?? "")
            : "");
        // The focus ring belongs to this frame's controls; paint it next frame.
        if (this.focus) this.dirty = true;
      }
    };
    const above: CanvasOverlay[] = [];
    // The queue grows while a parent overlay draws its children.
    for (let i = 0; i < (this.overlayQueue?.length ?? 0); i++) {
      const item = this.overlayQueue[i];
      if (item.above) above.push(item);
      else paint(item);
    }
    // Those above are painted last, and are not closed because of that.
    const closed = previous.filter(
      (o) => ![...live, ...above].some((l) => l.id === o.id),
    );
    this.paintLeaving(closed, live, now, still);
    above.forEach(paint);
    this.overlayQueue = [];
    this.overlays = live;
    if (closed.length) {
      const { returnFocus, returnKeyboard } = closed[0];
      if (this.dialog) {
        // The command opened a dialog, which owns focus until it closes.
        if (!this.hits.some((h) => h.id === this.dialog!.trigger)) {
          this.dialog.trigger = returnFocus;
          this.dialog.keyboard = returnKeyboard;
        }
      } else if (!this.reachableHits().some((h) => h.id === this.focus)) {
        this.focus = returnFocus;
        this.keyboard = returnKeyboard;
      }
      this.dirty = true;
    }
  }
  /** Closed overlays with motion fade out as pictures, without any controls. */
  private paintLeaving(
    closed: readonly LiveOverlay[],
    live: readonly LiveOverlay[],
    now: number,
    still: boolean,
  ) {
    const queue = still
      ? []
      : [
          ...(this.leaving ?? []),
          ...closed
            .filter((o) => o.motion)
            .map((overlay) => ({ overlay, at: now })),
        ].filter(
          ({ overlay, at }) =>
            now - at < OVERLAY_LEAVE_MS &&
            !live.some((l) => l.id === overlay.id),
        );
    this.leaving = queue;
    if (!queue.length) return;
    const hits = this.hits.length,
      panels = this.panels.length,
      pending = this.overlayQueue.length;
    for (const { overlay, at } of queue)
      this.paintLayer(overlay, 1 - (now - at + 8) / (OVERLAY_LEAVE_MS + 8));
    this.hits.length = hits;
    this.panels.length = panels;
    this.overlayQueue.length = pending;
    this.dirty = this.fluid = true;
  }
  /** Close overlays above `keep` (all of them by default), topmost first. */
  private dismissOverlays(reason: OverlayDismissReason, keep = 0) {
    for (const item of this.overlays.slice(keep).reverse())
      item.dismiss(reason);
    this.invalidate();
  }
  /** Open a blocking canvas dialog above windows and menus; restores focus on close. */
  openDialog(options: CanvasDialogOptions) {
    if (this.actionMenu) {
      const menu = this.actionMenu;
      this.actionMenu = undefined;
      menu.dismiss();
    }
    if (this.picker) this.picker = undefined;
    const trigger = options.returnFocus ?? this.focus;
    const keyboard = this.keyboard;
    const actions = this.resolveDialogActions(options);
    const preferred =
      actions.find((a) => !a.disabled && !a.pending && a.id === "cancel") ??
      actions.find(
        (a) =>
          !a.disabled &&
          !a.pending &&
          a.dismiss !== false &&
          a.variant !== "danger",
      ) ??
      actions.find((a) => !a.disabled && !a.pending);
    this.dialog = {
      kind: "managed",
      options,
      trigger,
      keyboard,
      dismissOnBackdrop: !!options.dismissOnBackdrop,
      dismissible: options.dismissible ?? true,
    };
    this.focus = preferred ? "dialog-" + preferred.id : "";
    this.keyboard = true;
    this.invalidate();
  }
  private resolveDialogActions(
    options: CanvasDialogOptions,
    live?: ReturnType<NonNullable<CanvasDialogOptions["read"]>>,
  ): readonly CanvasDialogAction[] {
    if (live?.actions) return live.actions;
    if (options.actions) return options.actions;
    const pending = !!live?.pending;
    const list: CanvasDialogAction[] = [];
    if (options.cancelLabel !== "" || !options.onAccept) {
      list.push({
        id: "cancel",
        label: options.cancelLabel ?? (options.onAccept ? "Cancel" : "Close"),
        variant: "secondary",
        disabled: pending,
        action: () => options.onCancel?.(),
      });
    }
    if (options.onAccept) {
      list.push({
        id: "accept",
        label: options.acceptLabel ?? "Confirm",
        variant:
          options.acceptVariant ??
          (options.tone === "danger" ? "danger" : "primary"),
        disabled: pending || !!live?.acceptDisabled,
        pending,
        action: options.onAccept,
      });
    }
    return list;
  }
  /** Limit input to an overlay until the next paint rebinds its current actions. */
  captureActionMenu(rect: Rect, start: number, dismiss: () => void) {
    const items = this.hits.slice(start).filter((h) => !h.disabled && h.action);
    const menu = { rect, dismiss, items };
    this.actionMenu = menu;
    // A second activation between paints, or a callback held across an
    // inventory revision, must not run the previous set of actions.
    for (const hit of items) {
      const run = hit.action!;
      hit.action = () => {
        if (this.actionMenu === menu) run();
      };
    }
    if (!items.some((h) => h.id === this.focus))
      this.focus = this.keyboard ? (items[0]?.id ?? "") : "";
  }
  releaseActionMenu() {
    this.actionMenu = undefined;
    this.invalidate();
  }
  private controller?: ReturnType<typeof createPadInput>;
  private firstGrid() {
    if (this.modal || this.dialog || this.picker || this.actionMenu) return;
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const hit = this.hits[i];
      if (hit.grid && !hit.disabled) return hit.grid;
    }
  }
  gridHint() {
    if (!this.keyboard || this.dialog || this.picker || this.actionMenu) return;
    return this.hits.find((h) => h.id === this.focus && !h.disabled)?.grid
      ?.hint;
  }
  /** What a button of the controller does here. */
  padCommand(command: PadCommand) {
    if (
      this.active ||
      this.canvas.closest("[inert]") ||
      (isEditableTarget(document.activeElement) && !this.typing.owns())
    )
      return;
    if (this.textKeyboard?.pad(command)) {
      this.inputModality = "gamepad";
      this.invalidate();
      return;
    }
    if (
      this.through?.pad &&
      command !== "menu" &&
      !(this.actionMenu || this.dialog || this.picker || this.topOverlay())
    ) {
      this.inputModality = "gamepad";
      this.through.pad(command);
      return;
    }
    const hit = this.hits.find((h) => h.id === this.focus && !h.disabled);
    const direction = ["up", "down", "left", "right"].includes(command)
      ? (command as FocusDirection)
      : undefined;
    if (
      !this.blocked() &&
      command !== "menu" &&
      command !== "next" &&
      command !== "previous"
    ) {
      // A window that leaves the world in view is not modal, but is open.
      if (this.padWorld && !this.padWorld.owns()) {
        const code = padKey(command, "grid", true).code;
        if (command === "back") this.key(padEvent("Escape"));
        // A talk and a film answer the same keys on every device.
        else if (code && this.shortcut(code)) this.invalidate();
        else if (direction || command === "confirm") {
          this.inputModality = "gamepad";
          this.focusFirst();
        }
        return;
      }
      if (direction) {
        const grid = this.firstGrid();
        if (grid) {
          this.keyboard = true;
          grid.enter(false);
          this.invalidate();
        }
      }
      return;
    }
    if (
      command === (hit?.picks ? "alternate" : "confirm") &&
      hit?.edit &&
      !this.dialog &&
      !this.picker &&
      !this.actionMenu &&
      this.textKeyboard?.open(hit.id)
    ) {
      this.inputModality = "gamepad";
      this.invalidate();
      return;
    }
    if (command === "alternate" && !hit?.grid && hit?.context) {
      this.inputModality = "gamepad";
      this.key(padEvent("ContextMenu"));
      return;
    }
    // Route through this canvas only. The world never receives synthetic keys.
    const own = this.dialog || this.picker || this.actionMenu;
    // Confirm belongs to the overlay when it tracks its own choice without focus.
    const confirm = command === "confirm" && !hit;
    if (
      !own &&
      (confirm || ["up", "down", "left", "right"].includes(command))
    ) {
      const code = confirm
        ? "Enter"
        : "Arrow" + command[0].toUpperCase() + command.slice(1);
      const event = {
        key: code,
        code,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        repeat: false,
      };
      if (hit?.key?.(event) || this.topOverlay()?.key?.(event)) {
        this.inputModality = "gamepad";
        this.keyboard = true;
        this.invalidate();
        return;
      }
      // A whole screen says what Enter does before anything is chosen, like Play.
      if (confirm && this.modal && this.shortcut("Enter")) {
        this.inputModality = "gamepad";
        this.invalidate();
        return;
      }
    }
    if (
      !own &&
      direction &&
      (!hit || (hit.edit && !hit.edit.step && !hit.grid && !hit.pad))
    ) {
      this.inputModality = "gamepad";
      this.moveFocus(direction);
      return;
    }
    const { code, shiftKey } = padKey(
      command,
      this.picker || this.actionMenu
        ? "popup"
        : hit?.grid
          ? "grid"
          : (hit?.pad ??
            (hit?.choices || hit?.edit?.step
              ? "choice"
              : hit?.change
                ? "slider"
                : hit?.edit
                  ? "field"
                  : "button")),
      !!hit,
    );
    if (!code) return;
    this.inputModality = "gamepad";
    if (code === "Tab" || hit?.grid) this.keyboard = true;
    this.key(padEvent(code, shiftKey), true);
  }
  private stops() {
    return this.reachableHits().filter(
      (h) =>
        !h.disabled &&
        !h.skipTab &&
        (!h.drag || !!h.action || !!h.key) &&
        // Not under another window.
        (!!h.home ||
          this.hitAt(h.rect.x + h.rect.w / 2, h.rect.y + h.rect.h / 2)?.id ===
            h.id),
    );
  }
  private setFocus(hit: Hit) {
    this.focus = hit.id;
    this.keyboard = true;
    if (this.inputModality === "pointer") this.inputModality = "keyboard";
    this.typing.selectOnFocus = true;
    this.textInput?.sync();
    this.invalidate();
  }
  /** Focus the first control of the window in front, below its title. */
  focusFirst() {
    const stops = this.stops();
    const within = (p: Rect) =>
      stops.filter((h) =>
        contains(p, h.rect.x + h.rect.w / 2, h.rect.y + h.rect.h / 2),
      );
    const front = [...this.panels].reverse().find((p) => within(p).length > 0);
    const inside = front ? within(front) : stops;
    const first =
      inside.find((h) => !front || h.rect.y >= front.y + 38) ?? inside[0];
    if (!first) return false;
    this.setFocus(first);
    return true;
  }
  /** The control that lies in a direction from the focused one. */
  focusInDirection(direction: FocusDirection) {
    const stops = this.stops().map((hit) => ({
      id: hit.id,
      rect: hit.home ?? hit.rect,
      hit,
    }));
    const from = stops.find((s) => s.id === this.focus);
    return (
      from &&
      nextInDirection(
        from.rect,
        stops.filter((s) => s !== from),
        direction,
      )?.hit
    );
  }
  /** Move the focus with an arrow key, a D-pad or a stick. Returns false when
   * nothing lies that way. */
  moveFocus(direction: FocusDirection) {
    if (!this.stops().some((h) => h.id === this.focus))
      return this.focusFirst();
    const next = this.focusInDirection(direction);
    if (next) this.setFocus(next);
    return !!next;
  }
  /** The right stick scrolls whatever the focus is in. */
  private padScroll(dy: number) {
    const hit = this.hits.find((h) => h.id === this.focus);
    const area = hit?.rect ??
      this.panels.at(-1) ?? { x: 0, y: 0, w: this.width, h: this.height };
    const x = area.x + area.w / 2,
      y = area.y + area.h / 2;
    const target = [...this.hits]
      .reverse()
      .find((h) => (h.wheel || h.surface) && contains(h.rect, x, y));
    if (!target?.wheel?.(dy, 0)) this.scroll(dy, x, y);
    this.invalidate();
  }
  private picker?: { trigger: string; index: number; keyboard: boolean };
  private clipboardRequest = 0;
  modal = false;
  /** World-editing tools can keep exclusive keyboard focus while leaving
   * uncovered scene pixels available for picking and camera gestures. */
  allowScenePointer = false;
  /** What is used now stands in the world, such as a screen on a wall: whatever
   * means nothing here goes there. Set anew in every frame. */
  through?: InputThrough;
  /** Asked with every move of the pointer that nothing here takes. */
  near?: InputNear;
  /** The page that has the pointer now. It keeps a press until its end. */
  private guest?: { input: InputGuest; held?: boolean };
  private lastAt = { clientX: -1, clientY: -1, button: 0 };
  /** True for a whole screen that is worked with a pointer. */
  padPoints?: () => boolean;
  /** True where parts are moved and taken out and steps undone: with LB held a
   * controller has buttons for that. */
  padEdits = false;
  private readonly padPointer: ReturnType<typeof createPadPointer>;
  /** Only these editor shortcuts may reach the canvas host during this frame. */
  sceneKeyCodes?: ReadonlySet<string>;
  /** Whether a line is being drawn in the room now. Then the sticks of a
   * controller move its end and nobody walks. Set anew in every frame. */
  sceneDraws?: () => boolean;
  private active?: {
    hit: Hit;
    x: number;
    y: number;
    id: number;
    startX: number;
    startY: number;
    moved?: boolean;
    /** The press took the focus from a text field, which applies its text when it is painted. */
    leftField?: boolean;
    /** Held with the middle button: it slides, and is no press. */
    slides?: boolean;
  };
  private pointer = { x: -1, y: -1 };
  /** Held down now. */
  isDown(id: string) {
    return this.active?.hit.id === id;
  }
  private worldCursor = "default";
  /** An item rides the pointer (click-held or dragged): show the grab cursor. */
  holding = false;
  /** Set during draw when the next frame must not wait for the 30 Hz HUD cadence
   * (a held item following the pointer, a release glide). Cleared before each draw. */
  fluid = false;
  /** Motion preference. The game may replace it with its own setting. */
  reducedMotion: () => boolean = () => lessMotion();
  /** Reduced-flashing preference. Defaults to `reducedMotion` when not set. */
  reducedFlash: () => boolean = () => this.reducedMotion();
  private frameTime = 0;
  /** Monotonic timestamp for the current paint or piece pass, stable across dry/verify runs. */
  get now() {
    return this.frameTime || performance.now();
  }
  private wakeAt = 0;
  /** Repaint once after `ms`, unless something else repaints first. Slow
   * animation and delays use this instead of holding the 30 Hz cadence. */
  wake(ms: number) {
    const at = performance.now() + ms;
    const { widget } = this;
    if (widget) widget.due = Math.min(widget.due ?? Infinity, at);
    else if (!this.wakeAt || at < this.wakeAt) this.wakeAt = at;
  }
  /** The parts of the last picture that can be painted alone. */
  private widgets = new Map<string, Widget>();
  private widgetOrder = 0;
  private widget?: Widget;
  /** Draws a part of the interface that can later be painted again without the rest: see
   * `repaint`. `draw` reads what it shows anew each time and says where it stands only by its own
   * ink. `wake` inside of it wakes only this part. */
  piece(
    id: string,
    draw: () => void,
    /** For a fixed, opaque inset only. All changing pixels must lie inside
     * this rectangle, already intersected with any enclosing scroll clip. */
    opaque?: Rect,
  ) {
    const begin = !this.widget && this.ink?.setting(opaque);
    if (!begin) return draw();
    if (this.widgets.has(id)) {
      this.widgets.delete(id);
      return draw();
    }
    const { hits, panels } = this,
      regions = (this.passiveRegions ??= []),
      widget: Widget = {
        ...{ id, order: this.widgetOrder++, draw, skin: wornSkin(), begin },
        ...{ from: this.ink!.at(), hit: hits.length, panel: panels.length },
        ...{ region: regions.length, to: 0, hits: 0, panels: 0, regions: 0 },
        paintedAt: performance.now(),
      };
    this.widgets.set(id, widget);
    this.widget = widget;
    const queued = this.overlayQueue.length;
    try {
      draw();
    } finally {
      this.widget = undefined;
    }
    widget.to = this.ink!.at();
    widget.hits = hits.length - widget.hit;
    widget.panels = panels.length - widget.panel;
    widget.regions = regions.length - widget.region;
    // What it hangs over the picture belongs to the whole of it.
    if (this.overlayQueue.length > queued) this.widgets.delete(id);
  }
  /** Paints one soft fill behind all that stands there already. Parts beside it can still be
   * painted alone. `draw` may only use what it was given: it is run again without the rest. */
  ground(draw: (c: CanvasRenderingContext2D) => void) {
    const { ctx, ink } = this;
    // A copy in memory is not measured.
    if (!ink || ctx !== ink.of) draw(ctx);
    else ink.ground(() => draw(ctx));
  }
  /** Something in this part changed. It alone is painted again, or everything where that is not
   * possible: it is not in the picture, or something else stands at its place. `every` is the
   * least time between two pictures of it, in ms: nobody reads a number faster than ten times a
   * second. `area` is where it changed, for a part that stands in a clip. */
  repaint(id: string, every = 33, area?: Rect) {
    const widget = this.widgets?.get(id);
    if (!widget) return area ? this.invalidatePart(area) : this.invalidate();
    widget.due = Math.min(widget.due ?? Infinity, widget.paintedAt + every);
  }
  /** Paints the parts that are due. Tells which one needs the whole picture painted. */
  private paintPieces(now: number) {
    for (const widget of this.widgets.values()) {
      if (widget.due === undefined || now < widget.due) continue;
      if (!this.paintPiece(widget, now)) return widget.id;
    }
  }
  /** What stands beside things of the world goes with them in the same picture. */
  private follow(now: number, changedIds?: readonly string[]) {
    const ids = changedIds ?? this.followPieces;
    const all = ids.map((id) => this.widgets.get(id));
    if (!all.length || !all.every(Boolean)) return false;
    for (const widget of all) widget!.due = now;
    return true;
  }
  /** The widget whose registered hits own `id`, if any. */
  private pieceOwningHit(id: string): Widget | undefined {
    if (!id || !this.widgets.size) return undefined;
    const index = this.hits.findIndex((h) => h.id === id);
    if (index < 0) return undefined;
    for (const widget of this.widgets.values())
      if (index >= widget.hit && index < widget.hit + widget.hits)
        return widget;
    return undefined;
  }
  private inset?: CanvasRenderingContext2D | null;
  private paintPiece(widget: Widget, now: number) {
    const { ink, hits, panels } = this,
      regions = (this.passiveRegions ??= []);
    // A press in progress or an open menu counts its controls from the start of the list.
    if (!ink || this.hasOverlay() || this.leaving?.length) return false;
    // Only a fixed inset can skip the first draw to measure what differs.
    let pixels: Uint8ClampedArray | undefined;
    const draw = (area?: Rect) => {
      this.hits = [];
      this.panels = [];
      this.passiveRegions = [];
      this.overlayQueue = [];
      if (!area || typeof document === "undefined" || !document.createElement)
        return withSkin(widget.skin, widget.draw);
      // A copy from the full GPU canvas, even for just a few rows, can
      // synchronise the entire frame. Paint the opaque inset at upload
      // size in CPU memory, bottom up as the texture expects it.
      const scratch = (this.inset ??= document
        .createElement("canvas")
        .getContext("2d", { willReadFrequently: true, alpha: false }));
      if (!scratch) return withSkin(widget.skin, widget.draw);
      const { x, y, w, h } = area;
      if (scratch.canvas.width !== w) scratch.canvas.width = w;
      if (scratch.canvas.height !== h) scratch.canvas.height = h;
      const panel = this.ctx;
      const [sx, , , sy, tx, ty] = widget.begin.at;
      this.ctx = scratch;
      scratch.save();
      try {
        scratch.setTransform(sx, 0, 0, -sy, tx - x, y + h - ty);
        withSkin(widget.skin, widget.draw);
        pixels = scratch.getImageData(0, 0, w, h).data;
      } finally {
        scratch.restore();
        this.ctx = panel;
      }
      // Keep the panel current for subsequent window moves and overlays.
      panel.globalAlpha = 1;
      panel.globalCompositeOperation = "source-over";
      panel.shadowBlur = 0;
      panel.shadowOffsetX = 0;
      panel.shadowOffsetY = 0;
      panel.setTransform(1, 0, 0, -1, x, y + h);
      panel.drawImage(scratch.canvas, 0, 0);
    };
    widget.due = undefined;
    this.widget = widget;
    let again: ReturnType<typeof ink.again>;
    try {
      again = ink.again(
        widget.from,
        widget.to,
        widget.begin,
        this.backingWidth,
        this.backingHeight,
        draw,
        () => !this.overlayQueue.length && !this.dirty,
      );
    } finally {
      this.widget = undefined;
      const own = {
        ...{ hits: this.hits, panels: this.panels },
        regions: this.passiveRegions,
      };
      this.hits = hits;
      this.panels = panels;
      this.passiveRegions = regions;
      if (again) {
        hits.splice(widget.hit, widget.hits, ...own.hits);
        panels.splice(widget.panel, widget.panels, ...own.panels);
        regions.splice(widget.region, widget.regions, ...own.regions);
        const more = {
          ink: again.grew,
          hits: own.hits.length - widget.hits,
          panels: own.panels.length - widget.panels,
          regions: own.regions.length - widget.regions,
        };
        widget.to += more.ink;
        widget.hits = own.hits.length;
        widget.panels = own.panels.length;
        widget.regions = own.regions.length;
        for (const other of this.widgets.values())
          if (other.order > widget.order) {
            other.from += more.ink;
            other.to += more.ink;
            other.hit += more.hits;
            other.panel += more.panels;
            other.region += more.regions;
          }
      }
    }
    if (!again) return false;
    if (this.overlayQueue.length || this.dirty) {
      for (const area of again.changed) ink.drop(area);
      return false;
    }
    widget.paintedAt = now;
    this.pieceCount++;
    this.countCause(widget.id + ", alone");
    const layer: SurfaceLayer["layer"] | undefined = this.surface?.layer;
    if (layer?.bands && again.ink)
      layer.bands = widenBands(layer.bands, again.ink);
    for (const area of again.changed) this.send(this.texture, area, pixels);
    if (again.changed.length) this.textureUploadCount++;
    return true;
  }
  private pieceCount = 0;
  /** World cursor from the scene: a CSS value, or "default" for the themed arrow. */
  setWorldCursor(cursor: string) {
    this.worldCursor = cursor;
    this.updateCursor();
  }
  private updateCursor() {
    const cursors = gameCursors();
    // A locked pointer has no cursor; camera modes that lock it never show one. Nor does a view
    // that is being turned with the button held.
    if (
      this.canvas.dataset?.viewTurning !== undefined ||
      (typeof document !== "undefined" &&
        document.pointerLockElement === this.canvas)
    ) {
      this.canvas.style.cursor = "none";
      return;
    }
    const hit = this.hitAt(this.pointer.x, this.pointer.y);
    const worldHover = !!this.canvas.dataset?.prefabObject;
    this.canvas.style.cursor =
      this.holding || (this.active?.moved && this.active.hit.drag)
        ? (!this.holding && this.active?.hit.dragCursor) || cursors.grab
        : this.guest
          ? this.guest.input.cursor()
          : hit?.disabled
            ? cursors["not-allowed"]
            : hit?.surface && hit.skipTab
              ? cursors.default
              : hit?.cursor
                ? hit.cursor
                : hit?.edit
                  ? cursors.text
                  : hit
                    ? cursors.interact
                    : this.through
                      ? this.through.cursor()
                      : this.pointerBlocked()
                        ? cursors.default
                        : this.worldCursor !== "default"
                          ? this.worldCursor
                          : worldHover
                            ? cursors.interact
                            : cursors.default;
  }
  private passiveRegions?: Rect[];
  /** Hover-only information may react to entry or exit without consuming
   * clicks, changing the cursor, or invalidating every world pointer move. */
  passiveHover(r: Rect): boolean {
    (this.passiveRegions ??= []).push(r);
    const p = this.pointer ?? { x: -1, y: -1 };
    return contains(r, p.x, p.y);
  }
  /** What the control under the pointer calls the thing there: see `Hit.part`. */
  under?: string;
  /** Whatever asks for it while it draws is painted again when the pointer moves. */
  pointerPosition() {
    this.pointerRead = true;
    return this.pointer ?? { x: -1, y: -1 };
  }
  private pointerRead = true;
  pointerAction: (event: PointerAction) => boolean = () => false;
  /** One pixel of the screen in canvas units: what moves by less looks the same. */
  get devicePixel() {
    return 1 / ((this.pixelRatio || 1) * (this.scale || 1));
  }
  /** True when the attached 3D scene camera transform moved on this frame. */
  get cameraMoved() {
    return this.cameraMoving;
  }
  private cameraMoving = false;
  private dirty = true;
  private unwatchFonts?: () => void;
  private lastPaint = 0;
  private repaintCount = 0;
  private skippedUnchangedCount = 0;
  private textureUploadCount = 0;
  private fullUploadCount = 0;
  private idlePaintCount = 0;
  /** A changing world projection paints in the same camera frame. Static chrome
   * still uses invalidation and the ordinary HUD cadence. */
  frameRevision: () => string = () => "";
  /** Read after `frameRevision`: what is drawn beside things of the world, such
   * as a tooltip on an object. It is painted again in the same frame. */
  followRevision?: () => string;
  /** Per-piece revisions for parts that move with the world: only the piece
   * whose own revision changed is repainted, without failing when another
   * optional piece is absent. */
  followByPiece?: () => Record<string, string>;
  /** The parts that show it, when they are pieces: only they are painted again. */
  followPieces: readonly string[] = [];
  private lastFollowRevision = "";
  private lastPieceFollow = new Map<string, string>();
  /** Only with a surface: a plain canvas is not sent anywhere. */
  private ink?: ReturnType<typeof measureInk>;
  /** Read after `frameRevision`, so both can use the same readings. */
  marks?: CanvasMarks;
  private marksInk?: ReturnType<typeof measureInk>;
  private marksRevision = "";
  private linesRevision = "";
  /** Somebody drew a hologram in this picture. */
  private hologramOn = false;
  private marksDirty = false;
  private marksArea?: Rect;
  private marksSize = "";
  private marksAt = 0;
  private marksPanels: Rect[] = [];
  /** The moving marks of the last painting, and the look of the interface then. */
  private paintedMarks?: PaintedMark[];
  private marksSkin?: UiSkin;
  private markPaintCount = 0;
  private uploadedBytes = 0;
  private panelPixels = 0;
  private markPixels = 0;
  private paintMs = 0;
  private why?: Set<string>;
  private causes?: Map<string, number>;
  private visible = true;
  /** The only part to paint again, in canvas units. */
  private part?: Rect;
  private lastFrameRevision = "";
  private revision = "";
  private backingWidth = 1;
  private backingHeight = 1;
  private pixelRatio = 1;
  private disposed = false;
  private readonly surface?: ReturnType<CanvasSurface>;
  private rasterFrame = 0;
  /** Without a scene it asks for its own pictures. Not while its canvas is hidden, as the sign-in is
   * during the game: `invalidate` begins again. */
  private nextRaster?: () => void;
  private defaultLabel: string;
  private lastAriaLabel?: string;
  private measureCache?: Map<string, number>;
  private lastMeasureFn?: CanvasRenderingContext2D["measureText"];
  draw: () => void = () => {};
  escape: () => void = () => {};
  scroll: (
    delta: number,
    x?: number,
    y?: number,
    horizontalDelta?: number,
  ) => void = () => {};
  shortcut: (code: string) => boolean = () => false;
  /** Keys that close the window they opened, also while the keyboard walks through its buttons. */
  closesWindow: (code: string) => boolean = () => false;
  private readonly scopedInput: boolean;
  private readonly allowPhone: boolean;
  private readonly compact: boolean;
  /** Set on a screen in the world. */
  screen?: CanvasScreen;
  /** Other colours, corners and letters than those of the game. */
  skin?: UiSkin;
  /** What the windows wear in place of the look of the game. */
  looks?: WindowLooks;
  /** Where the keys come from. */
  private readonly keys: Listens;
  private readonly onGlass: boolean;
  constructor(
    readonly canvas: HTMLCanvasElement,
    surface?: CanvasSurface,
    options: {
      label?: string;
      scopedInput?: boolean;
      allowPhone?: boolean;
      /** Use the compact layout even with a mouse in a narrow viewport. */
      compact?: boolean;
      /** On a screen in the world: keys come from here and the size is that of
       * the glass, in its own pixels. */
      glass?: Listens;
    } = {},
  ) {
    this.keys = options.glass ?? (window as unknown as Listens);
    this.onGlass = !!options.glass;
    this.scopedInput = !!options.scopedInput;
    this.allowPhone = !!options.allowPhone;
    this.compact = !!options.compact;
    this.defaultLabel =
      options.label ??
      "Sidereal game. WASD moves. Shift sprints on deck. E uses the control seat, and Tab there shows the outside view. Escape opens the settings. F6 focuses interface controls.";
    if (surface) {
      this.surface = surface(
        () => this.paint(),
        () => this.dispose(),
      );
      this.surface.measure?.(() => this.paintMetrics());
      this.texture = this.surface.texture;
      this.layer = this.surface.layer;
    } else {
      // Entry/error screens use the exact painter without requiring a working3D GPU.
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas2D is unavailable.");
      this.texture = {
        hasAlpha: true,
        getContext: () => context,
        scaleTo: (width, height) => {
          canvas.width = width;
          canvas.height = height;
        },
        send: () => {},
        dispose: () => {},
      };
      const paint = () => {
        this.rasterFrame = 0;
        if (this.disposed || canvas.hidden) return;
        if (!document.hidden) this.paint();
        this.nextRaster?.();
      };
      this.nextRaster = () => {
        this.rasterFrame ||= requestAnimationFrame(paint);
      };
      this.nextRaster();
    }
    this.ctx = this.texture.getContext() as CanvasRenderingContext2D;
    if (surface) this.ink = measureInk(this.ctx);
    this.padPointer = createPadPointer(
      this,
      undefined,
      () => this.padEdits,
      () => !!this.sceneDraws?.(),
    );
    canvas.addEventListener("pointerdown", this.down, true);
    canvas.addEventListener("pointermove", this.move, true);
    canvas.addEventListener("pointerup", this.up, true);
    canvas.addEventListener("pointercancel", this.cancel, true);
    canvas.addEventListener("contextmenu", this.contextMenu, true);
    canvas.addEventListener("wheel", this.wheel, {
      capture: true,
      passive: false,
    });
    if (
      !this.onGlass &&
      typeof navigator !== "undefined" &&
      typeof navigator.getGamepads === "function"
    )
      this.controller = createPadInput((c) => this.padCommand(c), {
        world: () => this.padWorld,
        enabled: () => !canvas.closest("[inert]"),
        scroll: (dy) => this.padScroll(dy),
        onButtonChange: () => this.beforePadButton?.(),
        pointer: () =>
          !this.dialog &&
          !this.picker &&
          !this.actionMenu &&
          !this.topOverlay() &&
          (this.allowScenePointer || !!this.through || this.padPoints?.())
            ? this.padPointer
            : undefined,
      });
    this.keys.addEventListener("keydown", this.key, true);
    this.keys.addEventListener("blur", this.blur);
    this.keys.addEventListener("paste", this.paste, true);
    this.keys.addEventListener("copy", this.copy, true);
    this.keys.addEventListener("cut", this.copy, true);
    // Scene hover (prefab object under the pointer) is decided by later canvas listeners;
    // re-evaluate once the move has finished propagating.
    this.keys.addEventListener("pointermove", this.afterMove);
    document.addEventListener?.("pointerlockchange", this.afterMove);
    this.unwatchFonts = watchCanvasFonts(() => {
      this.measureCache?.clear();
      this.textInput?.resetMetrics();
      this.ink?.forget();
      this.marksInk?.forget();
      this.invalidate();
      this.invalidateMarks();
    });
  }
  invalidate() {
    this.dirty = true;
    if (this.nextRaster && !this.rasterFrame && !this.canvas.hidden)
      this.nextRaster();
  }
  /** Names what the next paint is for, for the F3 record. */
  because(cause: string) {
    (this.why ??= new Set()).add(cause);
  }
  private countCause(cause: string) {
    const causes = (this.causes ??= new Map());
    causes.set(cause, (causes.get(cause) ?? 0) + 1);
  }
  /** Only the controls inside `part` changed, and none of them moved or grew:
   * the rest of the picture stays as it is. */
  invalidatePart(part: Rect) {
    this.part = unite(this.part, part);
  }
  /** The marks changed without a new revision, such as a pulse of light. */
  invalidateMarks() {
    if (this.surface?.marks) this.marksDirty = true;
    else this.dirty = true;
  }
  setVisible(visible: boolean) {
    this.visible = visible;
    if (this.layer) this.layer.isEnabled = visible;
    const { marks } = this.surface ?? {};
    if (marks)
      marks.layer.isEnabled =
        visible && !!this.marksRevision && !!this.marksArea;
    const { lines } = this.surface ?? {};
    if (lines) lines.isEnabled = visible && !!this.linesRevision;
    const { hologram } = this.surface ?? {};
    if (hologram) hologram.isEnabled = visible && this.hologramOn;
    this.invalidate();
  }
  /** This interface is drawn by a graphics card that can show `hologram`. */
  get hasHologram() {
    return !!this.surface?.hologram;
  }
  /** Shows a hologram in this part of the interface, where the canvas stays empty for it. One at a time.
   * It moves and glows without being painted again. */
  hologram(picture: HologramPicture) {
    const layer = this.surface?.hologram,
      { x, y, w, h } = picture.rect;
    if (!layer) return;
    const sent = layer.show(picture, this.width, this.height);
    this.uploadedBytes = (this.uploadedBytes ?? 0) + sent;
    this.hologramOn = true;
    if (layer.ready()) this.ctx.clearRect(x, y, w, h);
    else {
      this.ctx.fillStyle = "#030d1c";
      this.ctx.fillRect(x, y, w, h);
      this.wake(60);
    }
  }
  /** Record an update skipped because visible state did not change. */
  recordSkippedUnchanged() {
    this.skippedUnchangedCount = (this.skippedUnchangedCount ?? 0) + 1;
  }
  /** Read-only repaint and GPU texture upload counters for performance assertions. */
  paintMetrics(): CanvasUIPaintMetrics {
    return {
      repaints: this.repaintCount ?? 0,
      skippedUnchanged: this.skippedUnchangedCount ?? 0,
      textureUploads: this.textureUploadCount ?? 0,
      fullTextureUploads: this.fullUploadCount ?? 0,
      idlePaintChecks: this.idlePaintCount ?? 0,
      markPaints: this.markPaintCount ?? 0,
      pieces: this.pieceCount ?? 0,
      uploadedBytes: this.uploadedBytes ?? 0,
      panelPixels: this.panelPixels ?? 0,
      markPixels: this.markPixels ?? 0,
      paintMs: this.paintMs ?? 0,
      causes: this.causes,
    };
  }
  blocked(allowModalWalking = false) {
    return (
      !!this.actionMenu ||
      !!this.dialog ||
      !!this.picker ||
      !!this.topOverlay() ||
      (this.modal && !allowModalWalking) ||
      this.keyboard ||
      !!this.hits.find((h) => h.id === this.focus)?.edit
    );
  }
  pointerBlocked() {
    return (
      !!this.actionMenu ||
      !!this.dialog ||
      !!this.picker ||
      !!this.topOverlay() ||
      (this.modal && !this.allowScenePointer) ||
      !!this.through ||
      !!this.guest ||
      !!this.active ||
      this.panels.some((r) => contains(r, this.pointer.x, this.pointer.y)) ||
      !!this.marksPanels?.some((r) =>
        contains(r, this.pointer.x, this.pointer.y),
      )
    );
  }
  private point(e: PointerEvent | WheelEvent) {
    const { clientX, clientY } = e;
    this.lastAt = { clientX, clientY, button: 0 };
    const r = this.canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) / this.scale,
      y: (e.clientY - r.top) / this.scale,
    };
  }
  /** Where a press here goes on to. */
  private beyond() {
    return this.actionMenu ||
      this.dialog ||
      this.picker ||
      this.active ||
      this.topOverlay() ||
      this.hitAt(this.pointer.x, this.pointer.y)
      ? undefined
      : this.through;
  }
  /** The page that takes the pointer here, if one does. The one it leaves is told. */
  private guestAt(e: Pick<PointerEvent, "clientX" | "clientY">) {
    const { guest: before } = this;
    if (before?.held) return before.input;
    this.guest = undefined;
    const hit = this.hitAt(this.pointer.x, this.pointer.y),
      input = hit
        ? this.actionMenu || this.picker || this.active
          ? undefined
          : hit.guest
        : !this.through && !this.pointerBlocked() && this.near?.at(e)
          ? this.near
          : undefined;
    if (before && before.input !== input)
      before.input.pointer("leave", this.lastAt);
    if (input) this.guest = { input };
    return input;
  }
  /** In every frame: what lies under a pointer that stands still may have moved. */
  worldMoved() {
    if (!this.guest && !this.near && !this.through) return;
    const had = this.guest?.input;
    if (this.through) {
      if (!this.active && this.beyond())
        this.through.pointer("move", this.lastAt);
    } else this.guestAt(this.lastAt)?.pointer("move", this.lastAt);
    if (had || this.guest || this.through) this.updateCursor();
  }
  mapGesture?: (e: PointerEvent) => boolean | undefined;
  private down = (e: PointerEvent) => {
    if (this.mapGesture?.(e)) return this.cancel();
    this.textInput?.countPress();
    if (e.pointerType === "touch") this.touched = true;
    // The controller's own pointer is not a mouse in the player's hand.
    this.inputModality = e.isTrusted === false ? "gamepad" : "pointer";
    this.pointerType =
      e.pointerType === "touch" || e.pointerType === "pen"
        ? e.pointerType
        : "mouse";
    this.pointer = this.point(e);
    const beyond = this.beyond();
    if (beyond) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return beyond.pointer("down", e);
    }
    const guest = this.guestAt(e);
    if (guest) {
      e.preventDefault();
      e.stopImmediatePropagation();
      guest.pointer("move", e);
      this.guest = { input: guest, held: true };
      guest.pointer("down", e);
      return;
    }
    const event = { ...this.pointer, button: e.button, shiftKey: e.shiftKey };
    // A toast above a dialog is not a press outside that dialog.
    const floating = this.floats?.some(
      (f) =>
        f.start >= (this.topOverlay()?.end ?? 0) &&
        contains(f.rect, event.x, event.y),
    );
    if (this.actionMenu) {
      if (!contains(this.actionMenu.rect, event.x, event.y) || e.button !== 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.actionMenu.dismiss();
        return;
      }
    } else if (this.picker) {
      const inside = this.hits.some(
        (h) =>
          h.id.startsWith(this.picker!.trigger + ":choice:") &&
          contains(h.rect, event.x, event.y),
      );
      if (!inside || e.button !== 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.closePicker();
        return;
      }
    } else if (this.dialog) {
      if (
        !this.hits.some(
          (hit) =>
            hit.id.startsWith("dialog-") &&
            contains(hit.rect, event.x, event.y),
        )
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (
          this.dialog.kind === "managed" &&
          this.dialog.dismissOnBackdrop &&
          this.dialog.rect &&
          !contains(this.dialog.rect, event.x, event.y)
        ) {
          this.closeDialog("dismiss");
        }
        return;
      }
    } else if (this.topOverlay() && !floating) {
      let inside = this.overlays.length;
      const holds = (o: LiveOverlay) =>
        contains(o.rect, event.x, event.y) ||
        !!o.within?.some((r) => contains(r, event.x, event.y));
      while (inside > 0 && !holds(this.overlays[inside - 1])) inside--;
      const blocked = this.overlays.slice(inside).some((o) => o.backdrop);
      if (inside < this.overlays.length)
        this.dismissOverlays("outside", inside);
      if (!inside || blocked) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
    } else if (!floating && this.pointerAction?.(event)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.invalidate();
      return;
    }
    const hit = [...this.hits]
      .reverse()
      .find((h) => contains(h.rect, this.pointer.x, this.pointer.y));
    if (!hit && !this.pointerBlocked()) {
      const changed = this.focus !== "" || this.keyboard;
      this.focus = "";
      this.keyboard = false;
      if (changed) this.invalidate();
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    this.canvas.focus();
    if (hit && !hit.disabled && e.button === 2) {
      if (!hit.skipTab || hit.context) this.focus = hit.id;
      hit.context?.(event);
    }
    if (hit?.slide && !hit.disabled && e.button === 1) {
      this.active = {
        ...{ hit, ...this.pointer, id: e.pointerId, slides: true },
        ...{ startX: this.pointer.x, startY: this.pointer.y },
      };
      holdPointer(this.canvas, e.pointerId);
    }
    if (hit && !hit.disabled && e.button === 0) {
      const left = this.focus;
      hit.press?.();
      if (!hit.keepFocus) {
        this.focus = hit.id;
        this.keyboard = !!hit.edit;
      }
      if (hit.edit) {
        this.typing.press(
          hit as typeof hit & { edit: TextEdit },
          this.pointer.x,
          this.pointer.y,
          e.shiftKey,
        );
      }
      this.active = {
        hit,
        ...this.pointer,
        startX: this.pointer.x,
        startY: this.pointer.y,
        id: e.pointerId,
        leftField:
          this.focus !== left &&
          this.hits.some((h) => h.id === left && !!h.edit),
      };
      holdPointer(this.canvas, e.pointerId);
      if (hit.change) this.setSlider(hit, this.pointer.x);
    }
    this.textInput?.sync();
    this.invalidate();
  };
  private move = (e: PointerEvent) => {
    if (this.mapGesture?.(e)) return;
    const before = this.pointer;
    if (e.pointerType === "touch" || e.pointerType === "pen")
      this.pointerType = e.pointerType;
    else if (e.pointerType === "mouse") this.pointerType = "mouse";
    this.pointer = this.point(e);
    const hit = this.hitAt(this.pointer.x, this.pointer.y);
    const previousHover = this.hover;
    this.hover = hit?.id ?? "";
    const under = this.active
      ? undefined
      : hit?.part?.(this.pointer.x, this.pointer.y);
    if (under !== this.under) {
      this.under = under;
      this.invalidate();
    }
    if (this.through && !this.active) {
      e.stopImmediatePropagation();
      this.through.pointer(this.beyond() ? "move" : "leave", e);
    } else if (!this.active) this.guestAt(e)?.pointer("move", e);
    if (this.active) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const { hit, x, y } = this.active;
      const wasMoved = this.active.moved;
      if (
        Math.hypot(
          this.pointer.x - this.active.startX,
          this.pointer.y - this.active.startY,
        ) > 4
      )
        this.active.moved = true;
      if (this.active.moved)
        (((e.shiftKey || this.active.slides) && hit.slide) || hit.drag)?.(
          this.pointer.x - (wasMoved ? x : this.active.startX),
          this.pointer.y - (wasMoved ? y : this.active.startY),
        );
      if (hit.change) this.setSlider(hit, this.pointer.x);
      if (hit.edit && this.active.moved)
        this.typing.drag(this.pointer.x, this.pointer.y);
      this.active.x = this.pointer.x;
      this.active.y = this.pointer.y;
    }
    this.updateCursor();
    const passiveChanged = this.passiveRegions?.some(
      (r) =>
        contains(r, before.x, before.y) !==
        contains(r, this.pointer.x, this.pointer.y),
    );
    const hoverChanged = this.hover !== previousHover;
    if (
      passiveChanged ||
      // Something there follows the pointer. Otherwise it looks the same all over a control.
      (this.hover !== "" && this.pointerRead) ||
      !!this.active ||
      this.holding ||
      this.fluid
    ) {
      this.invalidate();
    } else if (hoverChanged) {
      const prevWidget = this.pieceOwningHit(previousHover);
      const nextWidget = this.pieceOwningHit(this.hover);
      const prevCovered = !previousHover || !!prevWidget;
      const nextCovered = !this.hover || !!nextWidget;
      if (prevCovered && nextCovered && (prevWidget || nextWidget)) {
        if (prevWidget) this.repaint(prevWidget.id, 0);
        if (nextWidget && nextWidget !== prevWidget)
          this.repaint(nextWidget.id, 0);
      } else {
        this.invalidate();
      }
    }
  };
  private afterMove = () => this.updateCursor();
  private up = (e: PointerEvent) => {
    if (this.mapGesture?.(e)) return;
    if (!this.active) {
      if (this.guest?.held) {
        const { input } = this.guest;
        this.guest = { input };
        e.stopImmediatePropagation();
        input.pointer("up", e);
        // Released beside it, or it went meanwhile.
        this.guestAt(e);
        return this.updateCursor();
      }
      if (!this.through) return;
      e.stopImmediatePropagation();
      return this.through.pointer("up", e);
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    const hit = this.active.hit,
      p = this.point(e);
    const { moved, leftField, slides } = this.active;
    this.active = undefined;
    this.textInput?.release();
    // A quick press can end before the next picture. The first one applies the typed text, the
    // second gives the pressed control the values with it.
    for (let n = 0; leftField && n < 2; n++) {
      this.fluid = this.dirty = true;
      this.paint();
    }
    if (this.canvas.hasPointerCapture(e.pointerId))
      this.canvas.releasePointerCapture(e.pointerId);
    if (moved && hit.drop) hit.drop(p.x, p.y);
    else if (!slides) {
      hit.cancel?.();
      // A repaint may have disabled/removed this control while the pointer was held.
      const current = this.hits.find((candidate) => candidate.id === hit.id);
      if (current && !current.disabled && contains(current.rect, p.x, p.y)) {
        const run =
          e.pointerType === "touch" && current.actionsOnActivate
            ? current.context
            : current.action;
        run?.({ ...p, button: e.button, shiftKey: e.shiftKey });
      }
    }
    // Phones open their keyboard only from inside the tap itself.
    this.textInput?.sync();
    this.updateCursor();
    this.invalidate();
  };
  private contextMenu = (e: MouseEvent) => {
    if (this.pointerBlocked()) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  /** When the terms behind a button change, a held press or repeating key
   * must not activate the replacement, even if it is enabled again on release. */
  resetButtonPress(id: string) {
    if (this.active?.hit.id === id) this.cancel();
    if (this.focus === id) this.focus = "";
  }
  private cancel = (e?: PointerEvent) => {
    if (e) this.mapGesture?.(e);
    this.guest?.input.pointer("leave", this.lastAt);
    this.guest = undefined;
    this.active?.hit.cancel?.();
    this.active = undefined;
    this.textInput?.release();
    this.invalidate();
  };
  private blur = () => {
    const changed =
      !!this.actionMenu ||
      !!this.dialog ||
      !!this.picker ||
      !!this.active ||
      this.focus !== "" ||
      this.keyboard;
    this.actionMenu?.dismiss();
    if (this.topOverlay()) this.dismissOverlays("blur");
    this.dialog = undefined;
    this.picker = undefined;
    this.clipboardRequest++;
    this.active?.hit.cancel?.();
    this.active = undefined;
    this.focus = "";
    this.keyboard = false;
    if (changed) this.invalidate();
  };
  private wheel = (e: WheelEvent) => {
    if (this.dialog || this.actionMenu) {
      if (this.dialog?.scroll) {
        const unit =
          e.deltaMode === 1
            ? 22
            : e.deltaMode === 2
              ? this.height
              : 1 / this.scale;
        this.hits
          .find((h) => h.id === "dialog-body-scroll")
          ?.wheel?.(e.deltaY * unit, 0);
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    this.pointer = this.point(e);
    const guest = this.guestAt(e);
    if (guest) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const line = e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? this.height : 1;
      return guest.wheel(e, (e.deltaY * line) / this.scale);
    }
    if (this.picker) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.closePicker();
      return;
    }
    if (this.pointerBlocked()) {
      const unit =
        (e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? this.height : 1) /
        this.scale;
      const beyond = this.beyond();
      if (beyond) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return beyond.wheel(e, e.deltaY * unit);
      }
      const target = [...this.hits]
        .reverse()
        .find(
          (h) =>
            (h.wheel || h.surface) &&
            contains(h.rect, this.pointer.x, this.pointer.y),
        );
      const used = target?.wheel?.(
        e.shiftKey ? 0 : e.deltaY * unit,
        (e.deltaX || 0 || (e.shiftKey ? e.deltaY : 0)) * unit,
      );
      if (used || this.topOverlay()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.invalidate();
        return;
      }
      this.scroll(
        e.shiftKey ? 0 : e.deltaY * unit,
        this.pointer.x,
        this.pointer.y,
        (e.deltaX || 0 || (e.shiftKey ? e.deltaY : 0)) * unit,
      );
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  private setSlider(hit: Hit, x: number) {
    hit.change?.(
      Math.max(0, Math.min(1, (x - hit.rect.x - 12) / (hit.rect.w - 24))),
    );
    this.invalidate();
  }
  private insertClipboard(
    text: string,
    original: Hit,
    value: string,
    request: number,
  ) {
    const current = this.hits.find(
      (hit) => hit.id === original.id && !hit.disabled,
    );
    if (
      this.disposed ||
      request !== this.clipboardRequest ||
      this.focus !== original.id ||
      !current?.edit ||
      current.edit.change !== original.edit?.change ||
      current.edit.value !== value
    )
      return;
    this.typing.insert(original.id, text);
  }
  /** Clipboard events for canvas text, not for the page's own form fields. */
  private ownsClipboard(event: ClipboardEvent) {
    const typing = !!this.textInput?.owns(event.target);
    return (
      (!this.scopedInput || event.target === this.canvas || typing) &&
      !this.canvas.closest("[inert]") &&
      (typing || !isEditableTarget(event.target))
    );
  }
  private paste = (event: ClipboardEvent) => {
    if (!this.ownsClipboard(event)) return;
    const hit = this.hits.find((h) => h.id === this.focus && !h.disabled);
    if (!hit?.edit || !event.clipboardData) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.clipboardRequest++;
    this.typing.insert(hit.id, event.clipboardData.getData("text/plain"));
  };
  private copy = (event: ClipboardEvent) => {
    if (!this.ownsClipboard(event) || !event.clipboardData) return;
    const text = this.typing.copy(this.focus, event.type === "cut");
    if (!text) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    event.clipboardData.setData("text/plain", text);
    this.invalidate();
  };
  /** Put text on the system clipboard. Resolves false when the browser refuses. */
  async copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  /** Type into a field at its caret, by default the focused one. */
  insertText(text: string, id = this.focus) {
    return this.typing.insert(id, text, true);
  }
  /** One editing step, for on-screen keys and format buttons. */
  editText(command: TextCommand, id = this.focus) {
    return this.typing.command(id, command);
  }
  selectText(id: string, start: number, end: number) {
    this.typing.select(id, start, end);
  }
  textSelection(id: string) {
    return this.textInput?.selection(id);
  }
  /** Where a character of a painted field sits. Defaults to the caret. */
  textCaret(id: string, offset?: number) {
    return this.textInput?.caretRect(id, offset);
  }
  /** Keep a field active while an on-screen keyboard holds focus. */
  setTextTarget(id: string) {
    this.typing.target = id;
    this.invalidate();
  }
  textTarget() {
    return this.textInput?.target ?? "";
  }
  /** Height a multi-line value needs at a width, before it is drawn. */
  textHeight(
    id: string,
    value: string,
    width: number,
    size = 15,
    lineHeight = size + 6,
    face: CanvasTypeface = "label",
  ) {
    return (
      this.typing.wrap(id, value, width, canvasFont(size, face)).length *
      lineHeight
    );
  }
  private key = (e: KeyboardEvent, pad = false) => {
    const typing = !!this.textInput?.owns(e.target);
    // In a text field the hidden text element has the page's focus, and a
    // controller has no target of its own.
    if (
      this.scopedInput &&
      !typing &&
      !(pad && this.textInput?.owns()) &&
      document.activeElement !== this.canvas
    )
      return;
    // The DOM loading/error layer owns input while the game surface is inert.
    // Window listeners still receive keys even when their canvas is inert.
    if (this.canvas.closest("[inert]")) return;
    // Typing into a DOM form field (account transfer code, service panels)
    // is text entry, not a game shortcut.
    if (!typing && isEditableTarget(e.target)) return;
    // An input method owns the key until it commits text.
    if (typing && (e.isComposing || e.keyCode === 229)) {
      e.stopImmediatePropagation();
      return;
    }
    if (
      this.through &&
      !typing &&
      !(this.actionMenu || this.dialog || this.picker || this.topOverlay()) &&
      this.through.key(e)
    ) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (this.actionMenu) {
      const { items, dismiss } = this.actionMenu;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (["Escape", "F6", "ContextMenu"].includes(e.code)) {
        if (!e.repeat) dismiss();
        return;
      }
      const index = items.findIndex((h) => h.id === this.focus);
      if (e.key === "Enter" || e.key === " ") {
        if (!e.repeat) items[index]?.action?.();
        return;
      }
      if (!items.length) return;
      const backward = e.key === "ArrowUp" || (e.code === "Tab" && e.shiftKey);
      if (
        backward ||
        e.key === "ArrowDown" ||
        e.code === "Tab" ||
        e.key === "Home" ||
        e.key === "End"
      ) {
        const key =
          e.code === "Tab" ? (backward ? "ArrowUp" : "ArrowDown") : e.key;
        const next = choiceIndex(
          key,
          backward && index < 0 ? 0 : index,
          items.length,
        );
        this.focus = items[next].id;
        this.keyboard = true;
        this.invalidate();
      }
      return;
    }
    if (this.dialog) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code === "Escape" || e.code === "F6") {
        if (!e.repeat) this.closeDialog("dismiss");
        return;
      }
      if (e.code === "PageUp" || e.code === "PageDown") {
        const body = this.hits.find((h) => h.id === "dialog-body-scroll");
        if (body)
          body.wheel?.(
            (e.code === "PageUp" ? -1 : 1) * Math.max(22, body.rect.h - 22),
            0,
          );
        return;
      }
      const dialogHits = this.hits.filter(
        (h) =>
          h.id.startsWith("dialog-") && !h.skipTab && !h.disabled && !!h.action,
      );
      if (!dialogHits.length) return;
      if (e.key === "Enter" || e.key === " ") {
        if (!e.repeat) {
          const active = dialogHits.find((h) => h.id === this.focus);
          active?.action?.({
            x: active.rect.x,
            y: active.rect.y,
            button: 0,
            shiftKey: e.shiftKey,
          });
        }
        return;
      }
      if (
        e.code === "Tab" ||
        [
          "ArrowLeft",
          "ArrowRight",
          "ArrowUp",
          "ArrowDown",
          "Home",
          "End",
        ].includes(e.key)
      ) {
        this.keyboard = true;
        if (this.inputModality === "pointer") this.inputModality = "keyboard";
        if (e.key === "Home") {
          this.focus = dialogHits[0].id;
        } else if (e.key === "End") {
          this.focus = dialogHits[dialogHits.length - 1].id;
        } else {
          const backward =
            (e.code === "Tab" && e.shiftKey) ||
            e.key === "ArrowLeft" ||
            e.key === "ArrowUp";
          const index = dialogHits.findIndex((h) => h.id === this.focus);
          const next =
            index < 0
              ? backward
                ? dialogHits.length - 1
                : 0
              : (index + (backward ? -1 : 1) + dialogHits.length) %
                dialogHits.length;
          this.focus = dialogHits[next].id;
        }
        this.invalidate();
      }
      return;
    }
    if (this.picker) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      const { trigger, index } = this.picker;
      const item = this.hits.find(
        (h) => h.id === trigger && !h.disabled,
      )?.choices;
      if (!item || ["Escape", "Tab", "F6"].includes(e.code)) this.closePicker();
      else if (e.key === "Enter" || e.key === " ") {
        if (!e.repeat) this.commitChoice(item, index);
      } else {
        this.picker.index = choiceIndex(e.key, index, item.labels.length);
        this.focus = trigger + ":choice:" + this.picker.index;
        this.invalidate();
      }
      return;
    }
    const custom = this.reachableHits().find(
      (h) => h.id === this.focus && !h.disabled,
    )?.key;
    if (custom?.(e)) {
      if (this.inputModality === "pointer") this.inputModality = "keyboard";
      e.preventDefault();
      e.stopImmediatePropagation();
      this.invalidate();
      return;
    }
    const overlay = this.topOverlay();
    if (overlay?.key?.(e)) {
      if (this.inputModality === "pointer") this.inputModality = "keyboard";
      e.preventDefault();
      e.stopImmediatePropagation();
      this.invalidate();
      return;
    }
    if (overlay && ["Escape", "F6"].includes(e.code)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) this.dismissOverlays("escape", this.overlays.length - 1);
      return;
    }
    if (
      !this.dialog &&
      !this.topOverlay() &&
      (!this.keyboard || (!typing && this.closesWindow(e.code))) &&
      !e.repeat &&
      // Keep browser reload and find chords out of gameplay.
      !(
        (e.code === "KeyR" || e.code === "KeyF") &&
        (e.ctrlKey || e.altKey || e.metaKey)
      ) &&
      this.shortcut(e.code)
    ) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.invalidate();
      return;
    }
    if (e.code === "F6") {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      this.inputModality = "keyboard";
      if (this.keyboard && this.holding)
        this.hits.find((hit) => hit.id === this.focus)?.grid?.key("Escape");
      this.keyboard = !this.keyboard;
      const grid = this.keyboard && this.firstGrid();
      if (grid) grid.enter(false);
      else
        this.focus = this.keyboard
          ? (this.hits.find(
              (h) => !h.disabled && !h.skipTab && (!h.drag || !!h.action),
            )?.id ?? "")
          : "";
      this.invalidate();
      return;
    }
    const grid =
      (this.keyboard || this.modal) &&
      this.hits.find((h) => h.id === this.focus && !h.disabled)?.grid;
    // A held pickup key must never turn into a place or activate event after
    // the next repaint. Only continuous navigation repeats inside a grid.
    if (
      grid &&
      e.repeat &&
      ["Space", "Enter", "Escape", "KeyR"].includes(e.code)
    ) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (
      grid &&
      !e.altKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      (!e.repeat || e.code.startsWith("Arrow")) &&
      grid.key(e.code)
    ) {
      this.keyboard = true;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.invalidate();
      return;
    }
    if (e.code === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      const edit = this.hits.find(
        (h) => h.id === this.focus && !h.disabled,
      )?.edit;
      if (edit?.clearOnEscape && e.repeat) return;
      if (edit?.clearOnEscape && edit.value) {
        this.clipboardRequest++;
        this.typing.clear(this.focus);
        this.invalidate();
        return;
      }
      this.focus = "";
      this.keyboard = false;
      this.escape();
      this.invalidate();
      return;
    }
    // Beside an open window the keys still belong to the game. The browser would
    // move its focus off the picture and nobody could walk (#1591).
    if (
      e.code === "Tab" &&
      !(e.ctrlKey || e.altKey || e.metaKey) &&
      !this.scopedInput &&
      document.activeElement === this.canvas
    )
      e.preventDefault();
    // The D-pad types arrows too. Those are for the buttons, never for the room.
    // Whoever uses a page in the world walks away with every key it has no use for.
    if (
      !pad &&
      !this.dialog &&
      (this.through || this.sceneKeyCodes?.has(e.code))
    )
      return;
    if (!this.blocked()) return;
    e.stopImmediatePropagation();
    const list = this.reachableHits().filter(
        (h) => !h.disabled && (!h.drag || !!h.action || !!h.key),
      ),
      hit = list.find((h) => h.id === this.focus);
    if (e.code === "Tab") {
      e.preventDefault();
      const groups = new Set<GridNavigation>();
      const stops = list.filter((h) => {
        if (h.skipTab || (h.grid && groups.has(h.grid))) return false;
        if (h.grid) groups.add(h.grid);
        return true;
      });
      const i = stops.findIndex((h) =>
        hit?.grid ? h.grid === hit.grid : h.id === this.focus,
      );
      const next =
        stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length];
      this.keyboard = true;
      if (this.inputModality === "pointer") this.inputModality = "keyboard";
      this.typing.selectOnFocus = true;
      if (next?.grid) next.grid.enter(e.shiftKey);
      else this.focus = next?.id ?? "";
    } else if (hit?.choices && ["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      hit.action?.();
    } else if (!hit?.edit && ["PageDown", "PageUp"].includes(e.code)) {
      e.preventDefault();
      this.scroll((e.code === "PageDown" ? 1 : -1) * 160);
    } else if (hit?.edit) {
      if (
        hit.edit.step &&
        ["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)
      ) {
        e.preventDefault();
        const { min, max } = hit.edit.step;
        if (max >= min) {
          const value = String(
            e.key === "Home"
              ? min
              : e.key === "End"
                ? max
                : stepValue(
                    Number(hit.edit.value),
                    e.key === "ArrowUp" ? 1 : -1,
                    min,
                    max,
                  ),
          );
          this.clipboardRequest++;
          hit.edit.value = value;
          hit.edit.change(value);
        }
      } else if (
        (e.ctrlKey || e.metaKey) &&
        e.code === "KeyV" &&
        // The hidden text element receives a native paste, which needs no
        // clipboard permission.
        !typing
      ) {
        if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
          e.preventDefault();
          const request = ++this.clipboardRequest;
          const value = hit.edit.value;
          void navigator.clipboard
            .readText()
            .then((text) => this.insertClipboard(text, hit, value, request))
            .catch(() => {});
        }
      } else {
        this.typing.key(hit as typeof hit & { edit: TextEdit }, e);
      }
    } else if (
      hit?.change &&
      ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)
    ) {
      e.preventDefault();
      hit.change(
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? 1
            : Math.max(
                0,
                Math.min(
                  1,
                  (hit.value ?? 0) + (e.key === "ArrowLeft" ? -0.05 : 0.05),
                ),
              ),
      );
    } else if (arrowDirection(e.key)) {
      e.preventDefault();
      this.moveFocus(arrowDirection(e.key)!);
    } else if ((e.shiftKey && e.code === "F10") || e.code === "ContextMenu") {
      e.preventDefault();
      if (hit)
        hit.context?.({
          x: hit.rect.x + hit.rect.w,
          y: hit.rect.y,
          button: 2,
          shiftKey: false,
        });
    } else if (hit?.actionsOnActivate && e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!e.repeat)
        hit.context?.({
          x: hit.rect.x + hit.rect.w,
          y: hit.rect.y,
          button: 2,
          shiftKey: false,
        });
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      hit?.action?.({
        x: hit.rect.x,
        y: hit.rect.y,
        button: 0,
        shiftKey: e.shiftKey,
      });
    }
    this.textInput?.sync();
    this.invalidate();
  };
  paint() {
    if (this.skin) withSkin(this.skin, () => this.paintAll());
    else this.paintAll();
  }
  private paintAll() {
    if (this.disposed) return;
    const began = performance.now();
    this.cameraMoving = this.surface?.cameraMoved?.() ?? false;
    this.paintPanels();
    if (!this.visible || (!this.dirty && !this.part)) {
      this.idlePaintCount = (this.idlePaintCount ?? 0) + 1;
    }
    if (this.visible && this.marks && this.surface?.marks) {
      if (this.marks.lines && this.surface.lines)
        this.sendLines(this.marks.lines, this.surface.lines);
      this.paintMarks(this.marks, this.surface.marks);
    }
    // A scene capture can restore the old layer after the window with it was closed.
    const hologram = this.surface?.hologram;
    if (hologram?.isEnabled && !this.hologramOn) hologram.hide();
    this.paintMs = (this.paintMs ?? 0) + performance.now() - began;
  }
  private sendLines(
    lines: NonNullable<CanvasMarks["lines"]>,
    layer: SurfaceLines,
  ) {
    const now = lines.revision();
    const revision = now && `${now}:${this.width}:${this.height}`;
    // A scene capture can restore the old layer after the last line went away.
    if (!revision && layer.isEnabled) layer.isEnabled = false;
    if (revision === this.linesRevision) return;
    this.linesRevision = revision;
    layer.isEnabled = this.visible && !!revision;
    layer.pen.clear();
    if (!revision) {
      layer.send(this.width, this.height);
      return;
    }
    lines.draw(layer.pen);
    this.uploadedBytes =
      (this.uploadedBytes ?? 0) + layer.send(this.width, this.height);
  }
  /** Without a scene that draws them, the lines are a part of the marks. */
  private marksNow(marks: CanvasMarks) {
    const lines = this.surface?.lines ? "" : (marks.lines?.revision() ?? "");
    return marks.revision() + lines;
  }
  private drawMarks(marks: CanvasMarks) {
    if (!this.surface?.lines) marks.lines?.draw(canvasPen(this.ctx));
    if (this.looks) withSkin(this.looks.own ?? this.skin, marks.draw);
    else marks.draw();
  }
  /** Puts the painted marks where they are now. False: they have to be painted. */
  private placeMarks(
    moving: readonly MovingMark[],
    layer: SurfaceLayer["layer"],
  ) {
    const painted = this.paintedMarks,
      zoom = this.pixelRatio * this.scale;
    let apart = false,
      exact = true;
    const placed: PlacedPart[] = [];
    // The canvas was emptied since then, or its letters are others now.
    if (!painted || (painted.some((at) => at.from) && !this.marksInk?.known))
      return false;
    moving.forEach((mark, i) => {
      const at = painted[i]!;
      const x = (mark.x - at.x) * zoom,
        y = (mark.y - at.y) * zoom,
        step = Math.hypot(mark.x - at.lastX, mark.y - at.lastY) * zoom;
      at.lastX = mark.x;
      at.lastY = mark.y;
      // The same quarter of a pixel: nothing moved.
      const still = Math.max(Math.abs(x), Math.abs(y)) < 0.125,
        dx = still ? 0 : Math.round(x),
        dy = still ? 0 : Math.round(y);
      if (!still && (!at.from || (!mark.whole && step < FAST))) exact = false;
      if (dx || dy) apart = true;
      if (at.from) placed.push({ from: at.from, dx, dy });
    });
    // One that has no part for itself cannot stand beside others that are put elsewhere.
    if (!exact || (apart && placed.length < moving.length)) return false;
    layer.placed = apart ? placed : undefined;
    return true;
  }
  private paintMarks(marks: CanvasMarks, { texture, layer }: SurfaceLayer) {
    const moving = marks.moving?.(),
      revision = moving
        ? moving.map(({ id, look }) => `${id}:${look}`).join("|")
        : this.marksNow(marks),
      skin = this.looks?.own ?? this.skin;
    // A scene capture can restore the old layer after the last mark went away during its draw.
    if (!revision && layer.isEnabled) layer.isEnabled = false;
    // With the zoom of the browser as many pixels can belong to a smaller picture.
    const size = `${this.backingWidth}:${this.backingHeight}:${this.scale}:${this.pixelRatio}`;
    const now = performance.now();
    if (
      revision === this.marksRevision &&
      (!revision ||
        (size === this.marksSize &&
          skin === this.marksSkin &&
          !(this.marksDirty && now - this.marksAt >= 33) &&
          (!moving || this.placeMarks(moving, layer))))
    )
      return;
    layer.placed = undefined;
    this.paintedMarks = undefined;
    this.marksSkin = skin;
    this.marksRevision = revision;
    this.marksDirty = false;
    this.marksAt = now;
    if (!revision) {
      // The old marks stay in the hidden layer and go when the next ones are
      // drawn. A clearing with nothing drawn after it can get lost: Chrome then
      // showed the old aim lines again behind the next mark.
      this.marksPanels = [];
      return;
    }
    const c = texture.getContext() as CanvasRenderingContext2D;
    this.marksInk ??= measureInk(c);
    const resized = size !== this.marksSize;
    if (resized) {
      this.marksSize = size;
      texture.scaleTo(this.backingWidth, this.backingHeight);
      this.marksInk.forget(true);
      this.marksArea = undefined;
    }
    const before = this.marksArea;
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (before) c.clearRect(before.x, before.y, before.w, before.h);
    this.marksInk.start();
    const zoom = this.pixelRatio * this.scale;
    c.setTransform(zoom, 0, 0, zoom, 0, 0);
    const { ctx, panels } = this;
    this.ctx = c;
    this.panels = [];
    const ends: number[] = [];
    try {
      if (moving)
        withSkin(skin, () => {
          for (const mark of moving) {
            mark.draw();
            ends.push(this.marksInk!.at());
          }
        });
      else this.drawMarks(marks);
    } finally {
      this.marksPanels = this.panels;
      this.ctx = ctx;
      this.panels = panels;
    }
    // A fresh marker texture starts transparent. Send only the areas of
    // the new marks, even when they are on opposite sides of the view.
    const { ink, changed, bands } = this.marksInk.end(
      this.backingWidth,
      this.backingHeight,
      resized,
    );
    this.marksArea = ink;
    if (moving) this.paintedMarks = this.apartMarks(moving, ends);
    layer.bands = bands?.length ? bands : ink && [ink];
    layer.isEnabled = this.visible && !!this.marksArea;
    this.markPaintCount++;
    for (const part of changed) this.send(texture, part);
  }
  /** The painted marks, each with the part of the canvas that it has for itself, where nothing of
   * it was cut off. */
  private apartMarks(
    moving: readonly MovingMark[],
    ends: readonly number[],
  ): PaintedMark[] {
    const parts = moving.map((_, i) => {
      const ink = this.marksInk!.areaOf(i ? ends[i - 1]! : 0, ends[i]!);
      // Between two pixels it also reads the empty ones around it.
      return ink && { x: ink.x - 1, y: ink.y - 1, w: ink.w + 2, h: ink.h + 2 };
    });
    return moving.map(({ x, y }, i) => {
      const from = parts[i],
        alone =
          from &&
          from.x >= 0 &&
          from.y >= 0 &&
          from.x + from.w <= this.backingWidth &&
          from.y + from.h <= this.backingHeight &&
          !parts.some((other, n) => n !== i && other && overlaps(other, from));
      return { ...{ x, y, lastX: x, lastY: y }, ...(alone && { from }) };
    });
  }
  private send(
    texture: SurfaceTexture,
    part: Rect,
    pixels?: Uint8ClampedArray,
  ) {
    if (pixels) texture.send(part, pixels);
    else texture.send(part);
    if (texture === this.texture)
      this.panelPixels = (this.panelPixels ?? 0) + part.w * part.h;
    else this.markPixels = (this.markPixels ?? 0) + part.w * part.h;
    this.uploadedBytes = (this.uploadedBytes ?? 0) + 4 * part.w * part.h;
  }
  private paintPanels() {
    if (
      !this.scopedInput ||
      document.activeElement === this.canvas ||
      this.textInput?.owns()
    )
      this.controller?.poll();
    if (this.wakeAt && performance.now() >= this.wakeAt) {
      this.dirty = true;
      this.because("clock");
    }
    let frameRevision = this.frameRevision();
    // Another tool has the screen. `setVisible` asks for the whole picture when it is over.
    if (!this.visible) return;
    // Without a canvas of their own the marks are a part of this picture.
    const marks = this.surface?.marks ? undefined : this.marks;
    if (marks) frameRevision += this.marksNow(marks);
    const projectionChanged = frameRevision !== this.lastFrameRevision;
    if (projectionChanged) this.dirty = true;
    const follow = this.followRevision?.() ?? "";
    const followed = follow !== (this.lastFollowRevision ?? "");
    const pieceFollow = this.followByPiece?.();
    let changedFollowIds: string[] | undefined;
    if (pieceFollow) {
      for (const [id, rev] of Object.entries(pieceFollow))
        if (this.lastPieceFollow.get(id) !== rev)
          (changedFollowIds ??= []).push(id);
      for (const id of this.lastPieceFollow.keys())
        if (!(id in pieceFollow)) (changedFollowIds ??= []).push(id);
    }
    const pieceFollowed = !!changedFollowIds?.length;
    const w = Math.max(1, Math.round(this.canvas.clientWidth)),
      h = Math.max(1, Math.round(this.canvas.clientHeight));
    const pixelRatio = this.onGlass ? 1 : screenPixels(window.devicePixelRatio);
    this.pixelRatio = pixelRatio;
    this.selectLayout(w, h);
    const rev = `${w}:${h}:${this.scale}:${pixelRatio}`;
    const resized = rev !== this.revision;
    if (resized) {
      this.revision = rev;
      const backingWidth = Math.round(w * pixelRatio),
        backingHeight = Math.round(h * pixelRatio);
      if (
        backingWidth !== this.backingWidth ||
        backingHeight !== this.backingHeight
      ) {
        this.texture.scaleTo(backingWidth, backingHeight);
        this.ink?.forget(true);
        this.backingWidth = backingWidth;
        this.backingHeight = backingHeight;
      }
      this.dirty = true;
    }
    // scaleTo clears/reallocates the texture. Repaint and upload in this same
    // render frame; throttling after a resize exposes a blank HUD texture.
    // Pointer-following content (a dragged or held item, a release glide) paints every
    // frame so it tracks the pointer 1:1; everything else keeps the 30 Hz HUD cadence.
    const fluid = this.fluid || !!this.active?.moved;
    // A part that could not be painted alone may have left its place empty: everything, at once.
    if (this.part && this.widgets?.size)
      for (const { due } of this.widgets.values())
        if (due !== undefined) this.dirty = true;
    const now = performance.now();
    this.frameTime = now;
    const pieces = !this.dirty && !this.part && !fluid && this.widgets?.size,
      moved =
        (followed ? (pieces ? this.follow(now) : false) : true) &&
        (pieceFollowed
          ? pieces
            ? this.follow(now, changedFollowIds)
            : false
          : true),
      broken = !moved || (!!pieces && this.paintPieces(now));
    if (!broken) {
      this.lastFollowRevision = follow;
      if (pieceFollow) {
        this.lastPieceFollow.clear();
        for (const [id, v] of Object.entries(pieceFollow))
          this.lastPieceFollow.set(id, v);
      }
    } else this.dirty = true;
    if (
      (!this.dirty && !this.part) ||
      (!resized &&
        !fluid &&
        !projectionChanged &&
        !broken &&
        now - this.lastPaint < 33)
    )
      return;
    this.lastPaint = performance.now();
    this.frameTime = this.lastPaint;
    if (projectionChanged) this.because("words over the picture");
    if (typeof broken === "string")
      this.because(`${broken}, beside something else`);
    else if (broken) this.because("labels in the world");
    if (resized) this.because("size");
    if (fluid) this.because("held by the pointer");
    if (!this.why?.size) this.because("control or window");
    for (const cause of this.why!) this.countCause(cause);
    this.why!.clear();
    this.lastFrameRevision = frameRevision;
    this.lastFollowRevision = follow;
    if (pieceFollow) {
      this.lastPieceFollow.clear();
      for (const [id, v] of Object.entries(pieceFollow))
        this.lastPieceFollow.set(id, v);
    }
    const part = this.dirty || fluid ? undefined : this.partPixels(pixelRatio);
    this.part = undefined;
    this.dirty = false;
    this.width = w / this.scale;
    this.height = h / this.scale;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.save();
    if (part) {
      // Everything is drawn, for the controls, but only this part is painted.
      this.ctx.beginPath();
      this.ctx.rect(part.x, part.y, part.w, part.h);
      this.ctx.clip();
    }
    this.ctx.clearRect(0, 0, this.backingWidth, this.backingHeight);
    this.ink?.start(!!part);
    this.ctx.setTransform(
      pixelRatio * this.scale,
      0,
      0,
      pixelRatio * this.scale,
      0,
      0,
    );
    this.hits = [];
    this.panels = [];
    this.passiveRegions = undefined;
    this.allowScenePointer = false;
    this.through = undefined;
    this.sceneKeyCodes = undefined;
    this.sceneDraws = undefined;
    this.fluid = false;
    this.pointerRead = false;
    this.hologramOn = false;
    this.wakeAt = 0;
    this.actionMenu = undefined;
    this.overlayQueue = [];
    this.widgets?.clear();
    this.widgetOrder = 0;
    try {
      if (marks) this.drawMarks(marks);
      this.draw();
      this.textKeyboard?.draw();
      this.paintOverlays();
      if (this.picker) this.paintPicker();
      if (this.dialog) this.paintDialog();
      this.padPointer?.draw();
    } finally {
      this.ctx.restore();
    }
    if (!this.hologramOn) this.surface?.hologram?.hide();
    this.textInput?.sync();
    const focused = this.hits.find((h) => h.id === this.focus);
    let nextAriaLabel = this.defaultLabel;
    if (focused) {
      const resolvedLabel = focused.a11y
        ? formatGlassAriaLabel(focused.a11y)
        : focused.label;
      nextAriaLabel =
        this.picker || this.actionMenu
          ? `Sidereal. ${resolvedLabel}. Use arrow keys to choose. Enter confirms. Escape cancels.`
          : focused.grid
            ? `Sidereal. ${resolvedLabel}. ${focused.grid.hint}. Tab switches focus.`
            : `Sidereal. ${resolvedLabel}. ${focused.edit ? "Type to edit. Backspace deletes. " : ""}Tab moves through interface. Escape returns to game.`;
    }
    if (nextAriaLabel !== this.lastAriaLabel) {
      this.lastAriaLabel = nextAriaLabel;
      this.canvas.setAttribute("aria-label", nextAriaLabel);
    }
    this.repaintCount = (this.repaintCount ?? 0) + 1;
    const layer: SurfaceLayer["layer"] | undefined = this.surface?.layer;
    let changed: Rect[];
    if (part) {
      this.ink?.drop(part);
      changed = [part];
      if (layer?.bands) layer.bands = widenBands(layer.bands, part);
    } else {
      const all = this.ink?.end(this.backingWidth, this.backingHeight);
      changed = all?.changed ?? [];
      if (layer) layer.bands = all?.bands;
    }
    for (const area of changed) this.send(this.texture, area);
    if (!changed.length) return;
    this.textureUploadCount = (this.textureUploadCount ?? 0) + 1;
    if (!part) this.fullUploadCount = (this.fullUploadCount ?? 0) + 1;
  }
  private partPixels(pixelRatio: number) {
    if (!this.part) return;
    const zoom = pixelRatio * this.scale;
    const { x, y, w, h } = this.part;
    const left = Math.max(0, Math.floor(x * zoom)),
      top = Math.max(0, Math.floor(y * zoom));
    return {
      x: left,
      y: top,
      w: Math.min(this.backingWidth, Math.ceil((x + w) * zoom)) - left,
      h: Math.min(this.backingHeight, Math.ceil((y + h) * zoom)) - top,
    };
  }
  closeDialog(reason: "dismiss" | "action" | "invalidated" = "dismiss") {
    if (!this.dialog) return false;
    if (
      reason === "dismiss" &&
      this.dialog.kind === "managed" &&
      (this.dialog.pending || this.dialog.dismissible === false)
    )
      return false;
    const current = this.dialog;
    this.dialog = undefined;
    this.focus = current.trigger;
    this.keyboard = current.keyboard;
    this.hits = [];
    this.invalidate();
    if (reason === "dismiss" && current.kind === "managed")
      current.options.onCancel?.();
    return true;
  }
  private paintDialog() {
    const request = this.dialog!;
    let title: string;
    let message: string;
    let tone: CanvasDialogOptions["tone"];
    let skin: UiSkin | undefined;
    let actions: readonly CanvasDialogAction[];
    let touch = this.pointerType === "touch";
    if (request.kind === "confirmation") {
      const choice = this.hits.find(
        (h) => h.id === request.trigger && !h.disabled,
      )?.confirmation;
      // Rebind each paint. A disabled or vanished trigger cancels pending consent.
      if (!choice) {
        this.closeDialog("invalidated");
        this.focus = "";
        return;
      }
      skin = choice.skin;
      tone = "danger";
      title = choice.title;
      message = choice.message;
      actions = [
        {
          id: "cancel",
          label: "Cancel",
          variant: "secondary",
          action: () => {},
        },
        {
          id: "accept",
          label: choice.accept,
          variant: "danger",
          action: choice.run,
        },
      ];
    } else {
      const live = request.options.read?.();
      if (request.options.read && (!live || live.valid === false)) {
        this.closeDialog("invalidated");
        return;
      }
      title = live?.title ?? request.options.title;
      message = live?.message ?? request.options.message;
      tone = request.options.tone;
      touch = request.options.touch ?? touch;
      request.pending = !!live?.pending;
      actions = this.resolveDialogActions(request.options, live);
      if (!actions.length) {
        this.closeDialog("invalidated");
        return;
      }
    }
    // The trigger has been repainted for this frame. Follow its current look,
    // even if the player changed the window setting with the prompt open.
    withSkin(skin ?? this.looks?.own ?? this.skin, () => {
      this.drawQuestion(
        title,
        message,
        actions,
        touch,
        uiTheme.colors[tone ?? "primary"],
      );
    });
  }
  private drawQuestion(
    title: string,
    message: string,
    actions: readonly CanvasDialogAction[],
    touch: boolean,
    accent: string,
  ) {
    const request = this.dialog!;
    this.hits = [];
    this.panels = [];
    const c = this.ctx;
    c.save();
    c.fillStyle = rgba(uiTheme.surface.scrim, 0.67);
    c.fillRect(0, 0, this.width, this.height);
    const lines = this.wrap(message, dialogWidth(this.width) - 34, 16, "body");
    const layout = dialogLayout(
      this.width,
      this.height,
      actions.length,
      touch,
      lines.length,
    );
    const { panel: r, body } = layout;
    request.rect = r;
    this.panel(r, true, accent);
    this.windowHeading(title, r, 43, 12, true, accent);
    if (lines.length * 22 > body.h) {
      // The footer stays reachable while a finger, wheel or Page Down reads the rest.
      const wrapped = this.wrap(message, Math.max(1, body.w - 10), 16, "body");
      const limit = wrapped.length * 22 - body.h;
      const scroll = (request.scroll ??= { offset: 0, limit });
      scroll.offset = Math.min(scroll.offset, limit);
      scrollView(this, "dialog-body", body, scroll, (content) => {
        this.paragraph(message, content, 16);
        return wrapped.length * 22;
      });
    } else {
      request.scroll = undefined;
      this.paragraph(message, body, 16);
    }
    const enabledIds: string[] = [];
    actions.forEach((item, index) => {
      const id = "dialog-" + item.id;
      const disabled = !!item.disabled;
      const pending = !!item.pending;
      if (!disabled && !pending) enabledIds.push(id);
      this.button(
        id,
        item.label,
        layout.buttons[index],
        () => {
          if (this.dialog !== request) return;
          if (item.dismiss !== false) {
            this.closeDialog("action");
          }
          item.action();
        },
        {
          variant: item.variant ?? "secondary",
          disabled,
          pending,
          a11y: {
            role: "button",
            label:
              index === 0 ? `${title}. ${message}. ${item.label}` : item.label,
            disabled,
            pending,
            position: { index, total: actions.length },
          },
        },
      );
    });
    if (
      enabledIds.length &&
      !enabledIds.includes(this.focus) &&
      this.keyboard
    ) {
      this.focus = enabledIds[0];
    }
    c.restore();
  }
  private closePicker() {
    if (!this.picker) return;
    this.focus = this.picker.trigger;
    this.keyboard = this.picker.keyboard;
    this.picker = undefined;
    this.invalidate();
  }
  private commitChoice(item: NonNullable<Hit["choices"]>, index: number) {
    if (!this.picker) return;
    this.closePicker();
    if (index >= 0 && index < item.labels.length && index !== item.selected)
      item.choose(index);
  }
  /** Resolve the trigger again after clipping and window changes. A vanished
   * or disabled field must not leave an active popup over another screen. */
  private paintPicker() {
    const picker = this.picker!;
    const hit = this.hits.find((h) => h.id === picker.trigger && !h.disabled);
    const item = hit?.choices;
    if (!hit || !item) {
      this.closePicker();
      this.focus = "";
      return;
    }
    const { row, ...box } = choiceLayout(
      hit.rect,
      item.labels.length,
      this.width,
      this.height,
    );
    withSkin(item.skin ?? this.looks?.own ?? this.skin, () => {
      this.panel(box, true);
      item.labels.forEach((label, i) => {
        const id = hit.id + ":choice:" + i;
        const active = item.selected === i;
        this.button(
          id,
          (active ? "✓  " : "    ") + label,
          { x: box.x + 6, y: box.y + 6 + i * row, w: box.w - 12, h: row - 2 },
          () => this.commitChoice(item, i),
          { variant: "ghost", selected: active },
        );
        this.hits.at(-1)!.label = label + (active ? ", selected" : "");
      });
    });
  }

  /** A single choice from a short list. Paint the menu above clipped windows. */
  select<T extends string>(
    id: string,
    label: string,
    values: readonly T[],
    value: T,
    r: Rect,
    change: (value: T) => void,
    options: { disabled?: boolean; format?: (value: T) => string } = {},
  ) {
    const selected = values.indexOf(value);
    const format = options.format ?? ((v: T) => v);
    let style: ControlStyle | undefined;
    this.button(
      id,
      "",
      r,
      () => {
        const index = Math.max(0, selected);
        this.picker = { trigger: id, index, keyboard: this.keyboard };
        this.focus = id + ":choice:" + index;
        this.invalidate();
      },
      {
        disabled: options.disabled || !values.length,
        variant: "secondary",
        part: "field",
        selected: this.picker?.trigger === id,
        content: (now) => (style = now.style),
      },
    );
    const hit = this.hits.at(-1)!;
    hit.label = label + ", " + format(value);
    hit.choices = {
      skin: wornSkin(),
      labels: values.map(format),
      selected,
      choose: (i) => change(values[i]),
    };
    const own = !style || style.build === "outline",
      tone = !own
        ? style!.text
        : hit.disabled
          ? uiTheme.colors.textMuted
          : palette.text;
    this.text(format(value), r.x + 9, r.y + (r.h - 14) / 2, 14, tone, r.w - 25);
    // The same arrow as the kit's own pickers.
    const c = this.ctx,
      x = r.x + r.w - 13,
      y = r.y + r.h / 2;
    c.save();
    c.beginPath();
    c.moveTo(x - 5, y - 2.5);
    c.lineTo(x, y + 2.5);
    c.lineTo(x + 5, y - 2.5);
    c.strokeStyle = hit.disabled ? tone : own ? palette.blue : style!.mark;
    c.lineWidth = 1.6;
    c.lineCap = c.lineJoin = "round";
    c.stroke();
    c.restore();
  }
  /** The chamfered control outline. Insets stay parallel at the corners. */
  private framePath(r: Rect, inset = 0) {
    const c = this.ctx,
      x = r.x + inset,
      y = r.y + inset,
      w = Math.max(0, r.w - inset * 2),
      h = Math.max(0, r.h - inset * 2),
      cut = Math.max(0, this.controlCut(r) - inset * 0.586);
    outlinePath(c, x, y, w, h, cut);
  }
  private controlCut(r: Rect) {
    const { cornerCut } = uiTheme.frame;
    return controlCornerCut(r.w, r.h, r.h >= 44 ? cornerCut + 2 : cornerCut);
  }
  private polylines(
    r: Rect,
    lines: readonly (readonly (readonly number[])[])[],
  ) {
    const c = this.ctx;
    c.beginPath();
    for (const line of lines)
      line.forEach(([x, y], i) => {
        if (i === 0) c.moveTo(r.x + x, r.y + y);
        else c.lineTo(r.x + x, r.y + y);
      });
  }
  /** `strong`: a window or whatever else lies over the page. `form`: in place of what
   * the theme says. */
  panel(
    r: Rect,
    strong = false,
    accent: string = palette.blue,
    form: PanelForm = uiTheme.panel.form,
  ) {
    this.panels.push(r);
    const c = this.ctx;
    const { surface, glow } = uiTheme;
    const alpha = strong ? surface.windowOpacity : this.opacity;
    const frame = panelFrameGeometry(r.w, r.h);
    if (form !== "frame" && builds.panel) {
      const color = strong
        ? uiTheme.panel.window || surface.raised
        : form === "fill"
          ? surface.raised
          : undefined;
      builds.panel(c, r, form, {
        ground: color && rgba(color, alpha),
        line: strong ? accent : palette.line,
        path: () => {
          // A window with its title on a plate is a plain sheet below it.
          if (strong && uiTheme.panel.head) {
            c.beginPath();
            c.rect(r.x, r.y, r.w, r.h);
          } else {
            this.polylines(r, [frame.outline]);
            c.closePath();
          }
        },
      });
      return;
    }
    c.save();
    // Its corners are blunt. With the browser's limit of 10 its edge would count as far out as the
    // longest spike a sharp corner could have, and touch its neighbours.
    c.miterLimit = 2;
    this.polylines(r, [frame.outline]);
    c.closePath();
    const gradient = c.createLinearGradient(0, r.y, 0, r.y + r.h);
    gradient.addColorStop(
      0,
      rgba(strong ? surface.panelTop : surface.panel, alpha),
    );
    gradient.addColorStop(
      Math.min(0.6, 72 / Math.max(1, r.h)),
      rgba(surface.panel, alpha),
    );
    gradient.addColorStop(1, rgba(surface.panelBottom, alpha));
    c.fillStyle = gradient;
    c.fill();
    c.strokeStyle = rgba(strong ? accent : palette.line, 0.8);
    c.lineWidth = uiTheme.frame.borderWidth;
    c.stroke();
    // Brackets carry the brightness. A plain panel gets two and never glows.
    c.strokeStyle = accent;
    c.lineWidth = strong ? uiTheme.frame.focusWidth : 1.5;
    if (strong) {
      c.shadowColor = accent;
      c.shadowBlur = glow.soft + 2;
    }
    this.polylines(r, strong ? frame.accents : frame.accents.slice(0, 2));
    c.stroke();
    c.restore();
  }
  /** Bounded LRU text width lookup so repeated text/wrapping avoids redundant measureText calls. */
  measureWidth(font: string, text: string): number {
    const c = this.ctx;
    const measureFn = c.measureText;
    let cache = this.measureCache;
    if (!cache) {
      cache = new Map();
      this.measureCache = cache;
      this.lastMeasureFn = measureFn;
    } else if (this.lastMeasureFn !== measureFn) {
      cache.clear();
      this.lastMeasureFn = measureFn;
    }
    const key = `${font}\0${text}`;
    const cached = cache.get(key);
    if (cached !== undefined) {
      cache.delete(key);
      cache.set(key, cached);
      return cached;
    }
    if (font) c.font = font;
    const width = c.measureText(text).width;
    if (cache.size >= MAX_MEASURE_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, width);
    return width;
  }
  /** Wrap text into lines fitting `maxWidth`, reusing cached text metrics. */
  wrap(
    text: string,
    maxWidth: number,
    size = 15,
    face: CanvasTypeface = "label",
  ): string[] {
    const font = canvasFont(size, face);
    const lines: string[] = [];
    let line = "";
    for (const word of text.split(" ")) {
      if (line && this.measureWidth(font, line + word) > maxWidth) {
        lines.push(line);
        line = "";
      }
      line += word + " ";
    }
    lines.push(line);
    return lines;
  }
  /** Set while words and signs stand on the picture itself: each gets a thin dark line around it, so it
   * reads over a white floor and a bright star. */
  bare = false;
  text(
    text: string,
    x: number,
    y: number,
    size = 16,
    color = palette.text,
    maxWidth?: number,
    outline = false,
    face: CanvasTypeface = "label",
  ) {
    const c = this.ctx;
    if (text && this.screen && size < this.screen.least) {
      this.screen.small?.(text, size);
      size = this.screen.least;
    }
    const font = canvasFont(size, face);
    c.font = font;
    c.fillStyle = color;
    c.textBaseline = "top";
    if (maxWidth !== undefined) text = text.trimEnd();
    if (maxWidth !== undefined && this.measureWidth(font, text) > maxWidth) {
      this.screen?.cut?.(text);
      if (maxWidth <= 0 || this.measureWidth(font, "…") > maxWidth) return;
      // Binary search keeps long server labels cheap on compact controls.
      let lo = 0,
        hi = text.length;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (this.measureWidth(font, text.slice(0, mid) + "…") <= maxWidth)
          lo = mid;
        else hi = mid;
      }
      if (lo && /[\uD800-\uDBFF]/.test(text[lo - 1])) lo--;
      text = text.slice(0, lo) + "…";
    }
    if (outline || this.bare) {
      c.save();
      c.strokeStyle = this.bare ? halo().color : "#020916";
      c.lineJoin = "round";
      c.lineWidth = this.bare ? halo().width : Math.max(2, size * 0.135);
      c.strokeText(text, x, y);
      c.restore();
    }
    c.fillText(text, x, y);
  }
  paragraph(text: string, r: Rect, size = 15, color = palette.muted) {
    let y = r.y;
    for (const line of this.wrap(text, r.w, size, "body")) {
      this.text(line, r.x, y, size, color, undefined, false, "body");
      y += size + 6;
    }
  }
  /** The style of the button drawn last. */
  private drawn?: ControlStyle;
  /** Paints on the button drawn last, in the letters that are read on it. */
  onButton(paint: () => void) {
    if (this.drawn) onControl(this.drawn, paint);
    else paint();
  }
  button(
    id: string,
    label: string,
    r: Rect,
    action: () => void,
    options: CanvasControlState & {
      confirmation?: Confirmation;
      description?: string;
      /** A second, quieter line under the label. */
      caption?: string;
      /** Opt-in leading icon or preview hook (raster image or custom canvas painter). */
      icon?:
        | GlassMediaSource
        | ((
            ui: CanvasUI,
            rect: Rect,
            state: {
              disabled: boolean;
              focused: boolean;
              hovered: boolean;
              pressed: boolean;
              selected: boolean;
            },
          ) => void);
      /** No box around it in any theme: a ground under the pointer, a ring for the keys. */
      bare?: boolean;
      /** Paint the inside instead of the standard label, icon and pending mark. */
      content?: (paint: {
        readonly style: ReturnType<typeof canvasControlState>;
        /** 1 while held down, so content moves with the control. */
        readonly offset: number;
        readonly hovered: boolean;
      }) => void;
      /** Optional accessible role/state descriptor for canvas ARIA announcements. */
      a11y?: Partial<GlassA11yMeta>;
      /** Optional keyboard/gamepad focus group navigation. */
      grid?: GridNavigation;
    } = {},
  ) {
    const c = this.ctx,
      style = canvasControlState({
        ...options,
        variant: options.variant ?? (options.accent ? "warning" : "secondary"),
        focused: options.focused || id === this.focus,
        hovered: options.hovered || id === this.hover,
        pressed: options.pressed || id === this.active?.hit.id,
      });
    c.save();
    const active = style.interactive && (id === this.hover || options.hovered);
    const down =
      style.interactive && (options.pressed || id === this.active?.hit.id);
    const variant =
      options.variant ?? (options.accent ? "warning" : "secondary");
    const lit = !!options.selected || variant === "primary";
    const ring =
      style.focus !== "transparent" &&
      (options.focused || this.keyboard || this.inputModality !== "pointer");
    if (options.bare) this.bareBox(r, !!active, !!down, ring);
    else if (style.build === "outline" || !builds.control)
      this.outlineBox(r, style, options, lit, ring);
    else builds.control(c, r, style, { selected: options.selected, ring });
    const keycap = options.content
      ? null
      : /^(Esc|Tab|[A-Z])   (.+)$/.exec(label);
    let inset = 12;
    if (keycap) {
      const kw = keycap[1].length > 1 ? 35 : 24;
      const ky = r.y + (r.h - 24) / 2;
      c.fillStyle = uiTheme.surface.inset;
      c.fillRect(r.x + 8, ky, kw, 24);
      c.lineWidth = 1;
      c.strokeStyle = style.rim;
      c.strokeRect(r.x + 8.5, ky + 0.5, kw - 1, 23);
      c.textAlign = "center";
      this.text(keycap[1], r.x + 8 + kw / 2, ky + 5, 15, style.text);
      c.textAlign = "start";
      inset = kw + 17;
    } else if (options.icon && !options.content && r.w >= 20 && r.h >= 18) {
      const iconOnly = !label || r.w < 64;
      const iconSize = Math.max(
        14,
        Math.min(r.h - 10, iconOnly ? r.w - 10 : Math.min(24, r.w * 0.32)),
      );
      const iconRect: Rect = {
        x: iconOnly ? r.x + (r.w - iconSize) / 2 : r.x + 9,
        y: r.y + (r.h - iconSize) / 2 + (down ? 1 : 0),
        w: iconSize,
        h: iconSize,
      };
      if (typeof options.icon === "function") {
        c.save();
        c.beginPath();
        c.rect(iconRect.x, iconRect.y, iconRect.w, iconRect.h);
        c.clip();
        options.icon(this, iconRect, {
          disabled: !style.interactive,
          focused: options.focused || id === this.focus,
          hovered: !!active,
          pressed: !!down,
          selected: !!options.selected,
        });
        c.restore();
      } else {
        drawGlassMedia(this, iconRect, options.icon, {
          disabled: !style.interactive,
          tone: style.accent,
        });
      }
      inset = iconOnly ? r.w : iconSize + 16;
    }
    const text = options.content ? "" : (keycap?.[2] ?? label);
    const caption = r.h >= 36 ? options.caption : undefined;
    const size =
      r.h < 32 || r.w < 98 ? 14 : r.h >= 46 && variant === "primary" ? 18 : 16;
    const hasIcon = !!options.icon && !keycap;
    // A label too long for the indent still fits when centred edge to edge.
    const centered =
      !keycap &&
      !hasIcon &&
      !caption &&
      (r.w < 96 ||
        this.measureWidth(canvasFont(size), text) > r.w - inset - 8 ||
        variant === "primary" ||
        (options.variant !== undefined && !id.includes(":choice:")));
    this.drawn = style;
    const { content } = options;
    if (content)
      this.onButton(() =>
        content({ style, offset: down ? 1 : 0, hovered: !!active }),
      );
    const block = size + (caption ? 16 : 0);
    const textY = r.y + (r.h - block) / 2 + (down ? 1 : 0);
    if (options.pending && !options.content) {
      const mark = Math.min(16, r.h - 8);
      const room = r.w - inset - 12;
      const width = Math.min(
        this.measureWidth(canvasFont(size), text),
        Math.max(0, room - mark - 8),
      );
      // Too narrow for both: the turning mark stands in for the label.
      const alone = width < 14;
      const x = alone
        ? r.x + (r.w - mark) / 2
        : centered
          ? r.x + (r.w - mark - 8 - width) / 2
          : r.x + inset;
      if (!hasIcon || !alone)
        this.spinner(
          { x, y: r.y + (r.h - mark) / 2, w: mark, h: mark },
          style.rim,
        );
      if (!alone)
        this.text(text, x + mark + 8, textY, size, style.text, width + 1);
    } else if (!hasIcon || r.w - inset - 8 > 8) {
      if (centered) c.textAlign = "center";
      this.text(
        text,
        r.x + (centered ? r.w / 2 : inset),
        textY,
        size,
        style.text,
        centered ? r.w - 6 : r.w - inset - 8,
      );
    }
    if (caption && r.w - inset - 12 > 12)
      this.text(
        caption,
        r.x + inset,
        textY + size + 3,
        12,
        options.disabled ? uiTheme.colors.textMuted : style.soft,
        r.w - inset - 12,
      );
    c.restore();
    const resolvedAria: GlassA11yMeta | undefined = options.a11y
      ? {
          label: options.a11y.label ?? options.description ?? label,
          role: options.a11y.role ?? "button",
          description: options.a11y.description,
          selected: options.a11y.selected ?? options.selected,
          checked: options.a11y.checked,
          disabled: options.a11y.disabled ?? options.disabled,
          pending: options.a11y.pending ?? options.pending,
          expanded: options.a11y.expanded,
          valueText: options.a11y.valueText,
          position: options.a11y.position,
        }
      : undefined;
    const hitLabel = options.a11y?.label ?? options.description ?? label;
    this.hits.push({
      id,
      grid: options.grid,
      a11y: resolvedAria,
      label: options.pending ? `${hitLabel}, pending` : hitLabel,
      rect: r,
      confirmation: options.confirmation
        ? {
            ...options.confirmation,
            skin: wornSkin(),
            run: controlAction(action, () => options),
          }
        : undefined,
      action: controlAction(
        options.confirmation
          ? () => {
              if (this.actionMenu) {
                const menu = this.actionMenu;
                this.actionMenu = undefined;
                menu.dismiss();
              }
              this.dialog = {
                kind: "confirmation",
                trigger: id,
                keyboard: this.keyboard,
              };
              this.focus = "dialog-cancel";
              this.keyboard = true;
              this.invalidate();
            }
          : action,
        () => options,
      ),
      disabled: !style.interactive,
    });
  }
  /** A sign or word that stands straight on the picture. */
  private bareBox(r: Rect, active: boolean, down: boolean, ring: boolean) {
    const c = this.ctx;
    if (active || down) {
      this.framePath(r, 0.5);
      c.fillStyle = rgba(uiTheme.colors.primary, down ? 0.12 : 0.2);
      c.fill();
    }
    if (!ring) return;
    this.framePath(r, 1.5);
    c.strokeStyle = uiTheme.colors.primary;
    c.lineWidth = uiTheme.frame.focusWidth;
    c.stroke();
  }
  /** The dark box with a lit edge that the game's own controls are made of. */
  private outlineBox(
    r: Rect,
    style: ReturnType<typeof canvasControlState>,
    options: { selected?: boolean; disabled?: boolean },
    lit: boolean,
    ring: boolean,
  ) {
    const c = this.ctx;
    this.framePath(r, 0.5);
    c.fillStyle = style.fill;
    c.fill();
    if (style.inner)
      INNER_GLOW.forEach((alpha, i) => {
        if (r.h < 12 + i * 5) return;
        this.framePath(r, 2 + i * 2);
        c.strokeStyle = rgba(style.rim, alpha * style.inner);
        c.lineWidth = 2;
        c.stroke();
      });
    this.framePath(r, lit ? 1 : 0.5);
    if (style.glow) {
      c.shadowColor = style.rim;
      c.shadowBlur = options.selected ? uiTheme.glow.active : style.glow;
    }
    c.strokeStyle = rgba(style.rim, style.rimAlpha);
    c.lineWidth =
      lit && style.interactive
        ? uiTheme.frame.focusWidth
        : uiTheme.frame.borderWidth;
    c.stroke();
    c.shadowBlur = 0;
    if (!options.disabled && r.w > 24 && r.h > 18)
      this.controlCorners(r, style.rim, style.bracketed, lit);
    // A pointer press already shows on the control; keys and pads need a ring.
    if (ring) {
      this.framePath(r, 4);
      c.strokeStyle = style.ring;
      c.lineWidth = 1.5;
      c.stroke();
    }
  }
  /** Bright chamfers on lit controls; full brackets once selected. */
  private controlCorners(
    r: Rect,
    tone: string,
    bracketed: boolean,
    lit: boolean,
  ) {
    const c = this.ctx,
      cut = this.controlCut(r),
      run = bracketed ? Math.min(12, r.w / 5, r.h / 4) : 0,
      { w, h } = r,
      i = lit ? 1 : 0.5;
    const { corner, mark } = uiTheme.frame;
    if (bracketed && mark !== "brackets") {
      drawChosenMark(c, r, mark, tone, cut);
      return;
    }
    if (corner !== "cut") {
      if (corner === "slant") return;
      const [topLeft, , bottomRight] = cornerPoints(w - i * 2, h - i * 2, cut),
        inset = { ...r, x: r.x + i, y: r.y + i };
      this.polylines(inset, lit ? [topLeft, bottomRight] : [bottomRight]);
      c.strokeStyle = rgba(lit ? palette.text : tone, 0.88);
      c.lineWidth = 1.5;
      c.stroke();
      return;
    }
    const topLeft = [
      [i, cut + run],
      [i, cut],
      [cut, i],
      [cut + run, i],
    ];
    const bottomRight = [
      [w - i, h - cut - run],
      [w - i, h - cut],
      [w - cut, h - i],
      [w - cut - run, h - i],
    ];
    this.polylines(r, lit ? [topLeft, bottomRight] : [bottomRight]);
    c.strokeStyle = rgba(lit ? palette.text : tone, 0.88);
    c.lineWidth = bracketed ? 2.5 : 1.5;
    c.stroke();
  }
  /** Indeterminate progress: eight ticks with a bright head. Repaints itself
   * once per step, and holds still with reduced motion. */
  spinner(r: Rect, color: string = palette.blue) {
    const c = this.ctx,
      radius = Math.min(r.w, r.h) / 2,
      cx = r.x + r.w / 2,
      cy = r.y + r.h / 2;
    if (radius < 2) return;
    const still = this.still();
    const step = uiTheme.motion.spin / 8;
    const head = still ? 0 : Math.floor(performance.now() / step) % 8;
    c.save();
    c.lineWidth = Math.max(1.5, radius * 0.26);
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4,
        dx = Math.sin(angle),
        dy = -Math.cos(angle);
      c.strokeStyle = rgba(color, 1 - ((head - i + 8) % 8) * 0.12);
      c.beginPath();
      c.moveTo(cx + dx * radius * 0.52, cy + dy * radius * 0.52);
      c.lineTo(cx + dx * radius * 0.94, cy + dy * radius * 0.94);
      c.stroke();
    }
    c.restore();
    if (!still) this.wake(step);
  }
  /** Shared measured-value bar; callers provide real replicated quantities. */
  bar(r: Rect, fraction: number, color = palette.blue) {
    const c = this.ctx;
    if (uiTheme.frame.bar !== "solid") {
      drawFormedBar(c, r, fraction, color);
      return;
    }
    c.save();
    c.fillStyle = uiTheme.colors.input;
    c.fillRect(r.x, r.y, r.w, r.h);
    c.strokeStyle = rgba(palette.line, 0.55);
    c.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
    const w =
      Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0)) *
      (r.w - 4);
    const fill = c.createLinearGradient(r.x, 0, r.x + w, 0);
    fill.addColorStop(
      0,
      color === palette.blue ? "#097afb" : rgba(color, 0.72),
    );
    fill.addColorStop(1, color);
    c.fillStyle = fill;
    c.shadowColor = color;
    c.shadowBlur = 3;
    c.fillRect(r.x + 2, r.y + 2, w, Math.max(1, r.h - 4));
    c.shadowBlur = 0;
    c.fillStyle = "#efffff74";
    if (r.h > 6) c.fillRect(r.x + 2, r.y + 2, w, 1);
    c.restore();
  }
  windowFrame(
    id: string,
    title: string,
    r: Rect,
    focused: boolean,
    move: (dx: number, dy: number) => void,
    close: () => void,
    options: {
      touch?: boolean;
      closable?: boolean;
      closeDisabled?: boolean;
      draggable?: boolean;
      headerReserve?: number;
      onFocus?: () => void;
    } = {},
  ) {
    const touch = !!options.touch;
    const closable = options.closable !== false;
    const draggable = options.draggable !== false;
    const closeW = touch ? Math.min(44, Math.max(28, r.w - 16)) : 34;
    const closeH = touch ? Math.min(44, Math.max(27, r.h)) : 32;
    const headerH = touch ? 44 : 43;
    const extraReserve = Math.max(0, options.headerReserve ?? 0);
    const closeReserve =
      (closable ? (touch ? closeW + 6 : 48) : 12) + extraReserve;
    // Only the front window has lit brackets.
    this.panel(r, true, focused ? palette.blue : palette.line);
    this.hits.push({
      id: id + "-surface",
      label: title,
      rect: r,
      surface: true,
      press: options.onFocus,
      action: () => {},
    });
    const c = this.ctx;
    this.windowHeading(
      title,
      r,
      headerH,
      closeReserve,
      focused,
      focused ? palette.blue : palette.line,
    );
    if (draggable) {
      this.drag(
        id + "-title",
        "Move " + title,
        { x: r.x, y: r.y, w: Math.max(0, r.w - closeReserve), h: headerH },
        move,
      );
      if (options.onFocus) this.hits.at(-1)!.press = options.onFocus;
    }
    if (closable) {
      const closeRect: Rect = touch
        ? { x: r.x + r.w - closeW, y: r.y, w: closeW, h: closeH }
        : { x: r.x + r.w - 42, y: r.y + 6, w: closeW, h: closeH };
      this.button(id + "-close", "×", closeRect, close, {
        variant: this.hover === id + "-close" ? "danger" : "ghost",
        disabled: options.closeDisabled,
        content: ({ style, offset }) => {
          // Drawn, not lettered: the character of the font is a few pixels wide.
          const x = closeRect.x + closeW / 2,
            y = closeRect.y + closeH / 2 + offset,
            arm = touch ? 7 : 5.5;
          c.beginPath();
          c.moveTo(x - arm, y - arm);
          c.lineTo(x + arm, y + arm);
          c.moveTo(x + arm, y - arm);
          c.lineTo(x - arm, y + arm);
          c.strokeStyle = style.text;
          c.lineWidth = 2;
          c.stroke();
        },
      });
      const closeHit = this.hits.at(-1)!;
      closeHit.label = "Close " + title;
      if (options.onFocus) closeHit.press = options.onFocus;
    }
  }
  private windowHeading(
    title: string,
    r: Rect,
    headerH: number,
    closeReserve: number,
    focused: boolean,
    edge: string,
  ) {
    const c = this.ctx;
    const heading = title.toUpperCase();
    const lettered =
      this.measureWidth(canvasFont(19, "title"), heading) <=
      r.w - closeReserve - 28;
    const { head, headInk, headLine } = uiTheme.panel;
    c.save();
    if (head) {
      const w = Math.min(
          this.measureWidth(canvasFont(19, "title"), heading) + 62,
          r.w - closeReserve + 14,
        ),
        end = leanOf({ x: 0, y: 0, w, h: headerH });
      c.globalAlpha = focused ? 1 : 0.8;
      c.fillStyle = head;
      c.beginPath();
      c.moveTo(r.x, r.y);
      c.lineTo(r.x + w, r.y);
      c.lineTo(r.x + w - end, r.y + headerH);
      c.lineTo(r.x, r.y + headerH);
      c.fill();
      c.fillStyle = headLine;
      c.fillRect(r.x, r.y + headerH, r.w, 3);
      c.globalAlpha = 1;
    }
    // One hairline that fades toward the close control, as in section dividers.
    const seam = Math.max(12, r.w - 28);
    const line = c.createLinearGradient(r.x + 14, 0, r.x + 14 + seam, 0);
    line.addColorStop(0, edge);
    line.addColorStop(0.35, rgba(palette.line, 0.7));
    line.addColorStop(1, rgba(palette.line, 0.25));
    c.fillStyle = line;
    if (!head) c.fillRect(r.x + 14, r.y + headerH, seam, 1);
    for (let i = 0; i < 3; i++) {
      c.fillStyle = rgba(headInk || edge, 1 - i * 0.23);
      c.fillRect(r.x + 11, r.y + 13 + i * 6.5, 3, 4.5);
    }
    c.restore();
    this.text(
      heading,
      r.x + 23,
      r.y + (lettered ? 11 : 10),
      lettered ? 19 : 20,
      headInk || (focused ? palette.text : palette.muted),
      Math.max(0, r.w - closeReserve - 22),
      false,
      lettered ? "title" : "label",
    );
  }
  /** Standard frame with a transparent GPU viewport and chrome-only hit regions. */
  viewportWindow(
    id: string,
    title: string,
    r: Rect,
    viewport: Rect,
    close: () => void,
  ) {
    this.windowFrame(id, title, r, true, () => {}, close);
    this.ctx.clearRect(viewport.x, viewport.y, viewport.w, viewport.h);
    this.hits = this.hits.filter(
      (hit) => hit.id !== id + "-surface" && hit.id !== id + "-title",
    );
    this.panels = this.panels.filter((panel) => panel !== r);
    this.panels.push(
      { x: r.x, y: r.y, w: r.w, h: viewport.y - r.y },
      { x: r.x, y: viewport.y, w: viewport.x - r.x, h: viewport.h },
      {
        x: viewport.x + viewport.w,
        y: viewport.y,
        w: r.x + r.w - viewport.x - viewport.w,
        h: viewport.h,
      },
      {
        x: r.x,
        y: viewport.y + viewport.h,
        w: r.w,
        h: r.y + r.h - viewport.y - viewport.h,
      },
    );
  }
  /** Clip drawing and controls together so scrolled content cannot intercept another pane. */
  scrollRegion(r: Rect, draw: () => void) {
    const start = this.hits.length;
    this.ctx.save();
    this.ctx.beginPath();
    this.ctx.rect(r.x, r.y, r.w, r.h);
    this.ctx.clip();
    draw();
    this.ctx.restore();
    this.hits = [
      ...this.hits.slice(0, start),
      ...this.hits.slice(start).flatMap((hit) => {
        const x = Math.max(r.x, hit.rect.x),
          y = Math.max(r.y, hit.rect.y);
        const w = Math.min(r.x + r.w, hit.rect.x + hit.rect.w) - x;
        const h = Math.min(r.y + r.h, hit.rect.y + hit.rect.h) - y;
        return w > 0 && h > 0 ? [{ ...hit, rect: { x, y, w, h } }] : [];
      }),
    ];
  }
  listButton(
    id: string,
    label: string,
    description: string,
    r: Rect,
    action: () => void,
    selected = false,
    options: {
      disabled?: boolean;
      pending?: boolean;
      icon?: GlassMediaSource;
      a11y?: Partial<GlassA11yMeta>;
    } = {},
  ) {
    this.button(id, label, r, action, {
      selected,
      disabled: options.disabled,
      pending: options.pending,
      icon: options.icon,
      a11y: options.a11y,
      caption: description,
    });
  }
  /** The one switch picture. A tick or a dash repeats the state without colour. */
  switchTrack(
    r: Rect,
    p: {
      on: boolean;
      tone?: string;
      disabled?: boolean;
      hovered?: boolean;
      invalid?: boolean;
      pending?: boolean;
    },
  ) {
    const c = this.ctx;
    const { colors } = uiTheme;
    const tone = p.tone ?? colors.primary;
    const lit = p.on && !p.disabled;
    const half = r.h / 2;
    const x = r.x + (p.pending ? r.w / 2 : p.on ? r.w - half : half),
      y = r.y + half;
    c.save();
    c.beginPath();
    c.roundRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, half);
    c.fillStyle = lit ? rgba(tone, 0.34) : colors.input;
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = p.disabled
      ? rgba(colors.border, 0.5)
      : p.invalid
        ? colors.danger
        : p.on || p.hovered
          ? tone
          : colors.border;
    c.stroke();
    if (lit) {
      c.shadowBlur = 6;
      c.shadowColor = tone;
    }
    c.beginPath();
    c.arc(x, y, half - 3, 0, Math.PI * 2);
    c.fillStyle = p.disabled
      ? colors.textMuted
      : p.on
        ? tone
        : colors.textSecondary;
    c.fill();
    c.shadowBlur = 0;
    c.fillStyle = c.strokeStyle = colors.background;
    if (p.pending)
      for (const dx of [-3.5, 0, 3.5])
        c.fillRect(x + dx - 0.75, y - 0.75, 1.5, 1.5);
    else {
      c.lineWidth = 1.8;
      c.beginPath();
      if (p.on) {
        c.moveTo(x - 3, y);
        c.lineTo(x - 1, y + 2.2);
        c.lineTo(x + 3.2, y - 2.4);
      } else {
        c.moveTo(x - 3, y);
        c.lineTo(x + 3, y);
      }
      c.stroke();
    }
    c.restore();
  }
  toggle(
    id: string,
    label: string,
    value: boolean,
    r: Rect,
    change: (v: boolean) => void,
    options: { disabled?: boolean; pending?: boolean } = {},
  ) {
    const disabled = !!options.disabled || !!options.pending;
    this.button(id, "", r, () => change(!value), {
      variant: "ghost",
      disabled: options.disabled,
      pending: options.pending,
      a11y: {
        role: "toggle",
        label,
        checked: value,
        disabled: options.disabled,
        pending: options.pending,
      },
    });
    this.hits.at(-1)!.label =
      label +
      (value ? ", on" : ", off") +
      (options.disabled ? ", disabled" : options.pending ? ", pending" : "");
    const c = this.ctx;
    const x = r.x + r.w - 46,
      y = r.y + (r.h - 18) / 2;
    c.save();
    this.onButton(() => {
      this.text(
        label,
        r.x + 11,
        r.y + (r.h - 15) / 2,
        15,
        disabled ? uiTheme.colors.textMuted : palette.text,
        Math.max(0, r.w - 62),
      );
      this.switchTrack(
        { x, y, w: 36, h: 18 },
        { on: value, disabled, hovered: id === this.hover },
      );
    });
    c.restore();
  }
  slider(
    id: string,
    label: string,
    value: number,
    r: Rect,
    change: (v: number) => void,
    valueText?: string,
    options: { disabled?: boolean } = {},
  ) {
    const disabled = !!options.disabled;
    const displayValue = valueText ?? `${Math.round(value * 100)}%`;
    this.text(
      label,
      r.x,
      r.y,
      15,
      disabled ? uiTheme.colors.textMuted : palette.text,
      Math.max(0, r.w - 48),
    );
    this.text(
      displayValue,
      r.x + r.w - 42,
      r.y,
      15,
      disabled ? uiTheme.colors.textMuted : palette.blue,
      42,
    );
    const track = { ...r, y: r.y + 23, h: 30 },
      c = this.ctx;
    c.save();
    c.fillStyle = uiTheme.colors.input;
    c.fillRect(track.x + 12, track.y + 12, Math.max(0, track.w - 24), 5);
    c.fillStyle = disabled ? uiTheme.colors.textMuted : palette.blue;
    c.fillRect(
      track.x + 12,
      track.y + 12,
      Math.max(0, track.w - 24) * Math.max(0, Math.min(1, value)),
      5,
    );
    c.fillStyle = disabled
      ? uiTheme.colors.textMuted
      : this.focus === id
        ? palette.text
        : palette.blue;
    const thumb =
      track.x + 8 + Math.max(0, track.w - 24) * Math.max(0, Math.min(1, value));
    c.beginPath();
    c.roundRect(thumb, track.y + 5, 8, 19, 3);
    c.fill();
    c.strokeStyle = disabled ? palette.line : palette.text;
    c.shadowColor = palette.blue;
    c.shadowBlur = disabled ? 0 : 5;
    c.stroke();
    c.restore();
    this.hits.push({
      id,
      label: disabled ? `${label}, ${displayValue}, disabled` : label,
      a11y: {
        role: "slider",
        label,
        valueText: displayValue,
        disabled,
      },
      rect: track,
      change: disabled ? undefined : change,
      value,
      disabled,
    });
  }
  /** The recessed frame shared by every field. A tone also adds an edge bar,
   * so an invalid field does not rely on colour alone. */
  fieldFrame(r: Rect, state: FieldFrameState = {}) {
    const c = this.ctx;
    const tone = state.tone && uiTheme.colors[state.tone];
    const live = !state.disabled && !state.readOnly;
    c.save();
    if (uiTheme.build.field !== "outline" && builds.field) {
      builds.field(c, r, state, tone);
      c.restore();
      return;
    }
    this.framePath(r, 0.5);
    c.globalAlpha = state.disabled ? 0.55 : state.readOnly ? 0.4 : 1;
    c.fillStyle = uiTheme.colors.input;
    c.fill();
    c.globalAlpha = state.disabled ? 0.5 : 1;
    const edge =
      tone ??
      (state.focused || (state.hovered && live) ? palette.blue : palette.line);
    if (state.focused) {
      c.shadowColor = edge;
      c.shadowBlur = 7;
    }
    if (state.readOnly) c.setLineDash([4, 3]);
    c.strokeStyle = edge;
    c.lineWidth = state.focused ? 1.5 : uiTheme.frame.borderWidth;
    c.stroke();
    if (state.readOnly) c.setLineDash([]);
    if (state.focused && r.w > 30 && uiTheme.frame.corner === "cut") {
      const cut = controlCornerCut(r.w, r.h, uiTheme.frame.cornerCut);
      const arm = Math.min(16, r.w / 4);
      c.lineWidth = uiTheme.frame.focusWidth;
      c.beginPath();
      c.moveTo(r.x + 1, r.y + cut + 5);
      c.lineTo(r.x + 1, r.y + cut);
      c.lineTo(r.x + cut, r.y + 1);
      c.lineTo(r.x + cut + arm, r.y + 1);
      c.moveTo(r.x + r.w - 1, r.y + r.h - cut - 5);
      c.lineTo(r.x + r.w - 1, r.y + r.h - cut);
      c.lineTo(r.x + r.w - cut, r.y + r.h - 1);
      c.lineTo(r.x + r.w - cut - arm, r.y + r.h - 1);
      c.stroke();
    }
    c.shadowBlur = 0;
    if (tone && !state.disabled) {
      c.fillStyle = tone;
      c.fillRect(r.x + 2, r.y + 9, 3, Math.max(0, r.h - 18));
    }
    c.restore();
  }
  /** An editable text field with caret, selection, clipboard, undo and
   * input-method support. Multi-line fields wrap and scroll inside `r`. */
  input(
    id: string,
    label: string,
    value: string,
    r: Rect,
    change: (v: string) => void,
    max = 40,
    options: CanvasInputOptions = {},
  ) {
    const { multiline, disabled } = options;
    const size =
      options.size ?? (multiline ? 15 : r.h < 32 || r.w < 98 ? 14 : 16);
    if (!options.frameless)
      this.fieldFrame(r, {
        focused: this.typing.isActive(id),
        hovered: id === this.hover,
        disabled,
        readOnly: options.readOnly,
        tone: options.invalid ? "danger" : undefined,
      });
    const pad = Math.min(12, r.w / 8),
      content = options.content ?? {
        x: r.x + pad,
        y: r.y + (multiline ? 8 : 0),
        w: Math.max(0, r.w - pad * 2),
        h: Math.max(0, r.h - (multiline ? 16 : 0)),
      };
    const layout = this.typing.paint(id, value, content, {
      size,
      face: options.face,
      color: options.color,
      align: options.align,
      placeholder: options.placeholder,
      multiline,
      masked: options.masked,
      lineHeight: options.lineHeight,
      disabled,
      literal: options.literal,
    });
    const overflow = multiline
      ? Math.max(0, layout.lines.length * layout.lineHeight - content.h)
      : 0;
    if (overflow > 0) {
      const h = Math.max(16, (content.h * content.h) / (content.h + overflow));
      this.ctx.fillStyle = palette.line;
      this.ctx.fillRect(
        r.x + r.w - 6,
        content.y + (this.typing.scrollTop(id) / overflow) * (content.h - h),
        3,
        h,
      );
    }
    this.hits.push({
      id,
      label: options.step
        ? label + ", " + value + ". Up and Down adjust."
        : label,
      a11y: options.a11y && {
        role: "input",
        label,
        disabled,
        ...options.a11y,
      },
      rect: r,
      disabled,
      key: options.key,
      pad: options.pad,
      wheel: overflow
        ? (dy) => this.typing.scroll(id, value, dy, overflow)
        : undefined,
      edit: {
        value,
        max,
        change,
        submit: options.submit,
        clearOnEscape: options.clearOnEscape,
        step: options.step,
        multiline,
        submitOnEnter: options.submitOnEnter,
        readOnly: options.readOnly,
        masked: options.masked,
        accept: options.accept,
        literal: options.literal,
        keyboard: options.keyboard,
        invalid: options.invalid,
        layout,
      },
    });
  }
  drag(
    id: string,
    label: string,
    r: Rect,
    drag: (dx: number, dy: number) => void,
  ) {
    this.hits.push({ id, label, rect: r, drag });
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.measureCache?.clear();
    this.clipboardRequest++;
    this.surface?.stop();
    if (this.rasterFrame) cancelAnimationFrame(this.rasterFrame);
    this.unwatchFonts?.();
    this.canvas.removeEventListener("pointerdown", this.down, true);
    this.canvas.removeEventListener("pointermove", this.move, true);
    this.canvas.removeEventListener("pointerup", this.up, true);
    this.canvas.removeEventListener("pointercancel", this.cancel, true);
    this.canvas.removeEventListener("contextmenu", this.contextMenu, true);
    this.canvas.removeEventListener("wheel", this.wheel, true);
    this.controller?.dispose();
    this.keys.removeEventListener("keydown", this.key, true);
    this.keys.removeEventListener("blur", this.blur);
    this.keys.removeEventListener("paste", this.paste, true);
    this.keys.removeEventListener("copy", this.copy, true);
    this.keys.removeEventListener("cut", this.copy, true);
    this.textInput?.dispose();
    this.keys.removeEventListener("pointermove", this.afterMove);
    document.removeEventListener?.("pointerlockchange", this.afterMove);
    this.layer?.dispose();
    this.surface?.marks?.layer.dispose();
    this.surface?.lines?.dispose();
    this.surface?.hologram?.dispose();
    if (!this.layer) this.texture.dispose();
  }
}
