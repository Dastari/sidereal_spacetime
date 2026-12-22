import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { drawSpecimens, type KitPage } from "../gallery-page";
import {
  createCombatBoard,
  createFeed,
  createMarketBoard,
  createNetworkBoard,
  createPowerBoard,
} from "./boards";
import { createCartesianChart, createChartGroup } from "./cartesian";
import { chartInk, toneColor, vitalColors } from "./colors";
import { createFunnelChart, createSankeyChart, createTreemap } from "./flow";
import { formatTime } from "./format";
import {
  drawArcGauge,
  drawBattery,
  drawCountdown,
  drawRing,
  drawSignal,
  drawTank,
} from "./gauges";
import { drawAttitude, drawCompassTape } from "./instruments";
import {
  createBarChart,
  createHeatmap,
  createScatterChart,
  createTimeline,
} from "./marks";
import {
  drawCapacityBar,
  drawLevelScale,
  drawBalance,
  drawMeterCell,
  drawMeterStack,
  drawMilestoneTrack,
  drawProgress,
} from "./meters";
import {
  createPieChart,
  createPolarPlot,
  createRadarChart,
  createRadialBarChart,
  createSunburst,
} from "./radial";
import { createEase, histogram } from "./sample";
import { market, minutes, noise, series, shift, walk } from "./samples";
import { createSignalScope, drawBullet, drawSparkline } from "./spark";
import { drawHeroStat, drawKpiRow, drawStatTile } from "./tiles";

/** Specimens sit on a panel, as they would in a window. */
const onPanel = (ui: CanvasUI, draw: (r: Rect) => void) => (r: Rect) => {
  ui.panel(r);
  draw({ x: r.x + 14, y: r.y + 13, w: r.w - 28, h: r.h - 25 });
};

const lines: KitPage = {
  id: "lines",
  title: "Lines and areas",
  create: (ui) => {
    const n = 120;
    const x = minutes(n);
    const systems = [
      { key: "engines", label: "Engines", y: walk(n, 34, 3, 12, 58, 3) },
      {
        key: "shield",
        label: "Shield",
        y: walk(n, 22, 2.4, 6, 40, 5).map((v, i) =>
          i > 62 && i < 74 ? null : v,
        ),
      },
      { key: "weapons", label: "Weapons", y: walk(n, 9, 2.8, 0, 34, 8) },
    ];
    const heat = walk(n, 58, 3.4, 40, 96, 13);
    const long = walk(20_000, 200, 5, 80, 420, 21);
    const longX = Float64Array.from(
      { length: 20_000 },
      (_, i) => shift + i * 1000,
    );
    const signal = series(
      60,
      (i, r) => 10 ** (1 + 4.2 * Math.exp(-((i - 32) ** 2) / 90) + r() * 0.3),
      4,
    );
    const airlock = series(
      48,
      (i) => [0, 0, 2, 2, 1, 3, 3, 0][Math.floor(i / 6)],
      1,
    );
    const c = Object.fromEntries(
      [
        "draw",
        "area",
        "stack",
        "share",
        "step",
        "axes",
        "log",
        "long",
        "gap",
      ].map((k) => [k, createCartesianChart(ui, `lines-${k}`)]),
    );
    const time = { kind: "time" as const };
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Lines with a limit, an event and a gap in one feed",
            height: 300,
            wide: true,
            draw: onPanel(ui, (r) =>
              c.draw.draw(r, {
                label: "Power draw by system, last two hours",
                title: "Power draw by system",
                x,
                xAxis: time,
                yAxis: { unit: "MW" },
                endLabels: true,
                zoom: true,
                series: systems,
                lines: [
                  { value: 50, label: "Breaker trips at", tone: "critical" },
                ],
                annotations: [
                  { x: shift + 28 * 60_000, label: "Undocked" },
                  {
                    x: shift + 62 * 60_000,
                    to: shift + 74 * 60_000,
                    label: "Shield offline",
                    tone: "warning",
                  },
                ],
              }),
            ),
          },
          {
            label: "Area with a normal range",
            height: 230,
            draw: onPanel(ui, (r) =>
              c.area.draw(r, {
                label: "Core heat",
                title: "Core heat",
                x,
                xAxis: time,
                yAxis: { unit: "°C" },
                series: [
                  {
                    key: "heat",
                    label: "Core heat",
                    kind: "area",
                    y: heat,
                    slot: 5,
                  },
                ],
                bands: [{ from: 45, to: 70, label: "Normal", tone: "good" }],
              }),
            ),
          },
          {
            label: "Stacked areas",
            height: 230,
            draw: onPanel(ui, (r) =>
              c.stack.draw(r, {
                label: "Power draw, stacked",
                title: "Total draw",
                x,
                xAxis: time,
                yAxis: { unit: "MW" },
                stacked: true,
                series: systems.map((s) => ({ ...s, kind: "area" as const })),
              }),
            ),
          },
          {
            label: "Shares of the whole",
            height: 230,
            draw: onPanel(ui, (r) =>
              c.share.draw(r, {
                label: "Power draw, share by system",
                title: "Share of draw",
                x,
                xAxis: time,
                yAxis: { unit: "MW", format: (v) => String(+v.toFixed(1)) },
                stacked: "percent",
                series: systems.map((s) => ({ ...s, kind: "area" as const })),
              }),
            ),
          },
          {
            label: "Steps, for states and counts",
            height: 230,
            draw: onPanel(ui, (r) =>
              c.step.draw(r, {
                label: "Crew in the airlock",
                title: "Crew in the airlock",
                x: x.subarray(0, 48),
                xAxis: time,
                yAxis: { integer: true },
                series: [
                  {
                    key: "crew",
                    label: "Crew",
                    kind: "step",
                    y: airlock,
                    slot: 4,
                  },
                ],
              }),
            ),
          },
          {
            label: "Two units on shared gridlines",
            height: 230,
            draw: onPanel(ui, (r) =>
              c.axes.draw(r, {
                label: "Heat and draw",
                title: "Heat and draw",
                x,
                xAxis: time,
                yAxis: { label: "Draw", unit: "MW" },
                rightAxis: { label: "Heat", unit: "°C" },
                series: [
                  { key: "draw", label: "Draw", y: systems[0].y, slot: 0 },
                  {
                    key: "heat",
                    label: "Heat",
                    y: heat,
                    slot: 5,
                    axis: "right",
                  },
                ],
              }),
            ),
          },
          {
            label: "Logarithmic scale",
            height: 230,
            draw: onPanel(ui, (r) =>
              c.log.draw(r, {
                label: "Radiation by distance",
                title: "Radiation",
                xAxis: { label: "Distance", unit: "km" },
                yAxis: { kind: "log", unit: "mSv" },
                series: [{ key: "dose", label: "Dose", y: signal, slot: 3 }],
              }),
            ),
          },
          {
            label: "20,000 samples with an overview strip",
            height: 310,
            wide: true,
            draw: onPanel(ui, (r) =>
              c.long.draw(r, {
                label: "Trade route traffic",
                title: "Trade route traffic",
                x: longX,
                xAxis: time,
                yAxis: { unit: "ships/h" },
                brush: true,
                series: [
                  {
                    key: "traffic",
                    label: "Traffic",
                    kind: "line",
                    y: long,
                    slot: 0,
                  },
                ],
              }),
            ),
          },
          {
            label: "Missing samples bridged",
            height: 210,
            draw: onPanel(ui, (r) =>
              c.gap.draw(r, {
                label: "Shield draw",
                title: "Shield draw",
                x,
                xAxis: time,
                yAxis: { unit: "MW" },
                gaps: "bridge",
                series: [{ ...systems[1], slot: 1 }],
              }),
            ),
          },
        ],
        300,
      );
  },
};

const bars: KitPage = {
  id: "bars",
  title: "Bars and histograms",
  create: (ui) => {
    const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const mined = [
      { key: "iron", label: "Iron", y: [42, 55, 38, 61, 70, 24, 18] },
      { key: "ice", label: "Ice", y: [28, 21, 33, 26, 19, 40, 37] },
      { key: "titan", label: "Titanium", y: [8, 12, 15, 11, 22, 9, 6] },
    ].map((s) => ({ ...s, kind: "column" as const }));
    const random = noise(6);
    const shots = histogram(
      Array.from(
        { length: 900 },
        () => 80 + (random() + random() + random() + random()) * 60,
      ),
      18,
    );
    const c = Object.fromEntries(
      ["group", "stack", "net", "hist", "combo"].map((k) => [
        k,
        createCartesianChart(ui, `bars-${k}`),
      ]),
    );
    const rank = createBarChart(ui, "bars-rank"),
      cost = createBarChart(ui, "bars-cost"),
      rep = createBarChart(ui, "bars-rep"),
      multi = createBarChart(ui, "bars-multi");
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Grouped",
            height: 240,
            draw: onPanel(ui, (r) =>
              c.group.draw(r, {
                label: "Ore mined per day",
                title: "Ore mined",
                xAxis: { labels: days, label: "Day" },
                yAxis: { unit: "t" },
                series: mined,
              }),
            ),
          },
          {
            label: "Stacked",
            height: 240,
            draw: onPanel(ui, (r) =>
              c.stack.draw(r, {
                label: "Ore mined per day, stacked",
                title: "Ore mined",
                stacked: true,
                xAxis: { labels: days, label: "Day" },
                yAxis: { unit: "t" },
                series: mined,
              }),
            ),
          },
          {
            label: "Gains and losses",
            height: 240,
            draw: onPanel(ui, (r) =>
              c.net.draw(r, {
                label: "Net credits per day",
                title: "Net credits",
                xAxis: { labels: days, label: "Day" },
                yAxis: { unit: "cr" },
                values: true,
                series: [
                  {
                    key: "net",
                    label: "Net",
                    kind: "column",
                    y: [420, -180, 260, 510, -340, 90, 0],
                    slot: 0,
                  },
                ],
              }),
            ),
          },
          {
            label: "Columns with a line",
            height: 240,
            draw: onPanel(ui, (r) =>
              c.combo.draw(r, {
                label: "Titanium mined against plan",
                title: "Titanium against plan",
                xAxis: { labels: days, label: "Day" },
                yAxis: { unit: "t" },
                series: [
                  { ...mined[2], slot: 2 },
                  {
                    key: "plan",
                    label: "Plan",
                    y: [10, 10, 12, 12, 14, 14, 14],
                    slot: 0,
                  },
                ],
              }),
            ),
          },
          {
            label: "Histogram",
            height: 240,
            draw: onPanel(ui, (r) =>
              c.hist.draw(r, {
                label: "Damage per hit, 900 shots",
                title: "Damage per hit",
                x: shots.counts.map(
                  (_, i) => (shots.edges[i] + shots.edges[i + 1]) / 2,
                ),
                xAxis: { label: "Damage" },
                yAxis: { label: "Shots", integer: true },
                series: [
                  {
                    key: "shots",
                    label: "Shots",
                    kind: "column",
                    y: shots.counts,
                    slot: 0,
                  },
                ],
                annotations: [{ x: 200, label: "Armour stops less than 200" }],
              }),
            ),
          },
          {
            label: "Ranked, with a target",
            height: 240,
            draw: onPanel(ui, (r) =>
              rank.draw(r, {
                label: "Cargo delivered by ship",
                title: "Cargo delivered",
                axis: { unit: "t" },
                series: [{ key: "cargo", label: "Cargo", slot: 0 }],
                rows: [
                  { key: "wren", label: "Wren", values: [412], target: 380 },
                  {
                    key: "orion",
                    label: "Orion Crest",
                    values: [367],
                    target: 380,
                  },
                  {
                    key: "kestrel",
                    label: "Kestrel",
                    values: [248],
                    target: 260,
                  },
                  {
                    key: "mule",
                    label: "Long Haul Mule",
                    values: [190],
                    target: 380,
                  },
                  { key: "tern", label: "Tern", values: [null], target: 120 },
                ],
              }),
            ),
          },
          {
            label: "Stacked rows",
            height: 240,
            draw: onPanel(ui, (r) =>
              cost.draw(r, {
                label: "Build cost by part",
                title: "Build cost",
                mode: "stacked",
                axis: { unit: "cr" },
                series: [
                  { key: "hull", label: "Hull" },
                  { key: "fit", label: "Fittings" },
                  { key: "labour", label: "Labour" },
                ],
                rows: [
                  { key: "s", label: "Small", values: [420, 210, 90] },
                  { key: "m", label: "Medium", values: [980, 640, 220] },
                  { key: "l", label: "Large", values: [1840, 1520, 460] },
                ],
              }),
            ),
          },
          {
            label: "Facing rows",
            height: 240,
            draw: onPanel(ui, (r) =>
              rep.draw(r, {
                label: "Votes by faction",
                title: "Votes on the treaty",
                mode: "diverging",
                series: [
                  { key: "against", label: "Against", slot: 5 },
                  { key: "for", label: "For", slot: 0 },
                ],
                rows: [
                  { key: "orion", label: "Orion Crest", values: [-120, 340] },
                  { key: "ember", label: "Ember Pact", values: [-410, 80] },
                  { key: "free", label: "Free Traders", values: [-210, 260] },
                  { key: "veil", label: "Veil", values: [-60, 30] },
                ],
              }),
            ),
          },
          {
            label: "Grouped rows",
            height: 260,
            draw: onPanel(ui, (r) =>
              multi.draw(r, {
                label: "Shots by weapon",
                title: "Shots by weapon",
                series: [
                  { key: "fired", label: "Fired" },
                  { key: "hit", label: "On target" },
                ],
                rows: [
                  { key: "rail", label: "Railgun", values: [48, 31] },
                  { key: "laser", label: "Pulse laser", values: [312, 204] },
                  { key: "pd", label: "Point defence", values: [620, 188] },
                ],
              }),
            ),
          },
        ],
        300,
      );
  },
};

const parts: KitPage = {
  id: "parts",
  title: "Parts and flows",
  create: (ui) => {
    const cargo = [
      {
        key: "ore",
        label: "Ore",
        children: [
          { key: "iron", label: "Iron", value: 84 },
          { key: "ti", label: "Titanium", value: 46 },
          { key: "ni", label: "Nickel", value: 22 },
          { key: "cu", label: "Copper", value: 9 },
        ],
      },
      {
        key: "parts",
        label: "Parts",
        children: [
          { key: "plate", label: "Hull plate", value: 52 },
          { key: "wire", label: "Wiring", value: 18 },
          { key: "pump", label: "Pumps", value: 12 },
        ],
      },
      {
        key: "supply",
        label: "Supplies",
        children: [
          { key: "food", label: "Rations", value: 30 },
          { key: "o2", label: "Oxygen", value: 24 },
          { key: "med", label: "Medkits", value: 6 },
        ],
      },
      {
        key: "ammo",
        label: "Ammunition",
        children: [
          { key: "rail", label: "Rail slugs", value: 20 },
          { key: "miss", label: "Missiles", value: 14 },
        ],
      },
    ];
    const pie = createPieChart(ui, "parts-pie"),
      donut = createPieChart(ui, "parts-donut"),
      radial = createRadialBarChart(ui, "parts-radial"),
      funnel = createFunnelChart(ui, "parts-funnel"),
      tree = createTreemap(ui, "parts-tree"),
      sun = createSunburst(ui, "parts-sun"),
      flow = createSankeyChart(ui, "parts-flow");
    const slices = [
      { key: "hull", label: "Hull", value: 412 },
      { key: "engines", label: "Engines", value: 268 },
      { key: "cargo", label: "Cargo", value: 190 },
      { key: "crew", label: "Crew quarters", value: 84 },
      { key: "other", label: "Other", value: 46 },
    ];
    const nodes = [
      { key: "ore", label: "Iron ore" },
      { key: "coal", label: "Carbon", slot: 4 },
      { key: "smelter", label: "Smelter", slot: 1 },
      { key: "slag", label: "Slag", slot: 7 },
      { key: "steel", label: "Steel", slot: 6 },
      { key: "press", label: "Plate press", slot: 5 },
      { key: "wire", label: "Wire mill", slot: 2 },
      { key: "store", label: "Store", slot: 3 },
    ];
    const links = [
      { from: "ore", to: "smelter", value: 120 },
      { from: "coal", to: "smelter", value: 24 },
      { from: "smelter", to: "steel", value: 110 },
      { from: "smelter", to: "slag", value: 34 },
      { from: "steel", to: "press", value: 62 },
      { from: "steel", to: "wire", value: 28 },
      { from: "steel", to: "store", value: 20 },
      { from: "press", to: "store", value: 62 },
    ];
    const root = { key: "ship", label: "Ship mass", children: cargo };
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Donut with amounts",
            height: 240,
            draw: onPanel(ui, (r) =>
              donut.draw(r, {
                label: "Ship mass by part",
                title: "Mass by part",
                unit: "t",
                slices,
              }),
            ),
          },
          {
            label: "Pie",
            height: 240,
            draw: onPanel(ui, (r) =>
              pie.draw(r, {
                label: "Ship mass by part",
                title: "Mass by part",
                unit: "t",
                hole: 0,
                slices: slices.slice(0, 4),
              }),
            ),
          },
          {
            label: "Radial bars",
            height: 240,
            draw: onPanel(ui, (r) =>
              radial.draw(r, {
                label: "Station levels",
                title: "Station levels",
                unit: "%",
                bars: [
                  { key: "power", label: "Power", value: 82 },
                  { key: "air", label: "Air", value: 96, slot: 6 },
                  { key: "water", label: "Water", value: 58, slot: 7 },
                  { key: "food", label: "Food", value: 21, tone: "warning" },
                ],
              }),
            ),
          },
          {
            label: "Funnel",
            height: 270,
            draw: onPanel(ui, (r) =>
              funnel.draw(r, {
                label: "Missile outcomes",
                title: "Missiles",
                stages: [
                  { key: "fired", label: "Fired", value: 240 },
                  { key: "lock", label: "Held lock", value: 186 },
                  { key: "through", label: "Past defences", value: 74 },
                  { key: "hit", label: "Hit", value: 51 },
                ],
              }),
            ),
          },
          {
            label: "Sunburst",
            height: 340,
            draw: onPanel(ui, (r) =>
              sun.draw(r, {
                label: "Cargo by group",
                title: "Cargo by group",
                unit: "t",
                root,
              }),
            ),
          },
          {
            label: "Cargo hold as a treemap, with free space",
            height: 340,
            wide: true,
            draw: onPanel(ui, (r) =>
              tree.draw(r, {
                label: "Cargo hold",
                title: "Cargo hold",
                unit: "t",
                nodes: cargo,
                capacity: 420,
              }),
            ),
          },
          {
            label: "Production flow",
            height: 340,
            wide: true,
            draw: onPanel(ui, (r) =>
              flow.draw(r, {
                label: "Steel production",
                title: "Steel production",
                unit: "t/h",
                nodes,
                links,
              }),
            ),
          },
        ],
        300,
      );
  },
};

const compare: KitPage = {
  id: "compare",
  title: "Comparisons and maps",
  create: (ui) => {
    const ships = createRadarChart(ui, "compare-ships"),
      crew = createRadarChart(ui, "compare-crew"),
      scatter = createScatterChart(ui, "compare-scatter"),
      bubble = createScatterChart(ui, "compare-bubble"),
      heat = createHeatmap(ui, "compare-heat"),
      pivot = createHeatmap(ui, "compare-pivot"),
      state = createHeatmap(ui, "compare-state"),
      polar = createPolarPlot(ui, "compare-polar"),
      sensor = createPolarPlot(ui, "compare-sensor");
    const random = noise(41);
    const group = (
      key: string,
      name: string,
      x: number,
      y: number,
      n: number,
    ) => ({
      key,
      label: name,
      points: Array.from({ length: n }, (_, i) => ({
        x: x + (random() - 0.5) * x * 0.9,
        y: y + (random() - 0.5) * y * 0.8,
        label: `${name} ${i + 1}`,
      })),
    });
    const groups = [
      group("scout", "Scouts", 40, 620, 18),
      group("cargo", "Freighters", 320, 180, 16),
      group("war", "Warships", 190, 380, 14),
    ];
    const thermal = series(
      72,
      (i, r) => {
        const a = (i / 72) * Math.PI * 2;
        return (
          30 +
          170 * Math.exp(-((Math.abs(a - Math.PI) / 0.5) ** 2)) +
          34 * Math.abs(Math.sin(a)) +
          r() * 9
        );
      },
      6,
    );
    const quiet = thermal.map((v) => v * 0.42 + 8);
    const reach = series(
      72,
      (i) =>
        i > 31 && i < 41 ? 5 : 88 + Math.cos((i / 72) * Math.PI * 2) * 40,
      2,
    );
    const delta = series(
      60,
      (i, r) => (r() - 0.45) * 40 + (i % 10) * 1.5 - 6,
      18,
    );
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Ships side by side",
            height: 330,
            draw: onPanel(ui, (r) =>
              ships.draw(r, {
                label: "Ship comparison",
                title: "Ship comparison",
                axes: [
                  { key: "speed", label: "Speed", max: 500, unit: "m/s" },
                  { key: "turn", label: "Turning", max: 60, unit: "°/s" },
                  { key: "armour", label: "Armour", max: 1000 },
                  { key: "shield", label: "Shield", max: 800 },
                  { key: "cargo", label: "Cargo", max: 400, unit: "t" },
                  { key: "range", label: "Range", max: 90, unit: "Mm" },
                ],
                series: [
                  {
                    key: "wren",
                    label: "Wren",
                    values: [420, 48, 320, 256, 60, 44],
                  },
                  {
                    key: "mule",
                    label: "Mule",
                    values: [180, 14, 640, 400, 380, 82],
                    slot: 1,
                  },
                ],
              }),
            ),
          },
          {
            label: "Crew skills",
            height: 330,
            draw: onPanel(ui, (r) =>
              crew.draw(r, {
                label: "Crew skills",
                title: "Crew skills",
                axes: ["Pilot", "Repair", "Medicine", "Combat", "Science"].map(
                  (k) => ({ key: k, label: k, max: 10 }),
                ),
                series: [
                  { key: "d", label: "Dastari", values: [9, 4, 3, 6, 7] },
                  {
                    key: "n",
                    label: "Nova",
                    values: [3, 10, 4, 4, 8],
                    slot: 1,
                  },
                  { key: "r", label: "Rook", values: [4, 3, 5, 9, 2], slot: 2 },
                ],
              }),
            ),
          },
          {
            label: "Scatter",
            height: 320,
            draw: onPanel(ui, (r) =>
              scatter.draw(r, {
                label: "Mass and speed by hull",
                title: "Mass and speed",
                groups,
                xAxis: { label: "Mass", unit: "t", zero: true },
                yAxis: { label: "Top speed", unit: "m/s", zero: true },
              }),
            ),
          },
          {
            label: "Bubbles",
            height: 320,
            draw: onPanel(ui, (r) =>
              bubble.draw(r, {
                label: "Ore deposits",
                title: "Ore deposits",
                xAxis: { label: "Distance", unit: "km" },
                yAxis: { label: "Purity", unit: "%", domain: [0, 100] },
                sizeAxis: { label: "Amount", unit: "kt" },
                groups: [
                  {
                    key: "safe",
                    label: "Patrolled",
                    points: [
                      { x: 120, y: 34, size: 90, label: "Halden Belt" },
                      { x: 260, y: 48, size: 40, label: "Cinder Reach" },
                      { x: 330, y: 22, size: 140, label: "Low Drift" },
                    ],
                  },
                  {
                    key: "open",
                    label: "Open space",
                    points: [
                      { x: 540, y: 71, size: 60, label: "Tarn Cluster" },
                      { x: 690, y: 88, size: 24, label: "Glass Ring" },
                      { x: 610, y: 55, size: 110, label: "Sable Field" },
                    ],
                  },
                ],
              }),
            ),
          },
          {
            label: "Thermal signature",
            height: 330,
            draw: onPanel(ui, (r) =>
              polar.draw(r, {
                label: "Thermal signature",
                title: "Thermal signature",
                unit: "kW",
                series: [
                  { key: "full", label: "Full burn", values: thermal, slot: 5 },
                  {
                    key: "quiet",
                    label: "Quiet running",
                    values: quiet,
                    slot: 0,
                  },
                ],
              }),
            ),
          },
          {
            label: "Sensor reach with a blind arc",
            height: 330,
            draw: onPanel(ui, (r) =>
              sensor.draw(r, {
                label: "Sensor reach",
                title: "Sensor reach",
                unit: "km",
                max: 150,
                series: [
                  { key: "reach", label: "Reach", values: reach, slot: 6 },
                ],
                sectors: [
                  { from: 158, to: 202, label: "Blind", tone: "critical" },
                ],
                marks: [
                  { bearing: 38, value: 92, label: "Raider" },
                  { bearing: 285, value: 64, label: "Station" },
                ],
              }),
            ),
          },
          {
            label: "Above and below a plan",
            height: 260,
            wide: true,
            draw: onPanel(ui, (r) =>
              heat.draw(r, {
                label: "Output against plan",
                title: "Output against plan",
                rows: [
                  "Smelter 1",
                  "Smelter 2",
                  "Press",
                  "Wire mill",
                  "Assembler",
                ],
                columns: Array.from(
                  { length: 12 },
                  (_, i) => `${String(i * 2).padStart(2, "0")}:00`,
                ),
                values: delta,
                midpoint: 0,
                axis: { unit: "%", digits: 0 },
              }),
            ),
          },
          {
            label: "Counts across two fields, with totals",
            height: 250,
            draw: onPanel(ui, (r) =>
              pivot.draw(r, {
                label: "Crew by ship and role",
                title: "Crew by ship and role",
                rows: ["Wren", "Orion Crest", "Mule", "Tern"],
                columns: ["Pilot", "Engineer", "Security", "Medic"],
                values: [1, 1, 1, 0, 3, 6, 9, 2, 2, 4, 1, 1, 1, 0, 0, null],
                totals: true,
                print: true,
              }),
            ),
          },
          {
            label: "States",
            height: 250,
            draw: onPanel(ui, (r) =>
              state.draw(r, {
                label: "System health",
                title: "System health",
                rows: ["Bow", "Port", "Starboard", "Stern"],
                columns: ["Hull", "Power", "Air", "Data"],
                values: [
                  96,
                  88,
                  100,
                  91,
                  62,
                  44,
                  90,
                  100,
                  100,
                  97,
                  18,
                  73,
                  88,
                  null,
                  95,
                  60,
                ],
                axis: { unit: "%" },
                print: true,
                tone: (v) =>
                  v < 25 ? "critical" : v < 65 ? "warning" : "good",
              }),
            ),
          },
        ],
        300,
      );
  },
};

const trends: KitPage = {
  id: "trends",
  title: "Live signals and timelines",
  create: (ui) => {
    const feed = createFeed(
      ["port", "starboard"],
      (t, random) => {
        const gap = t % 37 > 34;
        return [
          120 + Math.sin(t / 3) * 34 + random() * 10,
          gap ? null : 118 + Math.sin(t / 3 + 0.5) * 30 + random() * 10,
        ];
      },
      250,
      400,
    );
    const live = createCartesianChart(ui, "trends-live"),
      scope = createSignalScope(ui, "trends-scope"),
      quiet = createSignalScope(ui, "trends-quiet"),
      plan = createTimeline(ui, "trends-plan"),
      candles = createCartesianChart(ui, "trends-candles");
    const group = createChartGroup();
    const random = noise(3);
    const samples = Float32Array.from({ length: 48_000 }, (_, i) => {
      const burst = Math.exp(-(((i % 16_000) - 5000) ** 2) / 6e6);
      return (
        (Math.sin(i / 9) * 0.5 + Math.sin(i / 31) * 0.3) * (0.18 + burst) +
        (random() - 0.5) * 0.1
      );
    });
    const wave = Array.from(
      { length: 160 },
      (_, i) => Math.sin(i / 8) * 0.8 + Math.sin(i / 3) * 0.12,
    );
    const m = 60_000;
    const price = market(48);
    const rows = [
      { name: "Power", data: walk(60, 50, 5, 20, 90, 2), value: "61.4 MW" },
      {
        name: "Shield",
        data: walk(60, 60, 9, 0, 100, 3).map((v, i) =>
          i > 22 && i < 30 ? null : v,
        ),
        value: "256",
      },
      {
        name: "Crew calls",
        data: series(24, (_, r) => Math.floor(r() * 7), 4),
        value: "3 / h",
        bars: true,
      },
      { name: "Probe 7", data: [null, null, null], value: "—" },
    ];
    return ({ area, time, reducedMotion }) => {
      const { live: data, now } = feed(time);
      if (!reducedMotion) ui.invalidate();
      return drawSpecimens(
        ui,
        area,
        [
          {
            label: "Live window: labels stay still, readings slide",
            height: 270,
            wide: true,
            draw: onPanel(ui, (r) =>
              live.draw(r, {
                label: "Thrust, last 60 seconds",
                title: "Thrust",
                x: data.views.x,
                version: data.version,
                reducedMotion,
                xAxis: { window: 60_000, now },
                yAxis: { unit: "kN", zero: false },
                series: [
                  { key: "port", label: "Port", y: data.views.y[0] },
                  { key: "starboard", label: "Starboard", y: data.views.y[1] },
                ],
              }),
            ),
          },
          {
            label: "48,000 samples, lowest and highest per pixel",
            height: 220,
            wide: true,
            draw: onPanel(ui, (r) =>
              scope.draw(r, {
                label: "Hull vibration",
                title: "Hull vibration",
                samples,
                interval: 0.05,
                unit: "g",
                threshold: 0.75,
              }),
            ),
          },
          {
            label: "Short signal",
            height: 200,
            draw: onPanel(ui, (r) =>
              quiet.draw(r, {
                label: "Carrier wave",
                title: "Carrier wave",
                samples: wave,
                interval: 0.25,
                unit: "V",
                range: 1,
                color: toneColor.good,
              }),
            ),
          },
          {
            label: "Candles",
            height: 240,
            draw: onPanel(ui, (r) =>
              candles.draw(r, {
                label: "Coolant price",
                title: "Coolant price",
                group,
                x: price.x,
                xAxis: { label: "Day", integer: true },
                yAxis: { unit: "cr" },
                zoom: true,
                series: [
                  {
                    key: "p",
                    label: "Price",
                    kind: "candle",
                    y: price.close,
                    open: price.open,
                    high: price.high,
                    low: price.low,
                  },
                ],
              }),
            ),
          },
          {
            label: "Work plan",
            height: 250,
            wide: true,
            draw: onPanel(ui, (r) =>
              plan.draw(r, {
                label: "Shipyard plan",
                title: "Shipyard plan",
                domain: [shift, shift + 480 * m],
                now: shift + 215 * m,
                formatX: (v) => formatTime(v, m),
                lanes: [
                  { key: "dock", label: "Dock 1" },
                  { key: "press", label: "Plate press" },
                  { key: "crew", label: "Paint crew" },
                  { key: "test", label: "Inspection" },
                ],
                spans: [
                  {
                    key: "1",
                    lane: "dock",
                    from: shift,
                    to: shift + 260 * m,
                    label: "Wren hull",
                    progress: 0.8,
                    slot: 0,
                  },
                  {
                    key: "2",
                    lane: "dock",
                    from: shift + 280 * m,
                    to: shift + 460 * m,
                    label: "Tern refit",
                    slot: 0,
                  },
                  {
                    key: "3",
                    lane: "press",
                    from: shift + 20 * m,
                    to: shift + 130 * m,
                    label: "Plates",
                    tone: "good",
                  },
                  {
                    key: "4",
                    lane: "press",
                    from: shift + 150 * m,
                    to: null,
                    label: "Bulkheads",
                    tone: "warning",
                  },
                  {
                    key: "5",
                    lane: "crew",
                    from: shift + 240 * m,
                    to: shift + 330 * m,
                    label: "Livery",
                    slot: 2,
                  },
                  {
                    key: "6",
                    lane: "test",
                    from: shift + 262 * m,
                    label: "Pressure test",
                    slot: 1,
                  },
                  {
                    key: "7",
                    lane: "test",
                    from: shift + 128 * m,
                    label: "Failed weld",
                    tone: "critical",
                  },
                ],
              }),
            ),
          },
          {
            label: "Sparklines in rows",
            height: 190,
            draw: onPanel(ui, (r) =>
              rows.forEach((row, i) => {
                const y = r.y + i * 41;
                ui.text(row.name, r.x, y + 9, 15, chartInk.label, r.w * 0.3);
                drawSparkline(
                  ui,
                  { x: r.x + r.w * 0.32, y: y + 4, w: r.w * 0.42, h: 28 },
                  row.data,
                  { bars: row.bars },
                );
                ui.ctx.textAlign = "right";
                ui.text(
                  row.value,
                  r.x + r.w,
                  y + 9,
                  15,
                  chartInk.text,
                  r.w * 0.24,
                );
                ui.ctx.textAlign = "left";
              }),
            ),
          },
          {
            label: "Bullet rows",
            height: 190,
            draw: onPanel(ui, (r) => {
              const ranges = [
                { to: 40, tone: "critical" as const },
                { to: 70, tone: "warning" as const },
                { to: 100, tone: "good" as const },
              ];
              [
                { label: "Output", value: 78, target: 85 },
                { label: "Uptime", value: 96, target: 90 },
                { label: "Accuracy", value: 52, target: 60 },
                { label: "Morale", value: null, target: 70 },
              ].forEach((b, i) =>
                drawBullet(
                  ui,
                  { ...r, y: r.y + i * 41, h: 32 },
                  { ...b, max: 100, unit: "%", ranges },
                ),
              );
            }),
          },
        ],
        300,
      );
    };
  },
};

const states: KitPage = {
  id: "states",
  title: "Chart states and sizes",
  create: (ui) => {
    const y = walk(80, 40, 5, 10, 70, 3);
    const x = minutes(80);
    let tries = 0;
    const c = [
      "load",
      "empty",
      "error",
      "stale",
      "small",
      "tiny",
      "micro",
      "wide",
    ].map((k) => createCartesianChart(ui, `states-${k}`));
    const base = {
      label: "Power draw",
      title: "Power draw",
      x,
      xAxis: { kind: "time" as const },
      yAxis: { unit: "MW" },
      series: [
        { key: "a", label: "Port", y },
        { key: "b", label: "Starboard", y: y.map((v) => v * 0.6 + 4) },
      ],
    };
    return ({ area, reducedMotion }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Loading",
            height: 200,
            draw: onPanel(ui, (r) =>
              c[0].draw(r, { ...base, state: "loading", reducedMotion }),
            ),
          },
          {
            label: "Empty",
            height: 200,
            draw: onPanel(ui, (r) =>
              c[1].draw(r, {
                ...base,
                state: "empty",
                emptyText: "No draw recorded in the last hour",
              }),
            ),
          },
          {
            label: "Failed",
            height: 200,
            draw: onPanel(ui, (r) =>
              c[2].draw(r, {
                ...base,
                state: tries % 2 ? "ready" : "error",
                errorText: "Power sensor offline",
                retry: () => {
                  tries++;
                  ui.invalidate();
                },
              }),
            ),
          },
          {
            label: "Updating: last readings stay, dimmed",
            height: 200,
            draw: onPanel(ui, (r) => c[3].draw(r, { ...base, stale: true })),
          },
          {
            label: "Small: heading and ends",
            height: 122,
            draw: onPanel(ui, (r) => c[4].draw(r, base)),
          },
          {
            label: "Smaller: plot only",
            height: 86,
            draw: onPanel(ui, (r) =>
              c[5].draw(r, { ...base, title: undefined }),
            ),
          },
        ],
        260,
      );
  },
};

const meters: KitPage = {
  id: "meters",
  title: "Meters",
  create: (ui) => {
    const ease = createEase(320);
    let hull = 74,
      before = 74;
    return ({ area, time, reducedMotion }) => {
      const shown = ease(
        "hull",
        hull,
        performance.now(),
        () => ui.invalidate(),
        reducedMotion,
      );
      return drawSpecimens(
        ui,
        area,
        [
          {
            label: "Vitals",
            height: 178,
            draw: onPanel(ui, (r) =>
              drawMeterStack(ui, r, [
                {
                  id: "vital-health",
                  label: "Health",
                  value: 100,
                  max: 100,
                  icon: "heart",
                  color: vitalColors.health,
                },
                {
                  id: "vital-shield",
                  label: "Shield",
                  value: 256,
                  max: 320,
                  icon: "shield",
                  color: vitalColors.shield,
                },
                {
                  id: "vital-energy",
                  label: "Energy",
                  value: 108,
                  max: 150,
                  icon: "bolt",
                  color: vitalColors.energy,
                },
                {
                  id: "vital-stamina",
                  label: "Stamina",
                  value: 92,
                  max: 120,
                  icon: "stamina",
                  color: vitalColors.stamina,
                },
              ]),
            ),
          },
          {
            label: "States",
            height: 226,
            draw: onPanel(ui, (r) =>
              drawMeterStack(ui, r, [
                {
                  label: "Oxygen",
                  value: 82,
                  unit: "%",
                  color: vitalColors.oxygen,
                  warnAt: 0.3,
                  dangerAt: 0.12,
                  direction: "low-bad",
                },
                {
                  label: "Oxygen",
                  value: 24,
                  unit: "%",
                  warnAt: 0.3,
                  dangerAt: 0.12,
                  direction: "low-bad",
                },
                {
                  label: "Oxygen",
                  value: 8,
                  unit: "%",
                  warnAt: 0.3,
                  dangerAt: 0.12,
                  direction: "low-bad",
                },
                { label: "Oxygen", value: null, unit: "%" },
                { label: "Oxygen", value: 64, unit: "%", disabled: true },
              ]),
            ),
          },
          {
            label: "Balance",
            height: 160,
            draw: onPanel(ui, (r) => {
              [36, -20, -82, null].forEach((value, i) =>
                drawBalance(
                  ui,
                  { ...r, y: r.y + i * 38 },
                  { label: "Standing", value, dangerAt: -75 },
                ),
              );
            }),
          },
          {
            label: "Segments, targets and changes",
            height: 226,
            draw: onPanel(ui, (r) => {
              const used = drawMeterStack(ui, r, [
                {
                  label: "Hull",
                  value: shown,
                  max: 100,
                  previous: before,
                  valueText: `${Math.round(shown)} / 100`,
                  color: vitalColors.stamina,
                  segments: 20,
                  thickness: 10,
                  warnAt: 0.4,
                  dangerAt: 0.2,
                  direction: "low-bad",
                },
                {
                  label: "Charge",
                  value: 62,
                  unit: "%",
                  target: 80,
                  color: vitalColors.energy,
                  thickness: 9,
                },
                {
                  label: "Refuelling",
                  value: 45,
                  unit: "%",
                  pending: true,
                  color: vitalColors.fuel,
                  thickness: 9,
                },
              ]);
              const w = (r.w - 8) / 2;
              const change = (by: number) => {
                before = hull;
                hull = Math.max(0, Math.min(100, hull + by));
                ui.invalidate();
              };
              ui.button(
                "meter-damage",
                "Damage 15",
                { x: r.x, y: r.y + used + 14, w, h: 32 },
                () => change(-15),
                { variant: "danger" },
              );
              ui.button(
                "meter-repair",
                "Repair 15",
                { x: r.x + w + 8, y: r.y + used + 14, w, h: 32 },
                () => change(15),
                { variant: "success" },
              );
            }),
          },
          {
            label: "One line each",
            height: 160,
            draw: onPanel(ui, (r) =>
              drawMeterStack(
                ui,
                r,
                [
                  { layout: "inline", label: "Reactor", value: 78, unit: "%" },
                  {
                    layout: "inline",
                    label: "Cooling",
                    value: 91,
                    unit: "%",
                    warnAt: 0.75,
                    dangerAt: 0.9,
                  },
                  {
                    layout: "inline",
                    label: "Cargo",
                    value: 268,
                    max: 420,
                    color: vitalColors.energy,
                  },
                  {
                    layout: "inline",
                    label: "Uplink",
                    value: undefined,
                    unit: "%",
                  },
                ],
                6,
              ),
            ),
          },
          {
            label: "Shared capacity",
            height: 226,
            draw: onPanel(ui, (r) => {
              const used = drawCapacityBar(ui, r, {
                label: "Cargo hold",
                unit: "t",
                capacity: 420,
                parts: [
                  { key: "ore", label: "Ore", value: 161 },
                  { key: "parts", label: "Parts", value: 82 },
                  { key: "supply", label: "Supplies", value: 60 },
                  {
                    key: "booked",
                    label: "Contract",
                    value: 40,
                    reserved: true,
                    slot: 4,
                  },
                ],
              });
              drawCapacityBar(
                ui,
                { ...r, y: r.y + used + 18 },
                {
                  label: "Power budget",
                  unit: "MW",
                  capacity: 60,
                  parts: [
                    { key: "e", label: "Engines", value: 34, slot: 5 },
                    { key: "s", label: "Shield", value: 21, slot: 6 },
                    { key: "w", label: "Weapons", value: 14, slot: 2 },
                  ],
                },
              );
            }),
          },
          {
            label: "Jobs",
            height: 250,
            draw: onPanel(ui, (r) => {
              let y = r.y;
              for (const p of [
                {
                  label: "Printing hull plates",
                  value: 0.38,
                  meta: "3 of 8 plates",
                },
                {
                  label: "Searching for a signal",
                  value: null,
                  time,
                  reducedMotion,
                },
                { label: "Refuelling", value: 0.62, state: "paused" as const },
                { label: "Welding", value: 1, state: "done" as const },
                {
                  label: "Docking clamp",
                  value: 0.2,
                  state: "failed" as const,
                },
              ])
                y += drawProgress(ui, { ...r, y }, p) + 14;
            }),
          },
          {
            label: "Stages along a scale",
            height: 280,
            draw: onPanel(ui, (r) => {
              const used = drawMilestoneTrack(ui, r, {
                label: "Orion Crest standing",
                value: 3400,
                max: 6000,
                milestones: [
                  { value: 0, label: "Neutral" },
                  { value: 1500, label: "Trusted" },
                  { value: 3000, label: "Ally" },
                  { value: 3600, label: "Officer" },
                  { value: 6000, label: "Hero" },
                ],
                markers: [
                  { value: 3400, label: "You" },
                  { value: 2900, label: "Nova", slot: 1 },
                ],
              });
              const at = r.y + used + 20;
              const levels = [
                { key: "low", label: "Low", tone: "good" as const },
                {
                  key: "moderate",
                  label: "Moderate",
                  tone: "warning" as const,
                },
                { key: "high", label: "High", tone: "critical" as const },
                { key: "extreme", label: "Extreme", tone: "critical" as const },
              ];
              const h = drawLevelScale(
                ui,
                { ...r, y: at },
                {
                  label: "Threat",
                  levels,
                  value: "moderate",
                  previous: "extreme",
                },
              );
              drawLevelScale(
                ui,
                { ...r, y: at + h + 10 },
                { label: "Radiation", levels, value: null },
              );
            }),
          },
          {
            label: "Table cells",
            height: 200,
            draw: onPanel(ui, (r) =>
              [
                ["Smelter 1", 92],
                ["Smelter 2", 47],
                ["Plate press", 76],
                ["Wire mill", null],
              ].forEach(([name, value], i) => {
                const y = r.y + i * 42;
                ui.ctx.fillStyle = chartInk.track;
                if (i) ui.ctx.fillRect(r.x, y, r.w, 1);
                ui.text(
                  String(name),
                  r.x,
                  y + 13,
                  15,
                  chartInk.text,
                  r.w * 0.4,
                );
                drawMeterCell(
                  ui,
                  { x: r.x + r.w * 0.44, y, w: r.w * 0.36, h: 42 },
                  {
                    label: "Heat",
                    value: value as number | null,
                    warnAt: 0.7,
                    dangerAt: 0.9,
                  },
                );
                drawMeterCell(
                  ui,
                  { x: r.x + r.w * 0.86, y, w: r.w * 0.14, h: 42 },
                  { label: "Heat", value: value as number | null },
                );
              }),
            ),
          },
        ],
        280,
      );
    };
  },
};

const gauges: KitPage = {
  id: "gauges",
  title: "Gauges and instruments",
  create: (ui) => {
    let started = 0;
    return ({ area, time, reducedMotion }) => {
      const zones = [
        { from: 0, to: 60, tone: "good" as const },
        { from: 60, to: 85, tone: "warning" as const },
        { from: 85, to: 100, tone: "critical" as const },
      ];
      const heading = 42 + Math.sin(time / 3) * 26;
      const left = Math.max(0, 24 - (time - started));
      if (!reducedMotion) ui.invalidate();
      const split = (r: Rect, n: number, draw: ((q: Rect) => void)[]) =>
        draw.forEach((d, i) =>
          d({
            x: r.x + (i % n) * ((r.w + 12) / n),
            y: r.y + Math.floor(i / n) * (r.h / Math.ceil(draw.length / n)),
            w: (r.w + 12) / n - 12,
            h: r.h / Math.ceil(draw.length / n) - (draw.length > n ? 8 : 0),
          }),
        );
      return drawSpecimens(
        ui,
        area,
        [
          {
            label: "Dials",
            height: 220,
            draw: onPanel(ui, (r) =>
              split(r, 2, [
                (q) =>
                  drawArcGauge(ui, q, {
                    label: "Reactor load",
                    value: 71,
                    max: 100,
                    unit: "%",
                    zones,
                    style: "needle",
                    target: 60,
                  }),
                (q) =>
                  drawArcGauge(ui, q, {
                    label: "Speed",
                    value: 312,
                    max: 500,
                    unit: "m/s",
                    target: 400,
                  }),
              ]),
            ),
          },
          {
            label: "Domes",
            height: 220,
            draw: onPanel(ui, (r) =>
              split(r, 2, [
                (q) =>
                  drawArcGauge(ui, q, {
                    label: "Core heat",
                    value: 91,
                    max: 100,
                    unit: "%",
                    zones,
                    sweep: "half",
                  }),
                (q) =>
                  drawArcGauge(ui, q, {
                    label: "Pressure",
                    value: 34,
                    max: 100,
                    unit: "kPa",
                    zones,
                    sweep: "half",
                    style: "needle",
                  }),
                (q) =>
                  drawArcGauge(ui, q, {
                    label: "Cabin",
                    value: null,
                    max: 100,
                    unit: "kPa",
                    sweep: "half",
                  }),
                (q) =>
                  drawArcGauge(ui, q, {
                    label: "Trim",
                    value: -12,
                    min: -45,
                    max: 45,
                    unit: "°",
                    sweep: "half",
                    style: "needle",
                  }),
              ]),
            ),
          },
          {
            label: "Tanks",
            height: 250,
            draw: onPanel(ui, (r) => {
              const t = reducedMotion ? undefined : time;
              split(r, 3, [
                (q) =>
                  drawTank(ui, q, {
                    label: "Fuel",
                    value: 268,
                    max: 400,
                    unit: "kg",
                    rate: -3,
                    color: vitalColors.fuel,
                    warnAt: 0.3,
                    dangerAt: 0.1,
                    direction: "low-bad",
                    time: t,
                  }),
                (q) =>
                  drawTank(ui, q, {
                    label: "Oxygen",
                    value: 34,
                    max: 400,
                    unit: "L",
                    rate: -12,
                    warnAt: 0.3,
                    dangerAt: 0.1,
                    direction: "low-bad",
                    time: t,
                  }),
                (q) =>
                  drawTank(ui, q, {
                    label: "Water",
                    value: null,
                    max: 400,
                    unit: "L",
                  }),
              ]);
            }),
          },
          {
            label: "Rings",
            height: 250,
            draw: onPanel(ui, (r) =>
              split(r, 3, [
                (q) => drawRing(ui, q, { label: "Scan", value: 0.64 }),
                (q) =>
                  drawRing(ui, q, {
                    label: "Squad",
                    value: 0.5,
                    text: "4 / 8",
                    segments: 8,
                    color: toneColor.good,
                  }),
                (q) =>
                  drawRing(ui, q, {
                    label: "Hull",
                    value: 0.14,
                    dangerAt: 0.2,
                    direction: "low-bad",
                  }),
                (q) => drawRing(ui, q, { label: "Uplink", value: null }),
                (q) =>
                  drawCountdown(ui, q, {
                    label: "Warp",
                    remaining: left,
                    total: 24,
                    warnAt: 6,
                  }),
                (q) =>
                  drawCountdown(ui, q, {
                    label: "Missiles",
                    remaining: 0,
                    total: 12,
                  }),
              ]),
            ),
          },
          {
            label: "Rings in rows",
            height: 150,
            draw: onPanel(ui, (r) => {
              drawRing(
                ui,
                { ...r, h: 52 },
                { label: "Survey of Halden Belt", value: 0.71 },
              );
              drawRing(
                ui,
                { ...r, y: r.y + 66, h: 24 },
                { label: "Loading", value: 0.33 },
              );
              drawRing(
                ui,
                { ...r, y: r.y + 98, h: 24 },
                { label: "Coolant flush", value: 0.9, warnAt: 0.8 },
              );
            }),
          },
          {
            label: "Batteries and signal",
            height: 150,
            draw: onPanel(ui, (r) => {
              const half = r.w / 2;
              [
                { charge: 0.92 },
                { charge: 0.46, charging: true },
                { charge: 0.18 },
                { charge: null },
              ].forEach((b, i) =>
                drawBattery(
                  ui,
                  { x: r.x, y: r.y + i * 31, w: half - 8, h: 26 },
                  b,
                ),
              );
              [0.95, 0.6, 0.15, null].forEach((strength, i) =>
                drawSignal(
                  ui,
                  { x: r.x + half + 8, y: r.y + i * 31, w: half - 8, h: 26 },
                  { strength },
                ),
              );
            }),
          },
          {
            label: "Heading",
            height: 240,
            wide: true,
            draw: onPanel(ui, (r) => {
              const wide = r.w > 560;
              const tape = wide ? r.w - 220 : r.w;
              drawCompassTape(
                ui,
                { ...r, w: tape, h: 78 },
                {
                  heading,
                  target: 60,
                  marks: [
                    { bearing: 30, label: "Station", tone: "good" },
                    { bearing: 74, label: "Raider", tone: "critical" },
                    { bearing: 250, label: "Wreck" },
                  ],
                },
              );
              if (r.h > 170)
                drawCompassTape(
                  ui,
                  { ...r, y: r.y + 104, w: tape, h: 70 },
                  { heading: null },
                );
              if (wide)
                drawAttitude(
                  ui,
                  { x: r.x + r.w - 190, y: r.y, w: 190, h: r.h },
                  {
                    pitch: 8 + Math.sin(time / 4) * 6,
                    roll: -14 + Math.sin(time / 5) * 10,
                  },
                );
            }),
          },
          {
            label: "Attitude",
            height: 220,
            draw: onPanel(ui, (r) =>
              split(r, 2, [
                (q) => drawAttitude(ui, q, { pitch: -12, roll: 52 }),
                (q) => drawAttitude(ui, q, { pitch: null, roll: null }),
              ]),
            ),
          },
          {
            label: "Restart the warp countdown",
            height: 60,
            draw: (r) =>
              ui.button(
                "gauge-restart",
                "Restart",
                {
                  ...r,
                  w: Math.min(160, r.w),
                  h: ui.pointerType === "touch" ? 44 : 34,
                },
                () => {
                  started = time;
                  ui.invalidate();
                },
                { variant: "secondary" },
              ),
          },
        ],
        300,
      );
    };
  },
};

const tiles: KitPage = {
  id: "tiles",
  title: "Readings and tiles",
  create: (ui) => {
    const data = walk(40, 50, 6, 20, 90, 9);
    let chosen = "speed";
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Leading figure",
            height: 118,
            draw: onPanel(ui, (r) =>
              drawHeroStat(ui, r, {
                eyebrow: "Ship value",
                value: 184250,
                format: (v) => v.toLocaleString("en-US"),
                unit: "cr",
                note: "Up 12,400 cr this week",
              }),
            ),
          },
          {
            label: "Leading word",
            height: 118,
            draw: onPanel(ui, (r) =>
              drawHeroStat(ui, r, {
                eyebrow: "Launch check",
                value: "Hold",
                tone: "warning",
                note: "Two hatches are open",
              }),
            ),
          },
          {
            label: "Row of readings: select one",
            height: Math.max(
              118,
              118 * Math.ceil(4 / Math.max(1, Math.floor((area.w + 8) / 156))),
            ),
            wide: true,
            draw: (r) =>
              drawKpiRow(
                ui,
                "tiles-kpi",
                r,
                [
                  {
                    key: "speed",
                    label: "Speed",
                    value: 312,
                    unit: "m/s",
                    delta: 18,
                    deltaLabel: "in 1 min",
                    icon: "dash" as const,
                  },
                  {
                    key: "fuel",
                    label: "Fuel",
                    value: 34,
                    unit: "%",
                    delta: -6,
                    deltaLabel: "in 1 min",
                    tone: "warning" as const,
                  },
                  {
                    key: "heat",
                    label: "Hull heat",
                    value: 214,
                    unit: "°C",
                    delta: -21,
                    better: "down" as const,
                    deltaLabel: "in 1 min",
                  },
                  { key: "range", label: "Range", value: null, unit: "Mm" },
                ].map((s) => ({
                  ...s,
                  data: s.value === null ? undefined : data,
                  selected: chosen === s.key,
                  activate: () => {
                    chosen = s.key;
                    ui.invalidate();
                  },
                })),
                118,
              ),
          },
          {
            label: "Large tile",
            height: 190,
            draw: (r) =>
              drawStatTile(ui, "tile-large", r, {
                label: "Cargo value",
                value: 48200,
                unit: "cr",
                delta: 1250,
                deltaLabel: "since last dock",
                data,
                icon: "cargo",
              }),
          },
          {
            label: "Rows",
            height: 190,
            draw: (r) => {
              const rows = [
                { label: "Reactor", value: 61.4, unit: "MW", data },
                { label: "Hull breach", value: 2, tone: "critical" as const },
                { label: "Airlocks", value: 4, tone: "good" as const },
                { label: "Sensors", value: null, pending: true },
              ];
              rows.forEach((s, i) =>
                drawStatTile(
                  ui,
                  `tile-row-${i}`,
                  { ...r, y: r.y + i * 48, h: 42 },
                  s,
                ),
              );
            },
          },
          {
            label: "Unavailable and updating",
            height: 190,
            draw: (r) => {
              drawStatTile(
                ui,
                "tile-none",
                { ...r, h: 90 },
                { label: "Docking fee", value: null, unit: "cr" },
              );
              drawStatTile(
                ui,
                "tile-pending",
                { ...r, y: r.y + 100, h: 90 },
                {
                  label: "Balance",
                  value: 1200,
                  unit: "cr",
                  pending: true,
                  activate: () => {},
                },
              );
            },
          },
        ],
        260,
      );
  },
};

const board = (
  id: string,
  title: string,
  create: KitPage["create"],
): KitPage => ({ id, title, create });

/** Gallery pages for this section. Each component needs a specimen here. */
export const pages: readonly KitPage[] = [
  lines,
  bars,
  parts,
  compare,
  trends,
  states,
  meters,
  gauges,
  tiles,
  board("power", "Example: reactor and power", createPowerBoard),
  board("market", "Example: market", createMarketBoard),
  board("combat", "Example: combat report", createCombatBoard),
  board("network", "Example: network check", createNetworkBoard),
];
