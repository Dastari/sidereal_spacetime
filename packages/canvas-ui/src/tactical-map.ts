import { chartWells, orbits, drawOrbits, gridStroke } from "./chart-gravity";
import {
  chartPortraits,
  layoutBodies,
  drawBodies,
  type ChartTarget,
} from "./tactical-map-bodies";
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
export type ChartContact = Point & {
  shipId: string;
  name: string;
  faction: string;
  hostile: boolean;
  atWar: boolean;
  heading: number;
  distant?: boolean;
  hull?: HTMLCanvasElement;
};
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
  scanner?: {
    arcs: (Point & { arcDeg: number; boresightRad: number; rangeM: number })[];
    echoes: (Omit<ChartContact, "name" | "heading" | "shipId"> & {
      contactId: string;
      platform: boolean;
      station: boolean;
      channel: string;
    })[];
    gravity: (Point & { bodyId: string; kind: string })[];
  };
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
export function easeCamera(
  from: ChartCamera,
  to: ChartCamera,
  progress: number,
) {
  const t = 1 - (1 - clamp(progress, 0, 1)) ** 3;
  if (t === 1) return { ...to };
  const scale = from.scale * (to.scale / from.scale) ** t;
  const k =
    to.scale === from.scale
      ? t
      : (scale - from.scale) / (to.scale - from.scale);
  return {
    scale,
    x: from.x + k * (to.x - from.x),
    y: from.y + k * (to.y - from.y),
  };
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
  wells: ReturnType<typeof chartWells> = [],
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
  // Sparse chart paper, fixed to the grid so a pan never shimmers.
  const tile = 310;
  const dx = (((r.w / 2 - v.x / v.scale) % tile) + tile) % tile;
  const dy = (((r.h / 2 + v.y / v.scale) % tile) + tile) % tile;
  for (let i = 1; i <= 23; i++) {
    c.fillStyle = i % 5 ? "#7dabc344" : "#9dd4ff84";
    for (let x = (dx + i * 107.13) % tile; x < r.w; x += tile)
      for (let y = (dy + i * i * 42.73) % tile; y < r.h; y += tile)
        c.fillRect(r.x + Math.round(x), r.y + Math.round(y), 1, 1);
  }
  const tl = chartPoint(v, r, r);
  for (const horizontal of [false, true]) {
    const start = (horizontal ? -tl.y : tl.x) / step;
    const span = horizontal ? r.h : r.w;
    for (let i = 0; i <= Math.ceil(((span * v.scale) / step) * 4); i++) {
      const k = Math.ceil(start * 4) + i;
      const p = Math.round(((k / 4 - start) * step) / v.scale);
      gridStroke(
        c,
        r,
        horizontal,
        p,
        wells,
        k === 0 ? "#265472" : k % 4 === 0 ? "#1c415d" : "#0d2338",
      );
      if (
        k % 4 === 0 &&
        p > (horizontal ? 100 : 210) &&
        p < span - 120 &&
        v.scale <= 100
      )
        ui.text(
          units((((horizontal ? -1 : 1) * k) / 4) * step),
          r.x + (horizontal ? 8 : p + 6),
          r.y + (horizontal ? p + 4 : 7),
          11,
          "#587289",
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
  hull?: HTMLCanvasElement,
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
  if (!close && hull) {
    c.drawImage(hull, p.x - 15, p.y - 15, 30, 30);
    c.beginPath();
    c.arc(p.x, p.y, 18, 0, Math.PI * 2);
    c.stroke();
  } else if (!close) {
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
  c.save();
  c.shadowColor = ink;
  c.shadowBlur = 4;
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
  c.restore();
  return { x, y, w, h };
}

export function createTacticalMap(ui: CanvasUI, actions: GameUIActions) {
  let scope = "",
    survey: Survey | undefined,
    started = 0;
  let view: ChartCamera = { x: 0, y: 0, scale: 4 };
  let reduced = false;
  let transition:
    | { at: number; from: ChartCamera; to: ChartCamera; duration: number }
    | undefined;
  function animate(to: ChartCamera, duration = 180) {
    started = 0;
    if (reduced) {
      view = to;
      transition = undefined;
    } else
      transition = { at: performance.now(), from: { ...view }, to, duration };
    ui.invalidate();
  }
  const area = () => ({
    x: 0,
    y: 0,
    w: ui.width,
    h: ui.height,
  });
  const portrait = chartPortraits(ui);
  let menu: { anchor: Point; point: Point; id?: string } | undefined;
  function dismiss() {
    if (!menu) return;
    menu = undefined;
    ui.releaseActionMenu();
  }
  function close() {
    dismiss();
    if (!scope) return;
    scope = "";
    survey?.dispose();
    survey = undefined;
    ui.modal = false;
    ui.keyboard = false;
    ui.invalidate();
  }
  function zoom(ratio: number, x = ui.width / 2, y = ui.height / 2) {
    const target = (transition?.to.scale ?? view.scale) * ratio;
    animate(zoomChart(view, area(), { x, y }, target / view.scale));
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
      started || transition
        ? String(performance.now())
        : actions.chartContacts
          ? "scan" + Math.floor(performance.now() / 100)
          : "map",
    togglePilot,
    show(state: GameUIState) {
      const nav = state.tactical;
      if (!nav || state.x === undefined || state.y === undefined) return;
      scope = nav.scope;
      reduced = state.reducedMotion;
      transition = undefined;
      started = state.reducedMotion ? 0 : performance.now();
      view = { x: state.x, y: state.y, scale: state.reducedMotion ? 4 : 0.12 };
      survey = actions.chart?.(nav.characterId, nav.systemId, () =>
        ui.invalidate(),
      );
      ui.modal = true;
      ui.invalidate();
    },
    scroll(delta: number, x: number, y: number) {
      if (delta && Number.isFinite(delta))
        zoom(1.4 ** clamp(delta / 100, -2, 2), x, y);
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
      if (transition) {
        const t = (performance.now() - transition.at) / transition.duration;
        view = easeCamera(transition.from, transition.to, t);
        if (t >= 1) transition = undefined;
      }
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
      const scanner = survey?.scanner;
      const gravity = new Set(scanner?.gravity.map((body) => body.bodyId));
      const destinations = [...state.destinations];
      for (const body of scanner?.gravity ?? []) {
        if (!destinations.some((d) => d.id === body.bodyId))
          destinations.push({
            ...body,
            id: body.bodyId,
            name: body.kind === "star" ? "Stellar signal" : "Gravity well",
          });
      }
      const wells = chartWells(destinations, project, r, cam.scale);
      const step = drawChartGrid(ui, r, cam, survey, wells);
      const paths = orbits(destinations, project, r, cam.scale);
      drawOrbits(c, paths, wells);
      const circle = (p: Point, radius: number, color: string) => {
        c.beginPath();
        c.arc(p.x, p.y, radius, 0, Math.PI * 2);
        c.strokeStyle = color;
        c.stroke();
      };
      c.lineWidth = 1;
      if (!paths.length)
        for (let i = 1; i <= 4; i++)
          circle(pixel, (i * step) / view.scale, "#51bacd42");
      const heading = ((state.heading ?? 0) * Math.PI) / 180;
      const visual = SPACE_DISCOVERY_RADIUS_METERS / view.scale;
      c.save();
      let reach = 0;
      for (const a of scanner?.arcs ?? []) {
        reach = Math.max(reach, a.rangeM);
        const center = project({
          x: ship.x + Math.cos(heading) * a.x - Math.sin(heading) * a.y,
          y: ship.y + Math.sin(heading) * a.x + Math.cos(heading) * a.y,
        });
        const angle = -Math.PI / 2 - heading - a.boresightRad,
          half = (a.arcDeg * Math.PI) / 360;
        if (a.rangeM / view.scale < 6) continue;
        c.beginPath();
        if (a.arcDeg < 360) c.moveTo(center.x, center.y);
        c.arc(
          center.x,
          center.y,
          a.rangeM / view.scale,
          angle - half,
          angle + half,
        );
        c.closePath();
        c.fillStyle = "#39ebcb13";
        c.fill();
        c.strokeStyle = "#53e9cfaa";
        c.stroke();
      }
      if (visual > 6) {
        c.setLineDash([4, 5]);
        circle(pixel, visual, "#a7dbffac");
        if (visual > 65 && pixel.y - visual > 72)
          ui.text(
            "Visual · " + units(SPACE_DISCOVERY_RADIUS_METERS),
            pixel.x - 42,
            pixel.y - visual - 19,
            12,
            "#a7dbff",
          );
      }
      c.restore();
      const marks = layoutBodies(destinations, project, w, h);
      for (const mark of marks) {
        if (gravity.has(mark.id))
          circle(mark.pixel, mark.radius + 4, "#53e9cfba");
      }
      // Separate the helm glyph from a planet directly below it, keeping
      // navigation, bearing and the line endpoint at the real world position.
      const docked = marks.some(
        (m) =>
          Math.hypot(m.pixel.x - pixel.x, m.pixel.y - pixel.y) < m.radius + 25,
      );
      const helm = docked
        ? {
            x: pixel.x + (pixel.x < w - 195 ? 44 : -44),
            y: pixel.y + (pixel.y < h - 100 ? 49 : -49),
          }
        : pixel;
      const station = state.factions?.sentinel;
      const faction =
        station &&
        state.factions?.rows.find((row) => row.id === station.factionId);
      const targets: ChartTarget[] = marks.map((m) => ({
        ...m,
        id: "body:" + m.id,
      }));
      if (station && faction)
        targets.push({
          id: "station",
          name: "Sentinel",
          point: station,
          pixel: project(station),
          radius: 19,
        });
      targets.push({
        id: "ship",
        name: state.shipName,
        point: ship,
        pixel: helm,
        radius: 23,
      });
      if (goal)
        targets.push({
          id: "goal",
          name: "Waypoint",
          point: goal,
          pixel: project(goal),
          radius: 14,
        });
      const contacts = new Map<string, ChartContact>();
      const labels = new Map<string, Rect>();
      // Resolve crowded markers in screen space. Navigation always uses
      // the actual contact position, even for a ship tied to a leader.
      const scanned = [...(actions.chartContacts?.() ?? [])];
      for (const echo of scanner?.echoes ?? []) {
        if (echo.platform && station) continue;
        scanned.push({
          ...echo,
          shipId: "echo:" + echo.contactId,
          distant: true,
          heading: 0,
          name:
            (echo.station ? "Station · " : "") +
            echo.channel +
            " · ~" +
            units(
              Math.round(Math.hypot(ship.x - echo.x, ship.y - echo.y) / 100) *
                100,
            ),
        });
      }
      for (const contact of scanned.sort(
        (a, b) =>
          Number(b.hostile) - Number(a.hostile) ||
          a.shipId.localeCompare(b.shipId),
      )) {
        const id = "contact:" + contact.shipId;
        const pos = project(contact);
        if (
          pos.x < 0 ||
          pos.x > w ||
          pos.y < 0 ||
          pos.y > h ||
          contacts.has(id)
        )
          continue;
        let icon = pos;
        const crowded = (q: Point) =>
          targets.some(
            (t) => Math.hypot(t.pixel.x - q.x, t.pixel.y - q.y) < t.radius + 18,
          );
        if (crowded(pos)) {
          const angle = Math.atan2(pos.y - helm.y, pos.x - helm.x);
          for (let i = 0; i < 24; i++) {
            const a = angle + ((i % 8) * Math.PI) / 4,
              d = 44 + Math.floor(i / 8) * 36;
            const q = {
              x: pos.x + Math.cos(a) * d,
              y: pos.y + Math.sin(a) * d,
            };
            if (
              q.x > 16 &&
              q.x < w - 16 &&
              q.y > 16 &&
              q.y < h - 16 &&
              !crowded(q)
            ) {
              icon = q;
              break;
            }
          }
        }
        contacts.set(id, contact);
        targets.push({
          id,
          name: contact.name,
          point: contact,
          pixel: icon,
          radius: 14,
        });
      }
      drawBodies(
        ui,
        marks,
        portrait,
        targets.slice(marks.length).map((m) => m.pixel),
      );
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
              goal ? [pixel, helm, project(goal)] : [pixel, helm],
              actions.chartHull?.("sentinel"),
            )
          : undefined;
      const marker = station && beacon && project(station);
      const describe = (q: ChartContact) =>
        q.faction +
        "  ·  " +
        (q.atWar ? "AT WAR" : q.hostile ? "Hostile" : "Neutral");
      const tone = (q: ChartContact) =>
        q.hostile || q.atWar ? "#ff8287" : "#abd5ed";
      const occupied: Rect[] = beacon ? [beacon] : [];
      for (const target of targets) {
        const q = contacts.get(target.id);
        if (!q) continue;
        const at = target.pixel,
          real = project(q);
        c.save();
        c.strokeStyle = tone(q);
        if (Math.hypot(real.x - at.x, real.y - at.y) > 1) {
          c.beginPath();
          c.moveTo(real.x, real.y);
          c.lineTo(at.x, at.y);
          c.stroke();
        }
        c.translate(at.x, at.y);
        if (q.distant) {
          c.rotate(Math.PI / 4);
          c.fillStyle = ink;
          c.fillRect(-8, -8, 16, 16);
          c.strokeRect(-8, -8, 16, 16);
          c.fillStyle = tone(q);
          c.fillRect(-3, -3, 6, 6);
        } else {
          c.rotate(-q.heading);
          c.fillStyle = ink;
          circle({ x: 0, y: 0 }, 14, tone(q));
          c.fill();
          if (q.hull) c.drawImage(q.hull, -12, -12, 24, 24);
          c.beginPath();
          c.moveTo(0, -19);
          c.lineTo(4, q.hull ? -14 : 6);
          c.lineTo(-4, q.hull ? -14 : 6);
          c.fillStyle = tone(q);
          c.fill();
        }
        c.restore();
        const width = 164;
        const label = [at.x + 21, at.x - 21 - width]
          .map((x) => ({ x, y: at.y - 18, w: width, h: 36 }))
          .find(
            (b) =>
              b.x >= 5 &&
              b.x + b.w < w - 5 &&
              b.y > 49 &&
              b.y + b.h < h - 48 &&
              !occupied.some(
                (o) =>
                  o.x < b.x + b.w &&
                  o.x + o.w > b.x &&
                  o.y < b.y + b.h &&
                  o.y + o.h > b.y,
              ) &&
              !targets.some(
                (t) =>
                  t.pixel.x > b.x - t.radius &&
                  t.pixel.x < b.x + b.w + t.radius &&
                  Math.abs(t.pixel.y - at.y) < 20 + t.radius,
              ),
          );
        if (label) {
          occupied.push(label);
          labels.set(target.id, label);
          ui.text(q.name, label.x, label.y, 14, palette.text, width);
          ui.text(describe(q), label.x, label.y + 18, 12, tone(q), width);
        }
      }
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
          Math.abs(p.x - q.x) < 180 && Math.abs(p.y - q.y) < 80;
        const crowded = near(pixel) || (marker && near(marker));
        const lx = crowded
          ? clamp(p.x - 42, 6, w - 135)
          : p.x > w - 165
            ? p.x - 156
            : p.x + 18;
        const above =
          p.y + 65 > r.y + r.h ||
          (p.y > r.y + 65 &&
            ((crowded && pixel.y > p.y) || (beacon && beacon.y > p.y)));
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
      if (docked) {
        c.beginPath();
        c.moveTo(pixel.x, pixel.y);
        c.lineTo(helm.x, helm.y);
        c.strokeStyle = sea;
        c.lineWidth = 1;
        c.stroke();
        c.fillStyle = sea;
        c.fillRect(pixel.x - 2, pixel.y - 2, 4, 4);
      }
      c.save();
      c.translate(helm.x, helm.y);
      c.fillStyle = ink;
      c.beginPath();
      c.arc(0, 0, 19, 0, 2 * Math.PI);
      c.fill();
      c.rotate((-(state.heading ?? 0) * Math.PI) / 180);
      circle({ x: 0, y: 0 }, 19, sea);
      const hull = actions.chartHull?.("ship");
      if (hull) c.drawImage(hull, -15, -15, 30, 30);
      c.beginPath();
      if (hull) {
        c.moveTo(0, -26);
        c.lineTo(5, -20);
        c.lineTo(-5, -20);
      } else {
        c.moveTo(0, -14);
        c.lineTo(9, 10);
        c.lineTo(0, 6);
        c.lineTo(-9, 10);
      }
      c.closePath();
      c.fillStyle = sea;
      c.fill();
      c.restore();
      const toRight = (q: Point) =>
        q.x > helm.x && q.x - helm.x < 180 && Math.abs(q.y - helm.y) < 30;
      const left =
        helm.x > 170 &&
        (helm.x > w - 170 ||
          [...contacts.values()].some((q) => toRight(project(q))) ||
          (!docked && marker && toRight(marker)) ||
          (goal && toRight(project(goal))));
      c.textAlign = left ? "right" : "left";
      ui.text(
        state.shipName,
        helm.x + (left ? -25 : 25),
        helm.y - 10,
        15,
        sea,
        142,
      );
      c.restore();
      const select = (anchor: Point, anywhere: boolean) => {
        const onBeacon =
          beacon &&
          anchor.x >= beacon.x &&
          anchor.y >= beacon.y &&
          anchor.x <= beacon.x + beacon.w &&
          anchor.y <= beacon.y + beacon.h;
        const labelHit = targets.find((t) => {
          const b = labels.get(t.id);
          return (
            b &&
            anchor.x >= b.x &&
            anchor.x <= b.x + b.w &&
            anchor.y >= b.y &&
            anchor.y <= b.y + b.h
          );
        });
        const hit =
          labelHit ??
          (onBeacon
            ? targets.find((t) => t.id === "station")
            : targets
                .filter(
                  (t) =>
                    Math.hypot(t.pixel.x - anchor.x, t.pixel.y - anchor.y) <=
                    t.radius + 5,
                )
                .sort(
                  (a, b) =>
                    Math.hypot(a.pixel.x - anchor.x, a.pixel.y - anchor.y) -
                    Math.hypot(b.pixel.x - anchor.x, b.pixel.y - anchor.y),
                )[0]);
        if (!hit && !anywhere) return;
        started = 0;
        transition = undefined;
        menu = { anchor, point: chartPoint(cam, r, anchor), id: hit?.id };
        ui.invalidate();
      };
      ui.hits.push({
        id: "chart-plot",
        label: "Tactical map",
        rect: r,
        drag(dx, dy) {
          started = 0;
          transition = undefined;
          view.x -= dx * view.scale;
          view.y += dy * view.scale;
          ui.invalidate();
        },
        drop() {
          /* A pan must never also activate the marker under the pointer. */
        },
        action(event) {
          if (event) select(event, false);
        },
        context(event) {
          select(event, true);
        },
      });
      const focus = (point: Point, scale = 4) => {
        animate(
          { x: point.x, y: point.y, scale: clamp(scale, 0.08, 4e6) },
          340,
        );
      };
      const fit = () => {
        let left = ship.x,
          right = ship.x,
          bottom = ship.y,
          top = ship.y;
        for (const { x, y } of [
          ...destinations,
          ...targets.slice(marks.length).map((t) => t.point),
        ]) {
          if (!Number.isFinite(x + y)) continue;
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.max(top, y);
          bottom = Math.min(bottom, y);
        }
        focus(
          { x: (left + right) / 2, y: (top + bottom) / 2 },
          Math.max(
            4,
            (right - left) / Math.max(1, w - 132),
            (top - bottom) / Math.max(1, h - 160),
          ),
        );
      };
      const button = (
        id: string,
        label: string,
        x: number,
        y: number,
        width: number,
        run: () => void,
        description: string = label,
      ) =>
        ui.button("chart-" + id, label, { x, y, w: width, h: 36 }, run, {
          variant: "ghost",
          description,
        });
      button("exit", "×", w - 52, 14, 38, close, "Close map (M)");
      button("center", "My ship", 14, 14, 84, () => focus(ship));
      button("fit", "System", 104, 14, 82, fit, "Fit known system");
      if (reach > 0)
        button(
          "scan",
          "Scan · " + units(reach),
          w >= 370 ? 192 : 14,
          w >= 370 ? 14 : 56,
          118,
          () =>
            focus(
              ship,
              (2 * (reach + 32)) / Math.max(1, Math.min(w - 100, h - 132)),
            ),
          "Fit maximum scanner range. Dashed ring shows visual range.",
        );
      button("in", "+", w - 52, h - 92, 38, () => zoom(0.5), "Zoom in");
      button("out", "−", w - 52, h - 50, 38, () => zoom(2), "Zoom out");
      const bar = step / view.scale;
      c.fillStyle = palette.muted;
      c.fillRect(17, h - 19, bar, 1);
      c.fillRect(17, h - 24, 1, 6);
      c.fillRect(17 + bar, h - 24, 1, 6);
      ui.text(units(step), 17, h - 41, 13, palette.text);
      if (!survey?.ready && w > 510)
        ui.text("Survey pending", bar + 32, h - 36, 12, palette.muted);
      if (goal) {
        const x = w / 2 - 91,
          y = w < 660 ? 60 : h - 55;
        if (nav.canPilot)
          button(
            "pilot",
            nav.active ? "P  Cancel pilot" : "P  Autopilot",
            x,
            y,
            132,
            togglePilot,
          );
        button(
          "clear",
          "×",
          nav.canPilot ? x + 138 : w / 2 - 20,
          y,
          38,
          () => actions.waypoint?.(),
          "Clear waypoint",
        );
      }
      if (menu) {
        const { anchor, id } = menu;
        const target = targets.find((t) => t.id === id);
        if (id && !target) {
          dismiss();
          return true;
        }
        const point = target?.point ?? menu.point;
        const entries: { label: string; run: () => void }[] = [];
        if (id === "station" && actions.sentinelWaypoint)
          entries.push({
            label: "Set approach waypoint",
            run: actions.sentinelWaypoint,
          });
        else if (id === "goal") {
          if (nav.canPilot)
            entries.push({
              label: nav.active ? "Cancel autopilot" : "Autopilot",
              run: togglePilot,
            });
          entries.push({
            label: "Clear waypoint",
            run: () => actions.waypoint?.(),
          });
        } else if (id !== "ship")
          entries.push({
            label: "Set waypoint",
            run: () => actions.waypoint?.({ x: point.x, y: point.y }),
          });
        entries.push({
          label: target?.nearby ? "Show nearby bodies" : "Zoom here",
          run: () => focus(point, view.scale / 5),
        });
        entries.push({
          label: "Center here",
          run: () => focus(point, view.scale),
        });
        const scan = id && contacts.get(id);
        const extra = scan ? 19 : 0;
        const width = Math.min(222, w - 12),
          height = 62 + extra + entries.length * 38;
        const x = clamp(anchor.x + 8, 6, w - width - 6),
          y = clamp(anchor.y + 8, 6, h - height - 6);
        const rect = { x, y, w: width, h: height };
        ui.panel(rect, true);
        const title =
          (target?.name ?? units(point.x) + "  /  " + units(point.y)) +
          (id?.startsWith("body:") && gravity.has(id.slice(5))
            ? " · Gravity"
            : "");
        ui.text(title, x + 12, y + 9, 16, palette.text, width - 24);
        ui.text(
          range(ship, point) + "   ·   " + bearing(ship, point),
          x + 12,
          y + 30,
          13,
          palette.muted,
          width - 24,
        );
        if (scan)
          ui.text(describe(scan), x + 12, y + 48, 13, tone(scan), width - 24);
        const start = ui.hits.length;
        entries.forEach(({ label, run }, i) =>
          button(
            "action-" + i,
            label,
            x + 8,
            y + 52 + extra + i * 38,
            width - 16,
            () => {
              dismiss();
              run();
            },
          ),
        );
        ui.captureActionMenu(rect, start, dismiss);
      }
      return true;
    },
  };
}
