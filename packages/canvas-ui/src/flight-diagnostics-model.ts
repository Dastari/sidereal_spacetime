export type FlightReading = {
  id: string;
  status: string;
  plan: {
    length: number;
    beam: number;
    dry: number;
    cx: number;
    cy: number;
    hulls: { plate: boolean; rings: [number, number][][] }[];
  };
  systems: {
    id: string;
    name: string;
    attach: string;
    drive: boolean;
    weapon: boolean;
    draw: number;
    thermal: number;
    broken: boolean;
    throttle: number;
    x: number;
    y: number;
    w: number;
    h: number;
  }[];
  installed: number;
  flight?: {
    mass: number;
    cx: number;
    cy: number;
    force: number[];
    acceleration: number[];
    cw: number;
    ccw: number;
    half?: number;
    full?: number;
    speed: number;
  };
  speed: number;
  turn: number;
  power?: {
    generation: number;
    demand: number;
    stored: number;
    storage: number;
    online: boolean;
    brownout: boolean;
  };
  signal?: { mass: number; thermal: number; em: number };
  heat?: number;
  rejection: number;
  weaponHeat: number;
  weaponCapacity: number;
  nozzles: number;
  firing: number;
};
export const tabs = [
  "Overview",
  "Propulsion",
  "Power",
  "Thermal",
  "Signature",
  "Systems",
] as const;
export type Tab = (typeof tabs)[number];
export function manoeuvres(f: NonNullable<FlightReading["flight"]>) {
  const [forward, reverse] = f.acceleration;
  return {
    accel: forward > 0 ? f.speed / forward : undefined,
    brake: reverse > 0 ? f.speed / reverse : undefined,
    stop: reverse > 0 ? (f.speed * f.speed) / (2 * reverse) : undefined,
  };
}
export const sampleOf = (r: FlightReading, time: number) => ({
  time,
  speed: r.speed,
  generation: r.power?.generation,
  demand: r.power?.demand,
  heat: r.heat,
  rejection: r.rejection,
  weaponHeat: r.weaponHeat,
  thermal: r.signal?.thermal,
  em: r.signal?.em,
  mass: r.signal?.mass,
  stored: r.power?.stored,
});
export type Sample = ReturnType<typeof sampleOf>;
export function flightHistory() {
  let id = "",
    last = -Infinity,
    current: FlightReading | undefined;
  const samples: Sample[] = [];
  return {
    samples,
    get current() {
      return current;
    },
    update(
      key: string | undefined,
      read: (() => FlightReading) | undefined,
      now: number,
    ) {
      if (!key || key !== id) {
        if (id) {
          samples.length = 0;
          current = undefined;
          last = -Infinity;
        }
        id = key ?? "";
      }
      if (!key || !read || now - last < 500) return;
      last = now;
      // A stale design pin must never interrupt movement or HUD painting.
      let next: FlightReading | undefined;
      try {
        next = read();
      } catch {
        // Retry with the next sample once the owner views have converged.
      }
      if (next?.id !== id) {
        current = undefined;
        samples.length = 0;
        return;
      }
      current = next;
      while (samples.length && now - samples[0].time > 60000) samples.shift();
      samples.push(sampleOf(next, now));
    },
  };
}
