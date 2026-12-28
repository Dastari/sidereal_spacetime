import { nameText } from "./kit/display/text";
import {
  flightHistory,
  manoeuvres,
  tabs,
  type FlightReading,
  type Sample,
  type Tab,
} from "./flight-diagnostics-model";
import { drawFlightHull, massOffset } from "./flight-diagnostics-hull";
import type { GameUIState } from "./index";
import {
  createInstrumentWindow,
  minute,
  missing,
  reading,
  type Instrument,
} from "./instruments";
import { createDataTable } from "./kit/data/data-table";
import type { Fact } from "./kit/data/facts";
import { type CanvasUI, palette as p } from "./toolkit";

const kw = (n?: number) => reading(n, "kW");
type Channel = [keyof Sample, string, string];
const power: Channel[] = [
  ["generation", "Generation", p.blue],
  ["demand", "Demand", p.gold],
];
const heat: Channel[] = [
  ["heat", "Heat estimate", p.gold],
  ["rejection", "Cooling capacity", p.blue],
];
const signal: Channel[] = [
  ["em", "EM", p.blue],
  ["thermal", "IR", p.gold],
  ["mass", "Mass", p.green],
];
type System = FlightReading["systems"][number];
const condition = (s: System) =>
  s.broken
    ? "Destroyed"
    : s.throttle > 0
      ? reading(s.throttle * 100, "%", 0)
      : "Installed";
const TIMES =
  "Best times at the loaded mass, with each axis tested on its own.";
const notes: Record<Tab, string> = {
  Overview: TIMES,
  Propulsion: TIMES,
  Power:
    "Amber marks a higher estimated load. Red marks a destroyed component.",
  Thermal:
    "Amber marks a higher estimated load. Red marks a destroyed component.",
  Signature: "Relative estimates from the equipment and what it is doing.",
  Systems: "Rates are estimates from current activity and rated values.",
};

export function createFlightDiagnostics(ui: CanvasUI) {
  let open = false,
    tab: Tab = "Overview";
  const history = flightHistory();
  const panel = createInstrumentWindow(ui, "flight-info", {
    look: "place",
    w: 1720,
    h: 1060,
    tabId: "flight-tab",
    onClose: () => close(),
  });
  const systems = createDataTable<System>(ui, "flight-systems", {
    label: "Installed systems",
    keyOf: (s) => s.id,
    cardsBelow: 460,
    columns: [
      {
        id: "name",
        title: "Component",
        value: (s) => nameText(s.name),
        minWidth: 150,
      },
      { id: "mount", title: "Mount", value: (s) => s.id, width: 210 },
      {
        id: "draw",
        title: "Draw, est.",
        // Without a grid reading nothing is known to draw power.
        value: (s) => (history.current?.power ? s.draw : undefined),
        format: (v) => kw(v as number | undefined),
        width: 110,
        align: "end",
      },
      {
        id: "heat",
        title: "Heat, est.",
        value: (s) => (history.current?.power ? s.thermal : undefined),
        format: (v) => kw(v as number | undefined),
        width: 110,
        align: "end",
      },
      {
        id: "condition",
        title: "Condition",
        value: condition,
        width: 120,
        card: "badge",
      },
    ],
  });
  /** The cards of the newest sample, so moving the pointer rebuilds nothing. */
  let built:
    | {
        reading: FlightReading;
        time?: number;
        tab: Tab;
        columns: readonly (readonly Instrument[])[];
      }
    | undefined;
  function close() {
    open = false;
    panel.hide();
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
  const plot = (
    id: string,
    title: string,
    channels: Channel[],
    unit: string,
    facts: readonly Fact[],
    trailing?: string,
  ): Instrument => ({
    id,
    title,
    trailing,
    facts,
    chart: minute(
      history.samples,
      title,
      unit,
      1500,
      channels.map(([key, label, color]) => ({
        label,
        color,
        value: (s) => s[key],
      })),
    ),
  });

  function cards(state: GameUIState, d: FlightReading) {
    const f = d.flight,
      m = f && manoeuvres(f),
      grid = d.power,
      fuel = state.shipHud?.propellant;
    const status = !grid
      ? "Pending"
      : !grid.online
        ? "Offline"
        : grid.brownout
          ? "Too little power"
          : "Online";
    const performance: Instrument = {
      id: "performance",
      title: "Flight performance",
      facts: [
        { label: "Loaded mass", value: reading(f && f.mass / 1000, "t", 2) },
        { label: "Dry design", value: reading(d.plan.dry / 1000, "t", 2) },
        {
          label: "Length × beam",
          value: `${reading(d.plan.length)} × ${reading(d.plan.beam, "m")}`,
        },
        { label: "Cruise limit", value: reading(f?.speed, "m/s") },
        ...["Forward", "Reverse", "Port", "Starboard"].map(
          (label, i): Fact => ({
            label,
            value: reading(f?.acceleration[i], "m/s²", 2),
            tone: i === 0 ? "primary" : i === 1 ? "warning" : undefined,
          }),
        ),
      ],
    };
    const end = m?.accel && m.brake ? Math.max(m.accel, m.brake) : undefined;
    const moves: Instrument = {
      id: "manoeuvres",
      title: "Manoeuvre estimates",
      facts: [
        {
          label: "Stop to cruise limit",
          value: reading(m?.accel, "s"),
          tone: "primary",
        },
        {
          label: "Cruise limit to stop",
          value: reading(m?.brake, "s"),
          tone: "warning",
        },
        { label: "Turn 180°", value: reading(f?.half, "s") },
        { label: "Turn 360°", value: reading(f?.full, "s") },
        { label: "Stopping distance", value: reading(m?.stop, "m") },
      ],
      // Two straight lines, joined on the times where either one bends.
      chart:
        end && f && m?.accel && m.brake
          ? {
              label: "Speed while speeding up and braking",
              x: [0, Math.min(m.accel, m.brake), end],
              xAxis: { unit: "s", domain: [0, end] },
              yAxis: { unit: "m/s" },
              reducedMotion: true,
              series: [
                {
                  key: "up",
                  label: "Speeding up",
                  color: p.blue,
                  y: [0, Math.min(m.accel, m.brake), end].map(
                    (t) => f.speed * Math.min(1, t / m.accel!),
                  ),
                },
                {
                  key: "down",
                  label: "Braking",
                  color: p.gold,
                  y: [0, Math.min(m.accel, m.brake), end].map(
                    (t) => f.speed * Math.max(0, 1 - t / m.brake!),
                  ),
                },
              ],
            }
          : undefined,
    };
    const hull: Instrument = {
      id: "hull",
      title: "Thrust and centre of mass",
      height: 300,
      draw: (r) => drawFlightHull(ui, r, d, tab),
    };
    const propulsion: Instrument = {
      id: "propulsion",
      title: "Propulsion",
      facts: [
        {
          label: "Firing / installed",
          value: d.nozzles ? `${d.firing} / ${d.nozzles}` : missing,
          tone: "primary",
        },
        {
          label: "Turning force, clockwise",
          value: reading(f && f.cw / 1000, "kN·m"),
        },
        {
          label: "Turning force, counter-clockwise",
          value: reading(f && f.ccw / 1000, "kN·m"),
        },
        { label: "Speed", value: reading(d.speed, "m/s") },
        { label: "Turn rate", value: reading(d.turn, "°/s") },
        {
          label: "Propellant",
          value: reading(
            fuel && fuel.capacityL > 0
              ? (fuel.remainingL / fuel.capacityL) * 100
              : undefined,
            "%",
            0,
          ),
        },
      ],
    };
    const powerFacts: Fact[] = [
      { label: "Generation", value: kw(grid?.generation), tone: "primary" },
      { label: "Demand", value: kw(grid?.demand), tone: "warning" },
      {
        label: "Battery",
        value: reading(
          grid && grid.storage > 0
            ? (100 * grid.stored) / grid.storage
            : undefined,
          "%",
          0,
        ),
      },
    ];
    const heatFacts: Fact[] = [
      { label: "Heat estimate", value: kw(d.heat), tone: "warning" },
      { label: "Cooling capacity", value: kw(d.rejection), tone: "primary" },
    ];
    const signalFacts = signal.map(([key, label], i): Fact => ({
      label,
      value: reading(d.signal?.[key as "em" | "thermal" | "mass"], "", 3),
      tone: (["primary", "warning", "success"] as const)[i],
    }));
    const thermal = (facts: readonly Fact[]) =>
      plot("thermal", "Heat", heat, "kW", facts);
    const signature = plot(
      "signature",
      "Signature",
      signal,
      "",
      signalFacts,
      "Estimate",
    );
    switch (tab) {
      case "Overview":
        return [
          [performance, moves],
          [hull, propulsion],
          [
            plot("power", "Power", power, "kW", powerFacts, status),
            thermal(heatFacts),
            signature,
          ],
        ];
      case "Propulsion":
        return [
          [performance, moves],
          [
            propulsion,
            plot(
              "speed",
              "Flight computer",
              [["speed", "Speed", p.blue]],
              "m/s",
              [
                { label: "Mass offset", value: massOffset(d) },
                { label: "Compilation", value: d.status },
              ],
            ),
          ],
        ];
      case "Power":
        return [
          [
            plot(
              "power",
              "Power",
              power,
              "kW",
              [
                ...powerFacts,
                { label: "Stored", value: reading(grid?.stored, "kWh", 2) },
                {
                  label: "Rated capacity",
                  value: reading(grid?.storage, "kWh", 2),
                },
                {
                  label: "Balance",
                  value: kw(grid && grid.generation - grid.demand),
                },
              ],
              status,
            ),
          ],
          [hull],
        ];
      case "Thermal":
        return [
          [
            thermal([
              ...heatFacts,
              { label: "Weapon heat", value: reading(d.weaponHeat, "kJ") },
              {
                label: "Weapon capacity",
                value: reading(d.weaponCapacity, "kJ"),
              },
            ]),
          ],
          [hull],
        ];
      case "Signature":
        return [[signature], [hull]];
      case "Systems":
        return [];
    }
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
      panel.show();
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
      const time = history.samples.at(-1)?.time;
      if (built?.reading !== d || built.time !== time || built.tab !== tab)
        built = { reading: d, time, tab, columns: cards(s, d) };
      panel.draw({
        title: "Flight · " + s.shipName,
        icon: "gauge",
        tabs: tabs.map((id) => ({
          id,
          label: id,
          count: id === "Systems" ? d.installed : undefined,
        })),
        tab,
        change: (next) => {
          tab = next as Tab;
          ui.invalidate();
        },
        columns: built.columns,
        body:
          tab === "Systems"
            ? (r) =>
                systems.draw(r, {
                  rows: d.systems,
                  toolbar: true,
                  rowTone: (row) => (row.broken ? "danger" : undefined),
                  empty: "No systems are installed.",
                })
            : undefined,
        note: notes[tab],
      });
      return true;
    },
  };
}
