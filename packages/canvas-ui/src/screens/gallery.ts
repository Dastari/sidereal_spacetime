import { canvasPixels } from "@sidereal/content/screen-fit";
import type { ScreenTheme } from "@sidereal/content/world-screens";
import { drawSpecimens, type KitPage } from "../kit/gallery-page";
import type { Rect } from "../layout";
import type { CanvasUI } from "../toolkit";
import { createScreenPage, createSignPaper } from "./glass";
import {
  SAMPLE_PAGES,
  SAMPLE_SIGNS,
  SAMPLE_SIZES,
  sampleScreen,
  sampleSource,
} from "./samples";
import { createSheetView } from "./sheet-view";
import { signSamples } from "./sign-gallery";

const THEMES: readonly ScreenTheme[] = [
  ...(["plain", "federation", "security", "medical", "riftjack"] as const),
  ...(["corsair", "amber", "market", "industrial", "aegis"] as const),
  ...(["helix", "verdant", "umbra", "aurelian", "crystalline"] as const),
];
const canvasOf = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  return Object.assign(canvas, { width, height });
};
/** Shown as large as it fits, never cropped. */
const show = (ui: CanvasUI, canvas: HTMLCanvasElement, r: Rect) => {
  const k = Math.min(r.w / canvas.width, r.h / canvas.height);
  ui.ctx.drawImage(canvas, r.x, r.y, canvas.width * k, canvas.height * k);
};

/** One page on every glass, in use or as the room sees it. */
function glasses(ui: CanvasUI) {
  let page: string = SAMPLE_PAGES[0].id,
    theme: ScreenTheme = "plain",
    state: "In use" | "From the room" | "Busy" = "In use",
    alert = "Normal",
    made = "",
    hosts: { paint(): HTMLCanvasElement }[] = [];
  const names = SAMPLE_PAGES.map(({ name }) => name);
  const start = () =>
    SAMPLE_SIZES.map((size) => {
      const viewer =
          state === "In use" ? "own" : state === "Busy" ? "busy" : "nobody",
        { width, height } = canvasPixels(
          size,
          viewer === "own" ? "use" : "room",
        ),
        canvas = canvasOf(width, height),
        g = canvas.getContext("2d")!,
        source = sampleSource(page, () => ui.invalidate()),
        screen = {
          ...sampleScreen(size, theme, page, viewer),
          alert: alert !== "Normal",
          ...(alert !== "Normal" && {
            warning: {
              drill: alert === "Drill",
              evacuation: alert === "Drill",
              arrow: 6 as const,
            },
          }),
        },
        host = createScreenPage({
          view: () => createSheetView(source, () => {}),
          room: () => source.room(),
          reducedMotion: () => ui.reducedMotion(),
        });
      return {
        paint() {
          host.paint(g, { width, height }, screen, performance.now());
          return canvas;
        },
      };
    });
  return ({ area }: { area: Rect }) => {
    const now = [page, theme, state, alert].join();
    if (now !== made) {
      made = now;
      hosts = start();
    }
    const w = Math.min(200, (area.w - 24) / 4),
      pick = (i: number) => ({ x: area.x + i * (w + 8), y: area.y, w, h: 36 });
    ui.select(
      ...(["screen-page", "Page", names] as const),
      SAMPLE_PAGES.find(({ id }) => id === page)!.name,
      pick(0),
      (name) => (page = SAMPLE_PAGES.find((p) => p.name === name)!.id),
    );
    ui.select("screen-theme", "Theme", THEMES, theme, pick(1), (next) => {
      theme = next;
    });
    ui.select(
      ...(["screen-state", "Seen"] as const),
      ["In use", "From the room", "Busy"] as const,
      ...([state, pick(2)] as const),
      (next) => (state = next),
    );
    ui.select(
      ...(["screen-alert", "State", ["Normal", "Alert", "Drill"]] as const),
      ...([alert, pick(3)] as const),
      (next) => (alert = next),
    );
    const top = { ...area, y: area.y + 52, h: area.h - 52 };
    ui.wake(1000);
    return (
      52 +
      drawSpecimens(
        ui,
        top,
        SAMPLE_SIZES.map(({ name }, i) => ({
          ...{ label: name, height: 240 },
          draw: (r) => show(ui, hosts[i]!.paint(), r),
        })),
        340,
      )
    );
  };
}

/** Signs in every theme, made of the shared elements. */
function signs(ui: CanvasUI) {
  const samples = signSamples(canvasOf),
    SCALE = 3,
    painted = THEMES.flatMap((theme) => [
      ...samples(theme),
      ...Object.entries(SAMPLE_SIGNS).map(([id, { widthM, heightM, draw }]) => {
        const canvas = canvasOf(widthM * 100 * SCALE, heightM * 100 * SCALE),
          { width, height } = canvas;
        createSignPaper(canvas.getContext("2d")!).paint(
          { ...{ width, height, theme }, scale: SCALE, least: 8 },
          draw,
        );
        return { label: `${theme}, ${id}`, canvas };
      }),
    ]);
  return ({ area }: { area: Rect }) =>
    drawSpecimens(
      ui,
      area,
      painted.map(({ label, canvas }) => ({
        ...{ label, height: 120 },
        draw: (r) => show(ui, canvas, r),
      })),
      300,
    );
}

export const pages: readonly KitPage[] = [
  { id: "glasses", title: "Pages on a glass", create: glasses },
  { id: "signs", title: "Signs in every theme", create: signs },
];
