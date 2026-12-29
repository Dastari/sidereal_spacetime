/** The other pages: the same ship, a few large figures with a sentence each, and the rest behind Details. */
import { manoeuvres } from "../flight-diagnostics-model";
import { scrollView } from "../kit/overlays/parts";
import { pushControl } from "../kit/data/interaction";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { nameLines, textWidth } from "../kit/display/text";
import {
  drawShip,
  layWires,
  mapGround,
  onMap,
  placeShip,
  type LitPart,
  type MapSource,
  type MapView,
  type Placed,
} from "./map";
import {
  figure,
  healthWords,
  inTrouble,
  kilometres,
  kindsOf,
  ofKind,
  type ShipWindowPart,
} from "./model";
import {
  bar,
  button,
  capacitorBlock,
  energy,
  fill,
  flowWords,
  fullName,
  heading,
  healthInk,
  icon,
  kindRow,
  manyNames,
  para,
  partColor,
  partPicture,
  percent,
  say,
  toneInk,
  WARM,
  type ShipPageInput,
  type ShipTab,
} from "./pieces";
import { directions, partHits } from "./systems";

export interface Big {
  readonly name: string;
  readonly value: string;
  readonly unit?: string;
  readonly words: string;
  readonly tone?: string;
  readonly tab?: ShipTab;
}
/** One large figure with the sentence that makes it useful. */
function tile(ui: CanvasUI, r: Rect, b: Big, p: ShipPageInput) {
  const id = `ship-figure-${b.name}`;
  if (b.tab)
    pushControl(ui, {
      id,
      label: `${b.name}: ${b.value} ${b.unit ?? ""}. ${b.words} Open ${b.tab}`,
      rect: r,
      action: () => p.go({ tab: b.tab! }),
    });
  const over = ui.hover === id || (ui.keyboard && ui.focus === id);
  fill(ui, { ...r, h: over ? 4 : 2 }, over ? palette.blue : palette.line);
  say(ui, b.name, r.x, r.y + 14, 17, palette.muted, { width: r.w, least: 13 });
  const unit = b.unit ? textWidth(ui, b.unit, 22) + 9 : 0,
    w = say(ui, b.value, r.x, r.y + 38, 50, b.tone ?? palette.text, {
      width: r.w - unit,
      least: 24,
    });
  if (b.unit) say(ui, b.unit, r.x + w + 9, r.y + 62, 22, palette.muted);
  para(ui, b.words, r.x, r.y + 98, r.w, 16, palette.text, 3);
}
/** The same figures below each other, for a narrow column. */
export function figures(
  ui: CanvasUI,
  list: readonly Big[],
  x: number,
  y: number,
  w: number,
) {
  const top = y;
  for (const b of list) {
    say(ui, b.name, x, y, 15, palette.muted, { width: w });
    const used = say(ui, b.value, x, y + 18, 32, b.tone ?? palette.text, {
      width: w * 0.42,
      least: 18,
    });
    if (b.unit) say(ui, b.unit, x + used + 6, y + 31, 17, palette.muted);
    const lx = x + Math.max(w * 0.42, used + 60),
      h = para(ui, b.words, lx, y + 20, x + w - lx, 15, palette.text, 3);
    y += Math.max(62, 30 + h);
    fill(ui, { x, y: y - 6, w, h: 1 }, palette.line);
    y += 8;
  }
  return y - top;
}
/** The least width in which a large figure and its sentence can stand. */
const TILE = 168;
function page(
  ui: CanvasUI,
  r: Rect,
  p: ShipPageInput,
  /** Asked on the ground of the map, whose colours may differ. */
  look: () => MapView,
  all: readonly Big[],
  side: (r: Rect) => number,
  options: {
    zoom?: number;
    over?: (ship: Rect, placed: Placed, lit: readonly LitPart[]) => void;
    details?: string;
    /** What the column says before anything else. */
    lead?: (r: Rect) => number;
    /** Said where there is no figure. */
    none?: string;
  } = {},
) {
  const narrow = r.w < 1200,
    sideW = narrow ? 300 : Math.min(450, 360 + r.w * 0.02),
    w = r.w - sideW - 44,
    ship = { x: r.x, y: r.y, w, h: r.h - 176 },
    source: MapSource = {
      plan: p.flight.plan,
      picture: p.picture(Math.min(2600, Math.round(w * 2))),
    },
    inner = {
      x: ship.x + 10,
      y: ship.y + 24,
      w: ship.w - 64,
      h: ship.h - 48,
    },
    placed = placeShip(source, inner, options.zoom);
  onMap(
    ui,
    () => {
      const view = look();
      drawShip(ui, "ship-map", ship, source, view, placed);
      if (!options.over) directions(ui, placed, ship.x);
      const tag = partHits(
        ui,
        p,
        view.lit?.map((l) => l.part) ?? p.ship.parts,
        placed,
        ship,
      );
      options.over?.(ship, placed, view.lit ?? []);
      tag?.();
    },
    ship,
  );
  // What finds no room below the ship stands at the top of the column.
  const big = all.slice(0, Math.max(1, Math.floor((w + 28) / (TILE + 28)))),
    more = all.slice(big.length),
    tw = (w - 28 * (big.length - 1)) / (big.length || 1);
  if (!big.length && options.none) {
    fill(ui, { x: r.x, y: r.y + r.h - 156, w, h: 2 }, palette.line);
    para(ui, options.none, r.x, r.y + r.h - 134, w, 18, palette.text, 3);
  }
  big.forEach((b, i) =>
    tile(
      ui,
      { x: r.x + i * (tw + 28), y: r.y + r.h - 156, w: tw, h: 156 },
      b,
      p,
    ),
  );
  const panel = { x: r.x + r.w - sideW, y: r.y, w: sideW, h: r.h },
    details = p.ship.access === "pilot" ? undefined : options.details,
    foot = details ? 58 : 0;
  scrollView(
    ui,
    "ship-side",
    { ...panel, h: panel.h - foot },
    p.view.scroll.about,
    (s) => {
      let used = options.lead?.(s) ?? 0;
      if (more.length) used += figures(ui, more, s.x, s.y + used + 4, s.w) + 14;
      return used + side({ ...s, y: s.y + used });
    },
  );
  if (!details) return;
  const y = panel.y + panel.h - 44;
  para(ui, details, panel.x, y + 4, panel.w - 146, 14, palette.muted, 2);
  button(
    ui,
    "ship-details",
    "Details",
    { x: panel.x + panel.w - 130, y, w: 130, h: 44 },
    () => p.go({ details: true }),
    { icon: "list-ordered" },
  );
}
interface Share {
  name: string;
  part?: ShipWindowPart;
  value: number;
  words: string;
  color: string;
}
export function shares(
  ui: CanvasUI,
  x: number,
  y: number,
  w: number,
  rows: readonly Share[],
  max: number,
) {
  const top = y;
  for (const row of rows) {
    if (row.part) partPicture(ui, row.part, { x, y: y - 2, w: 42, h: 42 });
    const l = row.part ? x + 54 : x,
      lw = x + w - l,
      end = say(ui, row.words, x + w, y, 16, palette.text, { align: "right" });
    say(ui, row.name, l, y, 16, palette.text, {
      width: lw - end - 10,
      least: 12,
    });
    bar(
      ui,
      { x: l, y: y + 25, w: lw, h: 9 },
      row.value / (max || 1),
      row.color,
    );
    y += 52;
  }
  return y - top;
}
const rowsOf = (
  parts: readonly ShipWindowPart[],
  value: (p: ShipWindowPart) => number,
) =>
  [...new Set(parts.map((q) => q.kind))]
    .map((kind) => {
      const all = ofKind(parts, kind);
      return { all, value: all.reduce((s, q) => s + value(q), 0) };
    })
    .filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value);

// ---- what the readings say. No drawing here, so the phone says the same.

export function powerFacts({ ship, flight }: ShipPageInput) {
  const grid = flight.power,
    { count, kw: makes } = ship.makers,
    all = ship.parts.reduce((s, q) => s + q.needsKw, 0),
    dead =
      !!grid && grid.generation <= 0 && !(ship.battery?.holds ?? grid.stored),
    share = grid && count && makes ? grid.demand / makes : undefined,
    many = count > 1 ? `${count} generators` : "one generator",
    /** Where the power comes from while nobody can say how much there is. */
    from = dead
      ? "Nothing gives power."
      : count
        ? `It comes from ${many}.`
        : (grid?.generation ?? 0) > 0
          ? "It comes from the station."
          : "It comes from the battery.";
  return { grid, count, makes, many, all, dead, share, from };
}
const FLIES = "Speed, thrust and weight are for the owner of the ship to read.";
/** Why there is no reading of how it flies. */
export const noFlight = ({ ship, flight }: ShipPageInput) =>
  ship.access !== "owner"
    ? FLIES
    : flight.status === "pending" || flight.status === "ready"
      ? "How it flies is being worked out. It takes a moment."
      : "The ship computer finds no way to fly this ship as it is built now.";
/** What the ship can do now, in one line and one colour. */
export function verdict(p: ShipPageInput) {
  const { ship, flight } = p,
    { dead } = powerFacts(p),
    core = ship.parts.filter((q) => q.kind.startsWith("computer-core.")),
    forward = flight.flight?.acceleration[0] ?? 0,
    health = healthWords(ship.parts),
    usual = health.bad ? palette.gold : palette.green,
    wordsInk = healthInk(health);
  if (dead)
    return {
      title: "The ship has no power",
      ink: palette.red,
      wordsInk: palette.text,
      words:
        ship.access === "pilot"
          ? "Somebody has to start a reactor by hand, or dock the ship at a station."
          : ship.parts.some((q) => q.group === "power" && q.makes)
            ? "Go to a reactor and hold the key shown there to start it by hand. The other parts wake up by themselves."
            : "Dock at a station to get power.",
    };
  if (core.length && core.every((q) => q.tone === "danger" || q.tone === "off"))
    return {
      title: "Nobody can fly it now",
      ink: palette.red,
      wordsInk: palette.text,
      words: `The computer core does not work. ${health.words}`,
    };
  if (ship.access === "pilot")
    return {
      title: "The ship has power",
      ink: palette.green,
      wordsInk,
      words: health.words,
    };
  if (ship.access === "crew")
    return {
      title: health.bad ? "The ship needs work" : "Nothing needs repair",
      ink: usual,
      wordsInk,
      words: `${health.words} ${FLIES}`,
    };
  if (!flight.flight)
    return {
      title: "No reading of how it flies",
      ink: palette.muted,
      wordsInk,
      words: `${noFlight(p)} ${health.words}`,
    };
  if (!(forward > 0))
    return {
      title: "No main engine works",
      ink: palette.red,
      wordsInk,
      words: health.words,
    };
  return {
    title: "Ready to fly",
    ink: usual,
    wordsInk,
    words: health.words + (health.bad ? " None of them stops you." : ""),
  };
}
export function overviewFigures(p: ShipPageInput): Big[] {
  const { ship, flight, fuel } = p,
    f = flight.flight,
    m = f && manoeuvres(f),
    { grid, share, makes, dead, count, from } = powerFacts(p),
    { shield, cooling } = ship,
    heat = flight.heat,
    full = ship.parts.reduce((s, q) => s + q.heatKw, 0),
    big: Big[] = [];
  if (f)
    big.push({
      name: "Speed limit",
      value: figure(f.speed),
      unit: "m/s",
      words: dead
        ? "The engines have no power."
        : m?.accel
          ? `You reach it in ${figure(m.accel)} seconds.`
          : "No engine pushes forward.",
      tab: "Propulsion",
    });
  if (shield)
    big.push({
      name: "Shield",
      value: shield.on ? figure(shield.hp) : "Off",
      words: !shield.on
        ? "It has no power, or it is switched off."
        : shield.hp >= shield.full - 1
          ? "Full." +
            (shield.delayS
              ? ` Fills again ${figure(shield.delayS)} seconds after a hit.`
              : "")
          : `Of ${figure(shield.full)} when it is full.`,
      tone: shield.on ? undefined : palette.gold,
      tab: "Systems",
    });
  if (fuel && fuel.capacityL > 0)
    big.push({
      name: "Fuel",
      value: figure((fuel.remainingL / fuel.capacityL) * 100),
      unit: "%",
      words: `${figure(fuel.remainingL)} of ${figure(fuel.capacityL)} litres.`,
      tone: fuel.remainingL / fuel.capacityL < 0.15 ? palette.red : undefined,
      tab: "Propulsion",
    });
  if (grid)
    big.push(
      share === undefined
        ? {
            name: "Power needed",
            value: figure(grid.demand),
            unit: "kW",
            words:
              !count && grid.generation <= 0 && ship.battery?.lasts
                ? `From the battery, for ${ship.battery.lasts}.`
                : from,
            tone: dead ? palette.red : undefined,
            tab: "Power",
          }
        : {
            name: "Power in use",
            value: figure(share * 100),
            unit: "%",
            words: grid.brownout
              ? "Too little for everything."
              : `${figure(Math.max(0, makes! - grid.demand))} kW to spare.`,
            tone: grid.brownout ? palette.red : undefined,
            tab: "Power",
          },
    );
  if (heat !== undefined && cooling && cooling.kw > 0)
    big.push({
      name: "Cooling in use",
      value: figure((heat / cooling.kw) * 100),
      unit: "%",
      words:
        heat > cooling.kw
          ? "Too little. The machines get hot."
          : full <= cooling.kw
            ? "Enough, even with everything at full work."
            : "Enough for now. Not for everything at full work.",
      tone: heat > cooling.kw ? palette.red : undefined,
      tab: "Heat",
    });
  return big;
}
export function propulsionFigures({ flight }: ShipPageInput): Big[] {
  const f = flight.flight;
  if (!f) return [];
  const m = manoeuvres(f),
    [forward] = f.acceleration,
    v = f.speed,
    flip = forward > 0 && f.half ? f.half + v / forward : undefined,
    flipWay = flip && v * f.half! + (v * v) / (2 * forward),
    better = flip && m.brake ? flip < m.brake : !!flip;
  return [
    {
      name: "To full speed",
      value: m.accel ? figure(m.accel) : "Never",
      unit: m.accel ? "s" : undefined,
      words: m.accel
        ? `From standing still to ${figure(v)} m/s.`
        : "No engine pushes forward.",
      tone: m.accel ? undefined : palette.red,
    },
    ...(flip
      ? [
          {
            name: "To stop: turn round and brake",
            value: figure(flip),
            unit: "s",
            words: `${better ? "The fast way. " : ""}It takes ${kilometres(flipWay!)}.`,
            tone: better ? palette.green : undefined,
          },
        ]
      : []),
    ...(m.brake
      ? [
          {
            name: "To stop: brake straight ahead",
            value: figure(m.brake),
            unit: "s",
            words: `${better ? "Your nose stays forward." : "The fast way."} It takes ${kilometres(m.stop!)}.`,
            tone: better ? undefined : palette.green,
          },
        ]
      : []),
    ...(f.half
      ? [
          {
            name: "To turn right round",
            value: figure(f.half, 1),
            unit: "s",
            words: f.full
              ? `A full circle takes ${figure(f.full, 1)} seconds.`
              : "",
          },
        ]
      : []),
  ];
}
export function powerFigures(p: ShipPageInput): Big[] {
  const { grid, count, makes, many, all, share, dead, from } = powerFacts(p),
    { battery, access } = p.ship;
  if (!grid) return [];
  return [
    share === undefined
      ? {
          name: "Needed now",
          value: figure(grid.demand),
          unit: "kW",
          words: from,
          tone: dead ? palette.red : undefined,
        }
      : {
          name: "In use now",
          value: figure(share * 100),
          unit: "%",
          words: `${figure(grid.demand)} of ${figure(makes!)} kW from ${many}.`,
          tone: grid.brownout ? palette.red : undefined,
        },
    ...(share !== undefined && makes
      ? [
          {
            name: "To spare",
            value: figure(Math.max(0, makes - grid.demand)),
            unit: "kW",
            words: `Everything at full work together needs ${figure(all)} kW.`,
            tone: grid.brownout ? palette.red : palette.green,
          },
        ]
      : []),
    ...(battery ? [batteryFigure(battery, grid, { count, access })] : []),
  ];
}
export function batteryFigure(
  {
    holds,
    share,
    lasts,
    givesKw,
  }: NonNullable<ShipPageInput["ship"]["battery"]>,
  grid: NonNullable<ShipPageInput["flight"]["power"]>,
  { count, access }: { count: number; access: string },
): Big {
  const name =
    count || grid.generation > 0 ? "If no generator runs" : "The battery lasts";
  if (!(holds > 0))
    return {
      ...{ name, value: "0", unit: "min", tone: palette.red },
      words: "The battery is empty.",
    };
  if (!lasts)
    return {
      ...{ name: "Battery", value: String(percent(share)), unit: "%" },
      words: "Nothing on the ship needs power now.",
    };
  const [value = "", unit] = lasts.split(" "),
    // A pilot is not told how damaged the batteries are.
    weak = access !== "pilot" && grid.demand > givesKw;
  return {
    ...{ name, value, unit },
    words: weak
      ? `It gives ${figure(givesKw)} kW at most: too little for all that runs now.`
      : "The battery keeps running what runs now.",
    tone: weak ? palette.gold : undefined,
  };
}
export function heatFigures({ ship, flight }: ShipPageInput): Big[] {
  const { heat } = flight,
    { cooling } = ship;
  if (heat === undefined || !cooling) return [];
  const full = ship.parts.reduce((s, q) => s + q.heatKw, 0),
    { kw: rejection, without } = cooling,
    enough = without.findIndex((kw) => kw < heat),
    lose = heat > rejection ? 0 : enough < 0 ? without.length : enough;
  return [
    {
      name: "Cooling in use",
      value: rejection > 0 ? figure((heat / rejection) * 100) : "None",
      unit: rejection > 0 ? "%" : undefined,
      words: `${figure(heat)} of ${figure(rejection)} kW.`,
      tone: heat > rejection ? palette.red : undefined,
    },
    {
      name: heat > rejection ? "Too much heat" : "Room for more",
      value: figure(Math.abs(rejection - heat)),
      unit: "kW",
      words:
        `Everything at full work together makes ${figure(full)} kW. ` +
        (full <= rejection
          ? "Still enough."
          : "That is more than it can give away."),
      tone: heat > rejection ? palette.red : palette.green,
    },
    ...(without.length
      ? [
          {
            name: "Radiators you can lose",
            value: figure(lose),
            unit: `of ${without.length}`,
            words: "Even the strongest, with as much heat as there is now.",
          },
        ]
      : []),
  ];
}
export function signatureShares({ flight }: ShipPageInput) {
  const sig = flight.signal;
  if (!sig) return [];
  const all = sig.em + sig.thermal + sig.mass || 1;
  return [
    {
      name: "Electronics",
      value: sig.em / all,
      color: palette.blue,
      tip: "Reactors, shields and sensors that run.",
    },
    {
      name: "Heat",
      value: sig.thermal / all,
      color: WARM,
      tip: "Engines, guns and machines at work.",
    },
    {
      name: "Size and weight",
      value: sig.mass / all,
      color: palette.muted,
      tip: "Stays, also with everything switched off.",
    },
  ].map((row) => ({ ...row, words: `${percent(row.value)}%` }));
}

// ---- the pages

function overview(ui: CanvasUI, r: Rect, p: ShipPageInput) {
  const { ship, flight } = p,
    bad = ship.parts.filter(inTrouble),
    { capacitor: cap } = ship,
    f = flight.flight;
  page(
    ui,
    r,
    p,
    () =>
      bad.length
        ? {
            side: "roof",
            rest: 0.8,
            lit: bad.map((part) => ({
              part,
              color: partColor(part),
              strong: true,
            })),
          }
        : { side: "roof" },
    overviewFigures(p),
    (s) => {
      let y = s.y;
      if (bad.length) {
        y += heading(ui, "Needs attention", s.x, y, s.w);
        for (const part of bad.slice(0, 3)) {
          partPicture(ui, part, { x: s.x, y, w: 56, h: 56 });
          say(ui, fullName(part), s.x + 68, y + 1, 17, palette.text, {
            width: s.w - 68,
            least: 13,
          });
          let ty = y + 24;
          ty += para(
            ui,
            `${part.place}.`,
            s.x + 68,
            ty,
            s.w - 68,
            15,
            palette.blue,
            2,
          );
          ty += para(
            ui,
            `${part.state}.`,
            s.x + 68,
            ty + 2,
            s.w - 68,
            15,
            toneInk(part.tone),
            2,
          );
          y = Math.max(y + 56, ty) + 16;
        }
        button(
          ui,
          "ship-trouble",
          bad.length > 3
            ? `Show all ${bad.length} on the ship`
            : "Show on the ship",
          { x: s.x, y, w: s.w, h: 44 },
          () => p.go({ tab: "Systems", choice: "trouble", kind: "", id: "" }),
          { variant: "primary", icon: "eye" },
        );
        y += 64;
      }
      if (cap) {
        y += heading(ui, "Capacitor", s.x, y, s.w);
        say(ui, `${percent(cap.share)}%`, s.x, y, 34, energy(), {
          width: 92,
          least: 24,
        });
        say(ui, flowWords(cap), s.x + 104, y + 2, 16, palette.text, {
          width: s.w - 104,
          least: 12,
        });
        bar(
          ui,
          { x: s.x + 104, y: y + 28, w: s.w - 104, h: 9 },
          cap.share,
          energy(),
          5,
        );
        y += 66;
      }
      y += heading(ui, "The ship", s.x, y, s.w);
      for (const [label, value] of [
        ship.sizeClass && ["Size class", ship.sizeClass],
        [
          "Length and width",
          `${figure(flight.plan.length)} × ${figure(flight.plan.beam)} m`,
        ],
        f && ["Weight now", `${figure(f.mass / 1000, 1)} t`],
        // A pilot is shown only a part of the plan.
        ship.access !== "pilot" && [
          "Weight empty",
          `${figure(flight.plan.dry / 1000, 1)} t`,
        ],
        ship.access !== "pilot" && ship.beds > 0 && ["Beds", String(ship.beds)],
      ].filter((row): row is string[] => !!row)) {
        say(ui, label!, s.x, y, 17, palette.muted);
        say(ui, value!, s.x + s.w, y, 17, palette.text, { align: "right" });
        y += 29;
      }
      return y - s.y;
    },
    {
      details: "The last minute, every reading",
      lead(s) {
        const v = verdict(p),
          title = 8 + para(ui, v.title, s.x, s.y + 4, s.w, 32, v.ink, 2);
        return (
          title +
          para(ui, v.words, s.x, s.y + title, s.w, 18, v.wordsInk, 5) +
          22
        );
      },
    },
  );
}
/** "4.1 m behind the middle of the ship, almost on the centre line" */
export function balance({ flight: { plan, flight: f } }: ShipPageInput) {
  if (!f) return undefined;
  const along = f.cy - plan.cy,
    across = f.cx - plan.cx,
    parts = [
      Math.abs(along) < 0.3
        ? "in the middle of the ship"
        : `${figure(Math.abs(along), 1)} m ${along < 0 ? "behind" : "ahead of"} the middle of the ship`,
      Math.abs(across) < 0.3
        ? "on the centre line"
        : `${figure(Math.abs(across), 1)} m to ${across < 0 ? "port" : "starboard"}`,
    ];
  return `${figure(f.mass / 1000, 1)} t. The weight sits ${parts.join(", ")}.`;
}
const ofDrives = (p: ShipPageInput) => p.ship.parts.filter((q) => q.drive);
function arrows(ui: CanvasUI, p: ShipPageInput, ship: Rect, placed: Placed) {
  const f = p.flight.flight;
  if (!f) return directions(ui, placed, ship.x);
  const most = Math.max(...f.acceleration, 0.01);
  const arrow = (
    x: number,
    y: number,
    dx: number,
    dy: number,
    a: number,
    words: string,
  ) => {
    const c = ui.ctx,
      len = a > 0 ? 14 + (40 * a) / most : 0,
      ex = x + dx * len,
      ey = y + dy * len,
      value = figure(a, 1);
    if (len) {
      c.strokeStyle = c.fillStyle = palette.text;
      c.lineWidth = 7;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(ex, ey);
      c.stroke();
      c.beginPath();
      c.moveTo(ex + dx * 18, ey + dy * 18);
      c.lineTo(ex + dy * 12, ey + dx * 12);
      c.lineTo(ex - dy * 12, ey - dx * 12);
      c.fill();
    }
    if (dy) {
      const top = dy < 0 ? y - 44 : y + 6;
      say(ui, words, x + 24, top, 16);
      say(ui, value, x + 24, top + 19, 22);
    } else {
      const left = Math.max(
        ship.x + 36,
        Math.min(ship.x + ship.w - 40, x + dx * 26),
      );
      say(ui, value, left, y - 42, 22, palette.text, { align: "center" });
      say(ui, words, left, y + 18, 16, palette.text, { align: "center" });
    }
  };
  const [forward, reverse, port, starboard] = f.acceleration,
    { x: left, y: top, w, h } = placed.frame,
    cx = left + w / 2,
    cy = top + h / 2;
  arrow(left + w + 12, cy, 1, 0, forward!, "Forward");
  arrow(left - 12, cy, -1, 0, reverse!, "Backward");
  arrow(cx, top - 10, 0, -1, port!, "To port");
  arrow(cx, top + h + 10, 0, 1, starboard!, "To starboard");
  say(
    ui,
    "Arrows: metres a second gained in every second",
    ship.x,
    ship.y + ship.h - 18,
    14,
    palette.muted,
    { width: ship.w * 0.45, least: 11 },
  );
}
export const fuelBar = (
  ui: CanvasUI,
  { fuel }: ShipPageInput,
  x: number,
  y: number,
  w: number,
) => {
  if (!fuel || !(fuel.capacityL > 0)) return 0;
  const share = fuel.remainingL / fuel.capacityL,
    top = y;
  y += heading(ui, "Fuel", x, y, w);
  say(ui, `${percent(share)}%`, x, y, 34);
  say(
    ui,
    `${figure(fuel.remainingL)} of ${figure(fuel.capacityL)} l`,
    x + w,
    y + 13,
    16,
    palette.muted,
    { align: "right" },
  );
  bar(
    ui,
    { x, y: y + 46, w, h: 12 },
    share,
    share < 0.15 ? palette.red : palette.blue,
  );
  return y + 82 - top;
};
function propulsion(ui: CanvasUI, r: Rect, p: ShipPageInput) {
  const engines = ofDrives(p);
  page(
    ui,
    r,
    p,
    () => ({
      side: "roof",
      lit: engines.map((part) => ({
        part,
        color: partColor(part, part.drive === "side" ? palette.blue : WARM),
      })),
    }),
    propulsionFigures(p),
    (s) => {
      let y = s.y + 4;
      y += heading(ui, "What pushes", s.x, y, s.w) + 6;
      for (const kind of kindsOf(engines))
        y += kindRow(ui, s.x, y, s.w, ofKind(engines, kind));
      if (!engines.length)
        y += para(ui, "This ship has no engine.", s.x, y, s.w, 17) + 10;
      y += 8;
      y += fuelBar(ui, p, s.x, y, s.w);
      const words = balance(p);
      if (words) {
        y += heading(ui, "Weight", s.x, y, s.w);
        y += para(ui, words, s.x, y, s.w, 17, palette.text) + 12;
      }
      return y - s.y;
    },
    {
      zoom: 0.76,
      over: (ship, placed) => arrows(ui, p, ship, placed),
      none: noFlight(p),
      details: "Thrust in kN, every nozzle, the last minute",
    },
  );
}
/** Whatever makes power or stores it. */
export const powerParts = (p: ShipPageInput): LitPart[] =>
  p.ship.parts
    .filter((q) => q.group === "power")
    .map((part) => {
      const cap = part.kind.startsWith("capacitor.");
      return {
        part,
        color: partColor(part, cap ? energy() : palette.blue),
        strong: cap,
      };
    });
/** Names over and under the ship, with a line to every part that is meant. */
function tags(
  ui: CanvasUI,
  ship: Rect,
  placed: Placed,
  lit: readonly LitPart[],
) {
  const gap = 10,
    groups = kindsOf(lit.map((l) => l.part)).map((kind) => {
      const own = lit.filter((l) => l.part.kind === kind),
        spots = own.map((l) => placed.spot(l.part)),
        words =
          (own.length > 1 ? `${own.length} × ` : "") +
          own[0]!.part.name.toUpperCase();
      return {
        words,
        own,
        w: textWidth(ui, words, 16) + 24,
        x: spots.reduce((s, q) => s + q[0], 0) / spots.length,
        y: spots.reduce((s, q) => s + q[1], 0) / spots.length,
      };
    });
  const middle = ship.y + ship.h / 2,
    c = ui.ctx,
    rows: [typeof groups, typeof groups] = [[], []],
    wide = (row: typeof groups) => row.reduce((s, g) => s + g.w + gap, -gap);
  // What lies in the middle goes where there is room.
  for (const g of [...groups].sort(
    (a, b) => Math.abs(b.y - middle) - Math.abs(a.y - middle),
  ))
    rows[
      Math.abs(g.y - middle) < ship.h * 0.06
        ? +(rows[0].length > rows[1].length)
        : +(g.y > middle)
    ]!.push(g);
  // A row that is too long gives the name nearest to the middle to the other one.
  for (const from of [0, 1] as const)
    while (wide(rows[from]) > ship.w && rows[from].length > 1) {
      const row = rows[from],
        near = row.reduce((a, b) =>
          Math.abs(b.y - middle) < Math.abs(a.y - middle) ? b : a,
        );
      if (wide([...rows[1 - from]!, near]) >= wide(row)) break;
      row.splice(row.indexOf(near), 1);
      rows[1 - from]!.push(near);
    }
  const places = rows.flatMap((row, low) => {
    row.sort((a, b) => a.x - b.x);
    // Still too long: narrower names, on two lines.
    const fit = Math.min(
        1,
        (ship.w - gap * (row.length - 1)) /
          (wide(row) - gap * (row.length - 1)),
      ),
      h = fit < 1 ? 46 : 32,
      y = low ? ship.y + ship.h - h : ship.y;
    let least = ship.x;
    const xs = row.map((g) => {
      const x = Math.max(least, g.x - (g.w * fit) / 2);
      least = x + g.w * fit + gap;
      return x;
    });
    let most = ship.x + ship.w;
    for (let i = row.length - 1; i >= 0; i--) {
      xs[i] = Math.min(xs[i]!, most - row[i]!.w * fit);
      most = xs[i]! - gap;
    }
    return row.map((g, i) => ({
      ...g,
      low: !!low,
      level: (low ? y : y + h) + (low ? -1 : 1) * (8 + (i % 3) * 7),
      rect: { x: xs[i]!, y, w: g.w * fit, h },
    }));
  });
  const wires = places.flatMap(({ own, rect, low, level }) =>
    own.map(({ part, color }) => ({
      ...{ color, card: rect, low, level },
      end: placed.spot(part),
      box: placed.box(part),
    })),
  );
  layWires(wires).forEach((path, i) => {
    const { color, end } = wires[i]!;
    c.strokeStyle = c.fillStyle = color;
    c.lineWidth = 2;
    c.beginPath();
    path.forEach(([x, y], n) => (n ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.stroke();
    c.beginPath();
    c.arc(...end, 4, 0, 7);
    c.fill();
  });
  for (const { own, words, rect: r } of places) {
    fill(ui, r, mapGround());
    c.strokeStyle = own[0]!.color;
    c.lineWidth = 2;
    c.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
    const fit = nameLines(ui, words, r.w - 12, r.h > 40 ? 2 : 1, 16),
      step = Math.round(fit.size * 1.15);
    fit.lines.forEach((line, i) =>
      say(
        ui,
        line,
        r.x + r.w / 2,
        r.y + (r.h - step * fit.lines.length) / 2 + 1 + i * step,
        fit.size,
        palette.text,
        { align: "center" },
      ),
    );
  }
}
function power(ui: CanvasUI, r: Rect, p: ShipPageInput) {
  const { capacitor, battery } = p.ship;
  page(
    ui,
    r,
    p,
    () => ({ side: "inside", lit: powerParts(p) }),
    powerFigures(p),
    (s) => {
      let y = s.y + 4;
      if (capacitor) {
        y += heading(ui, "Capacitor, for shields and heavy guns", s.x, y, s.w);
        y += 6;
        y += capacitorBlock(ui, capacitor, p.ship.parts, s.x, y, s.w) + 14;
      }
      if (battery) {
        y += heading(ui, "Battery", s.x, y, s.w);
        y += batteryBlock(ui, p, s.x, y, s.w);
      }
      const makers = p.ship.parts.filter((q) => q.makes);
      if (makers.length) {
        y += heading(ui, "What makes power", s.x, y, s.w) + 6;
        for (const kind of kindsOf(makers))
          y += kindRow(ui, s.x, y, s.w, ofKind(makers, kind));
      }
      return y - s.y;
    },
    {
      zoom: 0.84,
      over: (ship, placed, lit) => tags(ui, ship, placed, lit),
      details: "Every part, stored energy, the last minute",
    },
  );
}
export function batteryBlock(
  ui: CanvasUI,
  { ship: { battery } }: ShipPageInput,
  x: number,
  y: number,
  w: number,
) {
  if (!battery) return 0;
  say(ui, `${percent(battery.share)}%`, x, y, 30);
  say(
    ui,
    `${figure(battery.full / 3600)} kWh, gives up to ${figure(battery.givesKw)} kW`,
    x + w,
    y + 10,
    16,
    palette.muted,
    { align: "right", width: w - 90, least: 12 },
  );
  bar(
    ui,
    { x, y: y + 40, w, h: 12 },
    battery.share,
    battery.share < 0.15 ? palette.red : palette.blue,
  );
  say(ui, flowWords(battery), x, y + 60, 15, palette.muted);
  return 92;
}
function heat(ui: CanvasUI, r: Rect, p: ShipPageInput) {
  const now = new Map(
      p.flight.systems.map((s) => ["mount:" + s.id, s.thermal]),
    ),
    { parts } = p.ship,
    hot = rowsOf(parts, (q) => now.get(q.id) ?? 0),
    top = hot.slice(0, 5),
    rest = hot.slice(5).reduce((s, row) => s + row.value, 0),
    makers = top.slice(0, 4).flatMap((row) => row.all),
    coolers = parts.filter((q) => q.group === "cooling"),
    radiators = parts.filter(
      (q) => q.coolsKw > 0 || q.kind.startsWith("radiator."),
    );
  page(
    ui,
    r,
    p,
    () => ({
      side: "roof",
      lit: [
        ...radiators.map((part) => ({ part, color: partColor(part) })),
        ...makers
          .filter((q) => !radiators.includes(q))
          .map((part) => ({ part, color: WARM })),
      ],
    }),
    heatFigures(p),
    (s) => {
      let y = s.y + 4;
      y +=
        heading(ui, "Where the heat comes from", s.x, y, s.w, "now, about") + 8;
      y += shares(
        ui,
        s.x,
        y,
        s.w,
        [
          ...top.map((row) => ({
            name: manyNames(row.all),
            part: row.all[0]!,
            value: row.value,
            words: `${figure(row.value)} kW`,
            color: WARM,
          })),
          ...(rest > 0
            ? [
                {
                  name: "Everything else",
                  value: rest,
                  words: `${figure(rest)} kW`,
                  color: WARM,
                },
              ]
            : []),
        ],
        top[0]?.value ?? 1,
      );
      if (!top.length)
        y += para(ui, "Nothing makes heat now.", s.x, y, s.w, 17) + 10;
      if (coolers.length) {
        y += 8 + heading(ui, "Where it goes", s.x, y + 8, s.w) + 4;
        for (const kind of kindsOf(coolers))
          y += kindRow(ui, s.x, y, s.w, ofKind(coolers, kind));
      }
      return y - s.y;
    },
    {
      zoom: 0.94,
      over: (ship) => {
        fill(ui, { x: ship.x + 2, y: ship.y + 8, w: 12, h: 12 }, WARM);
        say(ui, "makes heat", ship.x + 22, ship.y + 5, 16, WARM);
        ui.ctx.strokeStyle = palette.blue;
        ui.ctx.lineWidth = 2;
        ui.ctx.strokeRect(ship.x + 3, ship.y + 33, 10, 10);
        say(ui, "gives it away", ship.x + 22, ship.y + 29, 16, palette.blue);
      },
      details: "Every part, heat of the guns, the last minute",
    },
  );
}
export const LOUD_ADVICE =
  "One part alone changes little. Switch off everything you do not need, then drift.";
function signature(ui: CanvasUI, r: Rect, p: ShipPageInput) {
  const loud = rowsOf(p.ship.parts, (q) => q.loud).slice(0, 5),
    all = p.ship.parts.reduce((s, q) => s + q.loud, 0) || 1,
    rows = signatureShares(p);
  page(
    ui,
    r,
    p,
    () => ({
      side: "roof",
      rest: 0.6,
      lit: loud
        .slice(0, 4)
        .flatMap((row) => row.all.map((part) => ({ part, color: WARM }))),
    }),
    rows.map((row) => ({
      name: row.name,
      value: String(percent(row.value)),
      unit: "%",
      words: row.tip,
    })),
    (s) => {
      let y = s.y + 4;
      if (loud.length) {
        y += heading(ui, "The loudest parts", s.x, y, s.w, "now, about") + 6;
        y += shares(
          ui,
          s.x,
          y,
          s.w,
          loud.map((row) => ({
            name: manyNames(row.all),
            part: row.all[0]!,
            value: row.value,
            words: `${percent(row.value / all)}%`,
            color: WARM,
          })),
          loud[0]!.value,
        );
      }
      y += 8 + heading(ui, "To be harder to find", s.x, y + 8, s.w);
      y += para(ui, LOUD_ADVICE, s.x, y, s.w, 17, palette.text, 4) + 8;
      return y - s.y;
    },
    {
      over: (ship) => {
        icon(ui, "eye", ship.x, ship.y + 4, 20, WARM);
        say(ui, "the loudest parts", ship.x + 28, ship.y + 5, 16, WARM);
      },
      details: "The three signals over the last minute",
    },
  );
}
export const PAGES: Record<
  Exclude<ShipTab, "Systems">,
  (ui: CanvasUI, r: Rect, p: ShipPageInput) => void
> = {
  Overview: overview,
  Propulsion: propulsion,
  Power: power,
  Heat: heat,
  Signature: signature,
};
