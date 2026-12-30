/** Finite, deterministic 20 Hz power. No mutation, clock, database or catalogue globals. */
import type {
  ShipSystemsInput,
  ShipSystemsReport,
  ShipSystemsMode,
} from "./ship-systems";
import {
  PULSE_FALLBACK,
  PULSE_UNBANKED,
  capacitorPulseJ,
  weaponPulseJ,
} from "@sidereal/content/pulse-power";
import { withMount } from "./mount-draw";
import {
  degradeShipComponent,
  shipPowerDemandKw,
  COMFORT_PRIORITY,
  shipPowerPriority,
} from "./ship-systems";

export const POWER_STEP_SECONDS = 0.05;
/** How long the starting handle of a reactor is held (#1220). */
export const REACTOR_HAND_START_MS = 4000;
export interface PowerDevice {
  id: string;
  definition: string;
  alive: boolean;
  demandW: number;
  idleW: number;
  /** Part of the demand that is the drive of a gun mount, beyond its rest. */
  mountW?: number;
  generationW: number;
  capacityJ: number;
  dischargeW: number;
  chargeW: number;
  priority: number;
  /** Among equal priorities, lower goes first: the computer, then the air. */
  order?: number;
  /** A capacitor: kept for peaks, never spent on lights, and filled first. */
  reserve?: boolean;
  /** What it draws beyond its rest is a peak, and may come from a capacitor. */
  surge?: boolean;
  /** Rated watts above rest and traverse for shield recovery or one pulse. */
  peakW?: number;
  /** Maintain the field at defense priority. Only its recovery waits for propulsion. */
  recovery?: boolean;
  /** One shot on the installed, undamaged part. */
  pulseJ?: number;
  /** On-demand hold-to-charge pulse (railguns and lasers): never passively pre-fills at rest. */
  onDemandPulse?: boolean;
  /** Peak draw comes strictly from connected reserve stores (capacitors); no reactor/battery fallback or brownout. */
  bankOnly?: boolean;
}
export interface PowerDeviceState {
  id: string;
  uuid: string;
  energyJ: number;
  running: boolean;
}
export interface PowerNetworkStep {
  id: string;
  generationJ: number;
  loadJ: number;
  startupJ: number;
  dischargeJ: number;
  chargeJ: number;
  dissipatedJ: number;
  beforeJ: number;
  afterJ: number;
  brownout: boolean;
}
export interface PowerStep {
  devices: PowerDeviceState[];
  supply: Record<string, number>;
  networks: PowerNetworkStep[];
  /** Actual requests after slowing recovery. Full supply at this rate is not a brownout. */
  limitedW?: Record<string, number>;
}
const COMPONENTS = new Map<string, string>();
/** `laser-cannon.sm@1` is `laser-cannon.sm`. A step asks some hundred times for the same few names. */
export function componentOf(definition: string): string {
  let id = COMPONENTS.get(definition);
  if (id === undefined) {
    if (COMPONENTS.size >= 4096) COMPONENTS.clear();
    COMPONENTS.set(definition, (id = definition.split("@")[0]!));
  }
  return id;
}
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Exact pinned definitions + damage from S4-1, and its authoritative network islands. */
export function powerDevices(
  input: Pick<ShipSystemsInput, "catalog" | "components" | "performance">,
  mode: ShipSystemsMode = "combat",
  grid: "ship" | "station" = "ship",
): PowerDevice[] {
  const definitions = new Map(input.catalog.components.map((d) => [d.id, d]));
  return [...input.components]
    .sort((a, b) => order(a.id, b.id))
    .map((p) => {
      const original = definitions.get(p.componentId);
      if (!original)
        throw Error("Missing pinned power component " + p.componentId);
      const performance = input.performance?.[p.id] ?? 1;
      const d = withMount(
        degradeShipComponent(original, performance),
        p.mountDraw,
        performance,
      );
      const connected = d.ports.some((port) => port.channel === "power");
      const demandW = connected ? shipPowerDemandKw(d, mode, p) * 1000 : 0,
        idleW = d.power.idleKw * 1000;
      // Station batteries budget continuous draw, independent of ship pulse stores.
      const peak = grid === "ship" && (d.shield || capacitorPulseJ(original)),
        pulseJ = weaponPulseJ(original),
        onDemandPulse =
          (original.kind === "railgun" || original.kind === "laser-cannon") &&
          pulseJ > 0;
      const mountW =
        p.mountDraw && demandW > idleW
          ? (p.mountDraw.activeKw - p.mountDraw.restKw) * 1000
          : 0;
      return {
        id: p.id,
        definition: `${original.id}@${original.revision}`,
        alive: performance > 0,
        demandW,
        idleW,
        ...(mountW && { mountW }),
        ...(pulseJ && { pulseJ }),
        ...(onDemandPulse && { onDemandPulse }),
        ...(peak && d.shield && { recovery: true }),
        ...(peak &&
          demandW > idleW + mountW && { peakW: demandW - idleW - mountW }),
        generationW: d.power.generationKw * 1000,
        capacityJ: original.power.storageKwh * 3_600_000,
        dischargeW: d.power.maxDischargeKw * 1000,
        chargeW: d.power.maxChargeKw * 1000,
        priority: shipPowerPriority(d),
        ...(d.id.startsWith("computer-core.") && { order: 0 }),
        ...(d.id.startsWith("life-support.") && { order: 1 }),
        ...(d.id.startsWith("capacitor.") && { reserve: true }),
        ...(SURGE.has(d.family) && { surge: true }),
      };
    });
}
const SURGE = new Set(["defense", "propulsion", "weapon", "utility"]);
const byNeed = (a: PowerDevice, b: PowerDevice) =>
  a.priority - b.priority ||
  (a.order ?? 2) - (b.order ?? 2) ||
  order(a.id, b.id);

/** The same ship with nobody at the helm and nothing to fight: guns, sensors, cooling and tools
 * only stay ready, the rooms run as always. Shields and engines draw what they do either way, and
 * each energy weapon still fills its pulse (#1220). */
export function restingDevices(
  devices: readonly PowerDevice[],
): readonly PowerDevice[] {
  return devices.map((d) => {
    if (d.generationW > 0 || d.capacityJ > 0 || !(d.demandW > d.idleW))
      return d;
    // The rooms (0 and comfort), the engines (4), whose load follows their thrust, and shields that fill.
    if (
      d.priority === 0 ||
      d.priority === COMFORT_PRIORITY ||
      d.priority === 4 ||
      d.definition.startsWith("shield-")
    )
      return d;
    const { mountW = 0, ...rest } = d;
    return {
      ...rest,
      demandW: d.pulseJ && !d.onDemandPulse ? d.demandW - mountW : d.idleW,
    };
  });
}

/** Watts a berth gives a ship whose own reactors are off: what it uses at rest, and half the speed
 * at which its batteries and capacitors can fill (#1220). */
export function shorePowerW(
  devices: readonly PowerDevice[],
  energyOf: (id: string) => number,
) {
  let watts = 0;
  for (const d of devices) {
    if (!d.alive) continue;
    // Also enough to start a reactor.
    watts += d.generationW > 0 ? d.idleW : d.demandW;
    if (d.capacityJ > energyOf(d.id)) watts += d.chargeW / 2;
  }
  return watts;
}

type Island = Pick<
  ShipSystemsReport["networks"][number],
  "channel" | "members"
>;
/** The order in which the devices of a ship are solved. It hangs on names and priorities, not on
 * watts, so a ship keeps it as long as its compile. Numbers are places in the list of devices. */
interface PowerOrder {
  devices: readonly Pick<PowerDevice, "id" | "priority" | "order">[];
  at: ReadonlyMap<string, number>;
  byId: readonly number[];
  groups: readonly {
    id: string;
    members: readonly number[];
    byNeed: readonly number[];
  }[];
}
const ORDERS = new WeakMap<readonly Island[], PowerOrder>();

function orderFor(
  devices: readonly PowerDevice[],
  islands: readonly Island[],
): PowerOrder {
  const known = ORDERS.get(islands);
  if (
    known?.devices.length === devices.length &&
    devices.every((d, i) => {
      const was = known.devices[i]!;
      return (
        d.id === was.id && d.priority === was.priority && d.order === was.order
      );
    })
  )
    return known;
  const at = new Map(devices.map((d, i) => [d.id, i]));
  if (at.size !== devices.length) throw Error("Duplicate power placement");
  const lists = islands
    .filter((n) => n.channel === "power")
    .map((n) => [...n.members].sort(order))
    .sort((a, b) => order(a.join("|"), b.join("|")));
  const seen = new Set<string>();
  for (const id of lists.flat()) {
    if (seen.has(id)) throw Error("Power islands overlap");
    if (!at.has(id)) throw Error("Unknown power island member");
    seen.add(id);
  }
  // Components with no power ports still get destruction handling without creating a bus.
  for (const { id } of devices) if (!seen.has(id)) lists.push([id]);
  const made: PowerOrder = {
    devices: devices.map(({ id, priority, order }) => ({
      id,
      priority,
      order,
    })),
    at,
    byId: devices
      .map((_, i) => i)
      .sort((a, b) => order(devices[a]!.id, devices[b]!.id)),
    groups: lists.map((ids) => {
      const members = ids.map((id) => at.get(id)!);
      return {
        id: ids.join("|"),
        members,
        byNeed: [...members].sort((a, b) => byNeed(devices[a]!, devices[b]!)),
      };
    }),
  };
  ORDERS.set(islands, made);
  return made;
}

/** Missing devices are empty/stopped. No implicit issue, recharge or grandfathering.
 * Ships solve every 50 ms. A station solves only when something changes and asks
 * for one second, so that each joule moved is also the rate in watts.
 * A caller must not change `islands` in place: the order of the solve is kept with that list. */
export function stepPower(
  devices: readonly PowerDevice[],
  islands: readonly Island[],
  previous: readonly PowerDeviceState[],
  seconds = POWER_STEP_SECONDS,
  fallback = PULSE_FALLBACK.base / 100,
  unbanked = PULSE_UNBANKED.base / 100,
): PowerStep {
  const { at, byId, groups } = orderFor(devices, islands);
  const old: (PowerDeviceState | undefined)[] = devices.map(() => undefined);
  for (const s of previous) {
    const i = at.get(s.id);
    if (i !== undefined) old[i] = s;
  }
  // By place in `devices`.
  const states = devices.map((d, i): PowerDeviceState => {
    if (
      !(d.demandW >= 0 && d.demandW < Infinity) ||
      !(d.idleW >= 0 && d.idleW < Infinity) ||
      !(d.generationW >= 0 && d.generationW < Infinity) ||
      !(d.capacityJ >= 0 && d.capacityJ < Infinity) ||
      !(d.dischargeW >= 0 && d.dischargeW < Infinity) ||
      !(d.chargeW >= 0 && d.chargeW < Infinity)
    )
      throw Error("Invalid power device");
    const s = old[i];
    if (s && !(s.energyJ >= 0 && s.energyJ <= d.capacityJ))
      throw Error("Invalid stored energy");
    return {
      id: d.id,
      uuid: s?.uuid ?? d.id,
      energyJ: s?.energyJ ?? 0,
      running: !!s?.running && d.alive,
    };
  });
  const supplied = devices.map((d): number =>
    d.alive && d.demandW === 0 ? 1 : 0,
  );
  const dischargeLeft = devices.map(() => 0);
  const networks: PowerNetworkStep[] = [];
  let limitedW: PowerStep["limitedW"];
  for (const group of groups) {
    const { members } = group;
    const row: PowerNetworkStep = {
      id: group.id,
      generationJ: 0,
      loadJ: 0,
      startupJ: 0,
      dischargeJ: 0,
      chargeJ: 0,
      dissipatedJ: 0,
      beforeJ: 0,
      afterJ: 0,
      brownout: false,
    };
    let netGeneration = 0;
    const stores = members.filter((i) => devices[i]!.capacityJ > 0);
    // Stopped generators that could run.
    const startable: number[] = [];
    for (const i of members) {
      const d = devices[i]!,
        s = states[i]!;
      row.beforeJ += s.energyJ;
      if (!d.alive) {
        row.dissipatedJ += s.energyJ;
        s.energyJ = 0;
        s.running = false;
        supplied[i] = 0;
        continue;
      }
      dischargeLeft[i] = Math.min(s.energyJ, d.dischargeW * seconds);
      const generates = d.generationW > 0 && d.generationW >= d.idleW;
      if (s.running && generates) {
        const own = d.idleW * seconds;
        row.generationJ += own;
        row.loadJ += own;
        netGeneration += (d.generationW - d.idleW) * seconds;
        supplied[i] = 1;
      } else {
        s.running = false;
        if (generates) startable.push(i);
      }
    }
    // Without a battery on the same net, a capacitor has to do for everything.
    const banked = stores.some((i) => devices[i]!.reserve);
    const keeps =
      banked && stores.some((i) => devices[i]!.alive && !devices[i]!.reserve);
    const kept = (i: number) => keeps && !!devices[i]!.reserve;
    const drains = keeps
      ? [...stores.filter((i) => !kept(i)), ...stores.filter(kept)]
      : stores;
    const budget = (peak: boolean) => {
      let stored = 0;
      for (const i of stores) if (peak || !kept(i)) stored += dischargeLeft[i]!;
      return netGeneration + stored;
    };
    const draw = (i: number, amount: number) => {
      const give = Math.min(dischargeLeft[i]!, amount);
      states[i]!.energyJ -= give;
      dischargeLeft[i]! -= give;
      row.dischargeJ += give;
      return give;
    };
    const take = (amount: number, peak: boolean) => {
      const generated = Math.min(netGeneration, amount);
      netGeneration -= generated;
      amount -= generated;
      row.generationJ += generated;
      for (const i of drains) {
        if (!(amount > 0)) return;
        if (!peak && kept(i)) continue;
        amount -= draw(i, amount);
      }
      if (amount > 1e-6) throw Error("Power allocation exceeds budget");
    };
    // A stopped generator can only start on external energy, all-or-nothing. Its own output
    // stays unavailable this step. Newly started sources cannot bootstrap other sources yet.
    for (const i of startable) {
      const required = devices[i]!.idleW * seconds;
      if (budget(true) >= required) {
        take(required, true);
        row.startupJ += required;
        states[i]!.running = true;
        supplied[i] = 1;
      }
    }
    // Only the peak draws the bank. Idle, traverse and shield maintenance have
    // already been paid. The final partial step must be able to finish a pulse.
    const payPeak = (i: number) => {
      const d = devices[i]!;
      const held = d.idleW + (d.mountW ?? 0);
      const peak = (d.demandW - held) * seconds;
      let bank = 0;
      if (banked)
        for (const j of stores)
          if (devices[j]!.reserve && peak > bank) bank += draw(j, peak - bank);
      if (d.bankOnly) {
        row.loadJ += bank;
        if (bank < peak) (limitedW ??= {})[d.id] = held + bank / seconds;
        return;
      }
      const rate = banked ? fallback : unbanked;
      const goal = Math.min(peak, Math.max(bank, d.peakW! * seconds * rate));
      // Ordinary generation, then batteries, carry the shortfall. If even that
      // is short, a shield keeps its field and regains only what was paid for.
      const net = Math.min(goal - bank, budget(false));
      take(net, false);
      const given = bank + net;
      row.loadJ += given;
      const requested = d.recovery ? given : goal;
      if (requested < peak)
        (limitedW ??= {})[d.id] = held + requested / seconds;
      if (!d.recovery && given + 1e-6 < goal) {
        supplied[i] = (held * seconds + given) / (held * seconds + goal);
        row.brownout = true;
      }
    };
    let recovery: number[] | undefined;
    let softPeaks: number[] | undefined;
    for (const i of group.byNeed) {
      const d = devices[i]!;
      if (recovery && d.priority > 4) {
        for (const j of recovery) payPeak(j);
        recovery = undefined;
      }
      if (softPeaks && d.priority > 5) {
        for (const j of softPeaks) payPeak(j);
        softPeaks = undefined;
      }
      if (!d.alive || d.generationW !== 0) continue;
      const held = d.idleW + (d.mountW ?? 0);
      const peak = d.peakW && d.demandW > held;
      const required = (peak ? held : d.demandW) * seconds;
      let give = Math.min(required, budget(false));
      take(give, false);
      if (keeps && d.surge && !d.peakW && give < required) {
        const more = Math.min(
          required - give,
          Math.max(0, d.demandW - d.idleW) * seconds,
          budget(true),
        );
        take(more, true);
        give = more === required - give ? required : give + more;
      }
      row.loadJ += give;
      supplied[i] = required > 0 ? give / required : 1;
      if (give < required) {
        row.brownout = true;
        if (peak) (limitedW ??= {})[d.id] = held;
      } else if (peak) {
        if (d.recovery) (recovery ??= []).push(i);
        else if (!d.bankOnly && d.priority === 5) (softPeaks ??= []).push(i);
        else payPeak(i);
      }
    }
    if (recovery) for (const i of recovery) payPeak(i);
    if (softPeaks) for (const i of softPeaks) payPeak(i);
    for (const i of members)
      if (
        devices[i]!.alive &&
        devices[i]!.generationW > 0 &&
        !states[i]!.running
      )
        row.brownout = true;
    // Never discharge and recharge the same store in one solve. Charging uses running
    // generation alone; another store cannot donate energy to it as a hidden transfer.
    for (const reserve of [true, false])
      for (const i of stores) {
        const d = devices[i]!,
          s = states[i]!;
        if (!!d.reserve !== reserve || !d.alive) continue;
        if (s.energyJ < (old[i]?.energyJ ?? 0)) continue;
        const give = Math.min(
          netGeneration,
          d.chargeW * seconds,
          d.capacityJ - s.energyJ,
        );
        netGeneration -= give;
        s.energyJ += give;
        row.chargeJ += give;
        row.generationJ += give;
      }
    for (const i of members) row.afterJ += states[i]!.energyJ;
    const residual =
      row.beforeJ +
      row.generationJ -
      row.afterJ -
      row.loadJ -
      row.startupJ -
      row.dissipatedJ;
    const tolerance =
      1e-6 +
      1e-9 *
        Math.max(
          row.beforeJ,
          row.generationJ,
          row.afterJ,
          row.loadJ,
          row.startupJ,
        );
    if (Math.abs(residual) > tolerance)
      throw Error("Power conservation failed");
    networks.push(row);
  }
  const supply: Record<string, number> = {};
  for (const i of byId) supply[devices[i]!.id] = supplied[i]!;
  return { devices: byId.map((i) => states[i]!), supply, networks, limitedW };
}
