/** World only. The editor receives the descriptors only after the access check. */
import {
  defineSetting,
  economySettings,
  tunedRow,
  type SettingDefinition,
} from "./economy-factors";

import { FIELD_RECOVERY } from "./asteroid-fields";
import {
  ITEM_QUALITIES,
  type ItemQuality,
  type QualityWeights,
  type RollSource,
} from "./item-rolls";

export const ENCOUNTERS = tunedRow(
  "encounters",
  "Flight encounters",
  {
    toll: 8,
    repair: 24,
    reach: 100,
    grace: 120,
    wait: 12,
    spacing: 6,
    flying: 6,
    warning: 20,
    chase: 75,
    withdraw: 0.5,
    shield: 0.25,
    jackalRange: 230,
    jackalBurst: 0.4,
    jackalPause: 2.6,
    marauderRange: 310,
    marauderBurst: 0.85,
    marauderPause: 3.15,
    cutterRange: 190,
    cutterBurst: 0.55,
    cutterPause: 1.85,
    dispatch: 40,
  },
  {
    toll: ["Passage demanded", "cr", 1, 500],
    repair: ["Payment for an engine repair", "cr", 1, 1000],
    reach: ["Patch kit transfer", "m", 40, 400],
    grace: ["Wait for parts", "s", 10, 600],
    wait: ["Convoy wait at gate", "min", 0, 30],
    spacing: ["Gap between haulers", "s", 4, 15],
    flying: ["Ships flying per system", "ships", 3, 10],
    warning: ["Time to pay or flee", "s", 10, 90],
    chase: ["Break off an attack after", "s", 15, 300],
    withdraw: ["Leave at this share of guns or mains", "share", 0, 0.95, 2],
    shield: ["Turn a depleted bow away below", "share", 0, 1, 2],
    jackalRange: ["Jackal fighting distance", "m", 100, 360],
    jackalBurst: ["Jackal burst", "s", 0.1, 3, 2],
    jackalPause: ["Jackal pause", "s", 0.4, 8, 2],
    marauderRange: ["Marauder fighting distance", "m", 100, 360],
    marauderBurst: ["Marauder burst", "s", 0.1, 3, 2],
    marauderPause: ["Marauder pause", "s", 0.4, 8, 2],
    cutterRange: ["Cutter fighting distance", "m", 100, 360],
    cutterBurst: ["Cutter burst", "s", 0.1, 3, 2],
    cutterPause: ["Cutter pause", "s", 0.4, 8, 2],
    dispatch: ["Watch approach beyond sight", "m", 0, 600],
  },
);
export const SENSOR_PING = tunedRow(
  "sensor-ping",
  "Sensor ping",
  {
    seconds: 2.25,
    hold: 3.75,
    cooldown: 12,
    energy: 50000,
    reach: 1,
    quiet: 0.3,
    loud: 2,
    signal: 4,
    rocks: 24,
    goods: 24,
  },
  {
    seconds: ["Time to scanner limit", "s", 1, 5, 2],
    hold: ["Return lifetime", "s", 1, 10, 2],
    cooldown: ["Recharge time", "s", 2, 120, 2],
    energy: ["Stored energy per pulse", "J", 1, 10000000],
    reach: ["Scanner reach", "×", 0.1, 2, 2],
    quiet: ["Reach against running dark", "share", 0, 1, 2],
    signal: ["Extra radio signal", "units", 0, 100, 2],
    loud: ["Emission reach", "×", 1, 5, 2],
    rocks: ["Nearest rock returns", "units", 1, 64],
    goods: ["Nearest salvage returns", "units", 1, 64],
  },
);

export const OPENING_STOCK = tunedRow(
  "shop_stock",
  "Stock",
  {
    /** At the start: this share of the ordinary shelves is empty, the others hold at least this much. */
    emptyShare: 0.15,
    leastShare: 0.4,
  },
  {
    emptyShare: ["Empty at opening", "share", 0, 1, 3],
    leastShare: ["Least at opening", "share", 0, 1, 3],
  },
);
/** Rare pieces that players sold and that have no shelf (#1438). */
export const SECOND_HAND = tunedRow(
  "second_hand",
  "Stock",
  {
    /** So many lie in the corner of one shop. For the next one the oldest goes. */
    most: 12,
  },
  { most: ["Used goods per shop", "units", 1, 100] },
  false,
);

const findsByRarity = tunedRow(
  "field-rarity",
  "Rarity",
  { common: 1, uncommon: 1, rare: 1, epic: 1, legendary: 1 },
  Object.fromEntries(
    ITEM_QUALITIES.map((q) => [q, ["Field find · " + q, "×", 0, 10, 3]]),
  ),
);
export const FIELDS = tunedRow(
  "fields",
  "Asteroid fields",
  { respawn: 1, richness: 1, veins: 1, finds: 1, copper: 1, findsByRarity },
  {
    respawn: ["Time for rocks to return", "×", 0.01, 10, 3],
    richness: ["Ore per vein", "×", 0.01, 10, 3],
    copper: ["Copper vein chance", "×", 0, 10, 3],
    veins: ["Vein chance", "×", 0, 10, 3],
    finds: ["Hidden find chance", "×", 0, 10, 3],
  },
);
export const SALVAGE = tunedRow(
  "finds",
  "Loot",
  {
    wreck: 4,
    scrap: 2,
    level: 0.025,
    rare: 2,
    ordinary: 1,
    gear: 0.15,
    issue: 0.12,
    guarantee: 12,
    elite: 0.01,
    heavy: 0.35,
    rounds: 1 / 3,
  },
  {
    wreck: ["Field wreck", "units", 1, 50],
    scrap: ["Loose scrap", "units", 1, 50],
    level: ["More scrap per level", "share", 0, 1, 4],
    rare: ["Rare crate", "rolls", 1, 16],
    ordinary: ["Ordinary crate", "rolls", 1, 16],
    issue: ["Faction piece in place of gear", "share", 0.001, 1, 4],
    guarantee: ["Faction piece guaranteed by", "gear rolls", 1, 100],
    elite: ["Epic faction piece per enemy level", "share", 0, 0.05, 4],
    gear: ["Warship gear chance", "share", 0.001, 1, 4],
    heavy: ["Heavy warship gear chance", "share", 0.001, 1, 4],
    rounds: ["Ammunition recovered", "share", 0, 1, 4],
  },
);

export const RESTRICTED_TRADE = tunedRow(
  "contacts",
  "Restricted trade",
  { purchase: 20, sale: 48, bought: 6, sold: 6, arch: 0.9, patrol: 0.25 },
  {
    purchase: ["Purchase price", "credits", 1, 10000],
    sale: ["Sale price", "credits", 1, 10000],
    bought: ["Daily purchase limit", "units", 1, 100],
    sold: ["Daily sale limit", "units", 1, 100],
    arch: ["Checkpoint detection", "share", 0, 1, 4],
    patrol: ["Patrol detection", "share", 0, 1, 4],
  },
);

/** Chances out of their own sum. */
export const QUALITY_ODDS = {
  found: { common: 600, uncommon: 260, rare: 110, epic: 27, legendary: 3 },
  crafted: { common: 55, uncommon: 30, rare: 12, epic: 3, legendary: 0 },
  /** A shop names the quality it sells, so these are never drawn. */
  shop: { common: 1, uncommon: 1, rare: 0, epic: 0, legendary: 0 },
  /** Armoury test copies, to try them all. */
  test: { common: 1, uncommon: 1, rare: 1, epic: 1, legendary: 1 },
} as const satisfies Record<string, Record<ItemQuality, number>>;

// Preserve one common outcome and the prohibition on crafting legendary items.
const distribution = (source: "found" | "crafted") =>
  tunedRow(
    "rarity-" + source,
    "Rarity",
    QUALITY_ODDS[source],
    Object.fromEntries(
      ITEM_QUALITIES.filter((q) => QUALITY_ODDS[source][q] > 0).map((q) => [
        q,
        [
          (source === "found" ? "Found" : "Crafted") + " · " + q,
          "weight",
          q === "common" ? 1 : 0,
          100000,
        ],
      ]),
    ),
  );
export const liveOdds: Readonly<Record<RollSource, QualityWeights>> = {
  ...QUALITY_ODDS,
  found: distribution("found"),
  crafted: distribution("crafted"),
};
export const scrapByQuality = tunedRow(
  "scrap-quality",
  "Salvage",
  FIELD_RECOVERY,
  Object.fromEntries(
    ITEM_QUALITIES.map((q) => [
      q,
      ["Recovered material · " + q, "×", 0.1, 10, 2],
    ]),
  ),
);
const admission = "Player entry";
export const playerCapacity = defineSetting({
  id: "entry:players",
  group: admission,
  name: "Players online",
  unit: "players",
  base: 40,
  min: 0,
  max: 10000,
  description:
    "0 means unlimited. With 50 players walking and flying, the test runner managed about 10 steps a second.",
});
export const reconnectSeconds = defineSetting({
  id: "entry:reconnect",
  group: admission,
  name: "Keep a place after losing connection",
  unit: "seconds",
  base: 300,
  min: 0,
  max: 3600,
});
export const lateSeconds = defineSetting({
  id: "entry:late",
  group: admission,
  name: "Pause entry after slow steps",
  unit: "seconds",
  base: 60,
  min: 0,
  max: 3600,
  description:
    "0 turns off the pause. Players already in the game keep playing.",
});
export const slowStepMs = defineSetting({
  id: "entry:step",
  group: admission,
  name: "Slow average step",
  unit: "ms",
  base: 200,
  min: 50,
  max: 5000,
});
export const trialSeconds = defineSetting({
  id: "trial:duration",
  group: "Ship builder",
  name: "Time to try a ship",
  unit: "seconds",
  base: 300,
  min: 10,
  max: 1800,
});
export const trialPlaces = defineSetting({
  id: "trial:places",
  group: "Ship builder",
  name: "Ships on trial at once",
  unit: "ships",
  base: 4,
  min: 1,
  max: 16,
});
export const flightSurveySeconds = defineSetting({
  id: "scanner:flight-interval",
  group: "Sensors",
  name: "Flight scanner interval",
  unit: "seconds",
  base: 2,
  min: 1,
  max: 2,
  description:
    "Time between distant passive readings in flight. The open map refreshes every second.",
});
export const radioRange = defineSetting({
  id: "chat:radio",
  group: "Chat",
  name: "Radio range",
  unit: "m",
  base: 5000,
  min: 1,
  max: 100000,
});
export const tradeDeclineSeconds = defineSetting({
  id: "chat:trade-decline",
  group: "Chat",
  name: "Wait after a declined trade",
  unit: "seconds",
  base: 30,
  min: 1,
  max: 300,
});
export const chatMailboxLines = defineSetting({
  id: "chat:mailbox",
  group: "Chat",
  name: "Recent lines per player",
  unit: "lines",
  base: 200,
  min: 10,
  max: 500,
});
export const privateSettings: readonly SettingDefinition[] = [
  ...economySettings.values(),
]
  .filter(
    ({ id, visible }) =>
      !visible &&
      /^setting:(chat|trial|entry|shop_stock|second_hand|contacts|fields|finds|scrap-quality|field-rarity|rarity-found|rarity-crafted):/.test(
        id,
      ),
  )
  .map(({ id, name, group, unit, min, base, max, decimals, description }) => ({
    description,
    id: id.slice("setting:".length),
    name,
    group,
    unit,
    min,
    base,
    max,
    decimals,
  }));
export const rescueAnswerSeconds = defineSetting({
  id: "rescue:answer",
  group: "Safety lines",
  name: "Time to agree to being pulled aboard",
  unit: "seconds",
  base: 20,
  min: 3,
  max: 120,
});
const requests = "Requests from one player";
export const requestsPerSecond = defineSetting({
  id: "requests:rate",
  group: requests,
  name: "Requests in the long run",
  unit: "per second",
  base: 100,
  min: 0,
  max: 10000,
  description:
    "0 means no limit. The game itself sends far fewer, also while walking and aiming.",
});
export const requestBurst = defineSetting({
  id: "requests:burst",
  group: requests,
  name: "Requests at once",
  unit: "requests",
  base: 400,
  min: 50,
  max: 10000,
});
const shares = "Shares of one player";
const limit = (
  id: string,
  name: string,
  unit: string,
  base: number,
  max: number,
) =>
  defineSetting({
    id: "share:" + id,
    group: shares,
    ...{ name, unit, base, max, min: 1 },
    description: "Things above a smaller number stay; only new ones wait.",
  });
export const cratesInWorld = limit(
  "crates-world",
  "Crates in the whole world",
  "crates",
  12000,
  100000,
);
export const cratesOfOne = limit(
  "crates",
  "Crates on all ships of one player",
  "crates",
  200,
  100000,
);
export const passesInWorld = limit(
  "passes-world",
  "Passes for guests in the whole world",
  "passes",
  2000,
  20000,
);
export const passesOfOne = limit(
  "passes",
  "Passes that one player gives",
  "passes",
  32,
  20000,
);
export const visitorsInWorld = limit(
  "visitors-world",
  "Guests aboard in the whole world",
  "people",
  500,
  5000,
);
export const visitorsOfOne = limit(
  "visitors",
  "Guests aboard the ships of one player",
  "people",
  32,
  5000,
);
export const missilesOfShip = limit(
  "missiles",
  "Missiles of one ship in flight",
  "missiles",
  96,
  192,
);
