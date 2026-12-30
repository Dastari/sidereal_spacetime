import { routeDanger } from "@sidereal/sim/route-danger";
import { ROUTE_SAFETY } from "@sidereal/content/shop-economy";
import { fixedPicture } from "./ink";
import { GUN_PLATFORM_NAME } from "@sidereal/content/display-names";
import { chartWells, orbits, drawOrbits, gridStroke } from "./chart-gravity";
import {
  chartPortraits,
  layoutBodies,
  drawBodies,
  type ChartTarget,
} from "./tactical-map-bodies";
import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
import { hostile, type FactionRow } from "./factions";
import { palette, visualStateEqual, type CanvasUI } from "./toolkit";
import { flightHudPixels } from "./flight-diagnostics-hud";
import { exitBar, markerColors, objectiveStar } from "./edge-markers";
import {
  contactColor,
  contactLook,
  contactShare,
  drawContactMark,
  drawRoughPlace,
  SENSOR_COLOR,
} from "./contact-marks";
import {
  createMapView,
  MAP_PAPER,
  mapPixel,
  mapPlace,
  type MapCamera,
  type MapFrame,
} from "./kit/data/map-view";
import { SELECTED_COLOR } from "./edge-markers";
import { clamp, keyboardOnly, pushControl } from "./kit/data/interaction";
import { drawButton, drawIconButton } from "./kit/display/button";
import { drawGlassFocusRing } from "./glass-focus";
import { drawPlate } from "./kit/display/hud";
import { drawIcon, iconPainter } from "./kit/display/icon";
import { alpha, drawText, textWidth, nameText } from "./kit/display/text";
import {
  closeMenu,
  drawMenu,
  menuIsOpen,
  openMenu,
  type MenuEntry,
} from "./kit/overlays/menu";
import { compassDegrees, type Rect } from "./layout";
import {
  NAME_RANK,
  writeNames,
  type ChartName,
  type HeldSides,
} from "./tactical-map-names";
import { ago, memoryLook, type Remembered } from "./chart-memory";
import { LEAD_COLOR } from "./talk/knowledge";
import {
  drawStarChart,
  drawStarLegend,
  drawStarPanel,
  STAR_PANEL_W,
  starFacts,
  starShare,
  type PlacedStars,
  type StarChart,
  type StarLook,
} from "./star-chart";
import type { GameUIState, GameUIActions } from "./index";
import type { ChartedField } from "@sidereal/sim/asteroid-fields";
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
  /** What the scanner heard it by. */
  channel?: string;
  station?: boolean;
  /** A ping still holds it in its light for so long (s). */
  pingS?: number;
  /** So many rocks are in the same spot of the chart. */
  rocks?: number;
};

export type ChartPing = Point & {
  readonly front: number;
  readonly light: number;
};
export type ChartStation = {
  routes?: readonly { route: string; lastRaid: bigint; previousRaid: bigint }[];
  id: string;
  name: string;
  /** station: a ship can dock there. owned: the small station of a player. */
  kind: "station" | "gate" | "owned";
  /** It is the player's own. */
  mine?: boolean;
  x: number;
  y: number;
};
export type ChartFind = Point & {
  asteroid?: boolean;
  id: string;
  name: string;
  note: string;
  /** The way a trail points; none for a tank. */
  heading?: number;
};
/** An area to look at (#1783). What is there is somewhere inside, never named by the middle. */
export type ChartLead = Point &
  Remembered & {
    id: string;
    name: string;
    radiusM: number;
    /** What was learned: "3 facts · Likely". */
    note: string;
  };
export type Navigation = {
  scope: string;
  characterId: string;
  systemId: string;
  waypoint?: Point;
  /** Intermediate points before `waypoint` when the route flies in several legs. */
  legs?: readonly Point[];
  /** Time left or helm travel stage for the waypoint (shared with the helm). */
  eta?: string;
  /** Optional time left for each individual leg when `legs` is present. */
  legEtas?: readonly (string | undefined)[];
  canPilot: boolean;
  active: boolean;
  stage?: string;
  /** Public stations and jump gates in this system; always visible without scanning. */
  stations?: readonly ChartStation[];
  /** The asteroid fields of this system: everybody has them on the chart. */
  fields?: readonly ChartedField[];
  /** The star systems and jump lanes that this character knows. */
  stars?: StarChart;
  starLook?: StarLook;
  /** Areas that harm ships: everybody has them on the chart too. */
  harms?: readonly ChartedHarm[];
  /** What skills show there: tanks of air, and trails with the way a ship went. */
  finds?: readonly ChartFind[];
  /** Where something may be, from what this character has learned. */
  leads?: readonly ChartLead[];
  /** Set while on foot inside a station so the chart marks you and your docked ship. */
  onStation?: {
    stationId: string;
    stationName: string;
    playerName: string;
    dockedShip?: {
      id: string;
      name: string;
      x: number;
      y: number;
      heading: number;
    };
  };
};
export type Survey = {
  giants?: readonly (Point & { id: string; seenMicros: bigint })[];
  scanner?: {
    arcs: (Point & { arcDeg: number; boresightRad: number; rangeM: number })[];
    echoes: (Omit<ChartContact, "name" | "heading" | "shipId"> & {
      contactId: string;
      platform: boolean;
      station: boolean;
      channel: string;
      pingS?: number;
    })[];
    gravity: (Point & { bodyId: string; kind: string })[];
  };
  detail: Map<string, Uint8Array>;
  overview: Map<string, Uint8Array>;
  ready: boolean;
  focus(x: number, y: number): void;
  dispose(): void;
};
/** How the chart was left, so that it opens there again. */
export type ChartView = MapCamera & {
  characterId: string;
  systemId: string;
  /** ship: it stays with the own ship. all: everything known. place: moved by hand. */
  on: "ship" | "all" | "place";
};
/** Metres per pixel at the closest and the furthest view of a system. */
export const CHART_LIMITS = [0.08, 8e6] as const;
/** The first view: the ship and what is about two kilometres round it. */
const CLOSE = 4;
const write = (
  ui: CanvasUI,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string = palette.text,
  width?: number,
) => drawText(ui, text, x, y, { size, color, width });
function units(v: number) {
  const a = Math.abs(v);
  return a >= 1e6
    ? Math.round(v / 1000).toLocaleString("en") + " km"
    : a >= 1000
      ? +(v / 1000).toFixed(2) + " km"
      : Math.round(v) + " m";
}
function range(a: Point, b: Point) {
  return units(Math.hypot(a.x - b.x, a.y - b.y));
}
function routeDistance(ship: Point, goal: Point, legs?: readonly Point[]) {
  if (!legs?.length) return Math.hypot(ship.x - goal.x, ship.y - goal.y);
  let sum = 0,
    prev = ship;
  for (const pt of legs) {
    sum += Math.hypot(pt.x - prev.x, pt.y - prev.y);
    prev = pt;
  }
  return sum + Math.hypot(goal.x - prev.x, goal.y - prev.y);
}
/** Liang-Barsky clip of segment `[a, b]` to `box`. Returns the visible portion and parametric `[t0, t1]`. */
function clipSegment(a: Point, b: Point, box: Rect) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  let t0 = 0,
    t1 = 1;
  const clip = (p: number, q: number) => {
    if (Math.abs(p) < 1e-9) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (
    !clip(-dx, a.x - box.x) ||
    !clip(dx, box.x + box.w - a.x) ||
    !clip(-dy, a.y - box.y) ||
    !clip(dy, box.y + box.h - a.y)
  )
    return undefined;
  return {
    a: { x: a.x + dx * t0, y: a.y + dy * t0 },
    b: { x: a.x + dx * t1, y: a.y + dy * t1 },
    t0,
    t1,
  };
}
function bearing(a: Point, b: Point) {
  const simDeg = (Math.atan2(a.x - b.x, b.y - a.y) * 180) / Math.PI;
  return (
    (Math.round(compassDegrees(simDeg)) % 360).toString().padStart(3, "0") + "°"
  );
}
export function routeLabel(nav: Navigation, ship: Point) {
  if (!nav.waypoint) return "";
  const label = nav.stage ?? "Waypoint",
    eta = nav.eta && nav.eta !== label ? nav.eta : undefined;
  return [
    label,
    bearing(ship, nav.waypoint),
    units(routeDistance(ship, nav.waypoint, nav.legs)),
    ...(eta ? [eta] : []),
    ...(nav.canPilot ? [nav.active ? "P cancel" : "P pilot"] : []),
  ].join("   ·   ");
}
function spacing(target: number) {
  const base = 10 ** Math.floor(Math.log10(target));
  return ([1, 2, 5, 10].find((n) => n * base >= target) ?? 10) * base;
}
// Shared plot surface for the gallery and the helm. No live contacts are inferred from coverage.
export function drawChartGrid(
  ui: CanvasUI,
  r: Rect,
  v: MapCamera,
  survey?: Survey,
  wells: ReturnType<typeof chartWells> = [],
  topLabels: { left: number; right: number; stars?: boolean } = {
    left: 210,
    right: 120,
  },
) {
  const c = ui.ctx,
    step = spacing(v.scale * 105);
  c.fillStyle = MAP_PAPER;
  c.fillRect(r.x, r.y, r.w, r.h);
  const coarse = v.scale > 100;
  const cell = coarse ? EXPLORATION_OVERVIEW_CELL_M : EXPLORATION_CELL_M;
  const size = cell / v.scale;
  c.fillStyle = coarse ? alpha(palette.blue, 0.1) : alpha(palette.blue, 0.16);
  const chunks = coarse ? survey?.overview : survey?.detail;
  if (chunks)
    for (const [key, bits] of chunks) {
      const [cx, cy] = key.split(",").map(Number);
      const o = mapPixel(v, r, { x: cx * N * cell, y: cy * N * cell });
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
  // Sparse chart paper, fixed to the grid so a pan never shimmers. Not where stars stand: a speck would
  // look like one that nobody has told about.
  const tile = 310;
  const dx = (((r.w / 2 - v.x / v.scale) % tile) + tile) % tile;
  const dy = (((r.h / 2 + v.y / v.scale) % tile) + tile) % tile;
  for (let i = topLabels.stars ? 24 : 1; i <= 23; i++) {
    c.fillStyle =
      i % 5 ? alpha(palette.muted, 0.27) : alpha(palette.muted, 0.52);
    for (let x = (dx + i * 107.13) % tile; x < r.w; x += tile)
      for (let y = (dy + i * i * 42.73) % tile; y < r.h; y += tile)
        c.fillRect(r.x + Math.round(x), r.y + Math.round(y), 1, 1);
  }
  const tl = mapPlace(v, r, r);
  for (const horizontal of [false, true]) {
    const start = (horizontal ? -tl.y : tl.x) / step;
    const span = horizontal ? r.h : r.w;
    for (let i = 0; i <= Math.ceil(((span * v.scale) / step) * 4); i++) {
      const k = Math.ceil(start * 4) + i;
      if (topLabels.stars && k % 4) continue;
      const p = Math.round(((k / 4 - start) * step) / v.scale);
      gridStroke(
        c,
        r,
        horizontal,
        p,
        wells,
        k === 0
          ? alpha(palette.blue, 0.36)
          : k % 4 === 0
            ? alpha(palette.blue, 0.24)
            : alpha(palette.blue, 0.1),
      );
      if (
        k % 4 === 0 &&
        p > (horizontal ? 100 : topLabels.left) &&
        p < span - (horizontal ? 120 : topLabels.right) &&
        v.scale <= 100
      )
        write(
          ui,
          units((((horizontal ? -1 : 1) * k) / 4) * step),
          r.x + (horizontal ? 8 : p + 6),
          r.y + (horizontal ? p + 4 : 7),
          11,
          alpha(palette.muted, 0.75),
          78,
        );
    }
  }
  return step;
}
/** The same thing in the world: what is selected there is selected here. An echo has no place
 * of its own yet, and the gun platform of a faction keeps its menu. */
export function spaceTargetId(
  id: string,
  nav: Pick<Navigation, "stations">,
): string | undefined {
  const at = id.indexOf(":"),
    kind = id.slice(0, at),
    own = id.slice(at + 1);
  if (kind === "body" || kind === "field") return `space:${kind}:${own}`;
  if (kind === "contact" && !own.startsWith("echo:"))
    return `space:ship:${own}`;
  if (kind === "pubstation") {
    const place = nav.stations?.find((s) => s.id === own)?.kind ?? "station";
    return `space:${place === "owned" ? "ship" : place}:${own}`;
  }
}
// The public range beacon is independent of survey coverage and scanner contacts.
export function drawStationBeacon(
  ui: CanvasUI,
  r: Rect,
  v: MapCamera,
  station: Point & { distanceM: number },
  faction: FactionRow,
  occupied: Point[] = [],
  hull?: HTMLCanvasElement,
) {
  const p = mapPixel(v, r, station);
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
  const w = Math.min(212, r.w - 8),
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
    c.drawImage(fixedPicture(hull), p.x - 15, p.y - 15, 30, 30);
    c.beginPath();
    c.arc(p.x, p.y, 18, 0, Math.PI * 2);
    c.stroke();
  } else if (!close) {
    c.beginPath();
    c.arc(p.x, p.y, 12, 0, Math.PI * 2);
    c.fillStyle = MAP_PAPER;
    c.fill();
    c.stroke();
    drawIcon(ui, { x: p.x - 8, y: p.y - 8, w: 16, h: 16 }, "flag", {
      color: tone,
    });
  }
  c.restore();
  c.save();
  c.shadowColor = MAP_PAPER;
  c.shadowBlur = 4;
  drawIcon(ui, { x: x + 8, y: y + 5, w: 17, h: 17 }, "flag", {
    color: tone,
  });
  write(
    ui,
    nameText(GUN_PLATFORM_NAME) + "  ·  " + units(station.distanceM),
    x + 31,
    y + 6,
    14,
    palette.text,
    w - 36,
  );
  write(
    ui,
    nameText(faction.name) + "  ·  " + status,
    x + 10,
    y + 26,
    13,
    tone,
    w - 18,
  );
  c.restore();
  return { x, y, w, h };
}

/** The screen box of a field, or nothing when it is out of sight or a mere dot beside its station. */
export function fieldOnScreen(
  field: ChartedField,
  project: (p: Point) => Point,
  r: Rect,
) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const loop of field.loops)
    for (const [x, y] of loop) {
      const p = project({ x, y });
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
  return x1 - x0 + (y1 - y0) > 60 &&
    x1 > r.x &&
    y1 > r.y &&
    x0 < r.x + r.w &&
    y0 < r.y + r.h
    ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
    : undefined;
}
/** An area that wears ships down, or where lightning strikes them. */
export interface ChartedHarm {
  id: string;
  /** "Plasma storm · plasma damage". */
  text: string;
  /** It harms all the time, not only now and then. */
  always: boolean;
  loop: readonly (readonly [number, number])[];
}
/** Its outline, and what it does under it. Gives where the words stand. */
function drawHarms(
  ui: CanvasUI,
  harms: readonly ChartedHarm[],
  project: (p: Point) => Point,
) {
  const c = ui.ctx,
    words: Rect[] = [];
  for (const { loop, text, always } of harms) {
    const at = loop.map(([x, y]) => project({ x, y })),
      xs = at.map((p) => p.x),
      ys = at.map((p) => p.y),
      left = Math.min(...xs),
      right = Math.max(...xs),
      low = Math.max(...ys),
      tone = always ? palette.red : palette.gold;
    if (right - left < 12 || right < 0 || left > ui.width) continue;
    c.save();
    c.beginPath();
    at.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
    c.closePath();
    c.fillStyle = alpha(tone, 0.07);
    c.fill();
    c.strokeStyle = alpha(tone, 0.85);
    c.lineWidth = 1;
    c.stroke();
    if (right - left > 90) {
      const y = low + 26 < ui.height ? low + 6 : Math.min(...ys) - 20,
        w = drawText(ui, text, (left + right) / 2, y, {
          ...{ size: 13, align: "center", color: tone },
        });
      words.push({ x: (left + right - w) / 2, y, w, h: 17 });
    }
    c.restore();
  }
  return words;
}
/** Asteroid fields: a faint patch full of small rocks, under everything else on the chart. The rocks
 * are only a pattern. Where the real ones are the chart does not say. */
export function drawFields(
  ui: CanvasUI,
  r: Rect,
  fields: readonly ChartedField[],
  project: (p: Point) => Point,
  v: MapCamera,
) {
  const c = ui.ctx,
    // Fixed to the world and doubled with the zoom, so nothing shimmers.
    step = 2 ** Math.round(Math.log2(v.scale * 26));
  for (const field of fields) {
    const box = fieldOnScreen(field, project, r);
    if (!box) continue;
    c.save();
    c.beginPath();
    for (const loop of field.loops) {
      loop.forEach(([x, y], i) => {
        const p = project({ x, y });
        if (i) c.lineTo(p.x, p.y);
        else c.moveTo(p.x, p.y);
      });
      c.closePath();
    }
    c.fillStyle = alpha(palette.gold, 0.07);
    c.fill();
    if (field.loops.length === 1) {
      c.strokeStyle = alpha(palette.gold, 0.45);
      c.lineWidth = 1;
      c.setLineDash([3, 5]);
      c.stroke();
      c.setLineDash([]);
    }
    c.clip();
    const a = mapPlace(v, r, {
        x: Math.max(r.x, box.x),
        y: Math.max(r.y, box.y),
      }),
      b = mapPlace(v, r, {
        x: Math.min(r.x + r.w, box.x + box.w),
        y: Math.min(r.y + r.h, box.y + box.h),
      });
    c.fillStyle = alpha(palette.gold, 0.5);
    for (let i = Math.floor(a.x / step); i <= b.x / step; i++)
      for (let j = Math.floor(b.y / step); j <= a.y / step; j++) {
        const n = Math.abs(Math.sin(i * 12.9898 + j * 78.233) * 43758.5453),
          p = project({
            x: (i + (n % 1)) * step,
            y: (j + ((n * 7) % 1)) * step,
          }),
          size = 1 + Math.floor((n * 31) % 3);
        c.fillRect(Math.round(p.x), Math.round(p.y), size, size);
      }
    c.restore();
  }
}

/** Smaller than this on the screen, an area is only its sign. */
const LEAD_PIXELS = 13;
/** How large the area is on the screen, and where its sign stands: on the upper edge, so that nobody
 * takes the middle for the place. */
function leadOnScreen(
  { x, y, radiusM }: ChartLead,
  project: (p: Point) => Point,
  scale: number,
) {
  const at = project({ x, y }),
    radius = radiusM / scale;
  return {
    ...{ at, radius },
    sign: radius < LEAD_PIXELS ? at : { x: at.x, y: at.y - radius },
  };
}
/** Search areas: slanted lines in the colour of leads, with an edge of short arcs. */
export function drawLeadAreas(
  ui: CanvasUI,
  r: Rect,
  leads: readonly ChartLead[],
  project: (p: Point) => Point,
  scale: number,
) {
  const c = ui.ctx;
  for (const lead of leads) {
    const { at, radius } = leadOnScreen(lead, project, scale);
    if (
      radius < LEAD_PIXELS ||
      at.x + radius < r.x ||
      at.y + radius < r.y ||
      at.x - radius > r.x + r.w ||
      at.y - radius > r.y + r.h
    )
      continue;
    c.save();
    c.beginPath();
    c.arc(at.x, at.y, radius, 0, Math.PI * 2);
    c.globalAlpha *= memoryLook(lead).alpha;
    c.fillStyle = alpha(LEAD_COLOR, 0.07);
    c.fill();
    c.lineWidth = 2;
    c.strokeStyle = LEAD_COLOR;
    // Twelve arcs at any size.
    const arc = (radius * Math.PI * 2) / 12;
    c.setLineDash([arc * 0.62, arc * 0.38]);
    c.stroke();
    c.setLineDash([]);
    c.clip();
    c.lineWidth = 1;
    c.strokeStyle = alpha(LEAD_COLOR, 0.24);
    c.beginPath();
    // Only the lines that cross the screen, and they move with the chart.
    const gap = 14,
      from = Math.max(-radius * 1.5, r.x - at.x - r.h),
      to = Math.min(radius * 1.5, r.x + r.w - at.x + r.h);
    for (let x = Math.ceil(from / gap) * gap; x <= to; x += gap) {
      c.moveTo(at.x + x - radius, at.y + radius);
      c.lineTo(at.x + x + radius, at.y - radius);
    }
    c.stroke();
    c.restore();
  }
}

/** One thing on the chart that can be pointed at. */
type Named = ChartTarget;
/** A rock, a wreck and loose cargo belong to nobody. */
const takesSides = (q: ChartContact) =>
  ["ship", "station"].includes(contactLook(q).kind);
const isRock = (q: ChartContact | undefined) =>
  !!q && contactLook(q).kind === "rock";
/** More rocks than this are a field: their names would hide it. */
const NAMED_ROCKS = 4;
const standing = (q: ChartContact) =>
  // Nobody knows whose it is, so nobody knows that it is neutral.
  q.faction === "Unknown" && !q.hostile && !q.atWar
    ? "Unknown"
    : q.faction +
      "  ·  " +
      (q.atWar ? "AT WAR" : q.hostile ? "Hostile" : "Neutral");
const contactTone = (q: ChartContact) =>
  q.hostile || q.atWar ? contactColor(true) : palette.muted;

export function createTacticalMap(ui: CanvasUI, actions: GameUIActions) {
  let scope = "",
    left: ChartView | undefined,
    shown = { characterId: "", systemId: "" },
    survey: Survey | undefined,
    reduced = false;
  /** Where words stand on the chart in this picture, and the names that still look for a place. */
  let written: Rect[] = [],
    names: ChartName[] = [];
  const write = (
    words: string,
    x: number,
    y: number,
    options: NonNullable<Parameters<typeof drawText>[4]>,
  ) => {
    const size = options.size ?? 14,
      w = Math.min(
        options.width ?? Infinity,
        textWidth(ui, options.name ? nameText(words) : words, size),
      ),
      { align } = options,
      left = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
    written.push({ x: left, y, w, h: size + 4 });
    drawText(ui, words, x, y, options);
  };
  const view = createMapView(ui, "chart", {
    label: "Tactical map",
    limits: CHART_LIMITS,
    margin: 72,
    reducedMotion: () => reduced,
  });
  const portrait = chartPortraits(ui);
  const starSides: HeldSides = new Map();
  // The side of its sign each name stands on, for as long as the scale stays.
  const sides = { scale: 0, of: new Map() as HeldSides };
  /** The chart of the stars in this picture, and the system that is chosen there. */
  let stars: PlacedStars = [],
    star = "";
  const starsShown = (nav: Navigation | undefined) =>
    nav?.stars ? starShare(view.camera.scale) : 0;
  const MENU = "chart-menu";
  let menu:
    | {
        point: Point;
        id?: string;
        framed?: { w: number; h: number; scale: number };
      }
    | undefined;
  const dismiss = () => {
    if (!menu) return;
    menu = undefined;
    if (menuIsOpen(ui, MENU)) closeMenu(ui);
  };
  // Live contacts are pulled, unlike survey and navigation changes. Keep
  // polling at 10 Hz, without redrawing the chart when none of them moved a pixel.
  let lastScan = -1,
    scan = "";
  /** Where the live contacts stand and how they look, in pixels and degrees. */
  const scanned = () =>
    (actions.chartContacts?.() ?? [])
      .map((q) =>
        JSON.stringify({
          ...q,
          ...onPixel(q),
          hull: !!q.hull,
          heading: Math.round((q.heading * 180) / Math.PI),
          pingS: q.pingS && Math.ceil(contactShare(contactLook(q)) * 24),
        }),
      )
      .join();
  function revision() {
    if (view.moving) return String(performance.now());
    // A ping runs over the chart as smoothly as over the picture.
    if (actions.chartPings?.().length) return "ping" + performance.now();
    // Its last marks go out block by block.
    if (survey?.scanner?.echoes.some((echo) => echo.pingS !== undefined))
      return "pinged" + Math.floor(performance.now() / 50);
    if (!actions.chartContacts) return "map";
    const tick = Math.floor(performance.now() / 100);
    if (tick !== lastScan) {
      lastScan = tick;
      scan = scanned();
    }
    return "map" + scan;
  }
  function close() {
    dismiss();
    if (!scope) return;
    scope = "";
    left = {
      ...shown,
      ...view.target,
      on: view.fitted ? "all" : view.tracking ? "ship" : "place",
    };
    actions.chartView?.save(left);
    survey?.dispose();
    survey = undefined;
    ui.modal = false;
    ui.keyboard = false;
    ui.invalidate();
  }
  function openStation(stationId: string) {
    close();
    actions.stationMap?.open(stationId);
  }
  function togglePilot() {
    close();
    actions.autopilot?.();
  }

  /** The place of the ship in whole pixels of the screen. The chart that follows it stands still
   * until the ship is a pixel further, and nothing on it is painted for less. */
  const onPixel = ({ x, y }: Point, { scale } = view.camera): Point => {
    const step = scale * ui.devicePixel;
    return { x: Math.round(x / step) * step, y: Math.round(y / step) * step };
  };
  /** What the chart shows of a state. */
  const looks = (s: GameUIState) => {
      const at = onPixel({ x: s.x ?? 0, y: s.y ?? 0 });
      return {
        ...flightHudPixels(s),
        tactical: s.tactical && {
          ...s.tactical,
          eta: undefined,
          legEtas: undefined,
        },
        ...{ x: at.x, y: at.y, speed: undefined },
        ...{ shipHud: undefined, helmLine: undefined, shipTrouble: undefined },
      };
    },
    /** The distances and travel time in words, which change without anything that moves. */
    distances = ({ x = 0, y = 0, tactical, objective }: GameUIState) =>
      [
        tactical?.waypoint &&
          units(routeDistance({ x, y }, tactical.waypoint, tactical.legs)) +
            bearing({ x, y }, tactical.waypoint),
        tactical?.eta,
        ...(tactical?.legEtas ?? []),
        ...[objective, menu?.point, ...(tactical?.stations ?? [])].map(
          (to) => to && range({ x, y }, to) + bearing({ x, y }, to),
        ),
      ].join();
  /** Everything on the chart this frame, and where it stands on the screen. */
  function read(
    state: GameUIState,
    ship: Point,
    own: Point,
    goal: Point | undefined,
    { pixel: at, rect: r }: MapFrame,
  ) {
    const project = (p: Point) => {
      const [x, y] = at([p.x, p.y]);
      return { x, y };
    };
    const scanner = survey?.scanner;
    const others = state.tactical?.stars?.systems.flatMap(
        ({ id, name, x, y, star, bodies }) =>
          id === state.tactical?.systemId
            ? []
            : (bodies ?? [{ id, name, kind: "star", x, y, appearance: star }]),
      ),
      destinations = [...known(state), ...(others ?? [])];
    const marks = layoutBodies(destinations, project, r.w, r.h);
    const pixel = project(own);
    // Separate the helm glyph from a planet directly below it, keeping
    // navigation, bearing and the line endpoint at the real world position.
    const docked = marks.some(
      (m) =>
        Math.hypot(m.pixel.x - pixel.x, m.pixel.y - pixel.y) < m.radius + 25,
    );
    const helm = docked
      ? {
          x: pixel.x + (pixel.x < r.w - 195 ? 44 : -44),
          y: pixel.y + (pixel.y < r.h - 100 ? 49 : -49),
        }
      : pixel;
    const targets: Named[] = marks.map((m) => ({ ...m, id: "body:" + m.id }));
    const station = state.factions?.sentinel;
    const faction =
      station &&
      state.factions?.rows.find((row) => row.id === station.factionId);
    if (station && faction)
      targets.push({
        id: "station",
        name: GUN_PLATFORM_NAME,
        point: station,
        pixel: project(station),
        radius: 19,
      });
    const publicStations = state.tactical?.stations ?? [];
    for (const ps of publicStations)
      targets.push({
        id: "pubstation:" + ps.id,
        name: ps.name,
        point: ps,
        pixel: project(ps),
        radius: 18,
      });
    // One mark on one spot: a task at a station has the mark of the station, and so has one that is
    // beside it on a chart of the whole system.
    const task = state.objective,
      spot = task && project(task),
      objective =
        task &&
        spot &&
        !publicStations.some((ps) => {
          const at = project(ps);
          return Math.hypot(at.x - spot.x, at.y - spot.y) < 40;
        })
          ? {
              id: "objective",
              name: task.lines?.[0] ?? "Objective",
              point: task,
              pixel: spot,
              radius: 16,
            }
          : undefined;
    for (const field of state.tactical?.fields ?? []) {
      const [x, y] = field.at;
      if (fieldOnScreen(field, project, r))
        targets.push({
          ...{ id: "field:" + field.id, name: field.name, point: { x, y } },
          ...{ pixel: project({ x, y }), radius: 18 },
        });
    }
    for (const find of chartFinds(state.tactical?.finds))
      targets.push({
        ...{ id: "find:" + find.id, name: find.name, point: find },
        ...{ pixel: project(find), radius: 12 },
      });
    for (const lead of state.tactical?.leads ?? [])
      targets.push({
        ...{ id: "lead:" + lead.id, name: lead.name, point: lead },
        ...{ pixel: leadOnScreen(lead, project, view.camera.scale).sign },
        radius: 14,
      });
    const onStation = state.tactical?.onStation;
    let dockedShipPixel: Point | undefined;
    if (onStation) {
      targets.push({
        id: "you",
        name: onStation.playerName || "You",
        point: ship,
        pixel: helm,
        radius: 16,
      });
      if (onStation.dockedShip) {
        const raw = project(onStation.dockedShip);
        const close =
          Math.hypot(raw.x - helm.x, raw.y - helm.y) < 36 ||
          publicStations.some((ps) => {
            const sp = project(ps);
            return Math.hypot(raw.x - sp.x, raw.y - sp.y) < 36;
          });
        dockedShipPixel = close
          ? {
              x: raw.x + (raw.x < r.w - 170 ? 40 : -40),
              y: raw.y + (raw.y > 100 ? -36 : 36),
            }
          : raw;
        targets.push({
          id: "docked-ship",
          name: onStation.dockedShip.name,
          point: onStation.dockedShip,
          pixel: dockedShipPixel,
          radius: 16,
        });
      }
    } else {
      targets.push({
        id: "ship",
        name: state.shipName,
        point: ship,
        pixel: helm,
        radius: 23,
      });
    }
    if (goal)
      targets.push({
        id: "goal",
        name: "Waypoint",
        point: goal,
        pixel: project(goal),
        radius: 14,
      });
    // After the waypoint: where both are one place, the menu is that of the waypoint.
    if (objective) targets.push(objective);
    const contacts = new Map<string, ChartContact>();
    const seen = [...(actions.chartContacts?.() ?? [])];
    for (const echo of scanner?.echoes ?? []) {
      if (echo.platform && station) continue;
      if (
        echo.station &&
        publicStations.some(
          (ps) =>
            ps.id === echo.contactId ||
            echo.contactId.startsWith(ps.id + "-") ||
            Math.hypot(ps.x - echo.x, ps.y - echo.y) < 300,
        )
      )
        continue;
      const away = Math.hypot(ship.x - echo.x, ship.y - echo.y);
      seen.push({
        ...echo,
        shipId: "echo:" + echo.contactId,
        distant: true,
        heading: 0,
        name:
          (echo.station ? "Station · " : "") +
          echo.channel +
          " · ~" +
          units(Math.round(away / 100) * 100),
      });
    }
    seen.sort(
      (a, b) =>
        Number(b.hostile) - Number(a.hostile) ||
        // What else is there has the place first.
        Number(isRock(a)) - Number(isRock(b)) ||
        a.shipId.localeCompare(b.shipId),
    );
    // Resolve crowded markers in screen space. Navigation always uses
    // the actual contact position, even for a ship tied to a leader.
    const crowded = (q: Point) =>
      targets.some(
        (t) => Math.hypot(t.pixel.x - q.x, t.pixel.y - q.y) < t.radius + 18,
      );
    for (const contact of seen) {
      const id = "contact:" + contact.shipId;
      const real = project(contact);
      if (
        real.x < 0 ||
        real.x > r.w ||
        real.y < 0 ||
        real.y > r.h ||
        contacts.has(id) ||
        // The light of the ping has left it; the server takes it away a moment later.
        contactShare(contactLook(contact)) <= 0
      )
        continue;
      // Rocks are never moved aside: a field would become a web of lines. Those in one spot are one mark.
      const rock = isRock(contact),
        heap =
          rock &&
          targets.find(
            (t) =>
              isRock(contacts.get(t.id)) &&
              Math.hypot(t.pixel.x - real.x, t.pixel.y - real.y) < 14,
          );
      if (heap) {
        const first = contacts.get(heap.id)!,
          rocks = (first.rocks ?? 1) + 1;
        heap.name = `${rocks} rocks · ${contact.name.split(" · ").at(-1)}`;
        contacts.set(heap.id, {
          ...first,
          rocks,
          name: heap.name,
          pingS:
            first.pingS === undefined || contact.pingS === undefined
              ? undefined
              : Math.max(first.pingS, contact.pingS),
        });
        continue;
      }
      let icon = real;
      if (!rock && crowded(real)) {
        const angle = Math.atan2(real.y - helm.y, real.x - helm.x);
        for (let i = 0; i < 24; i++) {
          const a = angle + ((i % 8) * Math.PI) / 4,
            d = 44 + Math.floor(i / 8) * 36;
          const q = {
            x: real.x + Math.cos(a) * d,
            y: real.y + Math.sin(a) * d,
          };
          if (
            q.x > 16 &&
            q.x < r.w - 16 &&
            q.y > 16 &&
            q.y < r.h - 16 &&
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
    return {
      project,
      destinations,
      marks,
      targets,
      contacts,
      pixel,
      helm,
      docked,
      station,
      publicStations,
      objective,
      onStation,
      dockedShipPixel,
      faction,
      gravity: new Set(scanner?.gravity.map((body) => body.bodyId)),
    };
  }
  type Chart = ReturnType<typeof read>;

  /** The survey's bodies, and those only the scanner feels. */
  function known(state: GameUIState) {
    const all = [...state.destinations];
    for (const body of survey?.scanner?.gravity ?? [])
      if (!all.some((d) => d.id === body.bodyId))
        all.push({
          ...body,
          id: body.bodyId,
          name: body.kind === "star" ? "Stellar signal" : "Gravity well",
        });
    return all;
  }
  /** What "Show all" holds: every known body, station, contact and the way. */
  function bounds(state: GameUIState, ship: Point, goal?: Point) {
    const chart = state.tactical?.stars;
    if (chart && chart.systems.length > 1 && starsShown(state.tactical) > 0.5)
      return allStars(chart);
    const box: [number, number, number, number] = [
      ship.x,
      ship.y,
      ship.x,
      ship.y,
    ];
    const station = state.factions?.sentinel;
    for (const { x, y } of [
      ...known(state),
      ...(goal ? [goal] : []),
      ...(state.objective ? [state.objective] : []),
      ...(station ? [station] : []),
      ...(state.tactical?.stations ?? []),
      ...(state.tactical?.fields ?? []).flatMap(({ loops }) =>
        loops.flatMap((loop) => loop.map(([x, y]) => ({ x, y }))),
      ),
      ...(state.tactical?.leads ?? []).flatMap(({ x, y, radiusM }) => [
        { x: x - radiusM, y: y - radiusM },
        { x: x + radiusM, y: y + radiusM },
      ]),
      ...(state.tactical?.onStation?.dockedShip
        ? [state.tactical.onStation.dockedShip]
        : []),
      ...(actions.chartContacts?.() ?? []),
      ...(survey?.scanner?.echoes ?? []),
      ...(survey?.giants ?? []),
    ]) {
      if (!Number.isFinite(x + y)) continue;
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
    // Never closer than the first view.
    const x = (box[0] + box[2]) / 2,
      y = (box[1] + box[3]) / 2;
    const half = (span: number, size: number) =>
      Math.max(span, (size - 144) * CLOSE) / 2;
    const w = half(box[2] - box[0], ui.width),
      h = half(box[3] - box[1], ui.height);
    return [x - w, y - h, x + w, y + h] as const;
  }

  /** All known systems, clear of the tools and of the panel. */
  function allStars({ systems }: StarChart) {
    const xs = systems.map(({ x }) => x),
      ys = systems.map(({ y }) => y),
      [x0, x1] = [Math.min(...xs), Math.max(...xs)],
      [y0, y1] = [Math.min(...ys), Math.max(...ys)],
      { width: w, height: h } = ui,
      phone = ui.phone,
      // Where the stars may stand: the names and signs need the air round it.
      free = phone
        ? phone.starsRoom(ui, !!star)
        : { x: 100, y: 116, w: w - 100 - STAR_PANEL_W - 60, h: h - 116 - 120 },
      scale = Math.max(
        (x1 - x0) / Math.max(60, free.w),
        (y1 - y0) / Math.max(60, free.h),
        // Two near ones are still seen as a chart.
        6.2e5,
      ),
      // The map puts the middle of these bounds into the middle of the screen, with a margin of 72.
      x = (x0 + x1) / 2 - (free.x + free.w / 2 - w / 2) * scale,
      y = (y0 + y1) / 2 + (free.y + free.h / 2 - h / 2) * scale,
      across = Math.max(1, w - 144) * scale * 0.499,
      up = Math.max(1, h - 144) * scale * 0.499;
    return [x - across, y - up, x + across, y + up] as const;
  }

  const ring = (p: Point, radius: number, color: string) => {
    const c = ui.ctx;
    c.beginPath();
    c.arc(p.x, p.y, radius, 0, Math.PI * 2);
    c.strokeStyle = color;
    c.stroke();
  };
  /** Scanner arcs in full, and how far the crew can see by eye. */
  function drawReach(state: GameUIState, ship: Point, chart: Chart) {
    const c = ui.ctx,
      { scale } = view.camera,
      heading = ((state.heading ?? 0) * Math.PI) / 180;
    c.save();
    for (const a of survey?.scanner?.arcs ?? []) {
      const radius = a.rangeM / scale;
      if (radius < 6) continue;
      const centre = chart.project({
        x: ship.x + Math.cos(heading) * a.x - Math.sin(heading) * a.y,
        y: ship.y + Math.sin(heading) * a.x + Math.cos(heading) * a.y,
      });
      const angle = -Math.PI / 2 - heading - a.boresightRad,
        half = (a.arcDeg * Math.PI) / 360;
      c.beginPath();
      if (a.arcDeg < 360) c.moveTo(centre.x, centre.y);
      c.arc(centre.x, centre.y, radius, angle - half, angle + half);
      c.closePath();
      c.fillStyle = alpha(palette.green, 0.07);
      c.fill();
      c.strokeStyle = alpha(palette.green, 0.67);
      c.stroke();
    }
    const sight = SPACE_DISCOVERY_RADIUS_METERS / scale;
    if (sight > 6) {
      c.setLineDash([4, 5]);
      ring(chart.pixel, sight, alpha(palette.text, 0.6));
      if (sight > 65 && chart.pixel.y - sight > 72)
        write(
          "Visual · " + units(SPACE_DISCOVERY_RADIUS_METERS),
          chart.pixel.x,
          chart.pixel.y - sight - 20,
          { size: 13, align: "center", color: palette.muted },
        );
    }
    c.restore();
  }
  /** The front of a sensor ping: a bright ring, and a veil that it leaves behind. */
  function drawPings(chart: Chart) {
    const c = ui.ctx,
      { scale } = view.camera;
    c.save();
    for (const { front, light, ...at } of actions.chartPings?.() ?? []) {
      const radius = front / scale;
      if (radius < 1) continue;
      const { x, y } = chart.project(at),
        veil = c.createRadialGradient(x, y, radius * 0.72, x, y, radius);
      veil.addColorStop(0, alpha(SENSOR_COLOR, 0));
      veil.addColorStop(1, alpha(SENSOR_COLOR, 0.3 * light));
      c.fillStyle = veil;
      c.beginPath();
      c.arc(x, y, radius, 0, Math.PI * 2);
      c.fill();
      c.lineWidth = 2;
      ring({ x, y }, radius, alpha(palette.text, 0.9 * light));
    }
    c.restore();
  }
  /** Where the radiation of a star begins: a course that crosses it wears the shields down. */
  function drawRadiation(chart: Chart) {
    const c = ui.ctx,
      { scale } = view.camera;
    c.save();
    for (const { radiationM, ...at } of chart.destinations) {
      const radius = (radiationM ?? 0) / scale;
      // From far away the sign of the star covers it.
      if (radius < 30) continue;
      const p = chart.project(at);
      ring(p, radius, alpha(palette.red, 0.85));
      c.fillStyle = alpha(palette.red, 0.06);
      c.fill();
      if (radius <= 60) continue;
      // Under the ring, or over it where that is not in the picture.
      const under = p.y + radius + 6,
        y = under + 20 < ui.height ? under : p.y - radius - 20;
      write(`Radiation · ${units(radiationM!)}`, p.x, y, {
        ...{ size: 13, align: "center", color: palette.red },
      });
    }
    c.restore();
  }
  function drawContact(q: ChartContact, at: Point, real: Point) {
    const c = ui.ctx,
      tone = contactColor(q.hostile || q.atWar),
      light = contactShare(contactLook(q));
    if (q.distant) drawRoughPlace(c, real, view.camera.scale, tone, light);
    c.save();
    c.strokeStyle = tone;
    if (Math.hypot(real.x - at.x, real.y - at.y) > 1) {
      c.save();
      c.globalAlpha *= 0.6 * light;
      c.beginPath();
      c.moveTo(real.x, real.y);
      c.lineTo(at.x, at.y);
      c.stroke();
      c.restore();
    }
    if (q.distant)
      drawContactMark(c, contactLook(q), at, {
        paper: MAP_PAPER,
        calm: ui.reducedMotion(),
      });
    else {
      c.translate(at.x, at.y);
      c.rotate(-q.heading);
      c.lineWidth = 2;
      c.fillStyle = MAP_PAPER;
      ring({ x: 0, y: 0 }, 14, tone);
      c.fill();
      c.fillStyle = alpha(tone, 0.24);
      c.fill();
      if (q.hull) c.drawImage(fixedPicture(q.hull), -12, -12, 24, 24);
      c.beginPath();
      c.moveTo(0, -19);
      c.lineTo(4, q.hull ? -14 : 6);
      c.lineTo(-4, q.hull ? -14 : 6);
      c.fillStyle = tone;
      c.fill();
    }
    c.restore();
  }
  /** Where the ship ends up when the pilot lets go now, with the way there. */
  function drawLetGo(
    at: Point & { label: string; alert?: boolean },
    { pixel, project }: Chart,
  ) {
    const c = ui.ctx,
      color = at.alert ? markerColors.target : markerColors.exit,
      p = project(at),
      far = Math.hypot(p.x - pixel.x, p.y - pixel.y);
    // Under the arrow of the ship it would only be a smudge.
    if (far < 26) return;
    c.save();
    c.strokeStyle = color;
    c.lineWidth = 1.4;
    c.setLineDash([2, 5]);
    c.beginPath();
    c.moveTo(pixel.x, pixel.y);
    c.lineTo(p.x, p.y);
    c.stroke();
    c.setLineDash([]);
    c.translate(p.x, p.y);
    c.rotate(Math.atan2(p.x - pixel.x, pixel.y - p.y));
    c.lineWidth = 2;
    c.beginPath();
    exitBar(c);
    c.stroke();
    c.restore();
    // So near, the name of the ship stands there.
    if (far > 70)
      names.push({
        ...{ id: "letgo", rank: NAME_RANK.letGo, at: p, gap: 16, width: 200 },
        lines: [{ words: at.label, size: 13, color }],
      });
  }
  function drawGoal(goal: Point, chart: Chart, beacon?: Rect) {
    const c = ui.ctx,
      { pixel, station } = chart;
    const p = chart.project(goal),
      marker = beacon && station && chart.project(station);
    ring(p, 12, palette.gold);
    c.save();
    c.translate(p.x, p.y);
    c.rotate(Math.PI / 4);
    c.fillStyle = palette.gold;
    c.fillRect(-5, -5, 10, 10);
    c.restore();
    // The bar with its range and bearing names it too, so a crowded place
    // keeps the diamond alone.
    const near = (q: Point) =>
      Math.abs(p.x - q.x) < 180 && Math.abs(p.y - q.y) < 80;
    if (near(pixel) || (marker && near(marker))) return;
    // A course set to a station or a gate: the place already has its name.
    if (chart.publicStations.some((q) => near(chart.project(q)))) return;
    if (chart.objective && near(chart.objective.pixel)) return;
    names.push({
      ...{ id: "goal", rank: NAME_RANK.waypoint, at: p, gap: 18, width: 150 },
      lines: [{ words: "Waypoint", size: 14, color: palette.gold }],
    });
  }
  function drawObjective({ objective }: Chart, ship: Point) {
    if (!objective) return;
    // Plain words for what to do there, not a name.
    const { pixel, name: words } = objective,
      { x, y } = pixel,
      c = ui.ctx;
    c.save();
    c.translate(x, y);
    c.beginPath();
    objectiveStar(c);
    c.fillStyle = MAP_PAPER;
    c.fill();
    c.strokeStyle = markerColors.objective;
    c.lineWidth = 1.8;
    c.stroke();
    c.restore();
    names.push({
      ...{ id: "objective", rank: NAME_RANK.task, always: true },
      ...{ at: pixel, gap: 18, width: 150 },
      lines: [
        { words, size: 14, color: markerColors.objective },
        { words: range(ship, objective.point), size: 13 },
      ],
    });
  }
  function drawFieldNames({ targets }: Chart) {
    for (const { id, name, pixel } of targets)
      if (id.startsWith("field:"))
        names.push({
          ...{ id, rank: NAME_RANK.field, at: pixel, gap: 9, width: 220 },
          first: "on",
          lines: [{ words: name, name: true, size: 14, color: palette.gold }],
        });
  }
  function drawLeadSigns({ targets }: Chart) {
    const c = ui.ctx;
    for (const { id, pixel } of targets) {
      if (!id.startsWith("lead:")) continue;
      const { x, y } = pixel;
      c.beginPath();
      c.arc(x, y, 13, 0, Math.PI * 2);
      c.fillStyle = MAP_PAPER;
      c.fill();
      c.strokeStyle = LEAD_COLOR;
      c.lineWidth = 2;
      c.stroke();
      drawIcon(ui, { x: x - 8, y: y - 8, w: 16, h: 16 }, "search", {
        color: LEAD_COLOR,
      });
    }
  }
  /** Beside its sign, else round the edge of the area. */
  function drawLeadNames(
    { targets, project }: Chart,
    leads: readonly ChartLead[],
  ) {
    for (const lead of leads) {
      const id = "lead:" + lead.id;
      if (!targets.some((t) => t.id === id)) continue;
      const { sign, ...around } = leadOnScreen(
        lead,
        project,
        view.camera.scale,
      );
      names.push({
        ...{ id, rank: NAME_RANK.lead, at: sign, gap: 20, width: 200, around },
        lines: [
          { words: lead.name, name: true, size: 15, color: LEAD_COLOR },
          { words: `${lead.note} · ${memoryLook(lead).age}`, size: 14 },
        ],
      });
    }
  }
  function chartFinds(finds: readonly ChartFind[] = []): readonly ChartFind[] {
    if (!survey?.giants?.length) return finds;
    return [
      ...finds,
      ...survey.giants.map(({ x, y, id, seenMicros }) => ({
        x,
        y,
        id,
        asteroid: true,
        name: "Giant asteroid",
        note: "Seen " + ago(Date.now() / 1000 - Number(seenMicros) / 1e6),
      })),
    ];
  }
  /** Those in view, with their place and colour on the screen. */
  const findsInView = (finds: readonly ChartFind[], { project }: Chart) =>
    finds.flatMap((find) => {
      const p = project(find),
        color = find.asteroid
          ? palette.gold
          : find.heading === undefined
            ? palette.green
            : palette.gold;
      return p.x < -20 ||
        p.x > ui.width + 20 ||
        p.y < -20 ||
        p.y > ui.height + 20
        ? []
        : [{ ...find, p, color }];
    });
  function drawFinds(finds: ReturnType<typeof findsInView>) {
    const c = ui.ctx;
    for (const { id, name, note, heading, p, color, asteroid } of finds) {
      names.push({
        ...{ id: "find:" + id, rank: NAME_RANK.find, at: p, gap: 17 },
        width: 180,
        lines: [
          { words: name, size: 14, color },
          { words: note, size: 13 },
        ],
      });
      c.save();
      c.translate(p.x, p.y);
      c.strokeStyle = c.fillStyle = color;
      c.lineWidth = 2;
      c.beginPath();
      if (asteroid) {
        c.moveTo(-9, -2);
        c.lineTo(-4, -9);
        c.lineTo(6, -7);
        c.lineTo(10, 1);
        c.lineTo(3, 9);
        c.lineTo(-7, 6);
        c.closePath();
      } else if (heading === undefined) {
        // A tank with the cross of help.
        c.arc(0, 0, 9, 0, Math.PI * 2);
        c.moveTo(-4, 0);
        c.lineTo(4, 0);
        c.moveTo(0, -4);
        c.lineTo(0, 4);
      } else {
        c.rotate(-heading);
        for (const at of [6, -1, -8]) {
          c.moveTo(-6, at + 5);
          c.lineTo(0, at - 1);
          c.lineTo(6, at + 5);
        }
      }
      c.stroke();
      c.restore();
    }
  }
  function drawPublicStations(state: GameUIState, chart: Chart, ship: Point) {
    const c = ui.ctx;
    // A task at a station has the mark of the station, so its name is that of the task.
    const spot =
        !chart.objective && state.objective && chart.project(state.objective),
      away = (ps: Point) => {
        const p = chart.project(ps);
        return spot ? Math.hypot(spot.x - p.x, spot.y - p.y) : 40;
      },
      nearest = Math.min(39.9, ...chart.publicStations.map(away));
    for (const ps of chart.publicStations) {
      const p = chart.project(ps);
      if (p.x < -30 || p.x > ui.width + 30 || p.y < -30 || p.y > ui.height + 30)
        continue;
      c.save();
      c.translate(p.x, p.y);
      c.fillStyle = MAP_PAPER;
      c.strokeStyle = palette.gold;
      c.lineWidth = 1.6;
      c.beginPath();
      if (ps.kind === "gate") {
        // A ring with the way through it, not to be taken for a station.
        c.arc(0, 0, 13, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        c.beginPath();
        c.ellipse(0, 0, 5, 13, 0, 0, Math.PI * 2);
        c.strokeStyle = palette.blue;
        c.stroke();
      } else if (ps.kind === "owned") {
        // Smaller than the big ones, with a roof: somebody lives there.
        c.strokeStyle = ps.mine ? palette.green : palette.gold;
        c.beginPath();
        for (const [x, y] of [
          [0, -11],
          [10, -2],
          [10, 9],
          [-10, 9],
          [-10, -2],
        ] as const)
          c.lineTo(x, y);
        c.closePath();
        c.fill();
        c.stroke();
        c.strokeStyle = palette.blue;
        c.lineWidth = 1.2;
        c.strokeRect(-3, 1, 6, 8);
      } else {
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4 + Math.PI / 8;
          const px = Math.cos(a) * 14,
            py = Math.sin(a) * 14;
          if (i === 0) c.moveTo(px, py);
          else c.lineTo(px, py);
        }
        c.closePath();
        c.fill();
        c.stroke();
        c.strokeStyle = palette.blue;
        c.lineWidth = 1.2;
        c.strokeRect(-5, -5, 10, 10);
      }
      c.restore();
      const asked = away(ps) === nearest;
      const detail =
        view.camera.scale <= 100 || menu?.id === "pubstation:" + ps.id || asked;
      names.push({
        ...{ id: "pubstation:" + ps.id, at: p, gap: 20, width: 150 },
        rank: asked ? NAME_RANK.task : NAME_RANK.station,
        always: asked,
        lines: [
          { words: ps.name, name: true, size: 14, color: palette.gold },
          { words: range(ship, ps), size: 13 },
          ...(detail && ROUTE_SAFETY.enabled ? (ps.routes ?? []) : []).map(
            (row) => {
              const danger = routeDanger(row, BigInt(Date.now()) * 1000n);
              const label =
                row.route === "supply"
                  ? "Supply"
                  : row.route === "parts"
                    ? "Parts"
                    : "Metal";
              return {
                words: label + " · " + danger,
                size: 13,
                color:
                  danger === "Dangerous"
                    ? palette.red
                    : danger === "Watched"
                      ? palette.gold
                      : palette.green,
              };
            },
          ),
        ],
      });
    }
  }
  function drawHelm(
    state: GameUIState,
    { helm, pixel, docked, project, onStation, dockedShipPixel }: Chart,
  ) {
    const c = ui.ctx,
      sea = palette.blue;
    if (onStation) {
      // On foot inside a station: mark "You" and your own docked ship instead of a ship arrow for the station.
      c.save();
      c.translate(helm.x, helm.y);
      c.fillStyle = MAP_PAPER;
      c.beginPath();
      c.arc(0, 0, 11, 0, 2 * Math.PI);
      c.fill();
      ring({ x: 0, y: 0 }, 11, sea);
      c.beginPath();
      c.arc(0, 0, 4.5, 0, 2 * Math.PI);
      c.fillStyle = sea;
      c.fill();
      c.restore();
      names.push({
        ...{ id: "you", rank: NAME_RANK.own, always: true, first: "under" },
        ...{ at: helm, gap: 15, width: 142 },
        lines: [{ words: "You", size: 14, color: sea }],
      });
      if (onStation.dockedShip && dockedShipPixel) {
        const real = project(onStation.dockedShip);
        if (
          Math.hypot(real.x - dockedShipPixel.x, real.y - dockedShipPixel.y) > 2
        ) {
          c.beginPath();
          c.moveTo(real.x, real.y);
          c.lineTo(dockedShipPixel.x, dockedShipPixel.y);
          c.strokeStyle = alpha(sea, 0.7);
          c.lineWidth = 1;
          c.stroke();
        }
        c.save();
        c.translate(dockedShipPixel.x, dockedShipPixel.y);
        c.fillStyle = MAP_PAPER;
        c.beginPath();
        c.arc(0, 0, 14, 0, 2 * Math.PI);
        c.fill();
        c.rotate(-onStation.dockedShip.heading);
        ring({ x: 0, y: 0 }, 14, palette.green);
        c.beginPath();
        c.moveTo(0, -10);
        c.lineTo(6, 7);
        c.lineTo(0, 4);
        c.lineTo(-6, 7);
        c.closePath();
        c.fillStyle = palette.green;
        c.fill();
        c.restore();
        names.push({
          ...{ id: "docked-ship", rank: NAME_RANK.own, always: true },
          ...{ at: dockedShipPixel, gap: 18, width: 142 },
          lines: [
            {
              ...{ words: onStation.dockedShip.name, name: true, size: 14 },
              color: palette.green,
            },
          ],
        });
      }
      return;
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
    c.fillStyle = MAP_PAPER;
    c.beginPath();
    c.arc(0, 0, 19, 0, 2 * Math.PI);
    c.fill();
    c.rotate((-(state.heading ?? 0) * Math.PI) / 180);
    ring({ x: 0, y: 0 }, 19, sea);
    const hull = actions.chartHull?.("ship");
    if (hull) c.drawImage(fixedPicture(hull), -15, -15, 30, 30);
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
    names.push({
      ...{ id: "ship", rank: NAME_RANK.own, always: true },
      ...{ at: helm, gap: 25, width: 142 },
      lines: [{ words: state.shipName, name: true, size: 15, color: sea }],
    });
  }

  const buttonSize = () => (ui.pointerType === "touch" ? 44 : 36);
  /** The way ahead, with its commands. A narrow screen puts it on top. */
  function wayPanel(nav: Navigation, ship: Point) {
    const goal = nav.waypoint;
    if (!goal) return;
    const size = buttonSize(),
      label = nav.stage ?? "Waypoint",
      eta = nav.eta && nav.eta !== label ? nav.eta : undefined,
      facts = [
        units(routeDistance(ship, goal, nav.legs)),
        bearing(ship, goal),
        ...(eta ? [eta] : []),
      ].join("  ·  "),
      words = Math.max(textWidth(ui, label, 15), textWidth(ui, facts, 13), 96),
      pilot = nav.canPilot ? (nav.active ? 148 : 118) : 0,
      w = Math.min(ui.width - 24, words + pilot + size + 40),
      y = ui.width < 780 ? 20 + size : ui.height - 68,
      box = { x: (ui.width - w) / 2, y, w, h: 56 };
    return { box, label, facts, words, pilot };
  }
  /** Places a short label on the visible portion of a dashed route segment via the map's name layout. */
  function pushSegmentLabel(
    id: string,
    text: string,
    a: Point,
    b: Point,
    safe: Rect,
    opts: {
      rank: number;
      startPad: number;
      endPad: number;
      fractions: readonly number[];
      size: number;
      color: string;
      minExtra?: number;
    },
  ) {
    const vis = clipSegment(a, b, safe);
    if (!vis) return false;
    const vx = vis.b.x - vis.a.x,
      vy = vis.b.y - vis.a.y,
      visLen = Math.hypot(vx, vy);
    if (visLen < 1) return false;
    const ux = vx / visLen,
      uy = vy / visLen,
      nx = -uy,
      ny = ux;
    const pad0 = vis.t0 === 0 ? opts.startPad : 8,
      pad1 = vis.t1 === 1 ? opts.endPad : 8,
      clearLen = visLen - pad0 - pad1;
    const labelW = textWidth(ui, text, opts.size),
      labelH = opts.size + 4,
      proj = Math.abs(ux) * labelW + Math.abs(uy) * labelH,
      minSpan = Math.max(
        48 + (opts.minExtra ?? 0),
        Math.min(proj * 0.72, 92) + (opts.minExtra ?? 0),
      );
    if (clearLen < minSpan) return false;
    const spots = opts.fractions.map((f) => {
      const d = pad0 + clearLen * f;
      return { x: vis.a.x + ux * d, y: vis.a.y + uy * d, nx, ny };
    });
    names.push({
      id,
      rank: opts.rank,
      at: spots[0]!,
      spots,
      gap: 8,
      width: Math.max(240, Math.ceil(labelW) + 4),
      backdrop: alpha(MAP_PAPER, 0.84),
      lines: [{ words: text, size: opts.size, color: opts.color }],
    });
    return true;
  }

  function drawCommands(
    state: GameUIState,
    nav: Navigation,
    ship: Point,
    step: number,
  ) {
    const w = ui.width,
      h = ui.height,
      c = ui.ctx;
    const size = buttonSize();
    drawButton(
      ui,
      "chart-exit",
      "Back",
      { x: w - 110, y: 12, w: 98, h: size },
      close,
      {
        icon: "arrow-left",
        variant: "ghost",
        bare: true,
        description: "Close map (M)",
      },
    );
    const reach = Math.max(
      0,
      ...(survey?.scanner?.arcs.map((a) => a.rangeM) ?? []),
    );
    drawButton(
      ui,
      "chart-center",
      nav.onStation ? "You" : "My ship",
      { x: 12, y: 12, w: 112, h: size },
      () => view.track([ship.x, ship.y], CLOSE),
      { icon: "locate", variant: "ghost", bare: true },
    );
    const stationId = nav.onStation?.stationId;
    if (stationId && actions.stationMap?.knows(stationId))
      drawButton(
        ui,
        "chart-station",
        "Station map",
        { x: 130, y: 12, w: 148, h: size },
        () => openStation(stationId),
        { icon: "map-pin", variant: "ghost", bare: true },
      );
    else if (reach > 0 && starsShown(nav) < 0.5)
      drawButton(
        ui,
        "chart-scan",
        "Scan · " + units(reach),
        { x: 130, y: 12, w: 136, h: size },
        () =>
          view.track(
            [ship.x, ship.y],
            (2 * (reach + 32)) / Math.max(1, Math.min(w - 100, h - 132)),
          ),
        {
          ...{ icon: "radar", variant: "ghost", bare: true },
          description:
            "Fit maximum scanner range. Dashed ring shows visual range.",
        },
      );
    if (nav.stars && starsShown(nav) > 0.5)
      drawStarLegend(ui, nav.stars, nav.starLook ?? "transit", 240, h - 34);
    // The scale bar, on a chip that stays readable over a planet.
    const bar = step / view.camera.scale;
    const pending = !survey?.ready && w > 510 ? "Survey pending" : "";
    const chip = {
      x: 12,
      y: h - 52,
      w:
        Math.max(bar, textWidth(ui, units(step), 13)) +
        20 +
        (pending ? textWidth(ui, pending, 13) + 18 : 0),
      h: 40,
    };
    c.fillStyle = alpha(MAP_PAPER, 0.8);
    c.fillRect(chip.x, chip.y, chip.w, chip.h);
    c.fillStyle = palette.muted;
    c.fillRect(22, h - 21, bar, 1);
    c.fillRect(22, h - 26, 1, 6);
    c.fillRect(22 + bar, h - 26, 1, 6);
    drawText(ui, units(step), 22, h - 47, { size: 13 });
    if (pending)
      drawText(ui, pending, chip.x + chip.w - 10, h - 41, {
        size: 13,
        align: "right",
        color: palette.muted,
      });
    const way = wayPanel(nav, ship);
    if (!way) return;
    const { box, label, facts, words, pilot } = way;
    drawPlate(ui, box, { accent: palette.gold });
    drawText(ui, label, box.x + 12, box.y + 9, {
      size: 15,
      color: palette.gold,
      width: words + 2,
    });
    drawText(ui, facts, box.x + 12, box.y + 31, { size: 13, width: words + 2 });
    let x = box.x + box.w - 10 - size;
    const y = box.y + (box.h - size) / 2;
    drawIconButton(
      ui,
      "chart-clear",
      "close",
      "Clear waypoint",
      { x, y, w: size, h: size },
      () => actions.waypoint?.(),
      { bare: true },
    );
    if (!nav.canPilot) return;
    x -= pilot + 6;
    drawButton(
      ui,
      "chart-pilot",
      nav.active ? "Cancel pilot" : "Autopilot",
      { x, y, w: pilot, h: size },
      togglePilot,
      {
        variant: nav.active ? "secondary" : "primary",
        hint: { action: "autopilot" },
      },
    );
  }

  /** The frame of the selected target, as in the world. */
  function drawChosen({ x, y }: Point, radius: number) {
    const c = ui.ctx,
      d = radius + 8,
      arm = Math.min(10, d * 0.6);
    c.save();
    c.strokeStyle = SELECTED_COLOR;
    c.lineWidth = 2;
    c.beginPath();
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      c.moveTo(x + sx * d, y + sy * (d - arm));
      c.lineTo(x + sx * d, y + sy * d);
      c.lineTo(x + sx * (d - arm), y + sy * d);
    }
    c.stroke();
    c.restore();
  }
  /** The chosen system: a panel beside the chart, on a phone the strip under it. */
  function drawStar(nav: Navigation) {
    const chart = nav.stars,
      facts = chart && star ? starFacts(chart, star) : undefined;
    if (!chart || !facts || starsShown(nav) < 0.5) return;
    const { system, way, brief } = facts,
      set = chart.goal === star,
      leave = () => {
        star = "";
        ui.invalidate();
      },
      enter = () =>
        view.focus(
          [system.x, system.y],
          (2.3 * system.radiusM) / Math.min(ui.width, ui.height),
        ),
      course =
        way && actions.starCourse
          ? () => actions.starCourse!(set ? undefined : system.id)
          : undefined;
    if (!ui.phone)
      return drawStarPanel(ui, chart, star, buttonSize(), {
        ...{ course, clear: course, enter, close: leave },
      });
    ui.phone.placeStrip(
      ui,
      nameText(system.name),
      [
        ...brief.map((label) => ({
          ...{ kind: "label" as const, id: label, plain: true },
          label,
        })),
        ...(course
          ? [
              {
                id: "course",
                label: set ? "CLEAR COURSE" : "SET COURSE",
                action: course,
              },
            ]
          : []),
        { id: "enter", label: "ZOOM IN", action: enter },
      ],
      leave,
      set ? "" : "course",
    );
  }
  function drawPlaceMenu(
    nav: Navigation,
    ship: Point,
    { targets, contacts, gravity }: Chart,
  ) {
    if (!menu) return;
    const requested = menu.id;
    const target = targets.find((t) => t.id === requested);
    if (requested && !target && !ui.phone) return dismiss();
    const id = target?.id;
    const point = target?.point ?? menu.point;
    const entries: MenuEntry[] = [];
    if (!target)
      entries.push({
        kind: "label",
        id: "place",
        label: units(point.x) + "  /  " + units(point.y),
        plain: true,
      });
    entries.push({
      kind: "label",
      id: "range",
      label: range(ship, point) + "   ·   " + bearing(ship, point),
      plain: true,
    });
    const lead =
      id?.startsWith("lead:") &&
      nav.leads?.find((one) => id === "lead:" + one.id);
    if (lead)
      entries.push(
        {
          ...{ kind: "label", id: "name", plain: true },
          label: nameText(lead.name),
        },
        {
          ...{ kind: "label", id: "area", plain: true },
          label: `Somewhere within ${units(lead.radiusM)}`,
        },
        ...(actions.openLead
          ? [
              {
                id: "lead",
                icon: iconPainter("search"),
                label: "What you know about it",
                action: () => {
                  close();
                  actions.openLead?.(lead.id);
                },
              },
            ]
          : []),
      );
    const scan = id && contacts.get(id);
    if (scan && takesSides(scan))
      entries.push({
        kind: "label",
        id: "faction",
        label: standing(scan),
        plain: true,
      });
    if (scan && scan.distant)
      entries.push({
        ...{ kind: "label", id: "rough", plain: true },
        label: "Only a rough place",
      });
    if (id === "station" && actions.sentinelWaypoint)
      entries.push({
        id: "approach",
        icon: iconPainter("waypoint"),
        label: "Set approach waypoint",
        action: actions.sentinelWaypoint,
      });
    else if (id?.startsWith("pubstation:") && actions.courseTo)
      entries.push({
        id: "course",
        icon: iconPainter("autopilot"),
        label: "Set course",
        action: () => actions.courseTo?.(id.slice("pubstation:".length)),
      });
    else if (id === "objective" && actions.courseTo)
      entries.push({
        id: "course",
        icon: iconPainter("autopilot"),
        label: "Set course",
        action: () => actions.courseTo?.({ x: point.x, y: point.y }),
      });
    else if (id === "goal") {
      if (nav.canPilot)
        entries.push({
          id: "pilot",
          icon: iconPainter("autopilot"),
          label: nav.active ? "Cancel autopilot" : "Autopilot",
          shortcut: "p",
          action: togglePilot,
        });
      entries.push({
        id: "clear",
        icon: iconPainter("close"),
        label: "Clear waypoint",
        action: () => actions.waypoint?.(),
      });
    } else if (id !== "ship" && id !== "you" && id !== "docked-ship")
      entries.push({
        id: "waypoint",
        icon: iconPainter("waypoint"),
        label: "Set waypoint",
        action: () => actions.waypoint?.({ x: point.x, y: point.y }),
      });
    const { scale } = view.camera,
      stationId = id?.startsWith("pubstation:")
        ? id.slice("pubstation:".length)
        : undefined;
    if (stationId && actions.stationMap?.knows(stationId))
      entries.push({
        id: "station-map",
        icon: iconPainter("map-pin"),
        label: "Station map",
        action: () => openStation(stationId),
      });
    entries.push(
      {
        id: "zoom",
        icon: iconPainter("zoom-in"),
        label: target?.nearby ? "Show nearby bodies" : "Zoom here",
        action: () => view.focus([point.x, point.y], scale / 5),
      },
      {
        id: "centre",
        icon: iconPainter("locate"),
        label: "Centre here",
        action: () =>
          id === "ship" || id === "you"
            ? view.track([point.x, point.y])
            : view.focus([point.x, point.y]),
      },
    );
    if (ui.phone) {
      const selected = id && spaceTargetId(id, nav);
      if (selected && actions.target)
        entries.unshift({
          id: "select",
          label: "Select target",
          action: () => {
            if (actions.target?.select(selected)) close();
          },
        });
      return ui.phone.placeStrip(
        ui,
        target ? nameText(target.name) : "This place",
        entries,
        () => {
          dismiss();
          ui.invalidate();
        },
      );
    }
    drawMenu(ui, MENU, entries, {
      title:
        (target ? nameText(target.name) : "This place") +
        (id?.startsWith("body:") && gravity.has(id.slice(5))
          ? " · Gravity"
          : ""),
      gap: 6,
      onClose: () => {
        menu = undefined;
      },
    });
  }

  /** `place`: opens there, so near that so many metres fill most of the screen. */
  function show(state: GameUIState, place?: Point & { across?: number }) {
    const nav = state.tactical;
    if (!nav || state.x === undefined || state.y === undefined) return;
    scope = nav.scope;
    shown = { characterId: nav.characterId, systemId: nav.systemId };
    reduced = state.reducedMotion;
    const { x, y } = state;
    left ??= actions.chartView?.read();
    // Another system or character has other places: start at the own ship.
    const last =
      left?.characterId === shown.characterId &&
      left.systemId === shown.systemId
        ? left
        : undefined;
    if (!last) {
      view.start({ x, y, scale: 0.12 });
      view.track([x, y], CLOSE, 440);
    } else if (last.on === "ship") {
      view.start({ x, y, scale: last.scale });
      view.track([x, y], last.scale);
    } else {
      view.start({ x: last.x, y: last.y, scale: last.scale });
      if (last.on === "all") view.fit();
    }
    if (place)
      view.focus(
        [place.x, place.y],
        Math.max(
          CLOSE,
          (place.across ?? 0) / (Math.min(ui.width, ui.height) * 0.6),
        ),
      );
    survey = actions.chart?.(nav.characterId, nav.systemId, () =>
      ui.invalidate(),
    );
    ui.modal = true;
    ui.invalidate();
  }

  return {
    get open() {
      return !!scope;
    },
    close,
    revision,
    /** What of the open chart differs between two states: all of it, only distances in words, or
     * nothing that anybody could see. */
    differs(prev: GameUIState, next: GameUIState) {
      return !visualStateEqual(looks(prev), looks(next))
        ? "chart"
        : distances(prev) !== distances(next)
          ? "words"
          : undefined;
    },
    togglePilot,
    show,
    scroll(delta: number, x: number, y: number) {
      if (delta && Number.isFinite(delta))
        view.zoom(1.4 ** clamp(delta / 100, -2, 2), { x, y });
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
      if (nav.systemId !== shown.systemId) {
        close();
        show(state);
      }
      ui.modal = true;
      // How old something is stands in words too.
      ui.wake(10_000);
      const ship = { x: state.x, y: state.y },
        own = onPixel(ship),
        goal = nav.waypoint,
        r = { x: 0, y: 0, w: ui.width, h: ui.height };
      let chart!: Chart,
        step = 1,
        beacon: Rect | undefined;
      let labels = new Map<string, Rect>();
      const drawStars = (
        nav: Navigation,
        state: GameUIState,
        { project }: Chart,
        share: number,
      ) => {
        const drawn = drawStarChart(ui, r, nav.stars!, project, {
          look: nav.starLook ?? "transit",
          selected: star,
          share,
          ship: { ...ship, heading: state.heading ?? 0 },
          portrait,
        });
        stars = drawn.placed;
        // The mouse finds the star nearest to it. Keys and a controller go from star to star.
        if (share > 0.5)
          for (const { system, at, r: size } of stars) {
            const id = "star-at-" + system.id,
              spot = {
                x: at.x - size,
                y: at.y - size,
                w: size * 2,
                h: size * 2,
              };
            if (ui.keyboard && ui.focus === id)
              drawGlassFocusRing(ui, spot, { inset: -10 });
            pushControl(ui, {
              id,
              label: nameText(system.name),
              rect: keyboardOnly(spot),
              action: () => {
                star = system.id;
                ui.invalidate();
              },
            });
          }
        labels = writeNames(
          ui,
          drawn.names,
          [
            ...drawn.signs,
            ...(ui.phone
              ? ui.phone.chartReserved(ui, !!star)
              : star
                ? [
                    {
                      x: ui.width - STAR_PANEL_W,
                      y: 0,
                      w: STAR_PANEL_W,
                      h: ui.height,
                    },
                  ]
                : []),
          ],
          starSides,
        );
      };
      const chosenId = () =>
        state.objectDetails?.target
          ? state.objectDetails.placementId
          : undefined;
      const choose = (
        point: Point,
        x: number,
        y: number,
        anywhere: boolean,
      ) => {
        const inside = (b: Rect | undefined) =>
          !!b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
        const away = (t: Named) => Math.hypot(t.pixel.x - x, t.pixel.y - y);
        if (starsShown(nav) > 0.5) {
          const near = stars
            .map((one) => ({
              id: one.system.id,
              far: Math.hypot(one.at.x - x, one.at.y - y) - one.r,
            }))
            .sort((a, b) => a.far - b.far)[0];
          const named = [...labels].find(([, box]) => inside(box))?.[0];
          star = named?.startsWith("system:")
            ? named.slice(7)
            : near && near.far < 22
              ? near.id
              : "";
          ui.invalidate();
          return;
        }
        // A gate or a station is drawn over the planet it stands at.
        const under = (t: Named) =>
            /^(body|field|lead):/.test(t.id) || isRock(chart.contacts.get(t.id))
              ? 1
              : 0,
          near = chart.targets
            .filter((t) => away(t) <= t.radius + 5)
            .sort((a, b) => under(a) - under(b) || away(a) - away(b)),
          // Another click on the same spot takes what lies under it.
          last = near.findIndex((t) => spaceTargetId(t.id, nav) === chosenId());
        const hit =
          chart.targets.find((t) => inside(labels.get(t.id))) ??
          (inside(beacon)
            ? chart.targets.find((t) => t.id === "station")
            : near[anywhere ? 0 : (last + 1) % near.length]);
        if (!hit && !anywhere && !ui.phone) return;
        // The window of the target has the way there; the menu stays on the other button.
        const target = !anywhere && hit && spaceTargetId(hit.id, nav);
        if (target && actions.target?.select(target)) return dismiss();
        menu = { point: ui.phone && hit ? hit.point : point, id: hit?.id };
        if (ui.phone) {
          ui.invalidate();
          return;
        }
        openMenu(ui, MENU, { x, y, w: 1, h: 1 });
      };
      if (
        ui.phone &&
        menu &&
        (menu.framed?.w !== r.w || menu.framed.h !== r.h)
      ) {
        const scale = menu.framed?.scale ?? view.camera.scale;
        const camera = ui.phone.selectionCamera(
          ui.phone.room(ui),
          r,
          ship,
          menu.point,
          scale,
        );
        menu.framed = { w: r.w, h: r.h, scale };
        view.start({
          ...camera,
          scale: Math.min(camera.scale, CHART_LIMITS[1]),
        });
      }
      view.draw(
        r,
        { bounds: bounds(state, ship, goal) },
        {
          follow: [own.x, own.y],
          // The status line and the waypoint panel lie under the tools.
          tools: ui.phone
            ? false
            : { bare: true, bottom: ui.width >= 780 ? 0 : 52 },
          onPlace: ([px, py], x, y) => choose({ x: px, y: py }, x, y, false),
          onMenu: ([px, py], x, y) => choose({ x: px, y: py }, x, y, true),
          under: (frame) => {
            written = [];
            names = [];
            chart = read(state, ship, own, goal, frame);
            const { scale } = frame.camera,
              c = ui.ctx;
            const share = starsShown(nav);
            survey?.focus(frame.camera.x, frame.camera.y);
            const wells = chartWells(
              chart.destinations,
              chart.project,
              r,
              scale,
            );
            // Reserve the wider of Scan and Station map, even while the survey loads.
            // A top label starts 6 px after its line and can use 78 px before Close.
            step = drawChartGrid(
              ui,
              r,
              { ...frame.camera },
              share < 0.5 ? survey : undefined,
              share < 0.5 ? wells : [],
              {
                left: ui.phone ? 216 + 126 : 130 + 148,
                right: 6 + 78 + 8 + 98 + 12,
                stars: share > 0,
              },
            );
            if (share >= 0.5) return;
            c.save();
            c.globalAlpha = Math.max(0, 1 - share * 2);
            const paths = orbits(chart.destinations, chart.project, r, scale);
            drawOrbits(c, paths, wells);
            c.lineWidth = 1;
            if (!paths.length)
              for (let i = 1; i <= 4; i++)
                ring(
                  chart.pixel,
                  (i * step) / scale,
                  alpha(palette.blue, 0.26),
                );
            drawFields(ui, r, nav.fields ?? [], chart.project, {
              ...frame.camera,
            });
            written.push(...drawHarms(ui, nav.harms ?? [], chart.project));
            drawLeadAreas(ui, r, nav.leads ?? [], chart.project, scale);
            drawRadiation(chart);
            drawReach(state, own, chart);
            drawPings(chart);
            for (const mark of chart.marks)
              if (chart.gravity.has(mark.id))
                ring(mark.pixel, mark.radius + 4, alpha(palette.green, 0.73));
            c.restore();
          },
          over: (frame) => {
            const share = starsShown(nav);
            stars = [];
            if (share > 0) {
              drawStars(nav, state, chart, share);
              if (share >= 0.5) return;
              ui.ctx.save();
              ui.ctx.globalAlpha = Math.max(0, 1 - share * 2);
            }
            const c = ui.ctx,
              { marks, targets, contacts, project, pixel, helm } = chart;
            drawBodies(ui, marks, portrait);
            for (const { id, name, nearby, pixel, radius } of marks)
              names.push({
                ...{ id: "body:" + id, rank: NAME_RANK.body, first: "under" },
                ...{ at: pixel, gap: radius + 10, width: 110 },
                lines: [
                  {
                    words: nameText(name) + (nearby ? "  +" + nearby : ""),
                    size: 13,
                  },
                ],
              });
            if (goal) {
              const legs = nav.legs ?? [],
                worldPts = [ship, ...legs, goal],
                screenPts = [pixel, ...legs.map(project), project(goal)];
              c.beginPath();
              c.moveTo(screenPts[0]!.x, screenPts[0]!.y);
              for (let i = 1; i < screenPts.length; i++)
                c.lineTo(screenPts[i]!.x, screenPts[i]!.y);
              c.setLineDash([8, 6]);
              c.strokeStyle = palette.gold;
              c.lineWidth = 1.6;
              c.stroke();
              c.setLineDash([]);
              if (screenPts.length > 2) {
                c.fillStyle = palette.gold;
                for (let i = 1; i < screenPts.length - 1; i++) {
                  const pt = screenPts[i]!;
                  c.beginPath();
                  c.arc(pt.x, pt.y, 3.5, 0, Math.PI * 2);
                  c.fill();
                }
              }
              const wayBox = !ui.phone ? wayPanel(nav, ship)?.box : undefined;
              const safe: Rect = ui.phone
                ? (() => {
                    const [top, right, bottom] = ui.phone.chartReserved(
                      ui,
                      !!menu,
                    );
                    const y = top.y + top.h + 4,
                      maxX = right.x - 4,
                      maxY = bottom.y - 4;
                    return {
                      x: 8,
                      y,
                      w: Math.max(0, maxX - 8),
                      h: Math.max(0, maxY - y),
                    };
                  })()
                : (() => {
                    const topY =
                        wayBox && wayBox.y < ui.height / 2
                          ? wayBox.y + wayBox.h + 4
                          : 58,
                      botY =
                        wayBox && wayBox.y >= ui.height / 2
                          ? wayBox.y - 4
                          : ui.height - 58;
                    return {
                      x: 12,
                      y: topY,
                      w: Math.max(0, ui.width - 24),
                      h: Math.max(0, botY - topY),
                    };
                  })();
              const totalDist = routeDistance(ship, goal, legs),
                totalText = nav.eta
                  ? `${units(totalDist)} · ${nav.eta}`
                  : units(totalDist),
                fontSize = ui.phone ? 14 : 13;
              if (screenPts.length === 2) {
                pushSegmentLabel(
                  "route-total",
                  totalText,
                  screenPts[0]!,
                  screenPts[1]!,
                  safe,
                  {
                    rank: NAME_RANK.route,
                    startPad: 26,
                    endPad: 18,
                    fractions: [
                      0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82, 0.1,
                      0.9,
                    ],
                    size: fontSize,
                    color: palette.gold,
                  },
                );
              } else {
                const lastA = screenPts[screenPts.length - 2]!,
                  lastB = screenPts[screenPts.length - 1]!;
                const placedTotal = pushSegmentLabel(
                  "route-total",
                  totalText,
                  lastA,
                  lastB,
                  safe,
                  {
                    rank: NAME_RANK.route,
                    startPad: 12,
                    endPad: 18,
                    fractions: [0.76, 0.64, 0.5, 0.36, 0.88, 0.22],
                    size: fontSize,
                    color: palette.gold,
                  },
                );
                if (
                  !placedTotal &&
                  lastB.x >= safe.x &&
                  lastB.x <= safe.x + safe.w &&
                  lastB.y >= safe.y &&
                  lastB.y <= safe.y + safe.h
                ) {
                  names.push({
                    id: "route-total",
                    rank: NAME_RANK.route,
                    at: lastB,
                    gap: 18,
                    width: Math.max(
                      240,
                      Math.ceil(textWidth(ui, totalText, fontSize)) + 4,
                    ),
                    backdrop: alpha(MAP_PAPER, 0.84),
                    lines: [
                      { words: totalText, size: fontSize, color: palette.gold },
                    ],
                  });
                }
                for (let i = 0; i < screenPts.length - 1; i++) {
                  const legDist = Math.hypot(
                      worldPts[i + 1]!.x - worldPts[i]!.x,
                      worldPts[i + 1]!.y - worldPts[i]!.y,
                    ),
                    legEta = nav.legEtas?.[i],
                    legText = legEta
                      ? `${units(legDist)} · ${legEta}`
                      : units(legDist);
                  pushSegmentLabel(
                    "route-leg-" + i,
                    legText,
                    screenPts[i]!,
                    screenPts[i + 1]!,
                    safe,
                    {
                      rank: NAME_RANK.route + 0.5,
                      startPad: i === 0 ? 26 : 12,
                      endPad: i === screenPts.length - 2 ? 18 : 12,
                      fractions: [0.5, 0.38, 0.62, 0.26, 0.74],
                      size: ui.phone ? 13 : 12,
                      color: alpha(palette.gold, 0.88),
                      minExtra: 16,
                    },
                  );
                }
              }
            }
            const { station, faction } = chart;
            if (station && faction)
              beacon = drawStationBeacon(
                ui,
                r,
                { ...frame.camera },
                station,
                faction,
                goal ? [pixel, helm, project(goal)] : [pixel, helm],
                actions.chartHull?.("sentinel"),
              );
            const seen = targets.flatMap(({ id, pixel }) => {
                const q = contacts.get(id);
                return q ? [{ id, pixel, q, rock: isRock(q) }] : [];
              }),
              rocks = seen.filter(({ rock }) => rock);
            for (const { id, pixel, q, rock } of [
              ...rocks,
              ...seen.filter(({ rock }) => !rock),
            ]) {
              drawContact(q, pixel, project(q));
              if (rock && rocks.length > NAMED_ROCKS) continue;
              // At orbital scale nearby ships share a few pixels. Keep their marks selectable.
              if (
                frame.camera.scale > 100 &&
                takesSides(q) &&
                menu?.id !== id &&
                !(chosenId() && spaceTargetId(id, nav) === chosenId())
              )
                continue;
              names.push({
                ...{ id, at: pixel, gap: 21, width: 164 },
                rank: takesSides(q) ? NAME_RANK.ship : NAME_RANK.find,
                light: contactShare(contactLook(q)),
                lines: [
                  { words: q.name, name: true, size: 14 },
                  ...(takesSides(q)
                    ? [{ words: standing(q), size: 13, color: contactTone(q) }]
                    : []),
                ],
              });
            }
            drawFieldNames(chart);
            drawPublicStations(state, chart, ship);
            drawLeadSigns(chart);
            const chosen = chosenId();
            const mark =
              chosen &&
              targets.find((t) => spaceTargetId(t.id, nav) === chosen);
            if (mark) drawChosen(mark.pixel, mark.radius);
            if (state.letGo) drawLetGo(state.letGo, chart);
            const finds = findsInView(chartFinds(nav.finds), chart);
            drawFinds(finds);
            if (goal) drawGoal(goal, chart, beacon);
            drawObjective(chart, ship);
            drawHelm(state, chart);
            drawLeadNames(chart, nav.leads ?? []);
            if (sides.scale !== frame.camera.scale) {
              sides.scale = frame.camera.scale;
              sides.of.clear();
            }
            const signs = [
              ...written,
              ...(beacon ? [beacon] : []),
              ...(ui.phone
                ? ui.phone.chartReserved(ui, !!menu)
                : goal
                  ? [wayPanel(nav, ship)!.box]
                  : []),
              // The name of a field is its only sign. A planet may be larger than the chart.
              ...targets.flatMap(({ id, pixel: { x, y }, radius }) => {
                const r = id.startsWith("body:")
                  ? Math.min(radius, 48)
                  : radius;
                return id.startsWith("field:")
                  ? []
                  : [{ x: x - r, y: y - r, w: r * 2, h: r * 2 }];
              }),
            ];
            const words = writeNames(ui, names, signs, sides.of);
            if (share > 0) ui.ctx.restore();
            else labels = words;
          },
        },
      );
      if (ui.phone) {
        // Orbits and moving bodies pass behind the fixed controls.
        const c = ui.ctx,
          edge = ui.phone.room(ui).y + 48,
          shade = c.createLinearGradient(0, edge - 12, 0, edge + 18);
        shade.addColorStop(0, alpha(MAP_PAPER, 0.9));
        shade.addColorStop(1, alpha(MAP_PAPER, 0));
        c.fillStyle = shade;
        c.fillRect(0, 0, ui.width, edge + 18);
        const stationId = nav.onStation?.stationId,
          reach = Math.max(
            0,
            ...(survey?.scanner?.arcs.map((a) => a.rangeM) ?? []),
          );
        ui.phone.chartHeader(ui, {
          close,
          home: () => view.track([ship.x, ship.y], CLOSE),
          onFoot: !!nav.onStation,
          station:
            stationId && actions.stationMap?.knows(stationId)
              ? () => openStation(stationId)
              : undefined,
          stars:
            nav.stars && nav.stars.systems.length > 1
              ? {
                  shown: starsShown(nav) > 0.5,
                  toggle: () => {
                    const all = starsShown(nav) <= 0.5;
                    star = "";
                    if (all) {
                      view.start({ ...view.camera, scale: 7e5 });
                      view.fitBounds(allStars(nav.stars!));
                    } else view.track([ship.x, ship.y], 1.6e5);
                  },
                }
              : undefined,
          scan:
            reach && starsShown(nav) < 0.5
              ? () =>
                  view.track(
                    [ship.x, ship.y],
                    (2 * (reach + 32)) /
                      Math.max(1, Math.min(ui.width - 100, ui.height - 132)),
                  )
              : undefined,
          goal: goal
            ? units(routeDistance(ship, goal, nav.legs)) +
              " · " +
              bearing(ship, goal)
            : undefined,
          goalDist: goal
            ? units(routeDistance(ship, goal, nav.legs))
            : undefined,
          goalBearing: goal ? bearing(ship, goal) : undefined,
          goalEta: goal ? nav.eta : undefined,
          goalStage: goal ? nav.stage : undefined,
          pilot: nav.canPilot ? togglePilot : undefined,
          active: nav.active,
          clear: () => actions.waypoint?.(),
          selected: !!menu || (!!star && starsShown(nav) > 0.5),
          scale: units(step),
          zoom: view.zoom,
          fit: view.fit,
        });
      } else drawCommands(state, nav, ship, step);
      if (starsShown(nav) > 0.5) {
        dismiss();
        drawStar(nav);
      } else drawPlaceMenu(nav, ship, chart);
      return true;
    },
  };
}
