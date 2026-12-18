import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
import { hostile, type FactionRow } from "./factions";
import { drawHudIcon } from "./hud-icons";
import { palette, type CanvasUI } from "./toolkit";
import type { Rect } from "./layout";
import type { GameUIState, GameUIActions } from "./index";
import {
  EXPLORATION_CELL_M,
  EXPLORATION_OVERVIEW_CELL_M,
  EXPLORATION_CHUNK_CELLS as N,
} from "@sidereal/sim/exploration";

type Point = { x: number; y: number };
export type Navigation = {
  scope: string;
  characterId: string;
  systemId: string;
  waypoint?: Point;
  canPilot: boolean;
  active: boolean;
  stage?: string;
};
export type Survey = {
  detail: Map<string, Uint8Array>;
  overview: Map<string, Uint8Array>;
  ready: boolean;
  focus(x: number, y: number): void;
  dispose(): void;
};
export type ChartCamera = Point & { scale: number };
const sea = "#60e7ff",
  amber = "#ffc565",
  ink = "#050f20";
const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(n, max));
export function projectChart(view: ChartCamera, r: Rect, p: Point) {
  return {
    x: r.x + r.w / 2 + (p.x - view.x) / view.scale,
    y: r.y + r.h / 2 - (p.y - view.y) / view.scale,
  };
}
export function chartPoint(view: ChartCamera, r: Rect, p: Point) {
  return {
    x: view.x + (p.x - r.x - r.w / 2) * view.scale,
    y: view.y - (p.y - r.y - r.h / 2) * view.scale,
  };
}
export function zoomChart(view: ChartCamera, r: Rect, p: Point, ratio: number) {
  const anchor = chartPoint(view, r, p);
  const scale = clamp(view.scale * ratio, 0.08, 4e6);
  const k = scale / view.scale;
  return {
    x: anchor.x + (view.x - anchor.x) * k,
    y: anchor.y + (view.y - anchor.y) * k,
    scale,
  };
}
function units(v: number) {
  const a = Math.abs(v);
  return a >= 1e6
    ? (v / 1e6).toFixed(2) + " Mm"
    : a >= 1000
      ? +(v / 1000).toFixed(2) + " km"
      : Math.round(v) + " m";
}
function range(a: Point, b: Point) {
  return units(Math.hypot(a.x - b.x, a.y - b.y));
}
function bearing(a: Point, b: Point) {
  return (
    (
      (Math.round((Math.atan2(a.x - b.x, b.y - a.y) * 180) / Math.PI) + 360) %
      360
    )
      .toString()
      .padStart(3, "0") + "°"
  );
}
export function routeLabel(nav: Navigation, ship: Point) {
  return nav.waypoint
    ? [
        nav.stage ?? "Waypoint",
        bearing(ship, nav.waypoint),
        range(ship, nav.waypoint),
        ...(nav.canPilot ? [nav.active ? "P cancel" : "P pilot"] : []),
      ].join("   ·   ")
    : "";
}
function spacing(target: number) {
  const base = 10 ** Math.floor(Math.log10(target));
  return ([1, 2, 5, 10].find((n) => n * base >= target) ?? 10) * base;
}
// Shared plot surface for the gallery and the helm. No live contacts are inferred from coverage.
export function drawChartGrid(
  ui: CanvasUI,
  r: Rect,
  v: ChartCamera,
  survey?: Survey,
) {
  const c = ui.ctx,
    step = spacing(v.scale * 105);
  c.fillStyle = ink;
  c.fillRect(r.x, r.y, r.w, r.h);
  const coarse = v.scale > 100;
  const cell = coarse ? EXPLORATION_OVERVIEW_CELL_M : EXPLORATION_CELL_M;
  const size = cell / v.scale;
  c.fillStyle = coarse ? "#102639" : "#0b3045";
  const chunks = coarse ? survey?.overview : survey?.detail;
  if (chunks)
    for (const [key, bits] of chunks) {
      const [cx, cy] = key.split(",").map(Number);
      const o = projectChart(v, r, { x: cx * N * cell, y: cy * N * cell });
      if (
        o.x > r.x + r.w ||
        o.y < r.y ||
        o.x + N * size < r.x ||
        o.y - N * size > r.y + r.h
      )
        continue;
      for (let i = 0; i < bits.length; i++) {
        let val = bits[i];
        while (val) {
          const bit = 31 - Math.clz32(val & -val),
            n = i * 8 + bit;
          c.fillRect(
            Math.floor(o.x + (n % N) * size),
            Math.floor(o.y - (1 + Math.floor(n / N)) * size),
            Math.ceil(size) + 1,
            Math.ceil(size) + 1,
          );
          val &= val - 1;
        }
      }
    }
  const tl = chartPoint(v, r, r);
  for (const horizontal of [false, true]) {
    const start = (horizontal ? -tl.y : tl.x) / step;
    const span = horizontal ? r.h : r.w;
    for (let i = 0; i <= Math.ceil(((span * v.scale) / step) * 4); i++) {
      const k = Math.ceil(start * 4) + i;
      const p = Math.round(((k / 4 - start) * step) / v.scale);
      c.fillStyle = k === 0 ? "#2f647c" : k % 4 === 0 ? "#18354c" : "#11243a";
      if (horizontal) c.fillRect(r.x, r.y + p, r.w, 1);
      else c.fillRect(r.x + p, r.y, 1, r.h);
      if (k % 4 === 0 && p > 65 && p < span - 52)
        ui.text(
          units((((horizontal ? -1 : 1) * k) / 4) * step),
          r.x + (horizontal ? 8 : p + 6),
          r.y + (horizontal ? p + 4 : 7),
          11,
          "#7495ab",
          78,
        );
    }
  }
  return step;
}
// The public range beacon is independent of survey coverage and scanner contacts.
export function drawStationBeacon(
  ui: CanvasUI,
  r: Rect,
  v: ChartCamera,
  station: Point & { distanceM: number },
  faction: FactionRow,
  occupied: Point[] = [],
) {
  const p = projectChart(v, r, station);
  if (!Number.isFinite(p.x + p.y)) return;
  const c = ui.ctx;
  const war = faction.theirWar || faction.yourWar;
  const danger = war || (faction.hostile ?? hostile(faction));
  const tone = danger ? palette.red : palette.green;
  const status = war ? "AT WAR" : danger ? "Hostile" : "At peace";
  c.save();
  if (danger) {
    // Maximum engagement envelope, irrespective of current line of sight or ammunition.
    const radius = SPACE_DISCOVERY_RADIUS_METERS / v.scale;
    if (radius >= 16) {
      c.strokeStyle = tone;
      c.lineWidth = 1.5;
      c.globalAlpha = 0.6;
      c.setLineDash([6, 5]);
      c.beginPath();
      c.arc(p.x, p.y, radius, 0, Math.PI * 2);
      c.stroke();
    }
  }
  c.restore();
  if (p.x < r.x || p.x > r.x + r.w || p.y < r.y || p.y > r.y + r.h) return;
  // Keep the callout clear of the helm and approach fix even when all three
  // project to one pixel on a regional chart.
  const w = Math.min(182, r.w - 8),
    h = 48;
  const x = clamp(
    p.x + (p.x + w + 24 <= r.x + r.w ? 18 : -w - 18),
    r.x + 4,
    r.x + r.w - w - 4,
  );
  const top = p.y - h - 31,
    bottom = p.y + 31;
  const y =
    [top, bottom].find(
      (y) =>
        y >= r.y + 4 &&
        y + h <= r.y + r.h - 4 &&
        !occupied.some(
          (q) =>
            q.x + 165 > x &&
            q.x - 165 < x + w &&
            q.y + 22 > y &&
            q.y - 22 < y + h,
        ),
    ) ?? (top >= r.y + 4 ? top : bottom);
  const close = occupied.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 30);
  c.save();
  c.strokeStyle = tone;
  c.lineWidth = 1.5;
  c.beginPath();
  c.moveTo(p.x, p.y);
  c.lineTo(clamp(p.x, x + 12, x + w - 12), y < p.y ? y + h : y);
  c.stroke();
  if (!close) {
    c.beginPath();
    c.arc(p.x, p.y, 12, 0, Math.PI * 2);
    c.fillStyle = ink;
    c.fill();
    c.stroke();
    drawHudIcon(ui, { x: p.x - 8, y: p.y - 8, w: 16, h: 16 }, "flag", {
      color: tone,
    });
  }
  c.restore();
  ui.panel({ x, y, w, h });
  drawHudIcon(ui, { x: x + 8, y: y + 5, w: 17, h: 17 }, "flag", {
    color: tone,
  });
  ui.text(
    "Sentinel  ·  " + units(station.distanceM),
    x + 31,
    y + 6,
    14,
    palette.text,
    w - 36,
  );
  ui.text(faction.name + "  ·  " + status, x + 10, y + 26, 13, tone, w - 18);
  return { x, y, w, h };
}

export function createTacticalMap(ui: CanvasUI, actions: GameUIActions) {
  let scope = "",
    survey: Survey | undefined,
    started = 0;
  let view: ChartCamera = { x: 0, y: 0, scale: 4 };
  const area = () => ({
    x: 0,
    y: 54,
    w: ui.width,
    h: Math.max(1, ui.height - 112),
  });
  function close() {
    if (!scope) return;
    scope = "";
    survey?.dispose();
    survey = undefined;
    ui.modal = false;
    ui.keyboard = false;
    ui.invalidate();
  }
  function zoom(ratio: number, x = ui.width / 2, y = ui.height / 2) {
    started = 0;
    view = zoomChart(view, area(), { x, y }, ratio);
    ui.invalidate();
  }
  function togglePilot() {
    close();
    actions.autopilot?.();
  }
  return {
    get open() {
      return !!scope;
    },
    close,
    revision: () =>
      started ? String(Math.floor(performance.now() / 25)) : "map",
    togglePilot,
    show(state: GameUIState) {
      const nav = state.tactical;
      if (!nav || state.x === undefined || state.y === undefined) return;
      scope = nav.scope;
      started = state.reducedMotion ? 0 : performance.now();
      view = { x: state.x, y: state.y, scale: state.reducedMotion ? 4 : 0.12 };
      survey = actions.chart?.(nav.characterId, nav.systemId, () =>
        ui.invalidate(),
      );
      ui.modal = true;
      ui.invalidate();
    },
    scroll(delta: number, x: number, y: number) {
      if (delta) zoom(delta > 0 ? 1.4 : 1 / 1.4, x, y);
    },
    draw(state: GameUIState) {
      const nav = state.tactical;
      if (!scope) return false;
      if (
        !nav ||
        nav.scope !== scope ||
        !state.connected ||
        state.status !== "ready" ||
        state.x === undefined ||
        state.y === undefined
      ) {
        close();
        return false;
      }
      ui.modal = true;
      if (started) {
        const t = clamp((performance.now() - started) / 440, 0, 1);
        view.scale = 0.12 * (4 / 0.12) ** (1 - (1 - t) ** 3);
        if (t >= 1) started = 0;
      }
      const ship = { x: state.x, y: state.y },
        goal = nav.waypoint,
        r = area(),
        w = ui.width,
        h = ui.height,
        c = ui.ctx;
      const cam = { ...view },
        project = (p: Point) => projectChart(cam, r, p);
      const pixel = project(ship);
      survey?.focus(view.x, view.y);
      c.save();
      c.beginPath();
      c.rect(r.x, r.y, r.w, r.h);
      c.clip();
      const step = drawChartGrid(ui, r, cam, survey);
      const circle = (p: Point, radius: number, color: string) => {
        c.beginPath();
        c.arc(p.x, p.y, radius, 0, Math.PI * 2);
        c.strokeStyle = color;
        c.stroke();
      };
      c.lineWidth = 1;
      for (let i = 1; i <= 4; i++)
        circle(pixel, (i * step) / view.scale, "#51bacd42");
      for (const d of state.destinations) {
        const p = project(d);
        if (
          p.x < 0 ||
          p.y < r.y ||
          p.x > w ||
          p.y > h - 58 ||
          !Number.isFinite(p.x + p.y)
        )
          continue;
        circle(p, 6, "#a3c4ea");
        c.fillStyle = "#a3c4ea";
        c.fillRect(p.x - 2, p.y - 2, 4, 4);
        ui.text(d.name, p.x + 12, p.y - 9, 13, palette.text, 145);
      }
      const station = state.factions?.sentinel;
      const faction =
        station &&
        state.factions?.rows.find((row) => row.id === station.factionId);
      if (goal) {
        const p = project(goal);
        c.beginPath();
        c.moveTo(pixel.x, pixel.y);
        c.lineTo(p.x, p.y);
        c.setLineDash([8, 6]);
        c.strokeStyle = amber;
        c.lineWidth = 1.6;
        c.stroke();
        c.setLineDash([]);
      }
      const beacon =
        station && faction
          ? drawStationBeacon(
              ui,
              r,
              cam,
              station,
              faction,
              goal ? [pixel, project(goal)] : [pixel],
            )
          : undefined;
      const marker = station && beacon && project(station);
      if (goal) {
        const p = project(goal);
        circle(p, 12, amber);
        c.save();
        c.translate(p.x, p.y);
        c.rotate(Math.PI / 4);
        c.fillStyle = amber;
        c.fillRect(-5, -5, 10, 10);
        c.restore();
        const near = (q: Point) =>
          Math.abs(p.x - q.x) < 180 && Math.abs(p.y - q.y) < 42;
        const crowded = near(pixel) || (marker && near(marker));
        const lx = crowded
          ? clamp(p.x - 42, 6, w - 135)
          : p.x > w - 165
            ? p.x - 156
            : p.x + 18;
        const above =
          p.y + 65 > r.y + r.h || (beacon && beacon.y > p.y && p.y > r.y + 65);
        const ly = crowded ? p.y + (above ? -62 : 26) : p.y - 18;
        ui.text("WAYPOINT", lx, ly, 13, amber);
        ui.text(
          range(ship, goal) + "   " + bearing(ship, goal),
          lx,
          ly + 19,
          13,
          palette.text,
        );
      }
      c.save();
      c.translate(pixel.x, pixel.y);
      c.rotate((-(state.heading ?? 0) * Math.PI) / 180);
      circle({ x: 0, y: 0 }, 19, sea);
      c.beginPath();
      c.moveTo(0, -14);
      c.lineTo(9, 10);
      c.lineTo(0, 6);
      c.lineTo(-9, 10);
      c.closePath();
      c.fillStyle = sea;
      c.fill();
      c.restore();
      const toRight = (q: Point) =>
        q.x > pixel.x && q.x - pixel.x < 180 && Math.abs(q.y - pixel.y) < 30;
      const left =
        pixel.x > 170 &&
        (pixel.x > w - 170 ||
          (marker && toRight(marker)) ||
          (goal && toRight(project(goal))));
      c.textAlign = left ? "right" : "left";
      ui.text(
        state.shipName,
        pixel.x + (left ? -25 : 25),
        pixel.y - 10,
        15,
        sea,
        142,
      );
      c.restore();
      ui.hits.push({
        id: "chart-plot",
        label: "Tactical map",
        rect: r,
        drag(dx, dy) {
          started = 0;
          view.x -= dx * view.scale;
          view.y += dy * view.scale;
          ui.invalidate();
        },
        context(event) {
          started = 0;
          actions.waypoint?.(chartPoint(cam, r, event));
          ui.invalidate();
        },
      });
      ui.panel({ x: 0, y: 0, w, h: 54 }, true);
      ui.panel({ x: 0, y: h - 58, w, h: 58 }, true);
      const wide = w >= 760;
      ui.text("TACTICAL MAP", 15, 8, 17, sea, Math.min(185, w - 108));
      ui.text(
        !survey?.ready
          ? "Survey pending"
          : view.scale > 100
            ? "Regional survey"
            : "Explored space",
        16,
        30,
        12,
        palette.muted,
        w - 112,
      );
      if (wide)
        ui.text(
          goal ? routeLabel(nav, ship) : "Right-click to set waypoint",
          205,
          17,
          16,
          goal ? amber : palette.muted,
          w - 421,
        );
      const btn = (
        id: string,
        label: string,
        x: number,
        y: number,
        width: number,
        fn: () => void,
        disabled = false,
      ) =>
        ui.button("chart-" + id, label, { x, y, w: width, h: 34 }, fn, {
          disabled,
        });
      btn("exit", "M   Close", w - 102, 10, 92, close);
      if (goal && w >= 466)
        btn("clear", "Clear", w - 190, 10, 80, () => actions.waypoint?.());
      btn("out", "−", 12, h - 46, 36, () => zoom(2));
      btn("in", "+", 52, h - 46, 36, () => zoom(0.5));
      if (w >= 425)
        btn("center", "Ship", 96, h - 46, 68, () => {
          started = 0;
          view = { ...ship, scale: 4 };
          ui.invalidate();
        });
      if (w >= 515)
        btn("fit", "Fit", 170, h - 46, 60, () => {
          started = 0;
          let left = ship.x,
            right = ship.x,
            bottom = ship.y,
            top = ship.y;
          for (const d of [
            ...state.destinations,
            ...(goal ? [goal] : []),
            ...(station && faction ? [station] : []),
          ])
            if (Number.isFinite(d.x + d.y)) {
              left = Math.min(left, d.x);
              right = Math.max(right, d.x);
              top = Math.max(top, d.y);
              bottom = Math.min(bottom, d.y);
            }
          view = {
            x: (left + right) / 2,
            y: (top + bottom) / 2,
            scale: clamp(
              1.18 * Math.max((right - left) / w, (top - bottom) / r.h),
              4,
              4e6,
            ),
          };
          ui.invalidate();
        });
      if (w > 605) {
        const cursor = chartPoint(cam, r, ui.pointerPosition());
        ui.text(
          "Grid " +
            units(step) +
            "    ·    X " +
            units(cursor.x) +
            "    Y " +
            units(cursor.y),
          251,
          h - 49,
          14,
          sea,
          w - 441,
        );
        ui.text(
          "Drag to pan    /    Scroll to zoom    /    Right-click to mark",
          251,
          h - 28,
          13,
          palette.muted,
          w - 441,
        );
      }
      btn(
        "pilot",
        nav.active
          ? "P   Cancel"
          : nav.canPilot
            ? "P   Autopilot"
            : "Helm required",
        w - 166,
        h - 46,
        154,
        togglePilot,
        !goal || !nav.canPilot,
      );
      return true;
    },
  };
}
