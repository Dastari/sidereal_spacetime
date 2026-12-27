import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";

type Internals = {
  _currentRenderTarget?: unknown;
  _initializeMainAttachments?(): void;
};
export interface WorldResolution {
  /** `world` and `screen` are pixels for one of the page. */
  set(world: number, screen: number): void;
  /** The page may have a new size. */
  resize(): void;
  /** The world and the interface have different sizes, so a last pass has to scale the picture. */
  readonly split: boolean;
  /** That pass is in place. Until then the world is drawn at the size of the screen. */
  live: boolean;
  readonly world: { width: number; height: number };
  /** From here on everything goes to the screen, at its size. */
  toScreen(): void;
  toWorld(): void;
}
const known = new WeakMap<AbstractEngine, WorldResolution>();
export const worldResolution = (engine: AbstractEngine) => known.get(engine);

/** The canvas always has the pixels of the screen, so letters and lines of the interface are as
 * sharp as they can be. The 3D picture under them is drawn at its own size: until `toScreen` the
 * engine tells everybody that size, so level of detail, picking and passes need not know. */
export function createWorldResolution(engine: AbstractEngine): WorldResolution {
  const internals = engine as unknown as Internals,
    real = {
      width: engine.getRenderWidth.bind(engine),
      height: engine.getRenderHeight.bind(engine),
      level: engine.getHardwareScalingLevel.bind(engine),
      size: engine.setSize.bind(engine),
      attachments: internals._initializeMainAttachments?.bind(engine),
    };
  let world = 1,
    screen = 1,
    live = false,
    onScreen = false;
  const smaller = () => live && !onScreen && world !== screen,
    scaled = (pixels: number) =>
      Math.max(1, Math.round((pixels * world) / screen));
  const size =
    (read: (useScreen?: boolean) => number) =>
    (useScreen = false) =>
      smaller() && (useScreen || !internals._currentRenderTarget)
        ? scaled(read(true))
        : read(useScreen);
  engine.getRenderWidth = size(real.width);
  engine.getRenderHeight = size(real.height);
  engine.getHardwareScalingLevel = () =>
    smaller() ? (real.level() * screen) / world : real.level();
  // The interface rounds its size in the same way; one pixel less would blur all of it.
  engine.setSize = (width, height, force) =>
    real.size(Math.round(width), Math.round(height), force);
  if (real.attachments)
    internals._initializeMainAttachments = () => {
      const before = onScreen;
      onScreen = true;
      try {
        real.attachments!();
      } finally {
        onScreen = before;
      }
    };
  const told = () => engine.onResizeObservable.notifyObservers(engine);
  const own: WorldResolution = {
    set(nextWorld, nextScreen) {
      const same = nextScreen === screen && real.level() === 1 / nextScreen,
        moved = nextWorld !== world;
      world = nextWorld;
      screen = nextScreen;
      if (!same) engine.setHardwareScalingLevel(1 / nextScreen);
      else if (moved) told();
    },
    resize: () => engine.resize(),
    get split() {
      return world !== screen;
    },
    get live() {
      return live;
    },
    set live(next) {
      if (next === live) return;
      live = next;
      if (world !== screen) told();
    },
    get world() {
      return {
        width: scaled(real.width(true)),
        height: scaled(real.height(true)),
      };
    },
    toScreen() {
      onScreen = true;
    },
    toWorld() {
      onScreen = false;
    },
  };
  known.set(engine, own);
  return own;
}
