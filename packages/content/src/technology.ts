import { tunedRow } from "./economy-factors";
import { grades, technologyFactor } from "./grade-settings";
/**
 * Technology of ship parts (wiki "Design/Features/Proposed/Technology Levels", rules liked by the
 * owner on 2026-12-26): five technologies beside size and faction. Same size, weight and health, no
 * random stats. A better part gives more, or needs less for what it gives.
 *
 * Technology 1 is every part as it was: its id has no mark. `reactor.t3.sm` is technology 3 of
 * `reactor.sm`. The first word of an id stays the kind and the last one the size.
 *
 * `OPEN_TECHNOLOGY` says how many of them players have (`technology-open.ts`).
 */
import type { Bill } from "./industry-core";
import type { ShipComponentDefinition } from "./ship-components";
import { OPEN_TECHNOLOGY } from "./technology-open";
export { OPEN_TECHNOLOGY } from "./technology-open";

export const TECHNOLOGIES = [1, 2, 3, 4, 5] as const;
export type Technology = (typeof TECHNOLOGIES)[number];
/** Character level that somebody needs to fit a part. */
export const TECHNOLOGY_LEVEL: Readonly<Record<Technology, number>> = {
  1: 1,
  2: 10,
  3: 20,
  4: 30,
  5: 40,
};

const MARK = /\.t([2-5])(?=\.[^.]+$)/;
export const technologyOf = (componentId: string): Technology =>
  Number(MARK.exec(componentId)?.[1] ?? 1) as Technology;
/** Simultaneous ship tractor pulls. arcDeg is the full width shared by
 * all targets when exceeding the independent limit, zero for no fan. */
export function tractorCapacity(
  part: Pick<ShipComponentDefinition, "id" | "sizeClass">,
) {
  const advanced = technologyOf(part.id) >= 3;
  const base = part.sizeClass === "LG" ? 3 : part.sizeClass === "MD" ? 2 : 1;
  const maximum = advanced ? base * 2 : base;
  return {
    independent: base === 1 ? maximum : base,
    maximum,
    arcDeg: advanced && base > 1 ? (base === 2 ? 60 : 90) : 0,
  };
}

/** The same part in technology 1. Models, pictures and sizes are kept under this id. */
export const plainPartId = (componentId: string) =>
  componentId.replace(MARK, "");
export function technologyPartId(componentId: string, technology: Technology) {
  const plain = plainPartId(componentId);
  return technology === 1
    ? plain
    : plain.replace(/\.([^.]+)$/, `.t${technology}.$1`);
}

/** Twice as much after two technologies: 1, 1.41, 2, 2.83, 4. */
const strong = (t: number) => 2 ** ((t - 1) / 2);
/** Half as much again at the top, so that fights stay fair: 1, 1.11, 1.22, 1.36, 1.5. */
const gentle = (t: number) => 1.5 ** ((t - 1) / 4);
/** Whole litres. The same rule sets installed capacity and the catalogue figure.
 * More room changes neither the dry mass nor the amount already aboard. */
export const quantumTankLitres = (base: number, t: Technology) =>
  Math.round(base * gentle(t));
/** Power, fuel and heat for one unit of output: 1, 0.84, 0.71, 0.59, 0.5. */
const need = (t: number) => 2 ** (-(t - 1) / 4);
/** Shops have the first two, the second only a few at a time. The rest is made or found. */
export const SOLD_TECHNOLOGY: Technology = 2;
/** Price and build time double with each technology. */
export const technologyPrice = technologyFactor;
export const technologyLimit = () =>
  Math.min(OPEN_TECHNOLOGY, grades.technology()) as Technology;
export const soldTechnology = () =>
  Math.min(technologyLimit(), grades.shop(), SOLD_TECHNOLOGY);
export const wreckTechnology = () =>
  Math.min(technologyLimit(), grades.wreck());

const words = (text: string) => new Set(text.split(" "));
const STRONG = words(
  "reactor aux-generator solar-array battery capacitor radiator heat-sink coolant-pump life-support shield-generator",
);
const GENTLE = words(
  "ion-drive thrust-block resonance-drive rcs autocannon laser-cannon railgun missile-pod torpedo-launcher flak-cannon plasma-turret side-cannon point-defense armor-plate sensor-dish radar-array scanner-mast fuel-tank quantum-tank oxygen-tank shield-emitter tractor-projector mining-laser",
);
/** They give the same and only need less. */
const FRUGAL = words("computer-core warp-drive");
export const hasTechnology = (kind: string) =>
  STRONG.has(kind) || GENTLE.has(kind) || FRUGAL.has(kind);

/** Four digits say enough, and the same number comes out everywhere. */
const round = (n: number) => Number(n.toPrecision(4));
function scaled<T extends object>(
  row: T,
  factors: Partial<Record<keyof T, number>>,
): T {
  const next = { ...row };
  for (const key of Object.keys(factors) as (keyof T)[]) {
    const value = row[key];
    if (typeof value === "number")
      next[key] = round(value * factors[key]!) as T[keyof T];
  }
  return next;
}

/** A part of the catalogue in another technology. Undefined: this kind has none. */
export function inTechnology(
  part: ShipComponentDefinition,
  technology: Technology,
): ShipComponentDefinition | undefined {
  if (technology === 1) return part;
  // Salvaged parts are what a wreck gives, and stay that.
  if (!hasTechnology(part.kind) || part.variant === "salvaged")
    return undefined;
  const t = technology,
    out = STRONG.has(part.kind)
      ? strong(t)
      : GENTLE.has(part.kind)
        ? gentle(t)
        : 1,
    // Guns draw more in step with the reactors, or a ship could feed four times as many of them.
    use = part.weapon ? strong(t) : out * need(t),
    // What a machine takes to run itself does not grow with what it generates.
    own = part.power.generationKw ? 1 : use,
    price = technologyPrice(t);
  const flow: Partial<Record<string, readonly [into: number, from: number]>> = {
    power: [own, out],
    coolant: [use, out],
    fuel: [use, out],
    ventilation: [1, out],
  };
  return {
    ...part,
    id: technologyPartId(part.id, t),
    revision: 1,
    name: `${part.name}, technology ${t}`,
    technology: t,
    power: scaled(part.power, {
      idleKw: own,
      activeKw: own,
      peakKw: own,
      generationKw: out,
      storageKwh: out,
      maxDischargeKw: out,
      maxChargeKw: out,
    }),
    heat: scaled(part.heat, {
      idleKw: use,
      activeKw: use,
      peakKw: use,
      rejectionKw: out,
      storageMj: out,
    }),
    fluids: {
      ...scaled(part.fluids, {
        coolantDemandLps: use,
        coolantSupplyLps: out,
        fuelIdleLps: use,
        fuelActiveLps: use,
        fuelCapacityL: out,
        airSupplyM3s: out,
        reserveCrewHours: out,
      }),
      ...(part.fluids.quantumFuelCapacityL !== undefined && {
        quantumFuelCapacityL: quantumTankLitres(
          part.fluids.quantumFuelCapacityL,
          t,
        ),
      }),
      // Whole people.
      crewSupported: Math.floor(part.fluids.crewSupported * out + 1e-6),
    },
    ports: part.ports.map((port) => {
      const [into, from] = flow[port.channel] ?? [1, 1];
      return scaled(port, { capacity: port.direction === "out" ? from : into });
    }),
    propulsion:
      part.propulsion &&
      scaled(part.propulsion, {
        thrustKn: out,
        reverseThrustKn: out,
        specificImpulseS: 1 / need(t),
      }),
    weapon:
      part.weapon &&
      scaled(part.weapon, {
        damagePerShot: out,
        energyPerShotKj: use,
        capacitorKjPerShot: use,
        heatPerShotKj: use,
      }),
    shield:
      part.shield &&
      scaled(part.shield, {
        capacityHp: gentle(t),
        rechargePerS: out,
        // The gentle gain is in covered area. Only generators store and restore charge.
        radiusM: part.shield.role === "emitter" ? Math.sqrt(out) : 1,
      }),
    armor: part.armor && scaled(part.armor, { hpPerCell: out }),
    sensor:
      part.sensor && scaled(part.sensor, { rangeM: out, commRangeM: out }),
    tool:
      part.tool &&
      scaled(part.tool, {
        forceKn: out,
        maxTargetMassKg: out,
        rateKgPerS: out,
      }),
    economy: {
      ...part.economy,
      costCredits: part.economy.costCredits * price,
      buildTimeS: part.economy.buildTimeS * price,
    },
  };
}
export const technologiesOf = (
  part: ShipComponentDefinition,
  most: Technology = 5,
): ShipComponentDefinition[] =>
  TECHNOLOGIES.filter((t) => t <= most).flatMap(
    (t) => inTechnology(part, t) ?? [],
  );

/** The share of its weight that is a better material; the rest is what the part is made of anyway. */
const materialShare: Readonly<
  Record<Technology, Readonly<Record<string, number>>>
> = {
  1: {},
  2: { "nickel-ingot": 0.4 },
  3: { "nickel-ingot": 0.4, "phase-quartz-lattice": 0.05 },
  4: {
    "nickel-ingot": 0.4,
    "titanium-sponge": 0.3,
    "phase-quartz-lattice": 0.1,
  },
  5: { "nickel-ingot": 0.4, "titanium-sponge": 0.3, "charged-crystal": 0.1 },
};
/** Each share is bounded so even at their maxima the sum cannot exceed one. */
export const TECHNOLOGY_MATERIAL = Object.fromEntries(
  Object.entries(materialShare).map(([t, row]) => [
    t,
    tunedRow(
      "workshop:mix:" + t,
      "Materials and technology",
      row,
      Object.fromEntries(
        Object.keys(row).map((good) => [
          good,
          [
            "T" + t + " " + good,
            "share",
            0.01,
            good === "nickel-ingot"
              ? 0.5
              : good === "titanium-sponge"
                ? 0.35
                : 0.15,
            2,
          ],
        ]),
      ),
      true,
    ),
  ]),
) as typeof materialShare;
/** Goods that only the higher technologies need. Until those are open, no rock holds them and nothing
 * makes them. */
const GOODS_FROM: Readonly<Record<string, Technology>> = {
  "titanium-ore": 4,
  "titanium-sponge": 4,
  "charged-crystal": 5,
};
/** Keep catalogue definitions when the operator lowers the limit. */
export const inGoodsCatalogue = (id: string) =>
  (GOODS_FROM[id] ?? 1) <= OPEN_TECHNOLOGY;
export const isGoodOpen = (id: string) =>
  (GOODS_FROM[id] ?? 1) <= technologyLimit();
/** Cut crystals in containers on the cargo grid of a ship take up a charge in the heart of a plasma storm:
 * so many of them in a minute, however many ships' worth there are. `kw` is what the storm gives, which
 * makes a charged one worth 8 credits more: waiting there must not pay better than a patrol. */
export const CRYSTAL_CHARGE = tunedRow(
  "workshop:charge",
  "Materials and technology",
  {
    ...{ from: "phase-quartz-lattice", to: "charged-crystal" },
    ...{ unitsAMinute: 4, kw: 530 },
    /** The heart: where the storm has at least this share of its strength. */
    heartShare: 0.9,
  } as const,
  {
    unitsAMinute: ["Charging rate", "kg/min", 1, 120],
    kw: ["Charging power", "kW", 1, 2000],
    heartShare: ["Storm strength for charging", "share", 0.1, 1, 2],
  },
  true,
);
/** `bill` weighs as much as the part. So does what comes back, to the kilogram. */
export function technologyBill(bill: Bill, technology: Technology): Bill {
  const better = Object.entries(TECHNOLOGY_MATERIAL[technology]);
  if (!better.length) return bill;
  const whole = Object.values(bill).reduce((sum, n) => sum + n, 0),
    next: Bill = {};
  let added = 0;
  for (const [id, share] of better)
    added += next[id] = Math.max(1, Math.round(whole * share));
  const usual = Object.entries(bill);
  let left = Math.max(0, whole - added);
  usual.forEach(([id, n], i) => {
    const units =
      i === usual.length - 1
        ? left
        : Math.min(left, Math.round((n / whole) * (whole - added)));
    left -= units;
    if (units) next[id] = (next[id] ?? 0) + units;
  });
  return next;
}

/** The plan that a machine needs before it makes this part, `reactor-3` for a reactor of technology 3
 * in every size. Learned for good, like the blueprints of armour. Undefined for technology 1. */
export function technologyPlanId(componentId: string): string | undefined {
  const t = technologyOf(componentId);
  return t > 1 ? `${componentId.split(".")[0]}-${t}` : undefined;
}

/** Engineers fit a few parts one technology above their level: from rank 2 on, one more part with
 * every second rank. */
export const engineerParts = (engineeringRank: number) =>
  Math.floor(engineeringRank / 2);
export const technologyAtLevel = (level: number): Technology =>
  TECHNOLOGIES.filter((t) => level >= TECHNOLOGY_LEVEL[t]).at(-1) ?? 1;
/**
 * Why somebody may not have a ship built to `after`. Only parts that go in count: what stands in the
 * ship already may stay, whoever fitted it.
 */
export function technologyRefusal(
  parts: { before: readonly string[]; after: readonly string[] },
  character: { level: number; engineeringRank: number },
  open: Technology = technologyLimit(),
): string | undefined {
  const own = technologyAtLevel(character.level),
    above = (ids: readonly string[]) =>
      ids.filter((id) => technologyOf(id) > Math.min(own, open)),
    count = (ids: readonly string[]) => {
      const n = new Map<string, number>();
      for (const id of ids) n.set(id, (n.get(id) ?? 0) + 1);
      return n;
    },
    old = count(above(parts.before)),
    more = [...count(above(parts.after))].filter(
      ([id, n]) => n > (old.get(id) ?? 0),
    );
  if (!more.length) return undefined;
  if (more.some(([id]) => technologyOf(id) > open))
    return "Nobody builds this technology yet";
  const highest = Math.max(
    ...more.map(([id]) => technologyOf(id)),
  ) as Technology;
  if (highest > own + 1)
    return `Technology ${highest} needs level ${TECHNOLOGY_LEVEL[highest]}`;
  const most = engineerParts(character.engineeringRank),
    aboard = above(parts.after).length;
  if (aboard <= most) return undefined;
  return most
    ? `Your engineering skill allows ${most} ${most === 1 ? "part" : "parts"} of technology ${highest} before level ${TECHNOLOGY_LEVEL[highest]}, this ship would have ${aboard}`
    : `Technology ${highest} needs level ${TECHNOLOGY_LEVEL[highest]}, or engineering rank 2 for one part`;
}
