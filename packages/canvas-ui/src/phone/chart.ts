import { drawButton, drawIconButton } from "../kit/display/button";
import { drawPlate } from "../kit/display/hud";
import { drawText, textWidth } from "../kit/display/text";
import { drawStageShade } from "../kit/display/stage-shade";
import { room } from "../kit/phone/frame";
import { local, scrollState, scrollView } from "../kit/overlays/parts";
import type { MenuEntry } from "../kit/overlays/menu";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { rect } from "./play";
const stripHeight = (a: Rect) => (a.h > a.w ? 162 : 106);
/** Fit once on selection or rotation. Subsequent drags and zooms belong to the player. */
export function selectionCamera(
  a: Rect,
  screen: Rect,
  ship: { x: number; y: number },
  place: { x: number; y: number },
  current: number,
) {
  const clear = rect(a.x, a.y + 56, a.w - 60, a.h - 64 - stripHeight(a));
  const padX = Math.min(42, clear.w / 4),
    padY = Math.min(44, clear.h / 3);
  const scale = Math.max(
    current,
    Math.abs(place.x - ship.x) / Math.max(1, clear.w - 2 * padX),
    Math.abs(place.y - ship.y) / Math.max(1, clear.h - 2 * padY),
  );
  return {
    x: (ship.x + place.x) / 2 + (screen.w / 2 - clear.x - clear.w / 2) * scale,
    y: (ship.y + place.y) / 2 - (screen.h / 2 - clear.y - clear.h / 2) * scale,
    scale,
  };
}
export function chartReserved(ui: CanvasUI, selected: boolean) {
  const a = room(ui);
  return [
    rect(0, 0, ui.width, a.y + 56),
    rect(a.x + a.w - 60, a.y + 56, 60, a.h - 56),
    rect(
      0,
      a.y + a.h - (selected ? stripHeight(a) + 8 : 56),
      ui.width,
      selected ? stripHeight(a) + 8 : 56,
    ),
  ];
}
/** Where the stars stand when all of them are shown. */
export function starsRoom(ui: CanvasUI, selected: boolean) {
  const a = room(ui),
    foot = selected ? stripHeight(a) + 46 : 62;
  return rect(a.x + 40, a.y + 84, a.w - 40 - 96, a.h - 84 - foot);
}
export function chartHeader(
  ui: CanvasUI,
  opts: {
    zoom: (ratio: number) => void;
    fit: () => void;
    close: () => void;
    home: () => void;
    onFoot: boolean;
    /** From the system to the chart of the stars, and back. */
    stars?: { shown: boolean; toggle: () => void };
    scan?: () => void;
    station?: () => void;
    goal?: string;
    goalDist?: string;
    goalBearing?: string;
    goalEta?: string;
    goalStage?: string;
    pilot?: () => void;
    active?: boolean;
    clear: () => void;
    selected: boolean;
    scale: string;
  },
) {
  const a = room(ui),
    b = a.y + a.h,
    right = a.x + a.w,
    tall = a.w < 500,
    small = a.w < 320,
    unit = (a.w - 16) / 3;
  drawButton(
    ui,
    "chart-exit",
    "Back",
    rect(a.x, a.y, small ? unit : 92, 48),
    opts.close,
    {
      icon: small ? undefined : "arrow-left",
      bare: true,
      variant: "ghost",
      fontSize: 17,
    },
  );
  drawButton(
    ui,
    "chart-center",
    opts.onFoot ? "You" : small ? "Ship" : "My ship",
    rect(a.x + (small ? unit + 8 : 102), a.y, small ? unit : 104, 48),
    opts.home,
    {
      icon: small ? undefined : "locate",
      bare: true,
      variant: "ghost",
      fontSize: 16,
    },
  );
  if (opts.station || opts.scan)
    drawButton(
      ui,
      "chart-range",
      opts.station ? "Station" : "Scan",
      rect(
        a.x + (small ? 2 * (unit + 8) : 216),
        a.y,
        small ? unit : Math.min(a.w - 216, 126),
        48,
      ),
      (opts.station ?? opts.scan)!,
      {
        icon: small ? undefined : opts.station ? "station" : "radar",
        bare: true,
        variant: "ghost",
        fontSize: 16,
      },
    );
  const top = a.y + 58;
  const row =
    (a.h < (opts.stars ? 410 : 330) && opts.selected) ||
    (a.h < 270 && !!opts.goal);
  drawIconButton(
    ui,
    "chart-in",
    "zoom-in",
    "Zoom in",
    rect(right - 48, top, 48),
    () => opts.zoom(0.5),
    { bare: true },
  );
  drawIconButton(
    ui,
    "chart-out",
    "zoom-out",
    "Zoom out",
    rect(right - (row ? 104 : 48), top + (row ? 0 : 56), 48),
    () => opts.zoom(2),
    { bare: true },
  );
  drawIconButton(
    ui,
    "chart-fit",
    "fullscreen",
    "Show all",
    rect(right - (row ? 160 : 48), top + (row ? 0 : 112), 48),
    opts.fit,
    { bare: true },
  );
  if (opts.stars)
    drawIconButton(
      ui,
      "chart-stars",
      opts.stars.shown ? "orbit" : "star-map",
      opts.stars.shown ? "This star system" : "All star systems",
      rect(right - (row ? 216 : 48), top + (row ? 0 : 168), 48),
      opts.stars.toggle,
      { bare: true },
    );
  if (opts.selected) return;
  if (!opts.goal) {
    drawText(ui, opts.scale, a.x + 6, b - 28, {
      size: 16,
      color: palette.blue,
    });
    return;
  }
  const y = b - 48,
    textW = a.w - (opts.pilot ? 190 : 72);
  drawPlate(ui, rect(a.x, y, a.w, 48), { passive: true });
  const eta =
    opts.goalEta && opts.goalEta !== opts.goalStage ? opts.goalEta : undefined;
  if (eta && opts.goalDist) {
    const single = [opts.goalDist, opts.goalBearing, eta]
      .filter(Boolean)
      .join(" · ");
    if (textWidth(ui, single, 15) <= textW) {
      drawText(ui, single, a.x + 8, y + 14, { size: 15, width: textW });
    } else {
      drawText(ui, `${opts.goalDist} · ${eta}`, a.x + 8, y + 6, {
        size: 15,
        color: palette.gold,
        width: textW,
      });
      const sub = [opts.goalStage, opts.goalBearing]
        .filter(Boolean)
        .join(" · ");
      if (sub)
        drawText(ui, sub, a.x + 8, y + 26, {
          size: 13,
          color: palette.muted,
          width: textW,
        });
    }
  } else {
    drawText(ui, opts.goal, a.x + 8, y + 14, {
      size: 16,
      width: textW,
    });
  }
  drawIconButton(
    ui,
    "chart-clear",
    "close",
    "Clear waypoint",
    rect(right - 48, y, 48),
    opts.clear,
    { bare: true },
  );
  if (opts.pilot)
    drawButton(
      ui,
      "chart-pilot",
      opts.active ? "Stop pilot" : "Autopilot",
      rect(right - 178, y, 120, 48),
      opts.pilot,
      { icon: tall ? undefined : "autopilot", fontSize: 16 },
    );
}
export function placeStrip(
  ui: CanvasUI,
  title: string,
  entries: MenuEntry[],
  close: () => void,
  /** The one order that is meant: it alone is filled, and no frame stands round them. */
  main?: string,
) {
  const a = room(ui),
    few = entries.filter((e) => "action" in e).length <= 2,
    // One row of orders leaves no empty second one below it.
    tall = few ? 106 : stripHeight(a),
    y = a.y + a.h - tall;
  const captions = entries.flatMap((e) =>
    e.kind === "label" ? [e.label] : [],
  );
  const commands = entries.flatMap((e) => ("action" in e ? [e] : []));
  const s = local(ui, "map-commands", () => ({ title, scroll: scrollState() }));
  if (s.title !== title) {
    s.title = title;
    s.scroll.offset = 0;
  }
  if (main === undefined)
    drawPlate(ui, rect(a.x, y, a.w, tall), { opacity: 0.96 });
  else drawStageShade(ui, rect(a.x, y - 6, a.w, tall + 6), "foot");
  const wide = a.w >= 490;
  drawText(ui, title, a.x + 10, y + 6, {
    size: 17,
    width: wide ? a.w * 0.43 : a.w - 72,
  });
  drawText(
    ui,
    captions.join("  ·  "),
    a.x + (wide ? a.w * 0.44 : 10),
    y + (wide ? 7 : 28),
    { size: 15, width: wide ? a.w * 0.56 - 70 : a.w - 72, color: palette.blue },
  );
  drawIconButton(
    ui,
    "chart-dismiss",
    "close",
    "Close selection",
    rect(a.x + a.w - 48, y, 48),
    close,
    { bare: true },
  );
  scrollView(
    ui,
    "chart-orders",
    rect(a.x + 4, y + 54, a.w - 8, tall - 56),
    s.scroll,
    (r) => {
      const cols = Math.min(
          commands.length,
          Math.max(2, Math.floor(r.w / 135)),
        ),
        w = (r.w + 8) / cols - 8;
      commands.forEach((e, i) =>
        drawButton(
          ui,
          "chart-order-" + e.id,
          e.label,
          rect(
            r.x + (i % cols) * (w + 8),
            r.y + Math.floor(i / cols) * 56,
            w,
            48,
          ),
          () => {
            close();
            e.action?.();
          },
          {
            disabled: e.disabled || !!e.disabledReason,
            reason: e.disabledReason,
            fontSize: 15,
            bare: main !== undefined && e.id !== main,
            variant:
              main === undefined
                ? undefined
                : e.id === main
                  ? "primary"
                  : "ghost",
          },
        ),
      );
      return cols ? Math.ceil(commands.length / cols) * 56 - 8 : 0;
    },
  );
}

export function stationPage(
  ui: CanvasUI,
  r: Rect,
  selected: boolean,
  draw: {
    bar: (r: Rect, map: Rect) => void;
    plot: (r: Rect) => void;
    list: (r: Rect) => void;
    details: (r: Rect) => void;
    clear: () => void;
  },
) {
  const nav = local(ui, "phone-station", () => ({ places: false }));
  const change = () => {
    nav.places = !nav.places;
    ui.invalidate();
  };
  const b = r.y + r.h,
    right = r.x + r.w;
  const toggle = rect(
    right - 96,
    r.y + (!nav.places && r.h > r.w ? 66 : 0),
    96,
    48,
  );
  if (nav.places) {
    if (r.w < 300) draw.list(rect(r.x, r.y + 56, r.w, r.h - 56));
    else draw.list(rect(r.x, r.y, r.w - 106, r.h));
    drawButton(ui, "station-places", "Map", toggle, change, {
      icon: "map-pin",
    });
    return;
  }
  if (selected && r.h < 204) {
    draw.details(r);
    drawIconButton(
      ui,
      "station-clear",
      "close",
      "Clear room",
      rect(right - 54, r.y + 2, 48),
      draw.clear,
    );
    return;
  }
  const tall = r.h > r.w,
    height = selected ? (tall ? 190 : 144) : 0;
  const map = rect(
    r.x,
    r.y + 56,
    r.w,
    r.h - 56 - (tall && selected ? height + 8 : 0),
  );
  draw.bar(rect(r.x, r.y, tall ? r.w : r.w - 106, 48), map);
  draw.plot(map);
  drawButton(ui, "station-places", "Places", toggle, change, {
    icon: "search",
    fontSize: 15,
  });
  if (selected) {
    const width = tall ? r.w : Math.min(r.w - 68, 364);
    draw.details(rect(r.x, b - height, width, height));
    drawIconButton(
      ui,
      "station-clear",
      "close",
      "Clear room",
      rect(r.x + width - 54, b - height + 2, 48),
      draw.clear,
    );
  }
}
export function closePlaces(ui: CanvasUI) {
  local(ui, "phone-station", () => ({ places: false })).places = false;
}
