/** The chart of the star systems that this character knows, and the jump lanes between them (#3145). It
 * is the same map in the same metres, seen from further away: the caller fades one into the other.
 * Only what the server sent is here. Nothing says that there could be more. */
import {
  celestialAsset,
  portraitRadiusFraction,
} from "@sidereal/content/celestial-assets";
import { starRoute, type StarRoute } from "@sidereal/sim/star-route";
import { buttonWidth, drawButton, drawIconButton } from "./kit/display/button";
import { drawStageShade } from "./kit/display/stage-shade";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { alpha, drawText, nameText, textWidth } from "./kit/display/text";
import { MAP_PAPER } from "./kit/data/map-view";
import type { GameUIState } from "./index";
import type { Rect } from "./layout";
import type { ChartName } from "./tactical-map-names";
import { palette, type CanvasUI } from "./toolkit";

type Point = { x: number; y: number };
/** watch: the Common Watch keeps order. wild: nobody does. */
export type StarLaw = "watch" | "wild";
export interface ChartedSystem extends Point {
  readonly id: string;
  readonly name: string;
  readonly radiusM: number;
  readonly law: StarLaw;
  /** Its planets, once this character has been there. The map shows them when it is near enough. */
  readonly bodies?: GameUIState["destinations"];
  /** Which star it is, as `celestial-assets` names it. */
  readonly star?: string;
  /** What belongs to the player there. */
  readonly ships?: readonly string[];
  readonly stations?: readonly string[];
}
export interface ChartedLane {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly law: StarLaw;
  readonly seconds: number;
  /** For the ship at hand. Left out: no ship. */
  readonly fare?: number;
  /** They know only the gate at `from`: nobody knows from here where to fly in at the other end. */
  readonly oneWay?: boolean;
  /** Why this ship cannot use it now, in a few words. */
  readonly shut?: string;
}
export interface StarChart {
  readonly systems: readonly ChartedSystem[];
  readonly lanes: readonly ChartedLane[];
  readonly here: string;
  /** The system the player set a course to. */
  readonly goal?: string;
}
/** The live map uses transit. Review fixtures can compare the earlier designs. */
export type StarLook = "lanes" | "transit" | "realms";

const law = {
  watch: () => palette.blue,
  /** The light of a wild gate itself. The red of the interface is too near to pink beside blue. */
  wild: () => "#ff7c3f",
};
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** 0: the inside of a system. 1: only the chart of the stars. `scale` in metres for a pixel. */
export function starShare(scale: number, radiusM = 76e6) {
  const across = (2 * radiusM) / scale,
    t = clamp01(Math.log(520 / across) / Math.log(520 / 250));
  return t * t * (3 - 2 * t);
}
export const wayTo = <Lane extends ChartedLane>(
  chart: { readonly lanes: readonly Lane[]; readonly here: string },
  to: string,
) =>
  starRoute(
    chart.lanes.filter(({ shut }) => !shut),
    chart.here,
    to,
  );

interface Placed {
  readonly system: ChartedSystem;
  readonly at: Point;
  /** Half the size of its star on the screen. */
  readonly r: number;
}
export type PlacedStars = readonly Placed[];
/** Stars are signs: smaller where many stand together, never so small that they are lost. */
export function placeStars(
  chart: StarChart,
  project: (p: Point) => Point,
  look: StarLook,
  small = false,
): PlacedStars {
  const at = chart.systems.map(project);
  let near = Infinity;
  at.forEach((a, i) => {
    for (const b of at.slice(i + 1))
      near = Math.min(near, Math.hypot(a.x - b.x, a.y - b.y));
  });
  const most = look === "transit" ? 17 : look === "realms" || small ? 20 : 30,
    // On a phone many of them get close: rather small than one over the other.
    r = Math.max(5, Math.min(most, near * 0.2));
  return chart.systems.map((system, i) => ({ system, at: at[i]!, r }));
}

type Ray = readonly Point[];
const mix = (a: Point, b: Point, t: number) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
/** The way of a lane on the screen. Two lanes between the same systems run beside each other. */
function lanePath(
  a: Placed,
  b: Placed,
  aside: number,
  look: StarLook,
): { points: Ray; middle: Point } {
  const long = Math.hypot(b.at.x - a.at.x, b.at.y - a.at.y) || 1,
    nx = (a.at.y - b.at.y) / long,
    ny = (b.at.x - a.at.x) / long;
  if (look === "transit") {
    // Straight, then a slant of 45 degrees, then straight: as on the plan of a railway.
    const shift = aside * 11,
      p = { x: a.at.x + nx * shift, y: a.at.y + ny * shift },
      q = { x: b.at.x + nx * shift, y: b.at.y + ny * shift },
      dx = q.x - p.x,
      dy = q.y - p.y,
      slant = Math.min(Math.abs(dx), Math.abs(dy)),
      flat = Math.abs(dx) > Math.abs(dy),
      half = (Math.max(Math.abs(dx), Math.abs(dy)) - slant) / 2,
      first = flat
        ? { x: p.x + Math.sign(dx) * half, y: p.y }
        : { x: p.x, y: p.y + Math.sign(dy) * half },
      second = {
        x: first.x + Math.sign(dx) * slant,
        y: first.y + Math.sign(dy) * slant,
      };
    // A slant of a few pixels would look like a kink.
    if (slant < 16) return { points: [p, q], middle: mix(p, q, 0.5) };
    return { points: [p, first, second, q], middle: mix(first, second, 0.5) };
  }
  const bow = aside * Math.min(46, long * 0.16),
    turn = { x: nx * bow, y: ny * bow },
    // Each gate stands for itself also where two lanes begin.
    apart = { x: nx * aside * 9, y: ny * aside * 9 },
    ends = (p: Point) => ({ x: p.x + apart.x, y: p.y + apart.y }),
    from = ends(mix(a.at, b.at, Math.min(0.4, (a.r + 13) / long))),
    to = ends(mix(b.at, a.at, Math.min(0.4, (b.r + 13) / long))),
    steps = aside ? 24 : 1,
    points = Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps,
        p = mix(from, to, t),
        up = 4 * t * (1 - t);
      return { x: p.x + turn.x * up, y: p.y + turn.y * up };
    });
  return {
    points,
    middle: aside ? points[12]! : mix(from, to, 0.5),
  };
}
function trace(c: CanvasRenderingContext2D, points: Ray, round = 0) {
  c.beginPath();
  points.forEach((p, i) => {
    const next = points[i + 1];
    if (!i) c.moveTo(p.x, p.y);
    else if (round && next) {
      const before = points[i - 1]!,
        room = Math.min(
          round,
          Math.hypot(p.x - before.x, p.y - before.y) / 2,
          Math.hypot(p.x - next.x, p.y - next.y) / 2,
        );
      c.arcTo(p.x, p.y, next.x, next.y, room);
    } else c.lineTo(p.x, p.y);
  });
}

/** What a system rules on the chart: nearer to it than to any other known one, and not beyond `reach`. */
export function realmOf(
  { at }: Placed,
  all: PlacedStars,
  reach: number,
): Point[] {
  let edge: Point[] = Array.from({ length: 72 }, (_, i) => {
    const a = (i / 72) * Math.PI * 2;
    return { x: at.x + Math.cos(a) * reach, y: at.y + Math.sin(a) * reach };
  });
  for (const { at: other } of all) {
    const dx = other.x - at.x,
      dy = other.y - at.y,
      far = Math.hypot(dx, dy);
    if (!far || far > reach * 2) continue;
    // Three pixels of dark between two realms.
    const line = far / 2 - 1.5,
      over = (p: Point) => ((p.x - at.x) * dx + (p.y - at.y) * dy) / far - line,
      cut: Point[] = [];
    edge.forEach((p, i) => {
      const q = edge[(i + 1) % edge.length]!,
        a = over(p),
        b = over(q);
      if (a <= 0) cut.push(p);
      if (a <= 0 !== b <= 0) cut.push(mix(p, q, a / (a - b)));
    });
    edge = cut;
  }
  return edge;
}

/** How far a point stands from a piece of a lane. */
function fromLine(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    n = dx * dx + dy * dy,
    t = n ? clamp01(((p.x - a.x) * dx + (p.y - a.y) * dy) / n) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
const minutes = (s: number) =>
  s < 90 ? `${Math.round(s)} s` : `${+(s / 60).toFixed(1)} min`;
const price = (fare: number | undefined) =>
  fare === undefined ? "" : fare ? `${fare.toLocaleString("en")} cr` : "Free";
export const laneFacts = ({ seconds, fare, shut }: ChartedLane) =>
  shut ?? [minutes(seconds), price(fare)].filter(Boolean).join("  ·  ");
export const lawWords = (kind: StarLaw) =>
  kind === "watch" ? "Watch Space" : "Lawless Space";

export interface StarChartView {
  readonly look: StarLook;
  readonly selected?: string;
  /** 0 to 1: how far the inside of the system has given way to the chart. */
  readonly share?: number;
  /** The own ship, where it really is, and where its bow points (degrees). */
  readonly ship?: Point & { heading: number };
  readonly portrait: (
    id: string,
    radius: number,
    half: number,
  ) => CanvasImageSource | undefined;
}
/** Paints the chart. Gives the words that still need a free place, and the signs that they must not cover. */
export function drawStarChart(
  ui: CanvasUI,
  r: Rect,
  chart: StarChart,
  project: (p: Point) => Point,
  view: StarChartView,
) {
  const c = ui.ctx,
    { look, selected } = view,
    placed = placeStars(chart, project, look, !!ui.phone),
    tight = !!placed[0] && placed[0].r < 11,
    byId = new Map(placed.map((p) => [p.system.id, p])),
    names: ChartName[] = [],
    signs: Rect[] = [],
    { share = 1 } = view,
    // The star stays all the way; lanes and names come when the planets have gone.
    late = clamp01(share * 2 - 1),
    meant = selected || chart.goal,
    way: StarRoute<ChartedLane> | undefined =
      meant && meant !== chart.here ? wayTo(chart, meant) : undefined,
    onWay = new Set(way?.lanes.map(({ id }) => id)),
    known = new Set(chart.lanes.flatMap(({ from, to }) => [from, to]));
  known.add(chart.here);
  c.save();
  c.globalAlpha *= late;
  let reach = 0;
  if (look === "realms") {
    // As wide as half the way to the neighbours, so that the realms of a dense chart touch.
    for (const a of placed) {
      const near = Math.min(
        ...placed
          .filter((b) => b !== a)
          .map((b) => Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y)),
      );
      if (Number.isFinite(near)) reach = Math.max(reach, near);
    }
    // Never so wide that a realm at the edge runs off the screen.
    reach = Math.max(
      (placed[0]?.r ?? 0) * 2.1,
      Math.min(
        reach ? reach * 0.62 : 112,
        112,
        Math.min(r.w, r.h) * (placed.length > 8 ? 0.11 : 0.15),
      ),
    );
    for (const one of placed) {
      const tone = law[one.system.law](),
        on = one.system.id === selected;
      trace(c, realmOf(one, placed, reach));
      c.closePath();
      c.fillStyle = alpha(tone, on ? 0.42 : 0.24);
      c.fill();
      c.lineWidth = on ? 2.5 : 1.25;
      c.strokeStyle = alpha(tone, on ? 1 : 0.75);
      c.stroke();
    }
  }
  // Lanes: first the ordinary ones, then the way ahead over them.
  const pairs = new Map<string, number>(),
    many = new Map<string, number>(),
    pairOf = ({ from, to }: ChartedLane) => [from, to].sort().join("|");
  for (const lane of chart.lanes)
    many.set(pairOf(lane), (many.get(pairOf(lane)) ?? 0) + 1);
  const drawn = chart.lanes.flatMap((lane) => {
    const a = byId.get(lane.from),
      b = byId.get(lane.to),
      pair = pairOf(lane),
      index = pairs.get(pair) ?? 0,
      turned = lane.from > lane.to ? -1 : 1;
    pairs.set(pair, index + 1);
    if (!a || !b) return [];
    const total = many.get(pair)!,
      aside = total > 1 ? (index - (total - 1) / 2) * 2 * turned : 0;
    return [{ lane, a, b, ...lanePath(a, b, aside, look) }];
  });
  c.save();
  c.lineCap = "round";
  c.lineJoin = "round";
  for (const pass of [false, true])
    for (const { lane, points } of drawn) {
      if (onWay.has(lane.id) !== pass) continue;
      const tone = pass ? palette.gold : law[lane.law]();
      if (look === "transit") {
        trace(c, points, 18);
        c.setLineDash([]);
        c.lineWidth = pass ? 13 : 9;
        c.strokeStyle = MAP_PAPER;
        c.stroke();
        c.lineWidth = pass ? 8 : 5;
        c.strokeStyle = lane.shut ? alpha(tone, 0.45) : tone;
        c.setLineDash(lane.shut ? [2, 11] : []);
        c.stroke();
        if (lane.law === "wild" && !pass && !lane.shut) {
          // A gap in the middle of the band: also told apart without its colour.
          c.lineWidth = 1.6;
          c.strokeStyle = MAP_PAPER;
          c.stroke();
        }
      } else {
        trace(c, points);
        c.setLineDash(
          lane.shut ? [2, 9] : lane.law === "wild" && !pass ? [11, 7] : [],
        );
        if (pass) {
          c.lineWidth = 9;
          c.strokeStyle = alpha(palette.gold, 0.22);
          c.stroke();
        }
        c.lineWidth = pass ? 3.5 : look === "realms" ? 2 : 2.4;
        c.strokeStyle = pass
          ? palette.gold
          : look === "realms"
            ? alpha(palette.text, lane.shut ? 0.5 : 0.92)
            : alpha(tone, lane.shut ? 0.6 : 0.95);
        c.stroke();
        c.setLineDash([]);
        // A gate at each end: a short bar across the way.
        const from = points[0]!,
          to = points.at(-1)!;
        if (tight) continue;
        for (const [p, q] of [
          [from, points[1]!],
          [to, points.at(-2)!],
        ] as const) {
          signs.push({ x: p.x - 8, y: p.y - 8, w: 16, h: 16 });
          const turn = Math.atan2(q.y - p.y, q.x - p.x);
          c.save();
          c.translate(p.x, p.y);
          c.rotate(turn);
          c.lineWidth = pass ? 3.5 : 3;
          c.beginPath();
          c.moveTo(0, -6);
          c.lineTo(0, 6);
          c.stroke();
          c.restore();
        }
      }
    }
  c.setLineDash([]);
  c.restore();
  // Words stand beside a lane, not on it.
  for (const { points } of tight ? [] : drawn)
    points.slice(1).forEach((q, i) => {
      const p = points[i]!,
        n = Math.max(1, Math.round(Math.hypot(q.x - p.x, q.y - p.y) / 9));
      for (let k = 0; k <= n; k++) {
        const { x, y } = mix(p, q, k / n);
        signs.push({ x: x - 3, y: y - 3, w: 6, h: 6 });
      }
    });
  const free = (p: Point, room: number) =>
    drawn.every(({ points }) =>
      points.slice(1).every((q, i) => fromLine(p, points[i]!, q) > room),
    );
  const dense = placed.length > 1 && placed[0]!.r < 24 && placed.length > 8;
  for (const { lane, a, b, middle } of drawn) {
    const own = lane.from === chart.here || lane.to === chart.here,
      long = Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y);
    // The facts of the ways from here, and of the way that is meant. The rest would only be noise.
    if (!(onWay.has(lane.id) || (own && !way)) || long < 96) continue;
    // Where the realms touch, their borders lie in the way of the words.
    if (look === "realms" && placed.length > 8) continue;
    // Beside a second lane as near as the own one, the words would belong to either.
    if (
      drawn.some(
        ({ lane: other, points }) =>
          other !== lane &&
          pairOf(other) !== pairOf(lane) &&
          points.slice(1).some((q, i) => fromLine(middle, points[i]!, q) < 84),
      )
    )
      continue;
    names.push({
      ...{ id: "lane:" + lane.id, rank: 4, at: middle, gap: 12, width: 190 },
      lines: [
        {
          ...{ words: laneFacts(lane), size: 14 },
          color: onWay.has(lane.id) ? palette.gold : palette.text,
        },
      ],
    });
  }
  c.restore();
  // Stars.
  c.save();
  c.globalAlpha *= clamp01(share * 4);
  for (const { system, at, r: size } of placed) {
    const own = system.id === chart.here,
      on = system.id === selected,
      goal = system.id === chart.goal,
      cut = !known.has(system.id),
      tone = law[system.law]();
    if (
      at.x < r.x - 80 ||
      at.x > r.x + r.w + 80 ||
      at.y < r.y - 80 ||
      at.y > r.y + r.h + 80
    )
      continue;
    c.save();
    if (look === "transit") {
      c.beginPath();
      c.arc(at.x, at.y, size, 0, Math.PI * 2);
      c.fillStyle = own ? palette.green : cut ? MAP_PAPER : palette.text;
      c.fill();
      c.lineWidth = Math.max(3, size * 0.32);
      c.strokeStyle = own ? MAP_PAPER : cut ? palette.muted : MAP_PAPER;
      c.setLineDash(cut ? [4, 5] : []);
      c.stroke();
      if (own || on || goal) {
        c.setLineDash([]);
        c.beginPath();
        c.arc(at.x, at.y, size + 6, 0, Math.PI * 2);
        c.lineWidth = 2.5;
        c.strokeStyle = own ? palette.green : palette.gold;
        c.stroke();
      }
    } else {
      const asset = system.star ? celestialAsset(system.star) : undefined,
        half = asset ? size / portraitRadiusFraction(asset.id) : size,
        image = asset && view.portrait(asset.id, size, half);
      c.beginPath();
      c.arc(at.x, at.y, size + 5, 0, Math.PI * 2);
      c.fillStyle = MAP_PAPER;
      if (look === "realms") c.fill();
      if (image)
        c.drawImage(image, at.x - half, at.y - half, half * 2, half * 2);
      else {
        c.beginPath();
        c.arc(at.x, at.y, size * 0.7, 0, Math.PI * 2);
        c.fillStyle = palette.text;
        c.fill();
      }
      c.beginPath();
      c.arc(at.x, at.y, size + 6, 0, Math.PI * 2);
      c.lineWidth = own || on || goal ? 2.6 : 1.8;
      c.setLineDash(cut ? [3, 6] : []);
      c.strokeStyle = own
        ? palette.green
        : on || goal
          ? palette.gold
          : cut
            ? palette.muted
            : look === "realms"
              ? alpha(palette.text, 0.55)
              : tone;
      c.stroke();
    }
    c.restore();
    let gap = size + 11;
    if (own && view.ship) {
      // The own ship on the edge of its system, in the direction where it really is.
      const p = project(view.ship),
        d = size + 17,
        real =
          Math.hypot(p.x - at.x, p.y - at.y) < 0.5
            ? -Math.PI / 2
            : Math.atan2(p.y - at.y, p.x - at.x),
        // A little aside where a lane begins, so that the arrow does not stand on it.
        turn =
          [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2, 1.6, -1.6]
            .map((more) => real + more)
            .find(
              (a) =>
                // Over the star on the right stand the own ships and stations.
                !(Math.cos(a) > 0.2 && Math.sin(a) < -0.35) &&
                free(
                  { x: at.x + Math.cos(a) * d, y: at.y + Math.sin(a) * d },
                  look === "transit" ? 17 : 14,
                ),
            ) ?? real,
        big = Math.min(1, 0.45 + size / 30);
      c.save();
      c.translate(at.x + Math.cos(turn) * d, at.y + Math.sin(turn) * d);
      c.rotate((-view.ship.heading * Math.PI) / 180);
      c.scale(big, big);
      c.beginPath();
      c.moveTo(0, -11);
      c.lineTo(8, 8);
      c.lineTo(0, 4);
      c.lineTo(-8, 8);
      c.closePath();
      c.fillStyle = palette.green;
      c.strokeStyle = MAP_PAPER;
      c.lineWidth = 3;
      c.stroke();
      c.fill();
      c.restore();
      gap = size + 14;
      signs.push({
        x: at.x + Math.cos(turn) * d - 10,
        y: at.y + Math.sin(turn) * d - 10,
        ...{ w: 20, h: 20 },
      });
    }
    // In a small round realm the words have no room: they stand outside it.
    if (reach && ui.phone && placed.length <= 8) gap = reach + 5;
    signs.push({
      ...{ x: at.x - size - 8, y: at.y - size - 8 },
      ...{ w: size * 2 + 16, h: size * 2 + 16 },
    });
    if (size >= 9) signs.push(...drawBelongings(ui, system, at, size));
    names.push({
      ...{ id: "system:" + system.id, first: "under" as const, at, gap },
      rank: own ? 0 : on || goal ? 1 : way?.systems.includes(system.id) ? 2 : 3,
      ...{ always: true, near: tight ? ("tight" as const) : !!ui.phone },
      plate: MAP_PAPER,
      width: 210,
      lines: [
        {
          ...{ words: system.name, name: true },
          size: size < 14 ? 13 : 16,
          color: own ? palette.green : palette.text,
        },
        ...(dense && !cut
          ? []
          : [
              {
                words: own ? "You are here" : lawWords(system.law),
                size: 13,
                color: own ? palette.muted : tone,
              },
            ]),
      ],
    });
  }
  c.restore();
  for (const name of names) name.light = late;
  return { names, signs, placed, way };
}
/** Own ships and stations in a system, over its star on the right. */
function drawBelongings(
  ui: CanvasUI,
  { ships, stations }: ChartedSystem,
  at: Point,
  size: number,
): Rect[] {
  let x = at.x + size + 10;
  const y = at.y - size - 16,
    from = x;
  for (const [icon, count] of [
    ["ship", ships?.length ?? 0],
    ["station", stations?.length ?? 0],
  ] as const satisfies readonly (readonly [KitIcon, number])[]) {
    if (!count) continue;
    drawIcon(ui, { x, y, w: 17, h: 17 }, icon, { color: palette.text });
    x += 19;
    if (count > 1) {
      drawText(ui, String(count), x, y + 1, { size: 14 });
      x += textWidth(ui, String(count), 14) + 3;
    }
    x += 5;
  }
  return x > from ? [{ x: from, y, w: x - from, h: 17 }] : [];
}

/** What the lines mean, at the foot of the chart. */
export function drawStarLegend(
  ui: CanvasUI,
  chart: StarChart,
  look: StarLook,
  x: number,
  y: number,
) {
  const c = ui.ctx,
    has = (test: (lane: ChartedLane) => boolean) => chart.lanes.some(test),
    rows = [
      has((l) => l.law === "watch") &&
        ([law.watch(), lawWords("watch"), []] as const),
      has((l) => l.law === "wild") &&
        ([law.wild(), lawWords("wild"), [9, 6]] as const),
      has((l) => !!l.shut) &&
        ([palette.muted, "Not for your ship", [2, 7]] as const),
    ];
  for (const row of rows) {
    if (!row) continue;
    const [tone, words, dash] = row;
    c.save();
    c.lineCap = "round";
    if (look === "realms" && tone !== palette.muted) {
      c.fillStyle = alpha(tone, 0.42);
      c.fillRect(x, y, 30, 15);
      c.strokeStyle = tone;
      c.lineWidth = 1.5;
      c.strokeRect(x, y, 30, 15);
    } else {
      c.beginPath();
      c.moveTo(x + 2, y + 8);
      c.lineTo(x + 28, y + 8);
      c.lineWidth = look === "transit" ? 5 : 2.4;
      c.strokeStyle = tone;
      if (look !== "transit" || tone === palette.muted)
        c.setLineDash([...dash]);
      c.stroke();
      if (look === "transit" && dash[0] === 9) {
        c.lineWidth = 1.6;
        c.strokeStyle = MAP_PAPER;
        c.stroke();
      }
    }
    c.restore();
    x += 38 + drawText(ui, words, x + 38, y, { size: 14 }) + 24;
  }
}

export interface StarPanelActions {
  readonly course?: () => void;
  readonly clear?: () => void;
  readonly enter: () => void;
  readonly close: () => void;
}
/** What the panel says about a system, for the wide screen and for the phone. */
export function starFacts(chart: StarChart, id: string) {
  const system = chart.systems.find((one) => one.id === id);
  if (!system) return;
  const here = id === chart.here,
    way = here ? undefined : wayTo(chart, id),
    nameOf = (key: string) =>
      nameText(chart.systems.find((one) => one.id === key)?.name ?? ""),
    fare = way?.lanes.reduce((sum, lane) => sum + (lane.fare ?? 0), 0),
    // Lanes that lead there, but not for this ship.
    shut = chart.lanes.find(
      (lane) => lane.shut && (lane.from === id || lane.to === id),
    )?.shut,
    rows: [label: string, value: string][] = [];
  if (way) {
    const n = way.lanes.length;
    rows.push(
      [
        "Way",
        `${n} ${n === 1 ? "jump" : "jumps"}, ${minutes(way.seconds)} in gates`,
      ],
      ["Gate fees", price(fare)],
    );
    if (n > 1)
      rows.push(["Over", way.systems.slice(1, -1).map(nameOf).join(", ")]);
  }
  if (system.ships?.length)
    rows.push(["Your ships", system.ships.map(nameText).join(", ")]);
  if (system.stations?.length)
    rows.push(["Your stations", system.stations.map(nameText).join(", ")]);
  const note = here
    ? "You are here."
    : way
      ? `The course leads to the gate to ${nameOf(way.systems[1]!)}.`
      : (shut ?? "You know no gate that leads there.");
  const n = way?.lanes.length ?? 0,
    brief = way
      ? [
          `${n} ${n === 1 ? "jump" : "jumps"}, ${minutes(way.seconds)}`,
          price(fare),
          lawWords(system.law),
        ].filter(Boolean)
      : [
          here ? "You are here" : (shut ?? "No known gate leads there"),
          lawWords(system.law),
        ];
  return { system, here, way, rows, note, brief };
}

/** So wide is the panel beside the chart, with the air round it. */
export const STAR_PANEL_W = 380;
/** Beside the chart, on the dark of the map itself: no box. */
export function drawStarPanel(
  ui: CanvasUI,
  chart: StarChart,
  id: string,
  size: number,
  { course, clear, enter, close }: StarPanelActions,
) {
  const facts = starFacts(chart, id);
  if (!facts) return;
  const { system, here, way, rows, note } = facts,
    w = STAR_PANEL_W - 84,
    x = ui.width - STAR_PANEL_W + 16,
    lines = (value: string) => ui.wrap(value, w - 112, 15, "label"),
    noteLines = ui.wrap(note, w, 14, "label"),
    high =
      70 +
      rows.reduce((sum, [, value]) => sum + lines(value).length * 20 + 8, 0) +
      noteLines.length * 19 +
      18 +
      size,
    top = Math.max(64, Math.min(ui.height * 0.26, ui.height - high - 190)),
    tone = law[system.law]();
  let y = top;
  drawStageShade(
    ui,
    { x: x - 16, y: top - 16, w: w + 40, h: high + 36 },
    "patch",
  );
  drawText(ui, system.name, x, y, { size: 24, name: true, width: w - size });
  drawIconButton(
    ui,
    "star-close",
    "close",
    "Close selection",
    { x: x + w - size + 8, y: y - 6, w: size, h: size },
    close,
    { bare: true },
  );
  y += 33;
  drawIcon(
    ui,
    { x, y, w: 18, h: 18 },
    system.law === "watch" ? "shield" : "skull",
    { color: tone },
  );
  drawText(ui, lawWords(system.law), x + 25, y + 1, { size: 15, color: tone });
  y += 34;
  for (const [label, value] of rows) {
    drawText(ui, label, x, y, { size: 15, color: palette.muted });
    for (const line of lines(value)) {
      drawText(ui, line.trimEnd(), x + 112, y, { size: 15 });
      y += 20;
    }
    y += 8;
  }
  y += 2;
  for (const line of noteLines) {
    drawText(ui, line.trimEnd(), x, y, {
      size: 14,
      color: way || here ? palette.muted : palette.text,
    });
    y += 19;
  }
  y += 14;
  let left = x;
  if (course && way) {
    const set = chart.goal === id,
      label = set ? "CLEAR COURSE" : "SET COURSE",
      wide = Math.max(150, buttonWidth(ui, label, { icon: "route" }));
    drawButton(
      ui,
      "star-course",
      label,
      { x, y, w: wide, h: size },
      (set ? clear : course) ?? course,
      {
        icon: set ? "close" : "route",
        bare: set,
        variant: set ? "ghost" : "primary",
      },
    );
    left += wide + 10;
  }
  drawButton(
    ui,
    "star-enter",
    "ZOOM IN",
    { x: left, y, w: 112, h: size },
    enter,
    { icon: "zoom-in", bare: true, variant: "ghost" },
  );
}
