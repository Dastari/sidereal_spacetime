import {
  createGlassFocusRing,
  type GlassA11yMeta,
  type GlassFocusItem,
} from "../../glass-focus";
import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI, GridNavigation } from "../../toolkit";

export type KitHit = CanvasUI["hits"][number];
type Local = { pressed: string; lastId: string; lastAt: number };
const locals = new WeakMap<CanvasUI, Local>();
function local(ui: CanvasUI) {
  let state = locals.get(ui);
  if (!state)
    locals.set(ui, (state = { pressed: "", lastId: "", lastAt: -1e9 }));
  return state;
}
export const isPressed = (ui: CanvasUI, id: string) =>
  local(ui).pressed === id && ui.hover === id;
export const isHeld = (ui: CanvasUI, id: string) => local(ui).pressed === id;

/** Touch controls need a 44 px target. */
export const targetHeight = (ui: CanvasUI, regular: number) =>
  ui.pointerType === "touch" ? Math.max(44, regular) : regular;

// Pointer moves reach a drag as distances only, so read Shift from the event itself.
let shift = false;
const watched = new WeakSet<object>();
function watchShift() {
  const target = globalThis.window;
  if (!target?.addEventListener || watched.has(target)) return;
  watched.add(target);
  const read = (e: { shiftKey: boolean }) => {
    shift = !!e.shiftKey;
  };
  target.addEventListener("pointerdown", read, true);
  target.addEventListener("pointermove", read, true);
}
export const FINE = 0.1;

/** World input keeps its keys unless the interface has keyboard focus. */
const listening = (ui: CanvasUI) => ui.keyboard || ui.modal || ui.hasOverlay();
export type KeyHandler = (event: CanvasKey) => boolean;
export function keyed(ui: CanvasUI, handler: KeyHandler): KeyHandler {
  return (e) =>
    !e.ctrlKey && !e.metaKey && !e.altKey && listening(ui) && handler(e);
}
/** Controllers send arrow keys only to spatial controls, so expose one here. */
function single(
  ui: CanvasUI,
  id: string,
  handler: KeyHandler,
  hint: string,
): GridNavigation {
  return {
    hint,
    enter() {
      ui.focus = id;
      ui.keyboard = true;
    },
    key: (code) =>
      handler({
        key: code === "Space" ? " " : code,
        code,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        repeat: false,
      }),
  };
}

export interface ControlOptions {
  readonly a11y: GlassA11yMeta;
  readonly disabled?: boolean;
  readonly action?: () => void;
  readonly key?: KeyHandler;
  /** Announced key help, needed when `key` is set. */
  readonly hint?: string;
  readonly grid?: GridNavigation;
  readonly skipTab?: boolean;
  readonly wheel?: (dy: number, dx: number) => boolean;
}
/** Register a custom-painted control with the toolkit. */
export function control(
  ui: CanvasUI,
  id: string,
  rect: Rect,
  o: ControlOptions,
): KitHit {
  const key = o.key && keyed(ui, o.key);
  const hit: KitHit = {
    id,
    rect,
    label: o.a11y.label,
    a11y: { ...o.a11y, disabled: o.disabled },
    disabled: o.disabled,
    skipTab: o.skipTab,
    action: o.disabled ? undefined : (o.action ?? (() => {})),
    key,
    wheel: o.wheel,
    grid: o.grid ?? (key && single(ui, id, key, o.hint ?? "Arrow keys adjust")),
    press: () => {
      local(ui).pressed = id;
    },
    cancel: () => {
      local(ui).pressed = "";
    },
  };
  ui.hits.push(hit);
  return hit;
}

/** A pointer drag that starts anywhere in `rect`. Holding Shift moves a tenth as far. */
export function dragControl(
  ui: CanvasUI,
  id: string,
  rect: Rect,
  o: ControlOptions & {
    start: (x: number, y: number, repeated: boolean) => void;
    move: (dx: number, dy: number, fine: boolean) => void;
    end?: () => void;
  },
) {
  watchShift();
  const hit = control(ui, id, rect, o);
  if (o.disabled) return hit;
  hit.press = () => {
    const state = local(ui);
    const now = performance.now();
    const repeated = state.lastId === id && now - state.lastAt < 320;
    state.pressed = id;
    state.lastId = id;
    state.lastAt = repeated ? -1e9 : now;
    const p = ui.pointerPosition();
    o.start(p.x, p.y, repeated);
  };
  hit.drag = (dx, dy) => {
    const scale = shift ? FINE : 1;
    o.move(dx * scale, dy * scale, shift);
  };
  // The toolkit calls cancel at the end of every press, moved or not.
  hit.cancel = () => {
    local(ui).pressed = "";
    o.end?.();
  };
  return hit;
}

/** Several controls that act as one Tab stop. Entry lands on the current choice. */
export function roving(
  ui: CanvasUI,
  items: readonly GlassFocusItem[],
  current: string | undefined,
  o: {
    orientation?: "horizontal" | "vertical" | "grid";
    hint?: string;
    /** Moving the focus also chooses, as radio buttons do. */
    follow?: (item: GlassFocusItem) => void;
    key?: (code: string) => boolean;
  } = {},
): GridNavigation {
  const ring = createGlassFocusRing(
    ui,
    () => items,
    (item) => {
      ui.keyboard = true;
      o.follow?.(item);
      ui.invalidate();
    },
    { orientation: o.orientation ?? "grid", hint: o.hint },
  );
  return {
    hint: ring.hint,
    key: (code) => !!o.key?.(code) || ring.key(code),
    enter(backward) {
      const target = items.find((i) => i.id === current && !i.disabled);
      if (target) {
        ui.focus = target.id;
        ui.keyboard = true;
      } else {
        const item = (backward ? [...items].reverse() : items).find(
          (i) => !i.disabled,
        );
        if (item) {
          ui.focus = item.id;
          ui.keyboard = true;
        }
      }
    },
  };
}
