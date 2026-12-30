import { marqueePage } from "./overlays/marquee";
import { lockPage } from "../lock-panel";
import { tradePage } from "../player-trade";
import { waitingLinePage } from "../waiting-line";
import { windowLooksPage } from "../window-looks-gallery";
import { phonePage } from "./phone/gallery";
import { contains, type Rect } from "../layout";
import { CanvasUI, palette } from "../toolkit";
import { pages as charts } from "./charts/gallery";
import { pages as choices } from "./choices/gallery";
import { pages as data } from "./data/gallery";
import { pages as display } from "./display/gallery";
import { pages as forms } from "./forms/gallery";
import type { KitPageFrame, KitSection } from "./gallery-page";
import { pages as overlays } from "./overlays/gallery";
import { pages as controls } from "../input/gallery";
import { pages as contraband } from "../contraband-gallery";
import { pages as shops } from "../shop-gallery";
import { pages as machines } from "../machines/gallery";
import { pages as station } from "../station-gallery";
import { pages as screens } from "../screens/gallery";
import { pages as salvage } from "../salvage-gallery";
import { pages as componentControl } from "../component-control-gallery";
import { pages as fittings } from "../fittings-gallery";
import { pages as shipSystems } from "../ship-systems-gallery";
import { pages as developer } from "../developer/gallery";
import { pages as designer } from "../vessel-designer/gallery";

export const kitSections: readonly KitSection[] = [
  { id: "display", title: "Buttons and display", pages: display },
  { id: "forms", title: "Form fields", pages: forms },
  { id: "choices", title: "Choices and pickers", pages: choices },
  { id: "charts", title: "Charts and meters", pages: charts },
  { id: "data", title: "Data and collections", pages: data },
  {
    id: "overlays",
    title: "Windows and navigation",
    pages: [
      ...overlays,
      marqueePage,
      windowLooksPage,
      phonePage,
      waitingLinePage,
    ],
  },
  { id: "controls", title: "Controls", pages: controls },
  { id: "shops", title: "Shops", pages: [...shops, tradePage] },
  { id: "contraband", title: "Contraband and the law", pages: contraband },
  { id: "machines", title: "Machines", pages: machines },
  { id: "station", title: "Station", pages: [...station, lockPage] },
  { id: "screens", title: "Screens in the world", pages: screens },
  { id: "salvage", title: "Salvage", pages: salvage },
  { id: "ship-systems", title: "Ship systems", pages: shipSystems },
  {
    id: "component-control",
    title: "Machines and lines",
    pages: componentControl,
  },
  { id: "developer", title: "Developer mode", pages: developer },
  {
    id: "designer",
    title: "Ship builder",
    pages: [...designer, ...fittings],
  },
];

const RAIL = 214;

/** Browse every kit component with local sample state. Nothing here reaches the game. */
export function createKitGallery(
  ui: CanvasUI,
  close: () => void,
  options: {
    sections?: readonly KitSection[];
    initial?: string;
    reducedMotion?: () => boolean;
    onPage?: (path: string) => void;
  } = {},
) {
  const sections = (options.sections ?? kitSections).filter(
    (s) => s.pages.length,
  );
  const entries = sections.flatMap((section) =>
    section.pages.map((page) => ({
      path: `${section.id}/${page.id}`,
      section,
      page,
    })),
  );
  const reducedMotion =
    options.reducedMotion ??
    (() =>
      globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
      false);
  ui.reducedMotion = reducedMotion;
  let current = Math.max(
    0,
    entries.findIndex((e) => e.path === options.initial),
  );
  let scroll = 0,
    limit = 0,
    railScroll = 0,
    railLimit = 0;
  let rail: Rect | undefined;
  let reveal = true;
  let opened = performance.now();
  const drawers = new Map<string, (frame: KitPageFrame) => number>();

  const show = (index: number) => {
    if (index === current) return;
    current = index;
    scroll = 0;
    reveal = true;
    opened = performance.now();
    options.onPage?.(entries[index].path);
    ui.invalidate();
  };
  const drawRail = (r: Rect) => {
    rail = r;
    ui.scrollRegion(r, () => {
      let y = r.y - railScroll;
      for (const section of sections) {
        ui.text(section.title, r.x + 4, y + 8, 13, palette.muted, r.w - 8);
        y += 30;
        for (const page of section.pages) {
          const index = entries.findIndex((e) => e.page === page);
          ui.button(
            `kit-page-${entries[index].path}`,
            page.title,
            { x: r.x, y, w: r.w - 6, h: 30 },
            () => show(index),
            { selected: index === current, variant: "ghost" },
          );
          y += 34;
        }
        y += 8;
      }
      railLimit = Math.max(0, y + railScroll - r.y - r.h);
    });
    if (reveal) {
      // Show the open page in the list, after its height is known.
      reveal = false;
      let top = 0;
      for (const section of sections) {
        top += 30;
        const i = section.pages.indexOf(entries[current].page);
        if (i >= 0) {
          top += i * 34;
          break;
        }
        top += section.pages.length * 34 + 8;
      }
      if (top < railScroll || top + 34 > railScroll + r.h) {
        railScroll = Math.max(0, Math.min(railLimit, top - r.h / 2));
        ui.invalidate();
      }
    }
  };
  return {
    paths: entries.map((e) => e.path),
    /** Content height beyond the visible area of the current page. */
    overflow: () => limit,
    scroll(delta: number, x?: number, y?: number) {
      if (rail && x !== undefined && contains(rail, x, y ?? 0))
        railScroll = Math.max(0, Math.min(railLimit, railScroll + delta));
      else scroll = Math.max(0, Math.min(limit, scroll + delta));
      ui.invalidate();
      return true;
    },
    draw() {
      ui.modal = true;
      const margin = ui.width < 580 || ui.height < 450 ? 5 : 16;
      const frame = {
        x: margin,
        y: margin,
        w: Math.max(0, ui.width - margin * 2),
        h: Math.max(0, ui.height - margin * 2),
      };
      ui.windowFrame("kit", "Interface kit", frame, true, () => {}, close, {
        draggable: false,
      });
      const entry = entries[current];
      if (!entry) return;
      const wide = frame.w >= 760;
      const top = frame.y + (wide ? 58 : 100);
      const bottom = frame.y + frame.h - 14;
      if (wide) drawRail({ x: frame.x + 14, y: top, w: RAIL, h: bottom - top });
      else {
        rail = undefined;
        ui.select(
          "kit-page",
          "Page",
          entries.map((e) => e.path),
          entry.path,
          { x: frame.x + 12, y: frame.y + 50, w: frame.w - 24, h: 40 },
          (path) => show(entries.findIndex((e) => e.path === path)),
          {
            format: (path) =>
              entries.find((e) => e.path === path)?.page.title ?? path,
          },
        );
      }
      const x = frame.x + (wide ? RAIL + 34 : 12);
      const viewport = {
        x,
        y: top,
        w: Math.max(0, frame.x + frame.w - x - 14),
        h: Math.max(0, bottom - top),
      };
      let draw = drawers.get(entry.path);
      if (!draw) drawers.set(entry.path, (draw = entry.page.create(ui)));
      const reduced = reducedMotion();
      ui.scrollRegion(viewport, () => {
        const used = draw({
          area: { ...viewport, y: viewport.y - scroll },
          viewport,
          reducedMotion: reduced,
          time: reduced ? 0 : (performance.now() - opened) / 1000,
        });
        limit = Math.max(0, used - viewport.h);
      });
      if (scroll > limit) {
        scroll = limit;
        ui.invalidate();
      }
      if (limit > 0) {
        const h = Math.max(
          24,
          (viewport.h * viewport.h) / (limit + viewport.h),
        );
        ui.ctx.fillStyle = palette.line;
        ui.ctx.fillRect(
          frame.x + frame.w - 7,
          viewport.y + (scroll / limit) * (viewport.h - h),
          3,
          h,
        );
      }
    },
  };
}

/** Run the kit gallery on its own canvas, without a game connection. */
export function mountKitGallery(
  canvas: HTMLCanvasElement,
  close: () => void,
  options: Parameters<typeof createKitGallery>[2] = {},
) {
  const ui = new CanvasUI(canvas, undefined, {
    label: "Interface kit",
    scopedInput: true,
  });
  const gallery = createKitGallery(ui, close, options);
  const observer = new ResizeObserver(() => ui.invalidate());
  observer.observe(canvas);
  ui.scroll = gallery.scroll;
  ui.escape = close;
  ui.draw = gallery.draw;
  canvas.tabIndex = 0;
  canvas.focus({ preventScroll: true });
  ui.invalidate();
  return {
    ui,
    paths: gallery.paths,
    overflow: gallery.overflow,
    dispose: () => {
      observer.disconnect();
      ui.dispose();
    },
  };
}
