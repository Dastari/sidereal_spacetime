import { drawGlassTabBar } from "./glass-controls";
import { clampWindow, type Rect } from "./layout";
import { type CanvasUI, palette as p } from "./toolkit";
import { drawMetrics, drawTraces } from "./telemetry";
import {
  flightHistory,
  manoeuvres,
  tabs,
  type Tab,
  type FlightReading,
  type Sample,
} from "./flight-diagnostics-model";
import { drawFlightHull, massOffset } from "./flight-diagnostics-hull";
import type { GameUIState } from "./index";

const fmt = (v: number | undefined, u = "", n = 1) =>
  v === undefined || !Number.isFinite(v)
    ? "—"
    : v.toFixed(n) + (u ? " " + u : "");
const time = (v?: number) => fmt(v, "s");
const kw = (n?: number) => fmt(n, "kW");
type Rows = [string, string, string?][];
type Channel = [keyof Sample, string, string];
const power: Channel[] = [
  ["generation", "Generation", p.blue],
  ["demand", "Load", p.gold],
];
const heat: Channel[] = [
  ["heat", "Heat est.", p.gold],
  ["rejection", "Cooling cap", p.blue],
];
const signal: Channel[] = [
  ["em", "EM", p.blue],
  ["thermal", "IR", p.gold],
  ["mass", "Mass", p.green],
];
const tabsList = tabs.map((label, i) => ({
  id: label,
  label: label.toUpperCase(),
  compactLabel: ["Main", "Drive", "Power", "Heat", "Scan", "Parts"][i],
}));
export function createFlightDiagnostics(ui: CanvasUI) {
  let open = false,
    tab: Tab = "Overview",
    offset = 0,
    position: Rect | undefined;
  const history = flightHistory();
  function close() {
    open = false;
    ui.keyboard = false;
    ui.focus = "";
    ui.invalidate();
  }
  function sample(s: GameUIState) {
    const source =
      s.hasActor &&
      s.connected &&
      s.status === "ready" &&
      !s.eva &&
      s.vitals?.state !== "dead"
        ? s.flightTelemetry
        : undefined;
    if (open && (!source || source.id !== history.current?.id)) close();
    history.update(source?.id, source?.read, performance.now());
    if (open && !history.current) close();
  }
  function chart(r: Rect, channels: Channel[], unit: string) {
    const all = history.samples,
      now = all.at(-1)?.time ?? 0;
    drawTraces(
      ui,
      r,
      channels.map(([key, label, color]) => ({
        label,
        color,
        points: all.map((v) => ({
          x: (v.time - now) / 1000,
          y: v[key] ?? NaN,
        })),
      })),
      { start: -60, end: 0, unit, gap: 1.5 },
    );
  }
  function section(r: Rect, title: string) {
    ui.panel(r);
    const c = ui.ctx;
    c.fillStyle = p.blue;
    c.fillRect(r.x + 7, r.y + 8, 2, 14);
    ui.text(title, r.x + 16, r.y + 7, r.w < 300 ? 14 : 16, p.text, r.w - 22);
    return { x: r.x + 10, y: r.y + 29, w: r.w - 20, h: r.h - 39 };
  }
  function plot(
    r: Rect,
    channels: Channel[],
    unit: string,
    title: string,
    rows: Rows,
  ) {
    const a = section(r, title),
      height = Math.min(a.h * 0.42, rows.length * 29);
    if (a.h < 69) {
      drawMetrics(ui, a, rows);
      return;
    }
    drawMetrics(ui, { ...a, h: height }, rows);
    chart({ ...a, y: a.y + height + 5, h: a.h - height - 5 }, channels, unit);
  }
  function performanceCards(r: Rect, d: FlightReading) {
    const f = d.flight,
      m = f && manoeuvres(f);
    const top = Math.floor(r.h * 0.5);
    const info: Rows = [
      ["Loaded mass", fmt(f && f.mass / 1000, "t", 2)],
      ["Dry design", fmt(d.plan.dry / 1000, "t", 2)],
      [
        "Length × beam",
        fmt(d.plan.length, "", 1) + " × " + fmt(d.plan.beam, "m"),
      ],
      ["Cruise limit", fmt(f?.speed, "m/s")],
      ["Forward", fmt(f?.acceleration[0], "m/s²", 2), p.blue],
      ["Reverse", fmt(f?.acceleration[1], "m/s²", 2), p.gold],
      ["Port", fmt(f?.acceleration[2], "m/s²", 2)],
      ["Starboard", fmt(f?.acceleration[3], "m/s²", 2)],
    ];
    if (r.h < 400) info.splice(1, 2);
    drawMetrics(ui, section({ ...r, h: top - 4 }, "FLIGHT PERFORMANCE"), info);
    const card = section(
      { ...r, y: r.y + top + 4, h: r.h - top - 4 },
      "MANOEUVRE ESTIMATES",
    );
    const rows: Rows = [
      ["0 → max", time(m?.accel)],
      ["Max → stop", time(m?.brake)],
      ["180° turn", time(f?.half)],
      ["360° turn", time(f?.full)],
    ];
    if (card.h > 129 && card.w > 260)
      rows.push(["Stopping distance", fmt(m?.stop, "m")]);
    const split = card.h > 184 && !!m?.accel && !!m?.brake;
    const height = split ? Math.min(card.h * 0.57, 159) : card.h;
    drawMetrics(ui, { ...card, h: height }, rows);
    if (split && m?.accel && m.brake && f) {
      const end = Math.max(m.accel, m.brake);
      drawTraces(
        ui,
        { ...card, y: card.y + height + 8, h: card.h - height - 8 },
        [
          {
            label: "Acceleration",
            color: p.blue,
            points: [
              { x: 0, y: 0 },
              { x: m.accel, y: f.speed },
              { x: end, y: f.speed },
            ],
          },
          {
            label: "Braking",
            color: p.gold,
            points: [
              { x: 0, y: f.speed },
              { x: m.brake, y: 0 },
              { x: end, y: 0 },
            ],
          },
        ],
        { start: 0, end: +end.toFixed(2), unit: "m/s" },
      );
    }
  }
  function propulsion(r: Rect, d: FlightReading, state: GameUIState) {
    const f = d.flight,
      fuel = state.shipHud?.propellant;
    const rows: Rows = [
      ["Firing / installed", d.nozzles ? d.firing + " / " + d.nozzles : "—"],
      ["Torque CW", fmt(f && f.cw / 1000, "kN·m")],
      ["Torque CCW", fmt(f && f.ccw / 1000, "kN·m")],
      ["Speed", fmt(d.speed, "m/s")],
      ["Yaw rate", fmt(d.turn, "°/s")],
      [
        "Propellant",
        fmt(
          fuel && fuel.capacityL > 0
            ? (fuel.remainingL / fuel.capacityL) * 100
            : undefined,
          "%",
          0,
        ),
      ],
    ];
    const a = section(r, "PROPULSION");
    if (r.w < 370) {
      drawMetrics(ui, a, rows);
      return;
    }
    const w = a.w / 3;
    for (let i = 0; i < 6; i++) {
      const x = a.x + (i % 3) * w,
        y = a.y + (Math.floor(i / 3) * a.h) / 2;
      ui.text(rows[i][0], x, y, 12, p.muted, w - 3);
      ui.text(rows[i][1], x, y + 14, 14, i === 0 ? p.blue : p.text, w - 3);
    }
  }
  function diagram(r: Rect, d: FlightReading) {
    ui.panel(r);
    drawFlightHull(
      ui,
      { x: r.x + 4, y: r.y + 4, w: r.w - 8, h: r.h - 8 },
      d,
      tab,
    );
  }
  function render(state: GameUIState, d: FlightReading, r: Rect) {
    const grid = d.power;
    const battery =
      grid && grid.storage > 0 ? (100 * grid.stored) / grid.storage : undefined;
    const status = !grid
      ? "Pending"
      : !grid.online
        ? "Offline"
        : grid.brownout
          ? "Brownout"
          : "Online";
    const powerRows: Rows = [
      ["Generation", kw(grid?.generation), p.blue],
      ["Demand", kw(grid?.demand), p.gold],
      ["Battery", fmt(battery, "%", 0)],
    ];
    const thermalRows: Rows = [
      ["Heat estimate", kw(d.heat), p.gold],
      ["Cooling capacity", kw(d.rejection), p.blue],
    ];
    const signalRows: Rows = signal.map(([key, label, tone]) => [
      label,
      fmt(d.signal?.[key as "em" | "thermal" | "mass"], "", 3),
      tone,
    ]);
    const wide = r.w >= 870 && r.h >= 354;
    const left = Math.floor(r.w * 0.275),
      right = Math.floor(r.w * 0.303);
    if (tab === "Overview" && wide) {
      performanceCards({ ...r, w: left }, d);
      const middle = { ...r, x: r.x + left + 9, w: r.w - left - right - 18 };
      const strip = r.h > 455 && middle.w >= 370 ? 119 : 0;
      diagram({ ...middle, h: r.h - strip }, d);
      if (strip)
        propulsion(
          { ...middle, y: r.y + r.h - strip + 8, h: strip - 8 },
          d,
          state,
        );
      const third = Math.floor((r.h - 16) / 3);
      const box = { ...r, x: r.x + r.w - right, w: right, h: third };
      plot(
        box,
        power,
        "kW",
        "POWER   /   " + status.toUpperCase(),
        third < 153 ? powerRows.slice(0, 2) : powerRows,
      );
      plot({ ...box, y: r.y + third + 8 }, heat, "kW", "THERMAL", thermalRows);
      plot(
        { ...box, y: r.y + 2 * third + 16 },
        signal,
        "Rel.",
        "SIGNATURE   /   EST.",
        signalRows,
      );
      return;
    }
    const split = r.w > 590;
    const a = { ...r, w: split ? Math.floor(r.w * 0.51) : r.w },
      b = { ...r, x: a.x + a.w + 10, w: r.w - a.w - 10 };
    if (tab === "Overview") {
      diagram(a, d);
      if (split) performanceCards(b, d);
      return;
    }
    if (tab === "Propulsion") {
      performanceCards(a, d);
      if (split) {
        const h = Math.floor(b.h * 0.41);
        propulsion({ ...b, h }, d, state);
        plot(
          { ...b, y: b.y + h + 9, h: b.h - h - 9 },
          [["speed", "Speed", p.blue]],
          "m/s",
          "FLIGHT COMPUTER",
          [
            ["Mass offset", massOffset(d)],
            ["Compilation", d.status],
          ],
        );
      }
      return;
    }
    if (tab === "Systems") {
      const box = section(r, "INSTALLED SYSTEMS   /   " + d.installed);
      const n = Math.max(1, Math.floor((box.h - 64) / 27));
      offset = Math.min(
        offset,
        Math.max(0, Math.ceil(d.systems.length / n) - 1),
      );
      const w = box.w;
      const columns = split ? [0, 0.29, 0.56, 0.71, 0.86] : [0, 0.59];
      const show = (texts: string[], y: number, tone: string) =>
        columns.forEach((x, i) =>
          ui.text(
            texts[i],
            box.x + x * w,
            y,
            14,
            tone,
            ((columns[i + 1] ?? 1) - x) * w - 5,
          ),
        );
      show(
        split
          ? ["Component", "Mount", "Draw est.", "Heat est.", "Condition"]
          : ["Component", "Condition"],
        box.y,
        p.blue,
      );
      d.systems.slice(offset * n, (offset + 1) * n).forEach((s, i) => {
        const y = box.y + 26 + i * 27;
        if (i % 2 === 0) {
          ui.ctx.fillStyle = p.well;
          ui.ctx.fillRect(box.x, y - 5, w, 25);
        }
        const health = s.broken
          ? "Destroyed"
          : s.throttle > 0
            ? fmt(s.throttle * 100, "%", 0)
            : "Installed";
        show(
          split
            ? [
                s.name,
                s.id,
                grid ? kw(s.draw) : "—",
                grid ? kw(s.thermal) : "—",
                health,
              ]
            : [s.name, health],
          y,
          s.broken ? p.red : p.text,
        );
      });
      for (const sign of [-1, 1])
        ui.button(
          "systems-page-" + sign,
          sign < 0 ? "Previous" : "Next",
          {
            x: box.x + (sign < 0 ? 0 : w - 90),
            y: box.y + box.h - 28,
            w: 90,
            h: 28,
          },
          () => {
            offset += sign;
            ui.invalidate();
          },
          {
            disabled: sign < 0 ? !offset : (offset + 1) * n >= d.systems.length,
          },
        );
      ui.text(
        offset + 1 + " / " + Math.max(1, Math.ceil(d.systems.length / n)),
        box.x + w / 2 - 16,
        box.y + box.h - 21,
        14,
      );
      return;
    }
    if (tab === "Power")
      plot(a, power, "kW", "POWER GRID   /   " + status.toUpperCase(), [
        ...powerRows,
        ["Stored", fmt(grid?.stored, "kWh", 2)],
        ["Rated capacity", fmt(grid?.storage, "kWh", 2)],
        ["Balance", kw(grid && grid.generation - grid.demand)],
      ]);
    if (tab === "Thermal")
      plot(a, heat, "kW", "THERMAL BUDGET", [
        ...thermalRows,
        ["Weapon heat", fmt(d.weaponHeat, "kJ")],
        ["Weapon capacity", fmt(d.weaponCapacity, "kJ")],
      ]);
    if (tab === "Signature")
      plot(a, signal, "Rel.", "ESTIMATED SIGNAL STRENGTH", signalRows);
    if (split) diagram(b, d);
  }
  return {
    get open() {
      return open;
    },
    toggle(s: GameUIState) {
      if (open) {
        close();
        return true;
      }
      sample(s);
      if (!history.current) return false;
      open = true;
      tab = "Overview";
      offset = 0;
      ui.focus = "";
      ui.invalidate();
      return true;
    },
    close,
    revision(s: GameUIState) {
      sample(s);
      return open ? "ship:" + history.samples.at(-1)?.time : "";
    },
    draw(s: GameUIState) {
      const d = history.current;
      if (!open || !d) return false;
      ui.modal = true;
      ui.setWorldCursor("default");
      const w = Math.min(1720, ui.width - 16),
        h = Math.min(1060, ui.height - 16);
      const r = clampWindow(
        {
          x: position?.x ?? (ui.width - w) / 2,
          y: position?.y ?? (ui.height - h) / 2,
          w,
          h,
        },
        ui.width,
        ui.height,
      );
      ui.windowFrame(
        "flight-info",
        s.shipName.toUpperCase() + "   /   SHIP DIAGNOSTICS",
        r,
        true,
        (dx, dy) => {
          position = clampWindow(
            { ...r, x: r.x + dx, y: r.y + dy },
            ui.width,
            ui.height,
          );
          ui.invalidate();
        },
        close,
      );
      const two = w < 465;
      const top = two ? 120 : 89;
      for (let i = 0; i < (two ? 2 : 1); i++)
        drawGlassTabBar(
          ui,
          "flight-tab",
          {
            x: r.x + 13,
            y: r.y + 51 + i * 33,
            w: Math.min(w - 26, 1010),
            h: 28,
          },
          two ? tabsList.slice(i * 3, i * 3 + 3) : tabsList,
          tab,
          (next) => {
            tab = next;
            offset = 0;
            ui.invalidate();
          },
        );
      const body = { x: r.x + 12, y: r.y + top, w: w - 24, h: h - top - 36 };
      if (body.h >= 240) render(s, d, body);
      else
        ui.text(
          "Increase window height or reduce UI scale",
          body.x,
          body.y,
          14,
          p.gold,
          body.w,
        );
      const foot =
        tab === "Power" || tab === "Thermal"
          ? "Amber marks higher estimated load. Red marks destroyed components."
          : tab === "Signature"
            ? "Relative model estimates from installed equipment and current activity."
            : tab === "Systems"
              ? "Estimated rates use current activity and rated component data."
              : "Ideal times at loaded mass. Each axis tested independently.";
      ui.text(
        "60 s history    /    " + foot,
        r.x + 15,
        r.y + h - 24,
        13,
        p.muted,
        w - 120,
      );
      ui.text("F2   Close", r.x + w - 84, r.y + h - 24, 14, p.blue);
      return true;
    },
  };
}
