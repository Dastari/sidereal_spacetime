/** The pages of the interface on glasses of every size and in every theme, painted by
 * the game's own kit without a database. `interface-screens-capture.mjs` takes the pictures. */
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow-condensed/500.css";
import "@fontsource/barlow-condensed/600.css";
import type { ScreenTheme, WorldScreen } from "@sidereal/content/world-screens";
import { canvasPixels, glassPixels } from "@sidereal/content/screen-fit";
import {
  SCREEN_LOOKS,
  createScreenPage,
  createSignPaper,
  createSheetView,
} from "../../packages/canvas-ui/src/screens";
import {
  SAMPLE_PAGES,
  SAMPLE_SIGNS,
  SAMPLE_SIZES,
  sampleScreen,
  sampleSource,
} from "../../packages/canvas-ui/src/screens/samples";
import { sampleShop } from "../../packages/canvas-ui/src/shop-gallery";
import { createShopWindow } from "../../packages/canvas-ui/src/shop-window";
import { loadCanvasFonts } from "../../packages/canvas-ui/src/typography";
import { CanvasUI } from "../../packages/canvas-ui/src/toolkit";

interface Tile {
  page: string;
  /** One of the sample sizes, or `today`: the window over the game as it is now. */
  size: string;
  theme?: ScreenTheme;
  viewer?: WorldScreen["viewer"];
  /** Names of controls to press first, one after another. */
  press?: string[];
  /** The place is in danger. */
  alert?: boolean;
  /** Lines of the player's monitor: the picture is as large as it is there. */
  lines?: 1080 | 720;
  /** A glass of the game in metres, in place of one of the sizes. */
  glass?: [widthM: number, heightM: number];
}
const sizeOf = (t: Tile) =>
  t.glass
    ? { widthM: t.glass[0], heightM: t.glass[1] }
    : SAMPLE_SIZES.find((s) => s.id === t.size)!;
const errors: string[] = [];
const sheet = {
  sizes: SAMPLE_SIZES,
  themes: Object.keys(SCREEN_LOOKS),
  matrix,
  errors,
  /** Draws one glass; the picture is a data URL. */
  async tile(t: Tile): Promise<string> {
    await document.fonts.ready;
    for (const face of ["400", "500", "600"])
      await document.fonts.load(`${face} 20px Barlow`);
    for (const face of ["500", "600"])
      await document.fonts.load(`${face} 20px "Barlow Condensed"`);
    const canvas = document.createElement("canvas");
    if (t.size === "today") today(canvas, t);
    else if (t.size === "sign") sign(canvas, t);
    else await glass(canvas, t);
    if (!t.lines || t.size === "today" || t.size === "sign")
      return canvas.toDataURL("image/png");
    const real = glassPixels(
      sizeOf(t),
      (t.viewer ?? "own") === "own" ? "use" : "room",
      { width: (t.lines * 16) / 9, height: t.lines },
    );
    const small = document.createElement("canvas");
    small.width = Math.round(real.width);
    small.height = Math.round(real.height);
    const g = small.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(canvas, 0, 0, small.width, small.height);
    return small.toDataURL("image/png");
  },
};

/** A sign of elements, `scale` pixels to a centimetre. */
function sign(canvas: HTMLCanvasElement, t: Tile) {
  const { widthM, heightM, draw } =
      SAMPLE_SIGNS[t.page as keyof typeof SAMPLE_SIGNS],
    scale = 4;
  canvas.width = widthM * 100 * scale;
  canvas.height = heightM * 100 * scale;
  createSignPaper(canvas.getContext("2d")!).paint(
    {
      ...{ width: canvas.width, height: canvas.height, scale, least: 8 },
      ...{ theme: t.theme ?? "plain", alert: t.alert },
      cut: (text) => errors.push(`${t.page}: ${text}`),
    },
    draw,
  );
}

async function glass(canvas: HTMLCanvasElement, t: Tile, quick = false) {
  const size = sizeOf(t),
    screen = {
      ...sampleScreen(
        { id: "glass", ...size },
        t.theme ?? "plain",
        t.page,
        t.viewer,
      ),
      alert: t.alert,
    },
    pixels = canvasPixels(size, screen.viewer === "own" ? "use" : "room"),
    source = sampleSource(t.page, () => host.ui?.invalidate());
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  const g = canvas.getContext("2d", { willReadFrequently: quick })!;
  const host = createScreenPage({
    view: () => createSheetView(source, () => {}),
    room: () => source.room(),
    reducedMotion: () => true,
    watch: {
      cut: (text) =>
        errors.push([t.theme, t.size, t.page, "cut", text].join(" ")),
      small: (text, px) =>
        errors.push([t.theme, t.size, t.page, px, text].join(" ")),
    },
  });
  if (quick) {
    host.paint(g, pixels, screen, 0);
    const ui = host.ui!;
    const keys = ui.hits.filter((h) => !h.surface && h.id.startsWith("key-"));
    for (const [i, { id, rect: r }] of keys.entries()) {
      const tag = [t.theme, t.size, t.page, id].join(" ");
      if (
        r.x < 0 ||
        r.y < 40 ||
        r.w < 1 ||
        r.x + r.w > ui.width + 1 ||
        r.y + r.h > ui.height + 1
      )
        errors.push(tag + " outside");
      if (
        keys
          .slice(i + 1)
          .some(
            ({ rect: s }) =>
              r.x < s.x + s.w &&
              r.x + r.w > s.x &&
              r.y < s.y + s.h &&
              r.y + r.h > s.y,
          )
      )
        errors.push(tag + " overlaps");
    }
    host.dispose?.();
    return;
  }
  const paint = async () => {
    // The kit paints at most thirty times a second.
    await new Promise((done) => setTimeout(done, 36));
    host.ui?.invalidate();
    host.paint(g, pixels, screen, 0);
  };
  await paint();
  for (const id of t.press ?? []) {
    const ui = host.ui!,
      hit = [...ui.hits].reverse().find((h) => h.id === id);
    if (!hit) throw Error(`${id} is not on the glass: ${ids(ui)}`);
    const at = {
      x: (hit.rect.x + hit.rect.w / 2) * ui.scale,
      y: (hit.rect.y + hit.rect.h / 2) * ui.scale,
    };
    for (const kind of ["move", "down", "up"] as const)
      host.input!({ kind, ...at, button: 0 } as never);
    await paint();
  }
  // Pictures of goods load as they are asked for.
  for (let i = 0; i < 8; i++) await paint();
  host.dispose?.();
}
const ids = (ui: CanvasUI) => ui.hits.map((h) => h.id).join(" ");

function today(canvas: HTMLCanvasElement, t: Tile) {
  const [w, h] = [1280, 720];
  Object.assign(canvas.style, { width: `${w}px`, height: `${h}px` });
  canvas.style.position = "absolute";
  document.body.append(canvas);
  const g = canvas.getContext("2d")!;
  const ui = new CanvasUI(canvas, () => ({
    texture: {
      hasAlpha: true,
      getContext: () => g,
      scaleTo: (width, height) => Object.assign(canvas, { width, height }),
      send() {},
      dispose() {},
    },
    stop() {},
  }));
  const shop = sampleShop(
      ui,
      t.page === "jobs" ? "orion-quartermaster" : "weapons",
    ),
    view = createShopWindow(shop.view, shop.actions);
  if (t.page === "jobs") view.showJobs();
  ui.reducedMotion = () => true;
  ui.draw = () => view.draw(ui);
  for (let i = 0; i < 2; i++) {
    ui.invalidate();
    ui.paint();
  }
  const own = document.createElement("canvas");
  own.width = canvas.width;
  own.height = canvas.height;
  own.getContext("2d")!.drawImage(canvas, 0, 0);
  g.globalCompositeOperation = "destination-over";
  g.setTransform(1, 0, 0, 1, 0, 0);
  const sky = g.createLinearGradient(0, 0, 0, canvas.height);
  sky.addColorStop(0, "#1a2430");
  sky.addColorStop(1, "#2a3440");
  g.fillStyle = sky;
  g.fillRect(0, 0, canvas.width, canvas.height);
  canvas.remove();
}
addEventListener("error", (e) => errors.push(String(e.message)));
Object.assign(window, { __interface: sheet });

/** Local review only. One row per page, one column per physical device.
 * Change the theme with the arrow keys or pass ?matrix=medical. */
async function matrix(theme: ScreenTheme, preview?: AbortSignal) {
  await loadCanvasFonts();
  const canvas = document.createElement("canvas"),
    w = 260,
    h = 190,
    ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  canvas.width = 160 + SAMPLE_SIZES.length * w;
  canvas.height = 50 + SAMPLE_PAGES.length * h;
  ctx.fillStyle = "#10141b";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = "700 18px Rajdhani";
  ctx.fillStyle = "#e5ecff";
  const label = theme === "covert" ? "Restricted" : theme;
  ctx.fillText(`← ${label} →`, 12, 30, 144);
  // In the interactive review let the reader inspect the first columns
  // and change theme while the rest are still painting at full resolution.
  if (preview?.aborted) return canvas;
  if (preview) document.body.replaceChildren(canvas);
  let yieldAt = performance.now() + 50;
  const tile = document.createElement("canvas");
  for (const [i, size] of SAMPLE_SIZES.entries()) {
    const x = 160 + i * w;
    ctx.fillText(size.name, x, 30);
    for (const [j, page] of SAMPLE_PAGES.entries()) {
      if (preview && performance.now() >= yieldAt) {
        await new Promise(requestAnimationFrame);
        if (preview.aborted) return canvas;
        yieldAt = performance.now() + 50;
      }
      const y = 50 + j * h;
      if (!i) ctx.fillText(page.name, 12, y + h / 2, 144);
      await glass(tile, { theme, page: page.id, size: size.id }, true);
      const k = Math.min((w - 10) / tile.width, (h - 10) / tile.height);
      ctx.drawImage(
        tile,
        x + (w - tile.width * k) / 2,
        y + (h - tile.height * k) / 2,
        tile.width * k,
        tile.height * k,
      );
    }
  }
  return canvas;
}
const theme = new URLSearchParams(location.search).get("matrix");
if (theme !== null) {
  let index = Math.max(0, sheet.themes.indexOf(theme));
  let preview: AbortController | undefined;
  function show() {
    preview?.abort();
    preview = new AbortController();
    void matrix(sheet.themes[index] as ScreenTheme, preview.signal);
  }
  window.addEventListener("keydown", (e) => {
    if (e.repeat || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    index =
      (index + (e.key === "ArrowLeft" ? -1 : 1) + sheet.themes.length) %
      sheet.themes.length;
    show();
  });
  show();
}
