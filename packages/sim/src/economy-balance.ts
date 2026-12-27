/** Economy editor and terminal report share these independent one-hour scenarios.
 * No player state, discovery data or edits leave this calculation. */
import { FIELD_RECOVERY, MINING } from "@sidereal/content/asteroid-fields";
import { CARGO_CONTAINER_SPECS } from "@sidereal/content/cargo-containers";
import { startingCredits } from "@sidereal/content/currencies";
import {
  economySettings,
  hundredths,
  withEconomyFactors,
} from "@sidereal/content/economy-factors";
import { HULL_PLAN_REQUIREMENTS } from "@sidereal/content/hull-plans";
import { REPAIRS } from "@sidereal/content/industry-core";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { materialWorth } from "@sidereal/content/item-sources";
import { OWN_STATION } from "@sidereal/content/own-station";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { STATION_CORE_PLAN, prefabById } from "@sidereal/content/prefabs";
import { EXPERIENCE, LEVELS } from "@sidereal/content/progression";
import { shipAmmoPrice } from "@sidereal/content/ship-ammunition";
import { FUEL_RULES, fuelPrice } from "@sidereal/content/ship-fuel";
import { FIRST_SHIP } from "@sidereal/content/ship-starts";
import { CAPTAIN_RULES, ROUTE_SAFETY } from "@sidereal/content/shop-economy";
import { STATION_JOBS } from "@sidereal/content/station-jobs";
import { YARD_SHIPS } from "@sidereal/content/yard-ships";
import {
  AGES,
  patrolIncome,
  patrols,
  progressRun,
  playTime,
} from "./economy-balance-progress";
import { forge, markets, sellBill, tradeRun } from "./economy-balance-trade";
import { goodPrice, tradeADay, type EconomyAnswer } from "./economy-edit";
import { keptProducts } from "./economy-graph";
import { firstCrate } from "./first-crate";
import {
  fieldFindScrapBill,
  miningChunkDurationMicros,
  miningLasers,
} from "./mining";
import { prefabComponentDefinition } from "./prefab-deck-objects";
import { deedPays, payDeed } from "./progression";
import { salvageDroneBays, salvageDroneSchedule } from "./salvage-drone";
import { shipAir } from "./ship-air";
import { usedShip, yardShip } from "./station-yard";

export { AGES };
export interface BalanceRow {
  id: string;
  name: string;
  unit: string;
  note: string;
  values: readonly (number | undefined)[];
  setting?: string;
}
const ships = [
  FIRST_SHIP,
  FIRST_SHIP,
  "ind.m.mule-plan",
  "fed.l.albatross-plan",
];
function profile(index: number) {
  const doc = prefabById(ships[index]!)!;
  const parts = doc.mounts.flatMap((m) => {
    const d = prefabComponentDefinition(m.component);
    return d ? [{ ...d, id: m.id }] : [];
  });
  const crate = CARGO_CONTAINER_SPECS[firstCrate(doc)!];
  const capacity = (id: string) => {
    const d = inventoryDefinition(id);
    const slots =
      Math.floor(crate.gridWidth / d.width) *
      Math.floor(crate.gridHeight / d.height);
    return Math.min(
      Math.floor(crate.maxMassKg / d.massKg),
      slots * (d.maxStack ?? 1),
    );
  };
  const units = parts.flatMap(({ id, kind, fluids, technology }) =>
    kind === "life-support" || kind === "oxygen-tank" || kind === "air-filter"
      ? [
          {
            id,
            maker: kind === "life-support",
            share: 1,
            connected: true,
            technology: technology ?? 1,
            crewSupported: fluids.crewSupported,
            airSupplyM3s: fluids.airSupplyM3s,
            oxygen: fluids.reserveCrewHours,
          },
        ]
      : [],
  );
  const air = shipAir(
    {
      units,
      crew: 1,
      holes: 0,
      pumps: parts.filter((p) => p.kind === "coolant-pump").length,
    },
    {},
    3600,
    true,
  );
  const kits = Object.values(air.stores).reduce(
    (sum, s) => sum + (s.wear ?? 0),
    0,
  );
  const burn = parts.reduce(
    (sum, p) =>
      sum +
      (!p.propulsion || p.kind === "ion-drive"
        ? 0
        : p.fluids.fuelActiveLps * (p.kind === "rcs" ? 60 : 300)),
    0,
  );
  const ammo = parts.find((p) => p.weapon?.ammoType)?.weapon?.ammoType;
  const patch = goodPrice("patch-kit");
  const costs = {
    fuel: fuelPrice(burn * FUEL_RULES.use),
    repair: REPAIRS.cell * patch,
    ammo: ammo ? 28 * shipAmmoPrice(ammo) : 0,
    filter: kits * patch,
  };
  const upkeep = Object.values(costs).reduce((a, b) => a + b, 0);
  const ore = "iron-ore",
    chunk = MINING.chunkUnits;
  // 12 minutes of productive work and one trip back. Only the ship cuts.
  // Hand and drone rows collect loose pieces left by other miners.
  const mass = inventoryDefinition(ore).massKg;
  const fit = (units: number) =>
    Math.min(capacity(ore), Math.floor(units / chunk) * chunk);
  const refit = [undefined, "mining-laser.sm", undefined, "mining-laser.lg"][
    index
  ];
  const rates = refit
    ? [prefabComponentDefinition(refit)!.tool!.rateKgPerS]
    : miningLasers(doc).map((l) => l.rateKgPerS);
  const cut = fit(
    rates.reduce(
      (sum, rate) =>
        sum +
        chunk *
          Math.floor(
            720e6 /
              Number(miningChunkDurationMicros(rate, mass, chunk, MINING)),
          ),
      0,
    ),
  );
  const bay = salvageDroneBays(doc)[0];
  const drone = bay
    ? fit((720e6 / Number(salvageDroneSchedule(0n, 50).returnMicros)) * chunk)
    : 0;
  return {
    capacity,
    costs,
    upkeep,
    cut,
    drone,
    hand: fit((720 / 30) * chunk),
    mass,
  };
}

export function economyBalance(
  answer: Pick<EconomyAnswer, "factors" | "stations" | "quests" | "hauls">,
): BalanceRow[] {
  return withEconomyFactors(answer.factors, () => {
    const rows: BalanceRow[] = [];
    const progress = progressRun();
    const places = markets(answer.stations);
    const fleet = AGES.map((_, i) => profile(i));
    // Savings, trial production and the example loadouts are independent
    // comparisons. Buying a fighter does not also finance a shuttle.
    const savings = [startingCredits()];
    for (let h = 0; h < 1000; h++) {
      const vessel = fleet[AGES.filter((age) => age <= h).length - 1]!;
      savings.push(savings[h]! + patrolIncome(h) - vessel.upkeep);
    }
    const profiles = AGES.map((age, i) => {
      const ship = fleet[i]!;
      const income = patrolIncome(age);
      const wallet = Math.max(0, savings[age]!);
      return {
        ...ship,
        age,
        income,
        wallet,
        trade: tradeRun(places, wallet, ship.capacity, answer.hauls),
        forge: forge(places, wallet),
        progress: progress.hours[age]!,
      };
    });
    type Profile = (typeof profiles)[number];
    type Read = (p: Profile) => number | undefined;
    const add = (
      id: string,
      name: string,
      unit: string,
      note: string,
      read: Read,
      setting?: string,
    ) => {
      const values = profiles.map((p) => {
        const n = read(p);
        return n === undefined || !Number.isFinite(n)
          ? undefined
          : hundredths(n);
      });
      rows.push({ id, name, unit, note, values, setting });
    };
    const earn = (
      id: string,
      name: string,
      note: string,
      read: Read,
      skill: Read,
      setting?: string,
      once = false,
    ) => {
      add(id, name, "cr/h", note, read, setting);
      add(
        "xp:" + id,
        name,
        "XP/h",
        note,
        (p) => {
          const amount = skill(p);
          return amount === undefined
            ? undefined
            : payDeed(
                p.progress.previous,
                amount,
                playTime(p.age),
                !once,
                EXPERIENCE,
                LEVELS,
              ).state.experience - p.progress.previous.experience;
        },
        setting,
      );
    };
    add(
      "wallet",
      "Saved after upkeep",
      "cr",
      "Patrol pay · no purchases",
      (p) => p.wallet,
      "sum:new-character",
    );
    const wage = "sum:" + STATION_JOBS[0]!.id + ":credits";
    earn(
      "patrol",
      "Station patrols",
      "Up to 3 · bank all Chits",
      (p) => p.income,
      (p) => patrols(p.age) * EXPERIENCE.patrol,
      wage,
    );
    for (const kind of ["patrol", "escort"] as const) {
      earn(
        "route:" + kind,
        kind === "patrol" ? "Route patrol" : "Supply escort",
        "One funded offer after a loss",
        () => (ROUTE_SAFETY.enabled ? ROUTE_SAFETY[kind] : undefined),
        () => (ROUTE_SAFETY.enabled ? 0 : undefined),
        "setting:route-safety:" + kind,
      );
    }
    earn(
      "captain",
      "Captain escort",
      "One funded crossing · close cover",
      () => (CAPTAIN_RULES.enabled ? CAPTAIN_RULES.guard : undefined),
      () => (CAPTAIN_RULES.enabled ? 0 : undefined),
      "setting:captains:guard",
    );
    for (const [id, q] of Object.entries(answer.quests ?? {})) {
      const first = profiles.find((p) => p.progress.level >= q.level);
      const rates = (p: Profile) =>
        p.progress.level < q.level
          ? undefined
          : q.repeatMinutes
            ? 60 / (q.repeatMinutes + q.minutes)
            : p === first
              ? 1
              : undefined;
      const reward =
        (value: number): Read =>
        (p) => {
          const rate = rates(p);
          return rate === undefined ? undefined : rate * value;
        };
      const note = q.repeatMinutes
        ? "Gross · " + q.minutes + " min + wait"
        : "Once · first eligible sample";
      add("quest:" + id, q.name, "cr/h", note, reward(q.credits));
      add("xp:quest:" + id, q.name, "XP/h", note, (p) => {
        const rate = rates(p);
        if (rate === undefined) return;
        const xp = (n: number) =>
          payDeed(
            p.progress.previous,
            n * q.xp,
            playTime(p.age),
            !!q.repeatMinutes,
            EXPERIENCE,
            LEVELS,
          ).state.experience - p.progress.previous.experience;
        const n = Math.floor(rate);
        return xp(n) + (rate - n) * (xp(n + 1) - xp(n));
      });
    }
    const saleXp = (credits: number) =>
      Math.floor(credits / EXPERIENCE.saleCredits);
    for (const [key, name, note] of [
      ["hand", "Loose ore · hand", "One loose piece per 30 s"],
      ["drone", "Loose ore · drone", "One drone · 50 m trips"],
      ["cut", "Ship mining", "No laser / SM / twin MD / LG"],
    ] as const) {
      const credits = (p: Profile) => sellBill(places, { "iron-ore": p[key] });
      earn(
        key,
        name,
        note,
        credits,
        (p) =>
          saleXp(credits(p)) +
          (key === "cut"
            ? Math.floor((p.cut * p.mass) / EXPERIENCE.minedKg)
            : 0),
        "iron-ore",
      );
      add(
        key + "-kg",
        name,
        "kg/h",
        "12 useful minutes · one crate",
        (p) => p[key] * p.mass,
        "setting:mining:rate",
      );
    }
    const read = (key: string) =>
      economySettings.get("setting:" + key)?.read(answer.factors);
    const wreck = read("finds:wreck"),
      scrap = read("finds:scrap"),
      level = read("finds:level"),
      common = read("scrap-quality:common");
    const salvage = (p: Profile) =>
      sellBill(
        places,
        fieldFindScrapBill(
          "wreck",
          "common",
          p.progress.level,
          "balance",
          wreck !== undefined && scrap !== undefined && level !== undefined
            ? { wreck, scrap, level }
            : undefined,
          common === undefined ? undefined : { ...FIELD_RECOVERY, common },
        ).bill,
      );
    earn(
      "salvage",
      "Salvage",
      "One common wreck · metal only",
      salvage,
      (p) => saleXp(salvage(p)),
      "setting:finds:wreck",
    );
    earn(
      "haul",
      "Sealed delivery",
      "Best affordable fee · deposit returned",
      (p) => p.trade.haul,
      (p) => saleXp(p.trade.haul),
    );
    earn(
      "funded",
      "Sealed · stocked route",
      "Full supplier · empty buyer",
      (p) => p.trade.possible,
      (p) => saleXp(p.trade.possible),
      "setting:station-hauls:gapShare",
    );
    earn(
      "trade",
      "Return trade",
      "One good per leg · margin before fuel",
      (p) => p.trade.profit,
      () => 0,
      "iron-ingot",
    );
    earn(
      "forge",
      "Forge alloy sheets",
      "Bought inputs · margin before power",
      (p) => p.forge.margin,
      (p) =>
        p.forge.batches * EXPERIENCE.batch +
        (!p.age && p.forge.batches
          ? EXPERIENCE.firstBatch - EXPERIENCE.batch
          : 0) +
        saleXp(p.forge.gross),
      "iron-ingot",
    );
    add(
      "trade-net",
      "Trade after upkeep",
      "cr/h",
      "If a return trade pays",
      (p) => (p.trade.profit ? p.trade.profit - p.upkeep : undefined),
      "iron-ingot",
    );
    add(
      "trade-cap",
      "Trade ceiling",
      "cr/day",
      "All traders · shared demand",
      () => tradeADay(),
    );
    for (const [key, name, note, setting] of [
      ["fuel", "Propellant", "300 s thrust · 60 s jets", "ship-fuel-litre"],
      ["repair", "Repairs", "One hull cell", "patch-kit"],
      ["ammo", "Ammunition", "28 rounds · first armed mount", undefined],
      ["filter", "Filters", "Wear · one crew member", "patch-kit"],
    ] as const)
      add(key, name, "cost/h", note, (p) => p.costs[key], setting);
    add("air", "Air", "cost/h", "Shore refill after flight", () => 0);
    add("dock", "Docking", "cost/h", "Standard berth", () => 0);
    add(
      "total",
      "Operating cost",
      "cost/h",
      "One flight hour",
      (p) => p.upkeep,
    );
    add(
      "net",
      "Patrols after upkeep",
      "cr/h",
      "One flight hour",
      (p) => p.income - p.upkeep,
      wage,
    );
    add(
      "level",
      "Level XP",
      "XP/h",
      "Mixed play · daily bonus",
      (p) => p.progress.xp,
      "setting:progression:dailyBonus",
    );
    add(
      "rank",
      "Level at start",
      "level",
      "Mixed play · 4 h per day",
      (p) => p.progress.level,
      "setting:progression:base",
    );
    add(
      "skill",
      "Skill XP",
      "XP/h",
      "Mixed play · before daily bonus",
      (p) => p.progress.skill,
      "setting:progression:hourlyLimit",
    );
    add(
      "points",
      "New skill points",
      "points/h",
      "From levels gained this hour",
      (p) => p.progress.points,
      "setting:progression:base",
    );
    const shipXP = (p: Profile) =>
      payDeed(
        p.progress.previous,
        EXPERIENCE.ship.S!,
        playTime(p.age),
        true,
        EXPERIENCE,
        LEVELS,
      ).earned;
    add(
      "crew",
      "Crew total",
      "XP/h",
      "One S kill · full eligible crew",
      (p) => shipXP(p) * EXPERIENCE.crewLimit,
      "setting:progression:crewLimit",
    );
    add(
      "repeat",
      "Same owner again",
      "XP/h",
      "Another S ship after one hour",
      (p) => (deedPays(0, 3600000, EXPERIENCE.shipRepeatMs) ? shipXP(p) : 0),
      "setting:progression:shipRepeatMs",
    );
    const purchase = (
      id: string,
      name: string,
      cost: number,
      extra = 0,
      setting?: string,
    ) => {
      const h = savings.findIndex((money) => money >= cost);
      add(
        id,
        name,
        "h left",
        Math.ceil(cost) + " cr · save net patrol pay",
        (p) => (h < 0 ? undefined : Math.max(0, h + extra - p.age)),
        setting,
      );
    };
    purchase("weapon", "First rifle", goodPrice("rifle"), 0, "rifle");
    const yard = YARD_SHIPS.map((id) => yardShip(id)!);
    purchase(
      "shuttle",
      "First shuttle",
      Math.min(
        ...yard.filter((s) => s.prefab.sizeClass === "S").map((s) => s.price),
      ),
    );
    purchase(
      "second",
      "Second ship · fighter",
      Math.min(
        ...yard.filter((s) => s.prefab.sizeClass === "XS").map((s) => s.price),
      ),
    );
    const core = keptProducts().get("station-core")!.recipe!;
    const price = Object.entries(core.inputs).reduce(
      (sum, [key, n]) => sum + n * goodPrice(key),
      0,
    );
    purchase(
      "core",
      "Core · input budget",
      price,
      core.seconds / 3600,
      "alloy-sheet",
    );
    purchase(
      "room",
      "First room · workshop",
      price,
      (core.seconds + OWN_STATION.unfoldSeconds) / 3600,
      "setting:own-station:unfoldSeconds",
    );
    const crate = firstCrate(STATION_CORE_PLAN);
    const sold = usedShip(
      STATION_CORE_PLAN,
      defaultPrefabComponentCatalog(),
      { components: [], voxels: [] },
      crate ? [crate] : [],
    );
    add(
      "resale",
      "Core resale margin",
      "cr",
      "Bare core less materials",
      () => sold.credits - materialWorth({ id: "station-core" })!,
      "setting:resale:crafted",
    );
    for (const r of Object.values(HULL_PLAN_REQUIREMENTS)) {
      add(
        "hull:" + r.plan,
        "Hull plan " + r.plan,
        "h left",
        "Target " + r.targetHoursFromStart + " h · mixed play",
        (p) => Math.max(0, (progress.hulls.get(r.plan) ?? Infinity) - p.age),
        "setting:plan-" + r.plan + ":xpSincePrevious",
      );
    }
    for (const s of progress.studies) {
      add(
        "study:" + s.id,
        s.name + " T" + s.technology,
        "h left",
        s.open ? "Spare ready · one family" : "Closed · if opened",
        (p) => Math.max(0, s.finish - p.age),
        "setting:workshop:study" + s.technology,
      );
    }
    return rows;
  });
}
