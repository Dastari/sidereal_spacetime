/** Whole pages built from the kit with sample readings: how the parts fit
 * together in a ship's power room, a market, a combat report and a network
 * check. The gallery draws them; the game does not. */
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import type { KitPageFrame } from "../gallery-page";
import {
  createCartesianChart,
  createChartGroup,
  type ChartSeries,
} from "./cartesian";
import { chartInk, toneColor, vitalColors } from "./colors";
import { createSankeyChart } from "./flow";
import { formatTime } from "./format";
import { drawHeading, label } from "./frame";
import { drawArcGauge, drawSignal, drawTank } from "./gauges";
import { createBarChart, createHeatmap, createTimeline } from "./marks";
import { drawCapacityBar, drawMeterCell, drawMeterStack } from "./meters";
import { createPieChart } from "./radial";
import { createLiveSeries, histogram } from "./sample";
import { market, noise, series, shift, walk } from "./samples";
import { drawSparkline } from "./spark";
import { drawKpiRow } from "./tiles";

type Card = {
  w: number;
  h: number;
  /** Heading drawn by the board. Charts draw their own, beside their buttons. */
  title?: string;
  panel?: boolean;
  draw: (r: Rect) => void;
};
/** Cards on a 12-column grid. Narrow pages give each card the full width. */
export function drawBoard(
  ui: CanvasUI,
  area: Rect,
  cards: readonly Card[],
  gap = 12,
) {
  const narrow = area.w < 640;
  const unit = (area.w + gap) / 12;
  let x = 0,
    y = area.y,
    row = 0;
  for (const card of cards) {
    const span = narrow ? 12 : card.w;
    if (x + span > 12) {
      y += row + gap;
      x = row = 0;
    }
    const r = { x: area.x + x * unit, y, w: span * unit - gap, h: card.h };
    if (card.title) {
      ui.panel(r);
      drawHeading(ui, card.title, r.x + 14, r.y + 12, r.w - 28);
      card.draw({ x: r.x + 14, y: r.y + 38, w: r.w - 28, h: r.h - 50 });
    } else if (card.panel) {
      ui.panel(r);
      card.draw({ x: r.x + 14, y: r.y + 10, w: r.w - 28, h: r.h - 22 });
    } else card.draw(r);
    row = Math.max(row, card.h);
    x += span;
  }
  return y + row + gap - area.y;
}
const kpiHeight = (w: number, n: number, tall = 96) => {
  const columns = Math.max(1, Math.min(n, Math.floor((w + 8) / 156)));
  const rows = Math.ceil(n / columns);
  return rows * (columns === 1 ? 44 : tall) + (rows - 1) * 8;
};

/** A steady feed for the live specimens. Frozen with reduced motion. */
export function createFeed(
  keys: readonly string[],
  make: (t: number, random: () => number) => (number | null)[],
  every = 500,
  keep = 160,
) {
  const live = createLiveSeries(keys, keep);
  const random = noise(23);
  let next = shift;
  const add = () => {
    live.push(next, make((next - shift) / 1000, random));
    next += every;
  };
  for (let i = 0; i < keep; i++) add();
  const start = next - every;
  return (time: number) => {
    const now = start + time * 1000;
    for (let guard = 0; next <= now && guard < keep; guard++) add();
    return { live, now };
  };
}

export function createPowerBoard(ui: CanvasUI) {
  const feed = createFeed(["output", "draw"], (t, random) => {
    const burst = Math.sin(t / 9) > 0.72 ? 13 : 0;
    return [
      61 + Math.sin(t / 11) * 4 + random() * 1.6,
      44 + burst + Math.sin(t / 5) * 3 + random() * 2.4,
    ];
  });
  const load = createCartesianChart(ui, "power-load");
  const heat = createCartesianChart(ui, "power-heat");
  const flow = createSankeyChart(ui, "power-flow");
  const jobs = createTimeline(ui, "power-jobs");
  const heatY = walk(90, 640, 14, 560, 830, 4).map((v, i) =>
    i > 52 && i < 57 ? null : v + (i > 60 ? (i - 60) * 4 : 0),
  );
  const heatX = Float64Array.from({ length: 90 }, (_, i) => shift + i * 60_000);
  const nodes = [
    { key: "reactor", label: "Reactor", slot: 0 },
    { key: "solar", label: "Solar array", slot: 1 },
    { key: "bus", label: "Main bus", slot: 7 },
    { key: "bank", label: "Capacitor bank", slot: 4 },
    { key: "engines", label: "Engines", slot: 5 },
    { key: "shield", label: "Shield", slot: 6 },
    { key: "life", label: "Life support", slot: 3 },
    { key: "guns", label: "Weapons", slot: 2 },
    { key: "loss", label: "Heat loss", slot: 5 },
  ];
  const links = [
    { from: "reactor", to: "bus", value: 58 },
    { from: "reactor", to: "loss", value: 6 },
    { from: "solar", to: "bus", value: 7 },
    { from: "bus", to: "engines", value: 24 },
    { from: "bus", to: "shield", value: 16 },
    { from: "bus", to: "life", value: 7 },
    { from: "bus", to: "bank", value: 18 },
    { from: "bank", to: "guns", value: 13 },
  ];
  const lanes = [
    { key: "a", label: "Reactor" },
    { key: "b", label: "Coolant" },
    { key: "c", label: "Shield" },
  ];
  const m = 60_000;
  const spans = [
    {
      key: "1",
      lane: "a",
      from: shift + 2 * m,
      to: shift + 34 * m,
      label: "Fuel rods swapped",
      slot: 0,
    },
    {
      key: "2",
      lane: "a",
      from: shift + 58 * m,
      to: null,
      label: "Output raised",
      slot: 0,
      tone: "warning" as const,
    },
    {
      key: "3",
      lane: "b",
      from: shift + 20 * m,
      to: shift + 46 * m,
      label: "Loop flush",
      slot: 6,
    },
    {
      key: "4",
      lane: "b",
      from: shift + 61 * m,
      label: "Pump 2 tripped",
      tone: "critical" as const,
    },
    {
      key: "5",
      lane: "c",
      from: shift + 40 * m,
      to: shift + 82 * m,
      label: "Recalibration",
      slot: 4,
      progress: 0.7,
    },
  ];
  return ({ area, time, reducedMotion }: KitPageFrame) => {
    const { live, now } = feed(time);
    const { x, y } = live.views;
    if (!reducedMotion) ui.invalidate();
    const output = y[0][y[0].length - 1],
      draw = y[1][y[1].length - 1];
    const w = area.w - 12;
    return drawBoard(ui, area, [
      {
        w: 12,
        h: kpiHeight(w, 5),
        draw: (r) =>
          drawKpiRow(ui, "power-kpi", r, [
            {
              key: "out",
              label: "Reactor output",
              value: output,
              unit: "MW",
              icon: "bolt",
              data: y[0],
              digits: 1,
            },
            {
              key: "use",
              label: "Drawn",
              value: draw,
              unit: "MW",
              icon: "gear",
              data: y[1],
              digits: 1,
              tone: draw > 58 ? "warning" : undefined,
            },
            {
              key: "spare",
              label: "Spare",
              value: output - draw,
              unit: "MW",
              delta: -2.4,
              deltaLabel: "in 1 min",
              digits: 1,
            },
            {
              key: "core",
              label: "Core heat",
              value: 742,
              unit: "°C",
              icon: "flame",
              tone: "warning",
              delta: 38,
              deltaLabel: "in 10 min",
              better: "down",
            },
            {
              key: "bank",
              label: "Capacitor",
              value: 84,
              unit: "%",
              delta: 6,
              deltaLabel: "in 1 min",
            },
          ]),
      },
      {
        w: 8,
        h: 280,
        panel: true,
        draw: (r) =>
          load.draw(r, {
            title: "Generation and draw",
            label: "Generation and draw, last 60 seconds",
            x,
            version: live.version,
            reducedMotion,
            xAxis: { window: 60_000, now },
            yAxis: { unit: "MW", domain: [0, 80] },
            series: [
              {
                key: "output",
                label: "Output",
                y: y[0],
                kind: "line",
                slot: 0,
              },
              { key: "draw", label: "Draw", y: y[1], kind: "line", slot: 1 },
            ],
            lines: [{ value: 72, label: "Rated limit", tone: "critical" }],
          }),
      },
      {
        w: 4,
        h: 280,
        title: "Reactor core",
        draw: (r) => {
          drawArcGauge(
            ui,
            { ...r, h: r.h * 0.62 },
            {
              label: "Core heat",
              value: 742,
              max: 1000,
              unit: "°C",
              style: "needle",
              zones: [
                { from: 0, to: 650, tone: "good" },
                { from: 650, to: 850, tone: "warning" },
                { from: 850, to: 1000, tone: "critical" },
              ],
            },
          );
          drawMeterStack(ui, { ...r, y: r.y + r.h * 0.62 + 12 }, [
            {
              label: "Fuel rods",
              value: 61,
              unit: "%",
              color: vitalColors.fuel,
              warnAt: 0.25,
              dangerAt: 0.1,
              direction: "low-bad",
            },
            {
              label: "Capacitor",
              value: 84,
              max: 100,
              unit: "%",
              color: vitalColors.energy,
              segments: 20,
            },
          ]);
        },
      },
      {
        w: 8,
        h: 330,
        panel: true,
        draw: (r) =>
          flow.draw(r, {
            title: "Power routing",
            label: "Power routing",
            nodes,
            links,
            unit: "MW",
          }),
      },
      {
        w: 4,
        h: 330,
        title: "Reserves",
        draw: (r) => {
          const t = r.w / 3;
          const ripple = reducedMotion ? undefined : time;
          drawTank(
            ui,
            { x: r.x, y: r.y, w: t, h: r.h },
            {
              label: "Coolant",
              value: 212,
              max: 400,
              unit: "L",
              rate: -8,
              color: vitalColors.oxygen,
              warnAt: 0.3,
              dangerAt: 0.15,
              direction: "low-bad",
              time: ripple,
            },
          );
          drawTank(
            ui,
            { x: r.x + t, y: r.y, w: t, h: r.h },
            {
              label: "Oxygen",
              value: 880,
              max: 1000,
              unit: "L",
              rate: 0,
              color: toneColor.good,
              warnAt: 0.3,
              dangerAt: 0.15,
              direction: "low-bad",
              time: ripple,
            },
          );
          drawTank(
            ui,
            { x: r.x + t * 2, y: r.y, w: t, h: r.h },
            {
              label: "Fuel",
              value: 46,
              max: 400,
              unit: "kg",
              rate: -2,
              color: vitalColors.fuel,
              warnAt: 0.3,
              dangerAt: 0.08,
              direction: "low-bad",
              time: ripple,
            },
          );
        },
      },
      {
        w: 6,
        h: 270,
        panel: true,
        draw: (r) =>
          heat.draw(r, {
            title: "Core heat",
            label: "Core heat, last 90 minutes",
            x: heatX,
            xAxis: { kind: "time" },
            yAxis: { unit: "°C", zero: false },
            zoom: true,
            series: [
              {
                key: "heat",
                label: "Core heat",
                y: heatY,
                slot: 5,
              },
            ],
            lines: [{ value: 850, label: "Shutdown at", tone: "critical" }],
            bands: [{ from: 560, to: 650, label: "Normal", tone: "good" }],
            annotations: [
              { x: shift + 61 * m, label: "Pump 2 tripped", tone: "critical" },
            ],
          }),
      },
      {
        w: 6,
        h: 270,
        panel: true,
        draw: (r) =>
          jobs.draw(r, {
            title: "Work log",
            label: "Work log",
            lanes,
            spans,
            domain: [shift, shift + 95 * m],
            now: shift + 90 * m,
          }),
      },
    ]);
  };
}

export function createMarketBoard(ui: CanvasUI) {
  const data = market(120);
  const labels = data.x.length;
  const day = 86_400_000;
  const dates = Float64Array.from(data.x, (i) => shift - (labels - i) * day);
  const group = createChartGroup();
  const price = createCartesianChart(ui, "market-price");
  const volume = createCartesianChart(ui, "market-volume");
  const depth = createCartesianChart(ui, "market-depth");
  const stock = createPieChart(ui, "market-stock");
  const last = data.close[labels - 1],
    before = data.close[labels - 2];
  const goods = [
    {
      name: "Titanium plate",
      price: Number(last.toFixed(1)),
      delta: Number((((last - before) / before) * 100).toFixed(1)),
      seed: 3,
    },
    { name: "Coolant", price: 36.4, delta: -1.1, seed: 5 },
    { name: "Fuel rods", price: 1240, delta: 4.8, seed: 9 },
    { name: "Hull foam", price: 88.7, delta: -6.2, seed: 11 },
    { name: "Circuit board", price: 212.5, delta: 0, seed: 13 },
    { name: "Rations", price: 12.9, delta: 0.8, seed: 17 },
  ].map((g) => ({
    ...g,
    trend: walk(40, 20, 1.4, 5, 40, g.seed).map(
      (v, i) => v + (g.delta * i) / 5,
    ),
  }));
  const at = Array.from({ length: 41 }, (_, i) => Math.round(last) - 20 + i);
  const bids = at.map((_, i) =>
    i <= 19 ? (20 - i) * 210 + (i % 4) * 90 : NaN,
  );
  const asks = at.map((_, i) =>
    i >= 21 ? (i - 20) * 180 + (i % 5) * 70 : NaN,
  );

  return ({ area }: KitPageFrame) =>
    drawBoard(ui, area, [
      {
        w: 12,
        h: kpiHeight(area.w - 12, 4, 80),
        draw: (r) =>
          drawKpiRow(
            ui,
            "market-kpi",
            r,
            [
              {
                key: "last",
                label: "Titanium plate",
                value: last,
                unit: "cr",
                digits: 1,
                delta: last - before,
                deltaLabel: "today",
              },
              {
                key: "high",
                label: "90-day high",
                value: Math.max(...data.high.slice(-90)),
                unit: "cr",
                digits: 1,
              },
              {
                key: "low",
                label: "90-day low",
                value: Math.min(...data.low.slice(-90)),
                unit: "cr",
                digits: 1,
              },
              {
                key: "sold",
                label: "Sold today",
                value: data.volume[labels - 1],
                unit: "plates",
                delta: 312,
                deltaLabel: "since yesterday",
                better: "none",
              },
            ],
            80,
          ),
      },
      {
        w: 8,
        h: 460,
        panel: true,
        draw: (r) => {
          const upper = r.h * 0.72;
          price.draw(
            { ...r, h: upper },
            {
              title: "Titanium plate",
              label: "Titanium plate, daily price",
              x: dates,
              group,
              brush: true,
              xAxis: { kind: "time", format: (v) => formatTime(v, day) },
              yAxis: { unit: "cr", digits: 1 },
              series: [
                {
                  key: "price",
                  label: "Price",
                  kind: "candle",
                  y: data.close,
                  open: data.open,
                  high: data.high,
                  low: data.low,
                },
                {
                  key: "average",
                  label: "12-day average",
                  y: data.average,
                  slot: 1,
                },
              ],
              lines: [{ value: 480, label: "Your order", tone: "neutral" }],
            },
          );
          volume.draw(
            { ...r, y: r.y + upper + 8, h: r.h - upper - 8 },
            {
              label: "Plates sold per day",
              x: dates,
              group,
              zoom: true,
              table: false,
              xAxis: { kind: "time", format: (v) => formatTime(v, day) },
              yAxis: { unit: "plates sold" },
              series: [
                {
                  key: "volume",
                  label: "Sold",
                  kind: "column",
                  y: data.volume,
                  slot: 7,
                },
              ],
            },
          );
        },
      },
      {
        w: 4,
        h: 460,
        title: "Goods",
        draw: (r) => {
          const step = Math.min(66, r.h / goods.length);
          goods.forEach((g, i) => {
            const y = r.y + i * step;
            ui.ctx.fillStyle = chartInk.track;
            ui.ctx.fillRect(r.x, y + step - 1, r.w, 1);
            label(
              ui,
              g.name,
              r.x,
              y + 9,
              15,
              chartInk.text,
              "left",
              r.w * 0.46,
            );
            label(
              ui,
              `${g.delta > 0 ? "▲ +" : g.delta < 0 ? "▼ −" : ""}${Math.abs(g.delta)}%`,
              r.x,
              y + 28,
              13,
              chartInk.label,
            );
            drawSparkline(
              ui,
              { x: r.x + r.w * 0.48, y: y + 10, w: r.w * 0.24, h: step - 22 },
              g.trend,
              {
                color:
                  g.delta < 0
                    ? toneColor.critical
                    : g.delta > 0
                      ? toneColor.good
                      : chartInk.label,
              },
            );
            label(
              ui,
              `${g.price.toLocaleString("en-US")} cr`,
              r.x + r.w,
              y + 16,
              15,
              chartInk.text,
              "right",
              r.w * 0.26,
            );
          });
        },
      },
      {
        w: 7,
        h: 260,
        panel: true,
        draw: (r) =>
          depth.draw(r, {
            title: "Order depth",
            label: "Order depth by price",
            x: at,
            xAxis: { unit: "cr", label: "Price", integer: true },
            yAxis: { unit: "plates" },
            series: [
              { key: "bids", label: "Buyers", kind: "step", y: bids, slot: 0 },
              { key: "asks", label: "Sellers", kind: "step", y: asks, slot: 5 },
            ],
            annotations: [{ x: Math.round(last), label: "Last price" }],
          }),
      },
      {
        w: 5,
        h: 260,
        panel: true,
        draw: (r) =>
          stock.draw(r, {
            title: "Your holdings",
            label: "Holdings by value",
            unit: "cr",
            table: false,
            slices: [
              { key: "ti", label: "Titanium", value: 48200 },
              { key: "rods", label: "Fuel rods", value: 27300 },
              { key: "circuits", label: "Circuits", value: 16900 },
              { key: "foam", label: "Hull foam", value: 7400 },
              { key: "other", label: "Other", value: 5100 },
            ],
          }),
      },
    ]);
}

export function createCombatBoard(ui: CanvasUI) {
  const length = 60;
  const x = Float64Array.from({ length }, (_, i) => i * 5);
  const dealt = series(
    length,
    (i, random) =>
      Math.max(
        0,
        (Math.sin(i / 4) + 0.6) * 420 + random() * 260 - (i > 44 ? 300 : 0),
      ),
    5,
  );
  const taken = series(
    length,
    (i, random) => Math.max(0, (Math.cos(i / 5) + 0.2) * 260 + random() * 180),
    8,
  );
  const shield = walk(length, 320, 26, 0, 320, 12).map((v, i) =>
    Math.max(0, v - i * 3.2),
  );
  const hull = series(
    length,
    (i) => (i < 34 ? 100 : Math.max(41, 100 - (i - 34) * 3.1)),
    2,
  );
  const damage = createCartesianChart(ui, "combat-damage");
  const armour = createCartesianChart(ui, "combat-armour");
  const sources = createBarChart(ui, "combat-sources");
  const hits = createHeatmap(ui, "combat-hits");
  const log = createTimeline(ui, "combat-log");
  const group = createChartGroup();
  const clock = (v: number) =>
    `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, "0")}`;
  const values = [22, 14, 9, 4, 31, 18, 12, 0, 8, 26, 17, 6, 3, 7, 19, 11];
  const crew = [
    { name: "Dastari", role: "Pilot", health: 100, dealt: 9120, hit: 0.64 },
    { name: "Nova", role: "Engineer", health: 72, dealt: 2480, hit: 0.41 },
    { name: "Rook", role: "Gunner", health: 23, dealt: 14350, hit: 0.72 },
    { name: "Vesper", role: "Medic", health: 0, dealt: 610, hit: 0.28 },
  ];
  return ({ area }: KitPageFrame) =>
    drawBoard(ui, area, [
      {
        w: 12,
        h: kpiHeight(area.w - 12, 4),
        draw: (r) =>
          drawKpiRow(ui, "combat-kpi", r, [
            {
              key: "dealt",
              label: "Damage dealt",
              value: 26560,
              icon: "crosshair",
              data: dealt,
              spark: { bars: true },
            },
            {
              key: "taken",
              label: "Damage taken",
              value: 11240,
              icon: "shield",
              data: taken,
              spark: { bars: true, color: toneColor.critical },
            },
            {
              key: "hit",
              label: "Shots on target",
              value: 58,
              unit: "%",
              delta: 7,
              deltaLabel: "above your average",
            },
            { key: "time", label: "Fight length", value: 295, format: clock },
          ]),
      },
      {
        w: 7,
        h: 420,
        panel: true,
        draw: (r) => {
          const half = r.h * 0.52;
          damage.draw(
            { ...r, h: half },
            {
              title: "Damage over time",
              label: "Damage per second",
              x,
              group,
              xAxis: { format: clock, label: "Time" },
              yAxis: { unit: "damage/s" },
              series: [
                {
                  key: "dealt",
                  label: "Dealt",
                  kind: "area",
                  y: dealt,
                  slot: 0,
                },
                {
                  key: "taken",
                  label: "Taken",
                  kind: "area",
                  y: taken,
                  slot: 2,
                },
              ],
              annotations: [
                { x: 85, label: "Raider destroyed" },
                { x: 170, label: "Hull breach", tone: "critical" },
              ],
            },
          );
          armour.draw(
            { ...r, y: r.y + half + 10, h: r.h - half - 10 },
            {
              label: "Shield and hull",
              x,
              group,
              xAxis: { format: clock, label: "Time" },
              yAxis: { label: "Shield", domain: [0, 400] },
              rightAxis: { label: "Hull", unit: "%", domain: [0, 100] },
              series: [
                { key: "shield", label: "Shield", y: shield, slot: 7 },
                {
                  key: "hull",
                  label: "Hull",
                  y: hull,
                  kind: "step",
                  axis: "right",
                  slot: 1,
                },
              ],
            },
          );
        },
      },
      {
        w: 5,
        h: 420,
        panel: true,
        draw: (r) => {
          sources.draw(
            { ...r, h: r.h * 0.5 },
            {
              title: "Damage by weapon",
              label: "Damage by weapon",
              table: false,
              series: [{ key: "damage", label: "Damage", slot: 0 }],
              rows: [
                { key: "rail", label: "Railgun", values: [10820] },
                { key: "laser", label: "Pulse laser", values: [7240] },
                { key: "missile", label: "Missiles", values: [5110] },
                { key: "pd", label: "Point defence", values: [2470] },
                { key: "ram", label: "Collision", values: [920] },
              ],
            },
          );
          drawHeading(ui, "Hits by section", r.x, r.y + r.h * 0.5 + 12, r.w);
          hits.draw(
            { ...r, y: r.y + r.h * 0.5 + 34, h: r.h * 0.5 - 34 },
            {
              label: "Hits by hull section and weapon",
              table: false,
              print: true,
              rows: ["Bow", "Port", "Starboard", "Stern"],
              columns: ["Kinetic", "Laser", "Missile", "Ram"],
              values,
            },
          );
        },
      },
      {
        w: 7,
        h: 250,
        panel: true,
        draw: (r) =>
          log.draw(r, {
            title: "Events",
            label: "Fight events",
            formatX: (v) => clock(v / 1000),
            domain: [0, 295_000],
            lanes: [
              { key: "guns", label: "Weapons" },
              { key: "ship", label: "Ship" },
              { key: "crew", label: "Crew" },
            ],
            spans: [
              {
                key: "1",
                lane: "guns",
                from: 12_000,
                to: 88_000,
                label: "Railgun volley",
                slot: 0,
              },
              {
                key: "2",
                lane: "guns",
                from: 120_000,
                to: 205_000,
                label: "Missile lock",
                slot: 1,
              },
              {
                key: "3",
                lane: "ship",
                from: 98_000,
                to: 164_000,
                label: "Shield down",
                tone: "warning",
              },
              {
                key: "4",
                lane: "ship",
                from: 170_000,
                label: "Hull breach",
                tone: "critical",
              },
              {
                key: "5",
                lane: "ship",
                from: 182_000,
                to: 262_000,
                label: "Repairs",
                slot: 3,
              },
              {
                key: "6",
                lane: "crew",
                from: 172_000,
                label: "Vesper down",
                tone: "critical",
              },
              {
                key: "7",
                lane: "crew",
                from: 40_000,
                to: 150_000,
                label: "Boarders repelled",
                slot: 4,
              },
            ],
          }),
      },
      {
        w: 5,
        h: 250,
        title: "Crew",
        draw: (r) => {
          const step = Math.min(44, (r.h - 20) / crew.length);
          const narrow = r.w < 400;
          const cols = narrow ? [0.34, 0.68] : [0.3, 0.62, 0.8];
          label(ui, "Name", r.x, r.y, 13, chartInk.muted);
          label(ui, "Health", r.x + r.w * cols[0], r.y, 13, chartInk.muted);
          label(
            ui,
            "Dealt",
            r.x + r.w * (narrow ? 1 : cols[2]),
            r.y,
            13,
            chartInk.muted,
            "right",
          );
          if (!narrow)
            label(ui, "On target", r.x + r.w, r.y, 13, chartInk.muted, "right");
          crew.forEach((p, i) => {
            const y = r.y + 20 + i * step;
            ui.ctx.fillStyle = chartInk.track;
            ui.ctx.fillRect(r.x, y, r.w, 1);
            label(
              ui,
              p.name,
              r.x,
              y + 5,
              15,
              chartInk.text,
              "left",
              r.w * cols[0] - 8,
            );
            label(
              ui,
              p.role,
              r.x,
              y + 22,
              12,
              chartInk.label,
              "left",
              r.w * cols[0] - 8,
            );
            drawMeterCell(
              ui,
              {
                x: r.x + r.w * cols[0],
                y,
                w: r.w * (cols[1] - cols[0]) - 10,
                h: step,
              },
              {
                label: "Health",
                value: p.health,
                color: vitalColors.stamina,
                warnAt: 0.4,
                dangerAt: 0.25,
                direction: "low-bad",
              },
            );
            label(
              ui,
              p.dealt.toLocaleString("en-US"),
              r.x + r.w * (narrow ? 1 : cols[2]),
              y + step / 2 - 8,
              15,
              chartInk.text,
              "right",
            );
            if (!narrow)
              label(
                ui,
                `${Math.round(p.hit * 100)}%`,
                r.x + r.w,
                y + step / 2 - 8,
                15,
                chartInk.text,
                "right",
              );
          });
        },
      },
    ]);
}

export function createNetworkBoard(ui: CanvasUI) {
  const feed = createFeed(["delay", "slow"], (t, random) => {
    const lost = t % 41 > 38;
    return [
      lost ? null : 38 + random() * 9 + (random() > 0.95 ? 46 : 0),
      lost ? null : 61 + random() * 14 + (random() > 0.9 ? 50 : 0),
    ];
  });
  const delay = createCartesianChart(ui, "net-delay");
  const spread = createCartesianChart(ui, "net-spread");
  const traffic = createCartesianChart(ui, "net-traffic");
  const load = createHeatmap(ui, "net-load");
  const random = noise(77);
  const bins = histogram(
    Array.from(
      { length: 1400 },
      () =>
        34 +
        (random() + random() + random()) * 11 +
        (random() > 0.94 ? random() * 60 : 0),
    ),
    22,
  );
  const middle = bins.counts.map(
    (_, i) => (bins.edges[i] + bins.edges[i + 1]) / 2,
  );
  const tx = Float64Array.from({ length: 40 }, (_, i) => shift + i * 15_000);
  const parts = [
    { key: "motion", label: "Motion", base: 42, seed: 3 },
    { key: "state", label: "Ship state", base: 24, seed: 4 },
    { key: "chat", label: "Chat", base: 6, seed: 5 },
  ].map((p, slot): ChartSeries => ({
    key: p.key,
    label: p.label,
    kind: "area",
    slot,
    y: walk(40, p.base, p.base * 0.12, p.base * 0.5, p.base * 1.7, p.seed),
  }));
  const hours = Array.from({ length: 24 }, (_, i) =>
    String(i).padStart(2, "0"),
  );
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const grid = series(
    168,
    (i, r) => {
      const h = i % 24;
      return h === 4 && i > 100
        ? NaN
        : Math.max(
            3,
            24 +
              Math.sin(((h - 9) / 24) * Math.PI * 2) * 18 +
              r() * 14 +
              (Math.floor(i / 24) > 4 ? 12 : 0),
          );
    },
    31,
  );
  return ({ area, time, reducedMotion }: KitPageFrame) => {
    const { live, now } = feed(time);
    const { x, y } = live.views;
    if (!reducedMotion) ui.invalidate();
    return drawBoard(ui, area, [
      {
        w: 12,
        h: kpiHeight(area.w - 12, 5),
        draw: (r) =>
          drawKpiRow(ui, "net-kpi", r, [
            {
              key: "delay",
              label: "Round trip",
              value: 43,
              unit: "ms",
              data: y[0],
              better: "down",
              delta: -3,
              deltaLabel: "in 1 min",
            },
            {
              key: "p95",
              label: "Slowest 5%",
              value: 82,
              unit: "ms",
              data: y[1],
              tone: "warning",
            },
            {
              key: "lost",
              label: "Missed updates",
              value: 0.8,
              unit: "%",
              better: "down",
              delta: 0.3,
              deltaLabel: "in 1 min",
            },
            {
              key: "rate",
              label: "Server rate",
              value: 20,
              unit: "Hz",
              tone: "good",
            },
            { key: "queue", label: "Waiting inputs", value: 2 },
          ]),
      },
      {
        w: 8,
        h: 290,
        panel: true,
        draw: (r) =>
          delay.draw(r, {
            title: "Round trip",
            label: "Round trip time, last 60 seconds",
            x,
            version: live.version,
            reducedMotion,
            xAxis: { window: 60_000, now },
            yAxis: { unit: "ms" },
            series: [
              { key: "delay", label: "Typical", y: y[0], slot: 0 },
              { key: "slow", label: "Slowest 5%", y: y[1], slot: 1 },
            ],
            lines: [{ value: 120, label: "Noticeable above", tone: "warning" }],
          }),
      },
      {
        w: 4,
        h: 290,
        title: "Links",
        draw: (r) => {
          const rows = [
            { name: "Server", strength: 0.94 },
            { name: "Station relay", strength: 0.7 },
            { name: "Fleet channel", strength: 0.4 },
            { name: "Probe 7", strength: 0.12 },
            { name: "Outpost", strength: null },
          ];
          const step = Math.min(32, (r.h - 88) / rows.length);
          rows.forEach((q, i) => {
            label(
              ui,
              q.name,
              r.x,
              r.y + i * step + 6,
              14,
              chartInk.label,
              "left",
              r.w - 100,
            );
            drawSignal(
              ui,
              { x: r.x + r.w - 92, y: r.y + i * step, w: 92, h: 26 },
              { strength: q.strength },
            );
          });
          drawCapacityBar(
            ui,
            { ...r, y: r.y + r.h - 78 },
            {
              label: "Bandwidth",
              unit: "kB/s",
              capacity: 128,
              parts: [
                { key: "motion", label: "Motion", value: 44 },
                { key: "state", label: "State", value: 25 },
                { key: "chat", label: "Chat", value: 6 },
              ],
            },
          );
        },
      },
      {
        w: 6,
        h: 250,
        panel: true,
        draw: (r) =>
          spread.draw(r, {
            title: "Round trip spread",
            label: "Round trip spread, 1,400 samples",
            x: middle,
            xAxis: { unit: "ms", label: "Round trip" },
            yAxis: { label: "Samples", integer: true },
            series: [
              {
                key: "count",
                label: "Samples",
                kind: "column",
                y: bins.counts,
                slot: 0,
              },
            ],
          }),
      },
      {
        w: 6,
        h: 250,
        panel: true,
        draw: (r) =>
          traffic.draw(r, {
            title: "Data received",
            label: "Data received by kind",
            x: tx,
            stacked: true,
            xAxis: { kind: "time" },
            yAxis: { unit: "kB/s" },
            series: parts,
          }),
      },
      {
        w: 12,
        h: 270,
        panel: true,
        draw: (r) =>
          load.draw(r, {
            title: "Server load by hour",
            label: "Server load by day and hour",
            rows: days,
            columns: hours,
            values: grid,
            axis: { unit: "%", digits: 0 },
            domain: [0, 80],
          }),
      },
    ]);
  };
}
