import { tunedRow } from "@sidereal/content/economy-factors";
import { airDuty, type AirPlant } from "./part-readings";

export const AIR = tunedRow(
  "ship-air",
  "Ship life support",
  {
    breath: 1,
    leak: 4,
    reserve: 12,
    warning: 0.25,
    water: 2,
    washing: 0.1,
    recovery: 0.8,
    cooling: 0.01,
    bottle: 1,
    make: 0.5,
    target: 0.75,
    electrolysis: 0.05,
    filterHours: 72,
    worn: 0.6,
    room: 20,
    rise: 100,
    inertia: 300,
    pump: 1,
    limit: 60,
    weak: 0.6,
    efficiency: 0.5,
  },
  {
    breath: ["Oxygen per person", "crew-h/h", 0.01, 10, 2],
    leak: ["Oxygen lost per breach", "crew-h/h", 0, 100, 2],
    reserve: ["Built-in reserve per place", "crew-h", 1, 200],
    warning: ["Low stores", "share", 0.01, 1, 2],
    water: ["Water per place", "L", 0.1, 100, 2],
    washing: ["Water per person", "L/h", 0, 10, 3],
    recovery: ["Recycled water", "share", 0, 1, 3],
    cooling: ["Cooling water per place at full duty", "L/h", 0, 5, 3],
    bottle: ["Distilled water per item", "L", 0.1, 5, 2],
    make: ["Oxygen made per place", "crew-h/h", 0, 10, 2],
    target: ["Oxygen maker stops at", "share", 0, 1, 2],
    electrolysis: ["Water to make oxygen", "L/crew-h", 0.01, 1, 3],
    filterHours: ["Filter life at rated flow", "h", 1, 1000],
    worn: ["Flow left with a spent filter", "share", 0.1, 1, 2],
    room: ["Idle motor", "°C", 0, 50],
    rise: ["Full duty temperature rise", "°C", 1, 300],
    inertia: ["Motor thermal time constant", "s", 1, 3600],
    pump: ["Extra cooling per working pump", "×", 0, 10, 2],
    limit: ["Safe temperature rise", "°C", 1, 200],
    weak: ["Flow left when hot", "share", 0.1, 1, 2],
    efficiency: ["Heat and wear at technology 5", "share", 0.1, 1, 2],
  },
);

export interface AirUnit extends AirPlant {
  /** Zero for a filter. A tank has no circulation capacity. */
  oxygen: number;
  maker: boolean;
  technology: number;
  connected: boolean;
  network?: number;
}
export interface AirSystem {
  units: AirUnit[];
  crew: number;
  holes: number;
  pumps: number;
}
export type AirStore = {
  oxygen?: number;
  water?: number;
  wear?: number;
  /** Degrees above ambient. */
  rise?: number;
};
export type AirStores = Record<string, AirStore>;
export interface AirReading extends AirStore {
  capacity?: number;
  waterMax?: number;
  draw?: number;
  made?: number;
  airLps?: number;
  overCapacity?: boolean;
  low: boolean;
}
const sum = (units: AirUnit[], of: (p: AirUnit) => number) =>
  units.reduce((n, p) => n + of(p), 0);

/** Integrate one interval of constant crew and plant duty. With zero seconds
 * this only resolves the present instruments and available pressure recovery.
 * Oxygen uses crew-hours throughout. Each machine has its own filter and sump. */
export function shipAir(
  system: AirSystem,
  before: AirStores,
  seconds: number,
  flying: boolean,
  shore = false,
) {
  const { units, crew, pumps, holes } = system;
  const hours = flying ? seconds / 3600 : 0;
  const stores: AirStores = {};
  const readings = new Map<string, AirReading>();
  const plants = units.filter((p) => p.crewSupported > 0);
  const makers = plants.filter((p) => p.maker);
  const tanks = units.filter((p) => p.oxygen > 0);
  const bottles = tanks.length ? tanks : makers;
  const capacity = (p: AirUnit) => p.oxygen || p.crewSupported * AIR.reserve;
  for (const p of units) {
    const old = before[p.id];
    const store: AirStore = (stores[p.id] = {});
    const reading: AirReading = { low: false };
    readings.set(p.id, reading);
    if (bottles.includes(p)) {
      const max = (reading.capacity = capacity(p));
      store.oxygen =
        shore && p.connected ? max : Math.min(max, old?.oxygen ?? max);
      reading.draw = 0;
    }
    if (p.maker) {
      const max = (reading.waterMax = p.crewSupported * AIR.water);
      store.water = shore ? max : Math.min(max, old?.water ?? max);
      reading.made = 0;
    }
    if (p.crewSupported) {
      store.wear = old?.wear ?? 0;
      store.rise = old?.rise ?? 0;
    }
  }
  const wet = makers.some((p) => stores[p.id]!.water! > 0);
  const loss = 1 + (wet ? AIR.pump * pumps : 0);
  let coolSeconds: number | undefined;
  const working = plants.map((p) => {
    const s = stores[p.id]!;
    if (!flying) {
      s.rise! *= Math.exp((-seconds * loss) / AIR.inertia);
      if (s.rise! > AIR.limit) {
        // Next change of capacity while stopped. No polling the cooling curve.
        const until = Math.ceil(
          (Math.log(s.rise! / AIR.limit) * AIR.inertia) / loss,
        );
        coolSeconds = Math.min(coolSeconds ?? Infinity, Math.max(1, until));
      }
    }
    const filter = 1 - (1 - AIR.worn) * s.wear!;
    const heat = s.rise! > AIR.limit ? AIR.weak : 1;
    return { ...p, share: p.share * filter * heat };
  });
  const duty = airDuty(working, crew);
  const waterPlaces = sum(makers, (p) => p.crewSupported);
  for (const p of plants) {
    const s = stores[p.id]!,
      r = readings.get(p.id)!;
    const { load, airLps, overCapacity } = duty.get(p.id)!;
    r.airLps = airLps;
    r.overCapacity = overCapacity;
    const need = AIR.efficiency ** ((p.technology - 1) / 4);
    s.wear = Math.min(1, s.wear! + (load * hours * need) / AIR.filterHours);
    // Exact exponential solution for a constant heat input and loss to ambient.
    if (hours) {
      const target = (AIR.rise * load * need) / loss;
      s.rise =
        target + (s.rise! - target) * Math.exp((-seconds * loss) / AIR.inertia);
    }
    if (p.maker) {
      const gross = (crew * AIR.washing * p.crewSupported) / waterPlaces;
      const makeup = pumps > 0 ? load * p.crewSupported * AIR.cooling : 0;
      s.water = Math.max(
        0,
        s.water! - hours * (gross * (1 - p.share * AIR.recovery) + makeup),
      );
    }
  }
  const connected = bottles.filter((p) => p.connected);
  // At the refill target a working maker can maintain the level. Preview
  // the next second of flow without debiting an instrument read.
  const flowHours = hours || 1 / 3600;
  const oxygen = new Map(connected.map((p) => [p.id, stores[p.id]!.oxygen!]));
  let demand = flying ? crew * AIR.breath + holes * AIR.leak : 0;
  for (const p of connected) {
    const amount = oxygen.get(p.id)!;
    const draw = Math.min(demand, amount / flowHours);
    oxygen.set(p.id, Math.max(0, amount - draw * flowHours));
    readings.get(p.id)!.draw = draw;
    demand -= draw;
  }
  // Reservoirs fill in the same stable order, up to the shared target.
  let unmet = demand * flowHours;

  for (const p of working) {
    if (!p.maker || !flying) continue;
    const outlets = connected.filter((t) => t.network === p.network);
    if (!outlets.length) continue;
    const missing =
      Math.max(
        0,
        sum(outlets, capacity) * AIR.target -
          sum(outlets, (t) => oxygen.get(t.id)!),
      ) + unmet;
    if (!missing) continue;
    const s = stores[p.id]!,
      r = readings.get(p.id)!;
    if (!s.water) continue;
    const rate = AIR.make * p.share * p.crewSupported;
    const made = Math.min(
      missing,
      s.water / AIR.electrolysis,
      rate * flowHours,
    );
    r.made = made / flowHours;
    if (hours) s.water = Math.max(0, s.water - made * AIR.electrolysis);

    // A depleted ship must serve unmet demand before it can bank any surplus.
    const direct = Math.min(made, unmet);
    unmet -= direct;
    let left = made - direct;
    for (const tank of outlets) {
      const amount = oxygen.get(tank.id)!;
      const add = Math.min(left, capacity(tank) - amount);
      oxygen.set(tank.id, amount + add);
      left -= add;
      if (!left) break;
    }
  }
  if (hours) for (const [id, amount] of oxygen) stores[id]!.oxygen = amount;
  for (const [id, r] of readings) {
    Object.assign(r, stores[id]);
    r.low =
      (r.capacity !== undefined && r.oxygen! <= r.capacity * AIR.warning) ||
      (r.waterMax !== undefined && r.water! <= r.waterMax * AIR.warning) ||
      (r.wear !== undefined && r.wear >= 1 - AIR.warning);
  }
  const rated = sum(plants, (p) => p.share * p.crewSupported);
  const empty =
    bottles.length > 0 && !connected.some((p) => stores[p.id]!.oxygen! > 0);
  const recovery = empty
    ? 0
    : rated
      ? sum(working, (p) => p.share * p.crewSupported) / rated
      : 1;
  return { stores, readings, recovery, coolSeconds };
}
