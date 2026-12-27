/** The machines and lines of the station somebody visits, for the shared control
 * window (#337). Only staff get the reading from the server. */
import type {
  ControlEntry,
  ControlRun,
} from "@sidereal/canvas-ui/component-control";
import {
  stationServicesOf,
  type StationServices,
} from "@sidereal/content/station-services";
import type { DbConnection } from "@sidereal/net";
import {
  PART_SWITCH_REACH_M,
  kilowatts,
  readControl,
  sortControl,
  type ControlTone,
} from "@sidereal/sim/component-control";
import {
  compileStationPower,
  stationBreakerId,
  type StationPowerNet,
} from "@sidereal/sim/station-power";
import { POWER_CONSOLE_REACH_M } from "@sidereal/sim/station-sections";
import {
  hostedStation,
  stationDeckId,
  readStationDeckId,
  stationFixtureGapM,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { createShipLines, productionEntries } from "./component-control-aboard";
import { empty, type ControlReadings } from "./component-control-ship";

export interface StationSpot {
  deck: number;
  x: number;
  y: number;
}
export function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return "less than a minute";
  if (minutes < 90) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
const REASONS: Record<string, string> = {
  breaker: "breaker open",
  "no-feed": "no line to a power source",
  shed: "not enough power",
};
interface Layout {
  capacityJ: StationPowerNet["capacityJ"];
  places: Map<string, { at: [number, number]; deck: string }>;
  runs: Omit<ControlRun, "cut">[];
  decks: ControlReadings["decks"];
}
const layouts = new WeakMap<CompiledStation["plan"], Layout>();
/** Where everything stands and how the lines run under the floors. */
function layoutOf(station: CompiledStation, services: StationServices) {
  const { plan } = station;
  let layout = layouts.get(plan);
  if (layout) return layout;
  const wings = new Map(plan.wings.map((w) => [w.id, w])),
    things = new Map(
      [...services.nodes, ...services.equipment].map((n) => [n.id, n]),
    ),
    places: Layout["places"] = new Map();
  for (const { id, wing, at, deck } of things.values())
    places.set(id, {
      at: wingToStation(wings.get(wing)!, at),
      deck: String(deck),
    });
  const runs = services.routes.flatMap(({ id, channel, from, to }) => {
    const a = things.get(from),
      b = things.get(to);
    if (!a || !b) return [];
    // Along the walls of the wing it starts in, as the pipes lie.
    const wing = wings.get(a.wing)!,
      end = places.get(to)!.at,
      corner =
        a.wing === b.wing ? [wingToStation(wing, [b.at[0], a.at[1]])] : [];
    const points = [places.get(from)!.at, ...corner, end];
    // A riser shows on both decks that it joins.
    return [...new Set([a.deck, b.deck])].map((deck, i) => ({
      id: i ? `${id}~${deck}` : id,
      channel,
      from,
      to,
      deck: String(deck),
      points,
    }));
  });
  const names = new Set([...things.values()].map(({ deck }) => deck));
  layout = {
    capacityJ: compileStationPower(plan, services).capacityJ,
    places,
    runs,
    decks: [...station.decks.values()]
      .filter(({ deck }) => names.has(deck))
      .sort((a, b) => a.deck - b.deck)
      .map(({ deck, rooms }) => ({
        id: String(deck),
        name: `Deck ${deck}`,
        areas: rooms.map(({ id, name, polygon }) => ({
          id,
          name,
          loops: [polygon],
          tone: "quiet" as const,
        })),
      })),
  };
  layouts.set(plan, layout);
  return layout;
}

/** `spot`: where the character stands, for what a hand reaches. */
export function stationControl(
  db: DbConnection["db"],
  spot: StationSpot | undefined,
  nowMs: number,
  factory = createShipLines(),
): ControlReadings & { revision?: bigint } {
  const row = [...db.ownStationPower.iter()][0],
    host =
      row &&
      [...db.visibleStations.iter()].find(
        ({ stationId }) => stationId === row.stationId,
      ),
    station = host && hostedStation(host),
    services =
      host &&
      stationServicesOf(
        host.planId,
        host.planRevision,
        station?.plan.baseRevision,
      );
  if (!row || !station || !services)
    return empty("No reading", "Only station staff can use this panel.");
  const { places, runs: lines, decks, capacityJ } = layoutOf(station, services);
  const faults = (wanted: string) =>
    new Set(row.faults.filter((f) => f.kind === wanted).map((f) => f.id));
  const off = faults("off"),
    broken = faults("broken"),
    cut = faults("cut"),
    devices = new Map(row.devices.map((d) => [d.id, d])),
    sections = new Map(row.sections.map((s) => [s.id, s])),
    seconds = Math.max(0, (nowMs * 1000 - Number(row.solvedMicros)) / 1e6);
  const name = (id: string) =>
    services.sections.find((s) => s.id === id)?.name ?? id;
  const charge = (id: string) => {
    const d = devices.get(id);
    return d && !broken.has(id)
      ? Math.min(
          capacityJ.get(id) ?? 0,
          Math.max(0, d.energyJ + d.rateW * seconds),
        )
      : 0;
  };
  const runs: ControlRun[] = lines.map((l) => ({
    ...l,
    cut: cut.has(l.id.split("~")[0]!),
  }));
  const readings = sortControl(
    readControl(
      services.catalog,
      services.equipment.map(({ id, component, name: label, section }) => ({
        id,
        component,
        name: label,
        on: !off.has(id),
        destroyed: broken.has(id),
        supply: devices.get(id)?.supply ?? 1,
        running: devices.get(id)?.running,
        energyJ: charge(id),
        rateW: devices.get(id)?.rateW,
        openBreaker:
          section && off.has(stationBreakerId(section))
            ? name(section)
            : undefined,
      })),
      runs,
    ),
  );
  const fixtures = new Map(station.plan.fixtures.map((f) => [f.id, f]));
  const atConsole =
    !!spot &&
    station.plan.fixtures.some((f) => {
      if (f.kind !== "power-console" || f.deck !== spot.deck) return false;
      const [x, y] =
        places.get(f.id)?.at ??
        wingToStation(
          station.plan.wings.find((w) => w.id === f.wing)!,
          f.at,
        );
      return Math.hypot(x - spot.x, y - spot.y) <= POWER_CONSOLE_REACH_M;
    });
  const entries = readings.map((reading): ControlEntry => {
    const place = places.get(reading.id),
      fixture = fixtures.get(reading.id),
      atMachine =
        !!spot &&
        !!fixture &&
        stationFixtureGapM(station.plan, fixture, spot) <= PART_SWITCH_REACH_M;
    return {
      ...reading,
      on: !off.has(reading.id),
      at: place?.at,
      deck: place?.deck,
      refusal: broken.has(reading.id)
        ? "Destroyed"
        : atConsole || atMachine
          ? undefined
          : "Go to the machine or to a power console",
    };
  });
  const batteries = services.equipment.filter(
      ({ id }) => (capacityJ.get(id) ?? 0) > 0 && !broken.has(id),
    ),
    stored = batteries.reduce((sum, { id }) => sum + charge(id), 0),
    capacity = batteries.reduce((sum, { id }) => sum + capacityJ.get(id)!, 0),
    rate = batteries.reduce(
      (sum, { id }) => sum + (devices.get(id)?.rateW ?? 0),
      0,
    );
  const dark = row.sections.filter(({ level }) => level === "emergency"),
    low = row.sections.filter(({ level }) => level === "low"),
    alerts: ControlReadings["alerts"][number][] = [];
  if (dark.length)
    alerts.push({
      id: "dark",
      tone: "danger",
      title:
        dark.length === 1
          ? `${name(dark[0]!.id)} is without power`
          : `${dark.length} sections are without power`,
      detail:
        "Emergency light only. Lifts have stopped; doors run on their own cells.",
    });
  if (low.length)
    alerts.push({
      id: "low",
      tone: "warning",
      title:
        low.length === 1
          ? `Shops and machines are off in ${name(low[0]!.id)}`
          : `Shops and machines are off in ${low.length} sections`,
      detail: "The reactors cannot feed everything.",
    });
  if (rate < 0 && stored > 0)
    alerts.push({
      id: "drain",
      tone: "warning",
      title: "Running on batteries",
      detail: `Empty in ${duration(stored / -rate)}.`,
    });
  if (cut.size)
    alerts.push({
      id: "cuts",
      tone: "warning",
      title: cut.size === 1 ? "One line is cut" : `${cut.size} lines are cut`,
    });
  if (!alerts.length)
    alerts.push({
      id: "fine",
      tone: "success",
      title: "Every section has power",
    });
  return {
    title: "Machines and lines",
    revision: row.revision,
    alerts,
    meters: [
      {
        label: "Reactors and solar arrays",
        value: row.generationW,
        max: Math.max(row.availableW, 1),
        text: `${kilowatts(row.generationW / 1000)} of ${kilowatts(row.availableW / 1000)}`,
        bad: "high",
      },
      {
        label: "Batteries",
        value: stored,
        max: capacity,
        text:
          `${Math.round((stored / (capacity || 1)) * 100)}%` +
          (rate > 0
            ? ", charging"
            : rate < 0
              ? `, ${kilowatts(-rate / 1000)} out`
              : ""),
        bad: "low",
      },
    ],
    breakers: services.sections.map(({ id, name: label }) => {
      const s = sections.get(id),
        open = off.has(stationBreakerId(id)),
        tone: ControlTone = open
          ? "off"
          : !s || s.level === "mains"
            ? "good"
            : s.level === "low"
              ? "warning"
              : "danger";
      return {
        id: stationBreakerId(id),
        name: label,
        on: !open,
        tone,
        state: !s
          ? "No reading"
          : s.level === "mains"
            ? kilowatts(s.suppliedW / 1000)
            : `${s.level === "low" ? "Lights only" : "Emergency light"}: ${REASONS[s.reason] ?? "no power"}`,
        refusal: atConsole ? undefined : "Go to a power console",
      };
    }),
    entries: sortControl([
      ...entries,
      ...productionEntries(
        factory(
          [...db.visibleFactoryLines.iter()].filter(
            (l) => l.instanceId === row.stationId,
          ),
          nowMs,
        ),
        {
          deckId: spot && stationDeckId(row.stationId, spot.deck),
          x: spot?.x ?? 0,
          y: spot?.y ?? 0,
        },
        (id) => String(readStationDeckId(id)?.deck),
      ),
    ]),
    decks,
    runs,
  };
}
