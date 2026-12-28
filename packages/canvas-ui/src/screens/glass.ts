/**
 * A page of the interface on the glass of a screen in the world. It is the same
 * page, with the same data and the same buttons, on a canvas that the 3D side
 * owns: `paint` draws what changed and says where, `input` takes the pointer of
 * whoever uses the screen. Nothing here listens to the browser.
 */
import type {
  ScreenFeedFrame,
  ScreenTheme,
  WorldScreen,
} from "@sidereal/content/world-screens";
import type { ScreenDrawing } from "@sidereal/render/world-screens/drawing";
import { withSkin } from "@sidereal/ui/theme";
import { unite } from "../ink";
import type { PadCommand } from "../gamepad";
import type { Rect } from "../layout";
import {
  fitScreen,
  LEAST_LETTER_PX,
  type ScreenFit,
} from "@sidereal/content/screen-fit";
import { type CanvasScreen, CanvasUI } from "../toolkit";
import { drawWarning } from "./warning";
import { drawScreenFrame, screenTitle } from "./frame";
import { drawRoomPage, type RoomPage } from "./room";
import { pageLook } from "./page-themes";
import { type ScreenLook, screenLook } from "./themes";

/** What a page of the interface is to a screen: `CanvasServiceView` fits. */
export interface ScreenView {
  draw(ui: CanvasUI, look: ScreenLook): void;
  scroll?(delta: number, x?: number, y?: number): boolean;
  /** One step back inside the page. False: there is none. */
  close?(): boolean;
  /** Camera pictures in it, in interface pixels. */
  feeds?(): readonly (Rect & { feed: string })[];
  /** Something else than the last time is to be seen. */
  revision?(): string;
  dispose?(): void;
}
export interface ScreenKey {
  readonly key: string;
  readonly code: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly repeat: boolean;
}

/** How often a page is asked whether it says something else now. */
const USE_ASK_MS = 250,
  ROOM_ASK_MS = 1000;

type Listener = (event: unknown) => void;
/** Stands where `CanvasUI` expects an element. */
function createGlass() {
  const listeners = new Map<string, Set<Listener>>();
  const style: Record<string, string> = {};
  const glass = {
    ...{ clientWidth: 1, clientHeight: 1, tabIndex: 0, style, dataset: {} },
    parentElement: null,
    closest: () => null,
    focus() {},
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    setPointerCapture() {},
    hasPointerCapture: () => false,
    releasePointerCapture() {},
    setAttribute() {},
    addEventListener(type: string, listener: Listener) {
      const all = listeners.get(type) ?? new Set();
      listeners.set(type, all.add(listener));
    },
    removeEventListener(type: string, listener: Listener) {
      listeners.get(type)?.delete(listener);
    },
  };
  return {
    canvas: glass as unknown as HTMLCanvasElement,
    keys: glass as unknown as Pick<
      HTMLElement,
      "addEventListener" | "removeEventListener"
    >,
    style,
    size(w: number, h: number) {
      glass.clientWidth = w;
      glass.clientHeight = h;
    },
    /** True when a listener has used the event. */
    send(type: string, event: object) {
      let used = false;
      const taken = () => void (used = true);
      for (const listener of listeners.get(type) ?? [])
        listener({
          type,
          target: glass,
          preventDefault: taken,
          stopImmediatePropagation() {},
          ...event,
        });
      return used;
    },
  };
}

/** An interface that paints on a canvas somebody else owns. */
const pageOn = (
  glass: ReturnType<typeof createGlass>,
  g: CanvasRenderingContext2D,
  sent: (part: Rect | undefined) => void,
) =>
  new CanvasUI(
    glass.canvas,
    () => ({
      texture: {
        hasAlpha: true,
        getContext: () => g,
        // The canvas belongs to the glass, which sets its size.
        scaleTo() {},
        send: sent,
        dispose() {},
      },
      stop() {},
    }),
    { glass: glass.keys, label: "Screen" },
  );

/** For signs that nobody presses: draws elements in the colours of a theme on a
 * canvas of the caller, once for each call. */
export function createSignPaper(g: CanvasRenderingContext2D) {
  const glass = createGlass(),
    ui = pageOn(glass, g, () => {});
  ui.reducedMotion = () => true;
  return {
    paint(
      sign: {
        /** Pixels of the canvas, and how many of them are one unit of the page. */
        readonly width: number;
        readonly height: number;
        readonly scale: number;
        /** Least letter in units. A text that asks for less is reported. */
        readonly least: number;
        readonly theme: ScreenTheme;
        readonly alert?: boolean;
      } & Pick<CanvasScreen, "small" | "cut">,
      draw: (ui: CanvasUI, look: ScreenLook) => void,
    ) {
      const { small, cut, least } = sign,
        look = screenLook(sign.theme, sign.alert);
      glass.size(sign.width, sign.height);
      ui.scale = sign.scale;
      ui.skin = look.skin;
      ui.screen = { small, cut, least, text: look.text };
      ui.draw = () => draw(ui, look);
      ui.fluid = true;
      ui.invalidate();
      ui.paint();
    },
    dispose: () => ui.dispose(),
  };
}

export interface ScreenPageHost extends ScreenDrawing {
  /** The interface on the glass, once something was painted. */
  readonly ui: CanvasUI | undefined;
  readonly fit: ScreenFit | undefined;
  key(event: ScreenKey): boolean;
  /** A button of the controller. */
  pad(command: PadCommand): void;
  cursor(): string;
}

export function createScreenPage(options: {
  /** The page for what the screen shows now. Undefined: the page for the room. */
  view: (screen: WorldScreen) => ScreenView | undefined;
  /** What people across the room see. */
  room: (screen: WorldScreen) => RoomPage;
  /** The player leaves the screen: Escape with nothing left to go back from. */
  leave?: () => void;
  reducedMotion?: () => boolean;
  /** For tests: text that breaks the limits. */
  watch?: Pick<CanvasScreen, "small" | "cut">;
}): ScreenPageHost {
  const glass = createGlass();
  let ui: CanvasUI | undefined,
    paper: CanvasRenderingContext2D | undefined,
    fit: ScreenFit | undefined,
    size = "",
    worn: ScreenLook | undefined,
    shown = "",
    view: ScreenView | undefined,
    drawn: WorldScreen | undefined,
    changed: Rect | undefined,
    revision = "",
    askedMs = -Infinity;

  const escape = () => {
    if (
      (drawn?.warning && drawn.shows.kind === "page-with-feeds") ||
      !view?.close?.()
    )
      options.leave?.();
  };
  function start(g: CanvasRenderingContext2D) {
    const page = pageOn(glass, g, (part) => {
      changed = unite(changed, part ?? whole());
    });
    if (options.reducedMotion) page.reducedMotion = options.reducedMotion;
    page.modal = true;
    page.draw = draw;
    page.escape = escape;
    page.scroll = (delta, x, y) => void view?.scroll?.(delta, x, y);
    return page;
  }
  function close() {
    view?.dispose?.();
    ui?.dispose();
    view = ui = worn = undefined;
    size = shown = revision = "";
    askedMs = -Infinity;
  }
  const whole = () => ({
    ...{ x: 0, y: 0 },
    w: glass.canvas.clientWidth,
    h: glass.canvas.clientHeight,
  });
  function draw() {
    const page = ui!,
      now = drawn!;
    const look = pageLook(now.theme, now.alert);
    if (now.warning) {
      const all = { x: 0, y: 0, w: page.width, h: page.height };
      if (!view) drawWarning(page, look, all, now.warning);
      else if (now.shows.kind === "page-with-feeds") {
        // Pause the picture, leaving the page and its selection intact.
        const body = drawScreenFrame(page, look, {
          id: "screen",
          title: "Cameras",
          close: escape,
        });
        drawWarning(page, look, body, now.warning);
      } else {
        view.draw(page, look);
        drawWarning(page, look, screenTitle(page), now.warning);
      }
    } else if (now.shows.kind === "page-with-feeds" && !now.readM) {
      // A board without controls has its own caption under this clear layer.
      page.ctx.clearRect(0, 0, page.width, page.height);
    } else if (view) view.draw(page, look);
    else
      drawRoomPage(
        page,
        look,
        fit!,
        {
          ...options.room(now),
          ...(now.viewer === "busy" && { busy: true }),
          state: now.placeState,
        },
        options.reducedMotion?.(),
      );
  }

  return {
    roomIntervalMs: ROOM_ASK_MS,
    get ui() {
      return ui;
    },
    get fit() {
      return fit;
    },
    paint(g, { width, height }, screen, nowMs) {
      const { kind } = screen.shows;
      if (kind === "off" || kind === "broken" || kind === "feed") return;
      const before = drawn?.warning,
        after = screen.warning,
        warningChanged =
          before?.arrow !== after?.arrow ||
          before?.drill !== after?.drill ||
          before?.evacuation !== after?.evacuation ||
          before?.toDeck !== after?.toDeck ||
          before?.airlock !== after?.airlock;
      drawn = screen;
      glass.size(width, height);
      // A glass in use has a larger canvas than the same glass in the room.
      if (paper !== g) {
        close();
        paper = g;
      }
      const page = (ui ??= start(g));
      const use = screen.viewer === "own" ? "use" : "room",
        now = fitScreen(screen, use, screen.highPx),
        next = `${width}:${height}:${now.width}:${use}:${now.least}:${screen.viewer}:${screen.placeState}`;
      if (next !== size) {
        size = next;
        fit = now;
        page.scale = width / fit.width;
        page.invalidate();
      }
      const look = pageLook(screen.theme, screen.alert);
      if (worn !== look || warningChanged) {
        worn = look;
        page.skin = look.skin;
        page.invalidate();
      }
      // On a warning, even a small counter can carry a word if seen close
      // enough. Round down to avoid repainting for every pixel of camera travel.
      const high = Math.floor((screen.highPx ?? 0) / 16) * 16,
        least =
          after && use === "room" && screen.highPx !== undefined
            ? Math.ceil((LEAST_LETTER_PX * fit!.height) / high)
            : fit!.least;
      if (page.screen?.least !== least || page.screen.text !== look.text) {
        page.screen = { ...options.watch, least, text: look.text };
        page.invalidate();
      }
      // Somebody else's page is never drawn: it may hold their figures.
      const its = screen.viewer === "own" ? JSON.stringify(screen.shows) : "";
      if (its !== shown) {
        shown = its;
        view?.dispose?.();
        view = its ? options.view(screen) : undefined;
        page.focus = page.hover = "";
        page.invalidate();
        askedMs = -Infinity;
      }
      // Facts of the game change slowly; a press asks for a picture by itself.
      if (
        (!screen.warning || (view && kind !== "page-with-feeds")) &&
        Math.abs(nowMs - askedMs) >= (view ? USE_ASK_MS : ROOM_ASK_MS)
      ) {
        askedMs = nowMs;
        const said = view
          ? (view.revision?.() ?? "")
          : JSON.stringify([options.room(screen), screen.viewer]);
        if (said !== revision) {
          revision = said;
          page.invalidate();
        }
      }
      changed = undefined;
      page.paint();
      return changed;
    },
    feeds(): readonly ScreenFeedFrame[] {
      if (!ui || !view?.feeds) return [];
      const { width, height } = ui;
      return view.feeds().map(({ feed, x, y, w, h }) => ({
        ...{ feed, x: x / width, y: y / height },
        ...{ w: w / width, h: h / height },
      }));
    },
    input(event) {
      if (!ui) return false;
      const page = ui;
      if (event.kind === "leave") {
        glass.send("pointercancel", {});
        glass.send("pointermove", point(-1, -1));
        return true;
      }
      const at = point(event.x, event.y);
      return withSkin(page.skin, () => {
        if (event.kind === "wheel")
          return glass.send("wheel", {
            ...at,
            ...{ deltaY: event.by, deltaX: 0, deltaMode: 0 },
          });
        return glass.send(`pointer${event.kind}`, {
          ...at,
          button: event.button,
          pointerId: event.pointerId ?? 1,
          pointerType: event.pointerType ?? "mouse",
        });
      });
    },
    key: ({ key, code, shiftKey, ctrlKey, metaKey, altKey, repeat }) =>
      // By name: a copy of the browser's event has none of them.
      withSkin(ui?.skin, () =>
        glass.send("keydown", {
          ...{ key, code, shiftKey, ctrlKey, metaKey, altKey, repeat },
        }),
      ),
    pad: (command) => withSkin(ui?.skin, () => ui?.padCommand(command)),
    cursor: () => glass.style.cursor ?? "default",
    dispose: close,
  };
}
const point = (x: number, y: number) => ({
  ...{ clientX: x, clientY: y, button: 0, shiftKey: false },
  ...{ pointerId: 1, pointerType: "mouse" },
});
