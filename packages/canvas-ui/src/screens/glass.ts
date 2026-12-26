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
import type { Rect } from "../layout";
import { CanvasUI } from "../toolkit";
import { drawScreenFrame } from "./frame";
import { fitScreen, type ScreenFit } from "./fit";
import { drawIdlePage, type IdlePage } from "./idle";
import { screenLook } from "./themes";

/** What a page of the interface is to a screen: `CanvasServiceView` fits. */
export interface ScreenView {
  draw(ui: CanvasUI): void;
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

/** Letters are at most so much larger than the distance needs. */
const MOST_ZOOM = 1.65;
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

export interface ScreenPageHost extends ScreenDrawing {
  /** The interface on the glass, once something was painted. */
  readonly ui: CanvasUI | undefined;
  readonly fit: ScreenFit | undefined;
  key(event: ScreenKey): boolean;
  cursor(): string;
}

export function createScreenPage(options: {
  /** The page for what the screen shows now. Undefined: its quiet page. */
  view: (screen: WorldScreen) => ScreenView | undefined;
  /** The words of the quiet page. */
  idle: (screen: WorldScreen) => IdlePage;
  /** The player leaves the screen: Escape with nothing left to go back from. */
  leave?: () => void;
  reducedMotion?: () => boolean;
}): ScreenPageHost {
  const glass = createGlass();
  let ui: CanvasUI | undefined,
    fit: ScreenFit | undefined,
    size = "",
    theme: ScreenTheme | undefined,
    shown = "",
    view: ScreenView | undefined,
    drawn: WorldScreen | undefined,
    changed: Rect | undefined,
    revision = "";

  const escape = () => {
    if (!view?.close?.()) options.leave?.();
  };
  function start(g: CanvasRenderingContext2D) {
    const page = new CanvasUI(
      glass.canvas,
      () => ({
        texture: {
          hasAlpha: true,
          getContext: () => g,
          // The canvas belongs to the glass, which sets its size.
          scaleTo() {},
          send: (part) => {
            changed = unite(changed, part ?? whole());
          },
          dispose() {},
        },
        stop() {},
      }),
      { glass: glass.keys, label: "Screen" },
    );
    if (options.reducedMotion) page.reducedMotion = options.reducedMotion;
    page.modal = true;
    page.draw = draw;
    page.escape = escape;
    page.scroll = (delta, x, y) => void view?.scroll?.(delta, x, y);
    return page;
  }
  const whole = () => ({
    ...{ x: 0, y: 0 },
    w: glass.canvas.clientWidth,
    h: glass.canvas.clientHeight,
  });
  /** How much larger than usual each part of the page is drawn. */
  const zooms = new Map<string, { by: number; tries: number }>();
  let part = "",
    share = 0;
  function used(id: string, needs: number) {
    part = id;
    share = needs;
  }
  /** Draws again with other letters until the part fits. True: it has to. */
  function refit(page: CanvasUI) {
    if (!part || !(share > 0)) return false;
    const zoom = zooms.get(part) ?? { by: 1, tries: 0 };
    zooms.set(part, zoom);
    let by = zoom.by;
    // It grows only when it is new. Later it may become smaller, never pump.
    if (share < 0.8 && zoom.tries < 3)
      by = Math.min(MOST_ZOOM, by * Math.sqrt(0.94 / share));
    else if (share > 1 && by > 1) by = Math.max(1, by * 0.88);
    zoom.tries++;
    const changes = Math.abs(by - zoom.by) > 0.03;
    if (changes) zoom.by = by;
    const scale = fit!.scale * zoom.by;
    if (Math.abs(page.scale - scale) < 1e-6) return false;
    page.scale = scale;
    page.invalidate();
    return true;
  }
  function draw() {
    part = "";
    const page = ui!,
      now = drawn!;
    if (view) view.draw(page);
    else
      drawIdlePage(
        page,
        screenLook(now.theme),
        fit!,
        {
          ...options.idle(now),
          busy: now.viewer === "busy",
        },
        options.reducedMotion?.() ?? false,
      );
  }

  return {
    get ui() {
      return ui;
    },
    get fit() {
      return fit;
    },
    paint(g, { width, height }, screen) {
      const { kind } = screen.shows;
      if (kind === "off" || kind === "broken" || kind === "feed") return;
      drawn = screen;
      glass.size(width, height);
      const page = (ui ??= start(g));
      const next = `${width}:${height}:${screen.widthM}:${screen.readM}`;
      if (next !== size) {
        size = next;
        fit = fitScreen({ ...screen, pixelsWide: width });
        zooms.clear();
        page.scale = fit.scale;
        page.invalidate();
      }
      const look = screenLook(screen.theme);
      if (theme !== screen.theme || !page.screen) {
        theme = screen.theme;
        page.skin = look.skin;
        page.invalidate();
      }
      const at = fit!;
      page.screen = {
        ...at,
        used,
        frame: (p) => drawScreenFrame(page, look, at, p),
      };
      // Somebody else's page is never drawn: it may hold their figures.
      const now = screen.viewer === "own" ? JSON.stringify(screen.shows) : "";
      if (now !== shown) {
        shown = now;
        view?.dispose?.();
        view = now ? options.view(screen) : undefined;
        page.focus = page.hover = "";
        page.invalidate();
      }
      const said = view
        ? (view.revision?.() ?? "")
        : JSON.stringify([options.idle(screen), screen.viewer]);
      if (said !== revision) {
        revision = said;
        page.invalidate();
      }
      changed = undefined;
      page.paint();
      // A paint that was put off says nothing about its parts.
      for (let n = 0; n < 6 && changed && refit(page); n++) page.paint();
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
        });
      });
    },
    key: (event) =>
      withSkin(ui?.skin, () => glass.send("keydown", { ...event })),
    cursor: () => glass.style.cursor ?? "default",
    dispose() {
      view?.dispose?.();
      view = undefined;
      ui?.dispose();
      ui = undefined;
    },
  };
}
const point = (x: number, y: number) => ({
  ...{ clientX: x, clientY: y, button: 0, shiftKey: false },
  ...{ pointerId: 1, pointerType: "mouse" },
});
