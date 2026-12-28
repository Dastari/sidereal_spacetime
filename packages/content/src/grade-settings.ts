import { defineSetting, economyFactors } from "./economy-factors";
import type { Technology } from "./technology";

function setting(
  id: string,
  name: string,
  unit: string,
  base: number,
  min: number,
  max: number,
  visible = true,
) {
  const entry = defineSetting({
    id: "workshop:" + id,
    group: "Materials and technology",
    name,
    unit,
    base,
    min,
    max,
    visible,
  });
  return () => entry.read(economyFactors());
}
export const batchLimits = {
  runs: setting("batch-runs", "Runs per grid order", "runs", 500, 1, 9999),
  orders: setting(
    "batch-orders",
    "Grid orders per character",
    "orders",
    8,
    1,
    64,
  ),
  turn: setting(
    "batch-turn",
    "Runs before the next customer",
    "runs",
    1,
    1,
    100,
  ),
};
export const grades = {
  technology: setting("technology", "Open technology", "technology", 1, 1, 5),
  shop: setting("shop", "Highest technology sold", "technology", 2, 1, 2),
  wreck: setting(
    "wreck",
    "Highest intact wreck part",
    "technology",
    4,
    1,
    4,
    false,
  ),
  core: setting("core", "Selected iron in deep rocks", "%", 10, 0, 100, false),
  storm: setting("storm", "Selected storm metal", "%", 100, 0, 100, false),
  ice: setting("ice", "Selected quartz in outer ice", "%", 100, 0, 100, false),
  seconds: setting("time", "Refining pass", "s", 12, 1, 3600),
  batch: setting("input", "Refining input", "kg", 10, 2, 10),
  yield: setting("yield", "Refined output before Industry", "kg", 2, 1, 9),
  bonus: setting("bonus", "Industry ranks per extra kg", "ranks", 4, 1, 10),
  skill2: setting("industry2", "Industry for G2", "rank", 3, 0, 10),
  skill3: setting("industry3", "Industry for G3", "rank", 7, 0, 10),
  plant2: setting("plant2", "Machine for G2", "technology", 2, 1, 5),
  plant3: setting("plant3", "Machine for G3", "technology", 4, 1, 5),
  engineering: setting(
    "engineering",
    "Engineering ranks per technology",
    "ranks",
    2,
    1,
    10,
  ),
  tooling: setting(
    "tooling",
    "Precision tooling per pass",
    "kg",
    1024,
    1,
    1024,
  ),
  acceleratedFrom: setting(
    "weapon-start",
    "G3 weapon growth above level",
    "level",
    40,
    1,
    50,
  ),
  acceleratedBy: setting(
    "weapon-rate",
    "G3 weapon levels per extra maker level",
    "levels",
    2,
    1,
    10,
  ),
  weapon: [30, 45, 60].map((n, i) =>
    setting(
      "weapon" + (i + 1),
      "G" + (i + 1) + " weapon ceiling",
      "level",
      n,
      1,
      60,
    ),
  ),
  factor: [2, 4, 8, 16].map((n, i) =>
    setting(
      "factor" + (i + 2),
      "T" + (i + 2) + " gross materials, price and time",
      "times",
      n,
      1,
      64,
    ),
  ),
};
export const technologyFactor = (t: Technology) =>
  t === 1 ? 1 : grades.factor[t - 2]!();
export const studyNumber = setting;
