// Compiled into the disposable server by flight_income.py. No client route,
// discovery list, inventory or player wallet is used to settle these quotes.
import { FIELD_RECOVERY, MINING } from "@sidereal/content/asteroid-fields";
import { CARGO_CONTAINER_SPECS } from "@sidereal/content/cargo-containers";
import { startingCredits } from "@sidereal/content/currencies";
import { ENCOUNTERS, SALVAGE } from "@sidereal/content/economy-private";
import { REPAIRS } from "@sidereal/content/industry-core";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { prefabById } from "@sidereal/content/prefabs";
import { shipAmmoPrice } from "@sidereal/content/ship-ammunition";
import { fuelPrice } from "@sidereal/content/ship-fuel";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { FIRST_SHIP } from "@sidereal/content/ship-starts";
import { CAPTAIN_RULES, SHOP_TERMS } from "@sidereal/content/shop-economy";
import { QUESTS } from "@sidereal/content/stories/quests";
import { DT } from "@sidereal/sim";
import {
  compileDraftFlight,
  atDraftHelm,
  stepDraftFlight,
} from "@sidereal/sim/draft-flight";
import {
  markets,
  sellBill,
  tradeRun,
} from "@sidereal/sim/economy-balance-trade";
import {
  goodPrice,
  shelvesOf,
  type EconomyAnswer,
} from "@sidereal/sim/economy-edit";
import { firstCrate } from "@sidereal/sim/first-crate";
import {
  fieldFindScrapBill,
  miningChunkDurationMicros,
} from "@sidereal/sim/mining";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { repairPatchKitsForComponent } from "@sidereal/sim/repair-drones";
import { askMany } from "@sidereal/sim/station-economy";

const ship = prefabById(FIRST_SHIP)!;
// An uninterrupted hour with sixty legs. Accelerate away
// from the range targets for five seconds, let the computer stop the ship.
// Price the combined fill once. The combat example adds a single burst.
export function flight(minutes = 60) {
  const model = compileDraftFlight(
    ship,
    defaultPrefabComponentCatalog().revision,
  );
  const input = {
    throttle: 0,
    turn: 0,
    fire: false,
    target: 0,
    aimX: 0,
    aimY: 0,
    boost: false,
    cruise: false,
  };
  const go = (
    s: ReturnType<typeof atDraftHelm>,
    seconds: number,
    overrides: Partial<typeof input>,
  ) => {
    const failure = stepDraftFlight(
      model,
      s,
      { ...input, ...overrides },
      Math.round(seconds / (DT * 3)),
    );
    if (failure) throw Error(failure);
  };
  const leg = atDraftHelm(model, minutes * 60 + 1);
  leg.frame.motion.heading = Math.PI;
  for (let minute = 0; minute < minutes; minute++) {
    go(leg, 5, { throttle: 1 });
    go(leg, 55, {});
    if (!leg.frame.result.stop || leg.frame.fuel <= 0 || leg.frame.hull !== 100)
      throw Error("Invalid flight leg");
  }
  const litres = leg.frame.capacityL - leg.frame.fuel;
  const range = atDraftHelm(model, 61);
  go(range, 3, { fire: true });
  const ammo = model.guns.reduce((sum, g, i) => {
    const used = g.rounds - range.guns[i]!.rounds;
    const round = prefabComponentDefinition(g.arc.component)?.weapon?.ammoType;
    if (used && !round) throw Error("No price for ammunition");
    return sum + (round ? used * shipAmmoPrice(round) : 0);
  }, 0);
  return {
    seconds: Math.round(leg.frame.elapsed),
    metres: Math.round(Math.hypot(leg.frame.motion.x, leg.frame.motion.y)),
    litres,
    fuel: fuelPrice(litres),
    rounds: model.guns.reduce((n, g) => n + g.rounds, 0) - range.frame.rounds,
    ammo,
  };
}

export function flightIncome(
  stations: EconomyAnswer["stations"],
  offers: NonNullable<EconomyAnswer["hauls"]>,
  voyages: number,
  fundedArrivals: number,
  cost = flight(),
) {
  const crate = CARGO_CONTAINER_SPECS[firstCrate(ship)!];
  const capacity = (id: string) => {
    const d = inventoryDefinition(id);
    return Math.min(
      Math.floor(crate.maxMassKg / d.massKg),
      Math.floor(crate.gridWidth / d.width) *
        Math.floor(crate.gridHeight / d.height) *
        (d.maxStack ?? 1),
    );
  };
  const places = markets(stations);
  const { haul, possible } = tradeRun(
    places,
    startingCredits(),
    capacity,
    offers,
  );
  const ore = "iron-ore",
    mass = inventoryDefinition(ore).massKg;
  const rate = prefabComponentDefinition("mining-laser.sm")!.tool!.rateKgPerS;
  const chunk = MINING.chunkUnits;
  const units =
    chunk *
    Math.min(
      Math.floor(capacity(ore) / chunk),
      Math.floor(
        720e6 / Number(miningChunkDurationMicros(rate, mass, chunk, MINING)),
      ),
    );
  const mining = sellBill(places, { [ore]: units });

  const asks = (nKits: number) =>
    stations.flatMap((station) =>
      station.shelves.flatMap(([shop, id, n]) => {
        if (id !== "patch-kit" || n < nKits) return [];
        const shelf = shelvesOf(station.planId, id).find(
          (s) => s.shop.id === shop,
        );
        return shelf ? [askMany(shelf, n, nKits, SHOP_TERMS)] : [];
      }),
    );
  const bill = (count: number) => Math.min(...asks(count));
  const kit = Number.isFinite(bill(1)) ? bill(1) : goodPrice("patch-kit");
  // Reprice a recorded Wren engagement, keeping separate mount bills.
  const required =
    repairPatchKitsForComponent(207.46, 300, REPAIRS.component) +
    repairPatchKitsForComponent(110.04, 120, REPAIRS.component);
  const repairs = Number.isFinite(bill(required))
    ? bill(required)
    : required * goodPrice("patch-kit");
  const bounty = QUESTS["toll-at-the-rocks"]!;
  if (!("reward" in bounty) || !bounty.reward.credits)
    throw Error("Missing pirate quest reward");
  const prize = bounty.reward.credits;
  const sample = (gross: number, ammo = 0, repair = 0, kits = 0) => ({
    gross,
    fuel: cost.fuel,
    ammo,
    repair,
    kits,
    net: gross - cost.fuel - ammo - repair - kits,
  });
  // The find sets the salvage grade. A pilot gaining a level cannot
  // change the same wreck. Report higher-grade sites separately.
  const scrap = (findLevel: number) =>
    sellBill(
      places,
      fieldFindScrapBill(
        "wreck",
        "common",
        findLevel,
        "balance",
        SALVAGE,
        FIELD_RECOVERY,
      ).bill,
    );
  const salvage = sample(scrap(1));
  const rows = [1, 3, 6].map((level) => {
    return {
      level,
      empty: sample(0),
      rescue: sample(ENCOUNTERS.repair, 0, 0, kit),
      escort: sample(fundedArrivals ? CAPTAIN_RULES.guard : 0),
      hauling: sample(haul),
      mining: sample(mining),
      salvage,
      matchingSiteGross: scrap(level),
      bounty: sample(level >= bounty.level ? prize : 0, cost.ammo, repairs),
    };
  });
  return {
    voyages,
    fundedArrivals,
    open: offers.length,
    stockedHaul: possible,
    oreKg: units * mass,
    kit,
    kitStocked: Number.isFinite(bill(required)),
    repeatMinutes: bounty.repeatMinutes,
    ...cost,
    rows,
  };
}
