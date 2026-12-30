/** What stands round the figure while a character is made: the steps on top, the camera
 * signs under it and the notice over a button. Comes after sign-in, with the editor. */
import type { EntryLayout } from "./entry-layout";
import { drawIconButton, type KitIcon } from "./kit/display";
import { drawStageShade } from "./kit/display/stage-shade";
import { drawTabs } from "./kit/overlays/tabs";
import { bannerHeight, drawBanner } from "./kit/overlays/toast";
import type { Rect } from "./layout";
import type { CanvasUI } from "./toolkit";

/** The pages of a new character, as the tabs of a window. An earlier one can be opened
 * again, the next one as soon as this one is complete. */
export function drawSteps(
  ui: CanvasUI,
  l: EntryLayout,
  p: {
    at: number;
    ready: boolean;
    busy: boolean;
    go(to: number, at: number): void;
  },
) {
  const { at } = p,
    w = 560,
    stop = (step: number) =>
      p.busy
        ? "Please wait"
        : step === 2 && !p.ready
          ? at
            ? "Waiting for your start"
            : "Choose your story first"
          : undefined;
  // Over the stage, or beside the sign of the game where that is wider.
  const left = l.brand.x + l.brand.size * 5.18 + 24,
    x = Math.max(left, Math.min(ui.width - l.margin - w, (ui.width - w) / 2));
  drawTabs(...([ui, "entry-step", { x, y: 28, w, h: 44 }] as const), {
    ...{ even: true, size: 17 },
    items: ["Name & look", "Your story", "Review"].map((label, i) => ({
      ...{ id: String(i), label: i < at ? label : `${i + 1}   ${label}` },
      icon: i < at ? ("check" as const) : undefined,
      disabledReason: i === at ? undefined : stop(i),
    })),
    value: String(at),
    change: (id) => p.go(Number(id), at),
  });
}

/** A problem stands over the button that it stops, until it is closed or solved. */
export function drawProblem(
  ui: CanvasUI,
  over: Rect,
  text: string,
  title: string,
  dismiss: () => void,
) {
  const notice = { title, text, tone: "danger" as const, size: 18, dismiss },
    h = bannerHeight(ui, over.w, notice);
  drawBanner(ui, "entry-problem", { ...over, y: over.y - h - 12, h }, notice);
}

/** Turn and zoom, straight on the picture under the figure. */
export function drawCameraSigns(
  ui: CanvasUI,
  l: EntryLayout,
  middle: number,
  zoom: number,
  spin: (angle: number) => void,
  zoomBy: (delta: number) => void,
) {
  const wide = l.shape === "wide",
    size = ui.phone ? 48 : wide ? 42 : 44,
    step = size + (ui.phone ? 8 : 10),
    y = l.free.y + l.free.h - size - (wide ? 16 : 6),
    turn = Math.PI / 4;
  const signs: [string, string, KitIcon, () => void, boolean?][] = [
    ["left", "Rotate character left", "chevron-left", () => spin(-turn)],
    ["out", "Zoom out", "remove", () => zoomBy(-0.25), zoom <= 0],
    ["in", "Zoom in", "add", () => zoomBy(0.25), zoom >= 1],
    ["right", "Rotate character right", "chevron-right", () => spin(turn)],
  ];
  // Close up the suit stands behind these signs and the line under them.
  if (zoom > 0)
    drawStageShade(
      ...([ui, { x: 0, y: y + size / 2, w: ui.width, h: 0 }] as const),
      ...(["foot", 90] as const),
    );
  signs.forEach(([key, label, icon, run, disabled], i) => {
    const want = middle + (i - 1.5) * step - size / 2,
      x = ui.phone
        ? Math.max(l.free.x, Math.min(l.free.x + l.free.w - size, want))
        : want;
    drawIconButton(
      ...([ui, `preview-${key}`, icon, label] as const),
      ...([{ x, y, w: size, h: size }, run] as const),
      { bare: true, disabled },
    );
  });
}
