/** The switch panel of a station (#490): what makes power, what is stored, and a
 * switch for each section and machine. The server checks every switch again: who,
 * where from, and that nobody else changed something in between. */
import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import {
  stationServicesOf,
  type StationEquipment,
  type StationServices,
} from "@sidereal/content/station-services";
import type { DbConnection } from "@sidereal/net";
import {
  compileStationPower,
  stationBreakerId,
  type StationPowerNet,
} from "@sidereal/sim/station-power";
import {
  hostedStation,
  type StationPlanRef,
} from "@sidereal/sim/station-structure";

type Reading =
  ReturnType<DbConnection["db"]["ownStationPower"]["iter"]> extends Iterable<
    infer T
  >
    ? T
    : never;
type Tone = "success" | "warning" | "danger";
type Page = "main" | "machines";
const family = ({ component }: StationEquipment) => component.split(".")[0]!;
const MACHINES: Record<string, string> = {
  "shield-generator": "Shield generators",
  "life-support": "Air and water",
  "coolant-pump": "Coolant pumps",
  "computer-core": "Station computers",
  "solar-array": "Solar panels",
};
export const watts = (w: number) =>
  Math.abs(w) >= 999_500
    ? `${(w / 1e6).toFixed(1)} MW`
    : `${Math.round(w / 1000)} kW`;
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

const nets = new WeakMap<
  NonNullable<ReturnType<typeof hostedStation>>["plan"],
  StationPowerNet["capacityJ"]
>();
function capacities(services: StationServices, host: StationPlanRef) {
  const { plan } = hostedStation(host) ?? {};
  if (!plan) return undefined;
  let found = nets.get(plan);
  if (!found)
    nets.set(plan, (found = compileStationPower(plan, services).capacityJ));
  return found;
}

export function openStationPowerService(
  connection: DbConnection,
  close: () => void,
  invalidate: () => void,
  /** Milliseconds, for the charge between two readings. */
  clock: () => number = Date.now,
) {
  const { db } = connection;
  let page: Page = "main",
    pending = "",
    error = "",
    disposed = false;
  const display = createServiceWindow(read, close);
  // Batteries run on between two readings.
  const timer = setInterval(invalidate, 1000);

  const reading = () =>
    connection.isActive && !disposed
      ? [...db.ownStationPower.iter()][0]
      : undefined;
  async function flip(row: Reading, targetId: string, on: boolean) {
    if (pending || disposed) return;
    pending = targetId;
    error = "";
    invalidate();
    try {
      await connection.reducers.setStationSwitch({
        targetId,
        on,
        expectedRevision: row.revision,
      });
    } catch (reason) {
      error = reason instanceof Error ? reason.message : "The switch failed.";
    } finally {
      pending = "";
      if (!disposed) invalidate();
    }
  }
  function open(next: Page) {
    page = next;
    error = "";
    display.scroll(-Infinity);
    invalidate();
  }

  function read() {
    const rows: ServiceRow[] = [];
    const view = {
      title: page === "main" ? "Station power" : "Station machines",
      icon: "power" as const,
      rows,
    };
    const row = reading(),
      host =
        row &&
        [...db.visibleStations.iter()].find(
          ({ stationId }) => stationId === row.stationId,
        ),
      services =
        host &&
        stationServicesOf(
          host.planId,
          host.planRevision,
          hostedStation(host)?.plan.baseRevision,
        );
    if (!row || !services) {
      rows.push({
        kind: "empty",
        icon: "power",
        title: "No reading",
        detail: "Only station staff can use this panel.",
      });
      return view;
    }
    const off = new Set(
        row.faults.filter(({ kind }) => kind === "off").map(({ id }) => id),
      ),
      broken = new Set(
        row.faults.filter(({ kind }) => kind === "broken").map(({ id }) => id),
      ),
      cuts = row.faults.filter(({ kind }) => kind === "cut").length,
      devices = new Map(row.devices.map((d) => [d.id, d])),
      sections = new Map(row.sections.map((s) => [s.id, s]));
    const seconds = Math.max(
      0,
      (clock() * 1000 - Number(row.solvedMicros)) / 1e6,
    );
    const callout = (id: string, tone: Tone, title: string, detail?: string) =>
      rows.push({
        kind: "callout",
        id: "station-power-" + id,
        tone,
        title,
        detail,
      });
    const flick = (
      id: string,
      label: string,
      description: string,
      tone?: "warning" | "danger",
    ) =>
      rows.push({
        kind: "switch",
        id: "station-switch-" + id,
        label,
        description: broken.has(id) ? "Destroyed" : description,
        on: !off.has(id) && !broken.has(id),
        tone,
        disabled: broken.has(id) || (!!pending && pending !== id),
        pending: pending === id,
        change: (on) => void flip(row, id, on),
      });
    if (error) callout("error", "danger", error);

    if (page === "machines") {
      rows.push({
        kind: "button",
        id: "station-power-back",
        text: "Back to power",
        icon: "power",
        run: () => open("main"),
      });
      // Guns wait here for somebody who switches them on.
      const groups: [title: string, list: StationEquipment[]][] = [
        [
          "Turrets",
          services.equipment.filter(
            (e) => e.arm && !e.component.startsWith("magazine."),
          ),
        ],
        ...Object.entries(MACHINES).map(
          ([kind, title]): [string, StationEquipment[]] => [
            title,
            services.equipment.filter((e) => family(e) === kind),
          ],
        ),
      ];
      for (const [title, list] of groups) {
        if (!list.length) continue;
        rows.push({ kind: "heading", text: title });
        for (const { id, name } of list) {
          const part = devices.get(id)?.supply ?? 1;
          flick(
            id,
            name,
            off.has(id)
              ? "Switched off"
              : part >= 0.995
                ? "Runs"
                : part > 0
                  ? `Gets ${Math.round(part * 100)}% of its power`
                  : "No power",
            off.has(id) || part >= 0.5 ? undefined : "warning",
          );
        }
      }
      return view;
    }

    const batteries = services.equipment.filter(
        (e) => family(e) === "battery" && !broken.has(e.id),
      ),
      full = (id: string) => capacities(services, host)?.get(id) ?? 0,
      capacity = batteries.reduce((sum, { id }) => sum + full(id), 0);
    const charge = (id: string) => {
      const d = devices.get(id);
      return d
        ? Math.min(full(id), Math.max(0, d.energyJ + d.rateW * seconds))
        : 0;
    };
    const stored = batteries.reduce((sum, { id }) => sum + charge(id), 0),
      rate = batteries.reduce(
        (sum, { id }) => sum + (devices.get(id)?.rateW ?? 0),
        0,
      );
    const dark = row.sections.filter(({ level }) => level === "emergency"),
      low = row.sections.filter(({ level }) => level === "low");
    const name = (id: string) =>
      services.sections.find((s) => s.id === id)?.name ?? id;
    if (dark.length)
      callout(
        "dark",
        "danger",
        dark.length === 1
          ? `${name(dark[0]!.id)} is without power`
          : `${dark.length} sections are without power`,
        "Emergency light only. Lifts have stopped; doors run on their own cells.",
      );
    if (low.length)
      callout(
        "low",
        "warning",
        low.length === 1
          ? `Shops and machines are off in ${name(low[0]!.id)}`
          : `Shops and machines are off in ${low.length} sections`,
        "The reactors cannot feed everything.",
      );
    if (rate < 0 && stored > 0)
      callout(
        "drain",
        "warning",
        "Running on batteries",
        `Empty in ${duration(stored / -rate)}.`,
      );
    if (cuts)
      callout(
        "cuts",
        "warning",
        cuts === 1 ? "One line is cut" : `${cuts} lines are cut`,
      );
    if (!dark.length && !low.length && rate >= 0 && !cuts)
      callout("fine", "success", "Every section has power");

    const used = row.generationW;
    rows.push({
      kind: "meters",
      meters: [
        {
          id: "station-power-load",
          label: "Reactors",
          value: used,
          max: Math.max(row.availableW, 1),
          valueText: `${watts(used)} of ${watts(row.availableW)}`,
          warnAt: 0.9,
          direction: "high-bad",
        },
        {
          id: "station-power-stored",
          label: "Batteries",
          value: capacity ? stored : null,
          max: capacity || 1,
          valueText:
            `${Math.round((stored / (capacity || 1)) * 100)}%` +
            (rate > 0 ? ", charging" : rate < 0 ? `, ${watts(-rate)} out` : ""),
          warnAt: 0.5,
          dangerAt: 0.15,
          direction: "low-bad",
        },
      ],
    });
    rows.push({ kind: "heading", text: "Reactors", icon: "reactor" });
    for (const e of services.equipment.filter((e) => family(e) === "reactor")) {
      const d = devices.get(e.id);
      flick(
        e.id,
        e.name,
        off.has(e.id)
          ? "Switched off"
          : d?.running
            ? "Runs"
            : "Waits for fuel or starting power",
        off.has(e.id) || d?.running ? undefined : "warning",
      );
    }
    rows.push({ kind: "heading", text: "Sections", icon: "plug" });
    for (const { id, name } of services.sections) {
      const s = sections.get(id),
        breaker = stationBreakerId(id);
      flick(
        breaker,
        name,
        !s
          ? "No reading"
          : s.level === "mains"
            ? watts(s.suppliedW)
            : `${s.level === "low" ? "Lights only" : "Emergency light"}: ${REASONS[s.reason] ?? "no power"}`,
        s && s.level !== "mains"
          ? s.level === "low"
            ? "warning"
            : "danger"
          : undefined,
      );
    }
    rows.push({ kind: "heading", text: "Batteries", icon: "battery" });
    for (const e of batteries)
      flick(
        e.id,
        e.name,
        `${Math.round((charge(e.id) / (full(e.id) || 1)) * 100)}% charged`,
      );
    rows.push({
      kind: "button",
      id: "station-power-machines",
      text: "Shields, turrets, air and other machines",
      icon: "gauge",
      run: () => open("machines"),
    });
    return view;
  }
  return {
    display,
    dispose() {
      disposed = true;
      clearInterval(timer);
    },
  };
}
