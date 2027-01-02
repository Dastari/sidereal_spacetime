import { gameCursors } from "../../cursors";
import type { HologramModel, HologramPicture } from "../../hologram-model";
import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI } from "../../toolkit";
import { drawIconButton } from "../display/button";
import type { KitIcon } from "../display/icon";
import {
  clamp,
  ownsKeyboard,
  prefersReducedMotion,
  pushControl,
  targetSize,
} from "./interaction";
import { drawNorth } from "./map-view";
import {
  blendOrbit,
  orbitFrame,
  slideOrbit,
  zoomOrbit,
  type OrbitCamera,
} from "./orbit-camera";

/** What a hologram shows now. Heights and light belong to its layers and change slowly. */
export interface HologramScene {
  readonly model: HologramModel;
  readonly way?: Float32Array;
  readonly heights: readonly number[];
  readonly light: readonly number[];
  /** Metres from top to foot at the closest and the furthest view. */
  readonly limits: readonly [number, number];
  /** Below this span in metres the furniture shows, and above twice as much none of it. */
  readonly near: number;
  /** The layers that take the pointer, the nearest to the eye first. */
  readonly open: readonly number[];
  /** What lies at a place of a layer, metres. */
  readonly pick: (layer: number, x: number, y: number) => string | undefined;
  /** The number of a place in the model. */
  readonly numberOf: (id: string) => number | undefined;
  /** It appears from here outwards. */
  readonly from?: { readonly x: number; readonly y: number };
}
export interface HologramFrame {
  readonly rect: Rect;
  readonly camera: OrbitCamera;
  /** Where a point of a layer stands in the interface. */
  pixel(
    layer: number,
    x: number,
    y: number,
    z?: number,
  ): readonly [number, number] | undefined;
  /** How bright each layer is now. */
  readonly light: readonly number[];
  /** Words and signs that stand already. */
  readonly taken: Rect[];
  /** What is under the pointer or has the keys. */
  readonly hot?: string;
  /** 0 to 1 while it appears: words come last. */
  readonly words: number;
}
export interface HologramProps {
  readonly selected?: string;
  readonly onSelect: (id: string) => void;
  /** Right button. Nothing: beside everything. */
  readonly onContext?: (
    id: string | undefined,
    at: { readonly x: number; readonly y: number },
  ) => void;
  /** A tap with a finger. Left out, the same as a press. */
  readonly onTap?: (ids: readonly string[]) => void;
  /** Seen from above it slides and does not turn. */
  readonly above: boolean;
  /** Everything again, from where it is seen best. */
  readonly showAll: () => void;
  readonly over: (frame: HologramFrame) => void;
}

const REVEAL_M_PER_S = 190,
  WORDS_MS = [420, 820] as const,
  /** Much less than this can nobody see. */
  STILL_PX = 0.25;

/**
 * A picture of light with a floor, in layers: it turns under the pointer, slides and zooms, and every place
 * in it can be pressed. It knows nothing of decks or rooms. Only an interface over a 3D scene can show it.
 */
export function createHologramView(
  ui: CanvasUI,
  id: string,
  options: {
    readonly label: string;
    /** Ids of the controls for its words. */
    readonly placeId: (id: string) => string;
    readonly placeOf: (control: string) => string | undefined;
    readonly reducedMotion?: () => boolean;
  },
) {
  const still = options.reducedMotion ?? prefersReducedMotion;
  let camera: OrbitCamera | undefined,
    goal: OrbitCamera | undefined,
    heights: number[] = [],
    light: number[] = [],
    box: Rect = { x: 0, y: 0, w: 1, h: 1 },
    scene: HologramScene | undefined,
    props: HologramProps | undefined,
    frame: ReturnType<typeof orbitFrame> | undefined,
    /** Somebody turned or moved it, and a new picture keeps that direction. */
    touched = false,
    before = 0,
    since = 0,
    furniture = 0;
  const set = (next: OrbitCamera, glide = false) => {
    touched = true;
    goal = next;
    if (!glide || still()) camera = next;
    ui.invalidate();
  };
  const turn = (dx: number, dy: number) => {
    if (!goal || !camera) return;
    if (props?.above) return slide(dx, dy);
    set({
      ...camera,
      yaw: camera.yaw - dx * 0.006,
      pitch: clamp(camera.pitch + dy * 0.005, 0.12, 1.5),
    });
  };
  const slide = (dx: number, dy: number) =>
    camera && set(slideOrbit(camera, box, dx, dy));
  const zoom = (ratio: number, at?: { x: number; y: number }) =>
    goal && scene && set(zoomOrbit(goal, box, ratio, scene.limits, at), true);
  const wheel = (dy: number) => {
    if (dy) zoom(1.4 ** clamp(dy / 100, -2, 2), ui.pointerPosition());
    return true;
  };
  const key = (e: CanvasKey) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !ownsKeyboard(ui)) return false;
    const move = e.shiftKey && !props?.above ? turn : slide,
      moves: Record<string, () => void> = {
        ArrowLeft: () => move(60, 0),
        ArrowRight: () => move(-60, 0),
        ArrowUp: () => move(0, 60),
        ArrowDown: () => move(0, -60),
        "+": () => zoom(0.7),
        "=": () => zoom(0.7),
        "-": () => zoom(1 / 0.7),
        Home: () => props?.showAll(),
        "0": () => props?.showAll(),
      },
      run = moves[e.key];
    run?.();
    return !!run;
  };
  const pick = (x: number, y: number) => {
    if (!scene || !frame) return undefined;
    for (const layer of scene.open) {
      const at = frame.place(x, y, heights[layer] ?? 0),
        found = at && scene.pick(layer, ...at);
      if (found) return found;
    }
  };
  /** All places that a fingertip covers, the middle one first. */
  const touching = (x: number, y: number) => {
    const middle = pick(x, y);
    if (middle) return [middle];
    const found = new Set<string>();
    for (const reach of [12, 22])
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4,
          there = pick(x + Math.cos(a) * reach, y + Math.sin(a) * reach);
        if (there) found.add(there);
      }
    return [...found];
  };
  /** A word or sign of the picture that can be pressed like its place. */
  const control = (place: string, label: string, rect: Rect) =>
    pushControl(ui, {
      id: options.placeId(place),
      label,
      rect,
      a11y: { role: "button", label, selected: props?.selected === place },
      action: () => props?.onSelect(place),
      context: (e) => props?.onContext?.(place, e),
      cursor: gameCursors().interact,
      drag: turn,
      slide,
      dragCursor: gameCursors().pan,
      drop: () => {},
      key,
      wheel,
    });

  return {
    get camera() {
      return goal;
    },
    get touched() {
      return touched;
    },
    /** From the beginning: it appears again. */
    begin() {
      camera = goal = undefined;
      touched = false;
      since = before = 0;
      furniture = 0;
    },
    /** Goes to a view; `own` if it is the one that somebody left it with. */
    aim(next: OrbitCamera, own = false) {
      goal = next;
      touched = own;
      if (!camera || still()) camera = next;
      ui.invalidate();
    },
    zoom,
    control,
    draw(r: Rect, next: HologramScene, p: HologramProps) {
      ui.phone?.pinch(ui, id, zoom);
      box = r;
      scene = next;
      props = p;
      const now = performance.now(),
        calm = still(),
        share =
          calm || !before ? 1 : 1 - Math.exp(-Math.min(80, now - before) / 165);
      since ||= now;
      before = now;
      const ease = (from: number[], to: readonly number[]) =>
        to.map((v, i) => {
          const at = from[i] ?? v;
          return Math.abs(v - at) < 0.002 ? v : at + (v - at) * share;
        });
      heights = ease(heights, next.heights);
      light = ease(light, next.light);
      if (!camera || !goal) return;
      const shown = (camera = blendOrbit(camera, goal, share));
      const seen = next.near < 0 ? 1 : clamp(2 - shown.span / next.near, 0, 1);
      furniture += (seen - furniture) * share;
      if (Math.abs(seen - furniture) < 0.01) furniture = seen;
      const view = (frame = orbitFrame(shown, r)),
        metre = r.h / shown.span,
        apart =
          Math.hypot(goal.x - shown.x, goal.y - shown.y, goal.z - shown.z) *
            metre +
          Math.abs(goal.span / shown.span - 1) * r.h +
          (Math.abs(goal.yaw - shown.yaw) +
            Math.abs(goal.pitch - shown.pitch)) *
            r.h +
          Math.abs(goal.lens - shown.lens) * 20;
      const moving =
          apart > STILL_PX ||
          furniture !== seen ||
          heights.some((v, i) => v !== next.heights[i]) ||
          light.some((v, i) => v !== next.light[i]),
        age = calm ? Infinity : now - since,
        words = clamp((age - WORDS_MS[0]) / (WORDS_MS[1] - WORDS_MS[0]), 0, 1);
      if (!moving) camera = goal;
      if (moving || words < 1) ui.wake(16);
      const hot =
        ui.hover === `${id}-plot` ? ui.under : options.placeOf(ui.hover);
      const number = (place?: string) =>
        place === undefined ? undefined : next.numberOf(place);
      ui.scrollRegion(r, () => {
        const picture: HologramPicture = {
          rect: r,
          model: next.model,
          way: next.way,
          eye: view.eye,
          heights,
          light,
          hot: number(hot),
          chosen: number(p.selected),
          furniture,
          fine: clamp((metre - 2.2) / 3, 0, 1),
          from: next.from && {
            ...next.from,
            since,
            metresPerSecond: REVEAL_M_PER_S,
          },
          still: calm,
        };
        ui.hologram(picture);
        pushControl(ui, {
          id: `${id}-plot`,
          label: options.label,
          rect: r,
          drag: turn,
          slide,
          drop: () => {},
          key,
          wheel,
          part: pick,
          cursor: hot ? gameCursors().interact : gameCursors().precise,
          dragCursor: gameCursors().pan,
          action: (e) => {
            if (!e) return;
            if (p.onTap && ui.pointerType === "touch")
              return p.onTap(touching(e.x, e.y));
            const there = pick(e.x, e.y);
            if (there) p.onSelect(there);
          },
          // The keyboard names the corner of the picture: then it is about the chosen place.
          context: (e) =>
            p.onContext?.(e.x < r.x + r.w ? pick(e.x, e.y) : p.selected, e),
        });
        const north = { x: r.x + 8, y: r.y + 8, w: 38, h: 38 };
        p.over({
          rect: r,
          camera: shown,
          pixel: (layer, x, y, z = 0) =>
            view.pixel(x, y, z + (heights[layer] ?? 0)),
          light,
          taken: [north],
          hot,
          words,
        });
        drawNorth(ui, north, shown.yaw);
      });
      const s = ui.phone ? 48 : targetSize(ui, 34),
        gap = ui.phone ? 8 : 4,
        tools: [string, KitIcon, string, () => void, boolean][] = [
          [
            "in",
            "zoom-in",
            "Zoom in",
            () => zoom(0.6),
            goal.span <= next.limits[0],
          ],
          [
            "out",
            "zoom-out",
            "Zoom out",
            () => zoom(1 / 0.6),
            goal.span >= next.limits[1],
          ],
          ["fit", "fullscreen", "Show all", p.showAll, false],
        ];
      tools.forEach(([name, icon, label, run, disabled], i) =>
        drawIconButton(
          ui,
          `${id}-${name}`,
          icon,
          label,
          {
            x: r.x + r.w - s - 10,
            y: r.y + r.h - 10 - (tools.length - i) * (s + gap) + gap,
            w: s,
            h: s,
          },
          run,
          { variant: "secondary", disabled },
        ),
      );
    },
  };
}
export type HologramView = ReturnType<typeof createHologramView>;
