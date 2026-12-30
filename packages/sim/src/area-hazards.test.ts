import { ambienceLook, areaHazards } from "@sidereal/content/ambience";
import {
  economySettings,
  withEconomyFactors,
} from "@sidereal/content/economy-factors";
import { SHIP_PLANS, prefabById } from "@sidereal/content/prefabs";
import {
  SHIP_COMPONENT_CATALOG_REVISION,
  buildShipComponentCatalog,
} from "@sidereal/content/ship-components-source";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { starRadiation } from "@sidereal/content/stars";
import { inTechnology } from "@sidereal/content/technology";
import { newMapZone } from "@sidereal/content/zones";
import { expect, test } from "vitest";
import {
  areaHazard,
  HAZARD,
  hazardLoad,
  hazardNews,
  LIGHTNING,
  secondsToHazard,
  strikeDraw,
  strikeRock,
} from "./area-hazards";
import { componentDamageState } from "./combat-damage";
import { compileFlightDefinition } from "./flight-definition";
import { prefabFlightInput, prefabFlightModel } from "./prefab-flight";
import { shieldEndurance, shieldStrength } from "./shield-endurance";
import { plannedShield, shipOuterAreaM2 } from "./ship-outer-area";
import { radiationShare, starHazard } from "./stellar-radiation";

const area = {
  ...newMapZone("storm"),
  ...{ shape: "ellipsoid" as const, x: 1000, y: 0, height: 0 },
  ...{ width: 6000, length: 6000, depth: 4000, feather: 900 },
};
const storm = areaHazard(area, areaHazards({ look: "plasma-storm" })!),
  star = starHazard({ id: "s", x: 1000, y: 0, reachM: 6000, perS: 60 });
const ship = (x: number, vx = 0, vy = 0) => ({ x, y: 0, vx, vy });

test.each([
  ["a storm", storm, 3000],
  ["a star", star, 6000],
])("%s: a ship is told well before the edge, at any speed", (_, h, half) => {
  for (const speed of [50, 200, 900]) {
    let x = -200_000;
    while (hazardNews(ship(x, speed), h) !== "warn") x += speed / 10;
    expect(secondsToHazard(ship(x, speed), h)).toBeGreaterThan(
      speed > 50 ? 28 : 19,
    );
  }
  const beside = 1000 - half - HAZARD.farM - 100;
  expect(hazardNews(ship(beside, 0, 60), h)).toBe("forget");
  expect(hazardNews(ship(beside, -200), h)).toBe("forget");
});
test("nothing is taken in the first twenty seconds, however the ship got there", () => {
  for (const h of [storm, star]) {
    expect(hazardLoad(ship(1000), h, 19.9)).toBeUndefined();
    expect(hazardLoad(ship(1000), h, 20)!.perM2S).toBeCloseTo(h.harm!.perM2S);
  }
});
test("a storm is weak at the edge and strong in its heart", () => {
  const at = (inside: number) =>
    hazardLoad(ship(-2000 + inside), storm, 60)?.perM2S ?? 0;
  expect(at(-1)).toBe(0);
  // The shields of a Wayfarer: they pass the edge for ever, and hold half a minute in the heart.
  const wayfarer = { chargePerM2: 2.5, rechargePerM2S: 0.0625 };
  const stands = (inside: number) =>
    shieldEndurance(wayfarer, { kind: "plasma", perM2S: at(inside) });
  expect(stands(600).holds).toBe(true);
  expect(stands(3000).failsInS).toBeGreaterThan(20);
  expect(stands(3000).failsInS).toBeLessThan(40);
  let before = 0;
  for (let m = 0; m <= 3000; m += 50) {
    expect(at(m)).toBeGreaterThanOrEqual(before);
    before = at(m);
  }
});
test("a star keeps the outer 40% gentle, then rises monotonically and steeply toward the star", () => {
  const field = 942 * 2.5;
  // Outer 40% of reach (60% to 100% distance from the star) stays identical to the gentle shelf.
  for (const metres of [5400, 4500, 3600]) {
    const load = hazardLoad(ship(1000 + metres), star, 60)!,
      before = field / (60 * (1 - metres / 6000) ** 2),
      { failsInS } = shieldEndurance(
        { chargePerM2: 2.5, rechargePerM2S: 0.0625 },
        load,
      );
    expect(failsInS / before).toBeCloseTo(1, 2);
  }
  // Load, outside-part wear, and perceptual dose are strictly monotonic from edge to star.
  let prevLoad = 0,
    prevDose = 0,
    prevWear = 0;
  for (let metres = 6000; metres >= 0; metres -= 300) {
    const depth = 6000 - metres;
    const load = hazardLoad(ship(1000 + metres), star, 60)?.perM2S ?? 0;
    const dose = radiationShare(metres, 6000);
    const wear = star.wear(depth);
    expect(load).toBeGreaterThanOrEqual(prevLoad);
    expect(dose).toBeGreaterThanOrEqual(prevDose);
    expect(wear).toBeGreaterThanOrEqual(prevWear);
    if (metres < 6000) {
      expect(load).toBeGreaterThan(prevLoad);
      expect(dose).toBeGreaterThan(prevDose);
    }
    prevLoad = load;
    prevDose = dose;
    prevWear = wear;
  }
  expect(radiationShare(6000, 6000)).toBe(0);
  expect(radiationShare(0, 6000)).toBe(1);
  expect(star.wear(2900)).toBe(0);
  expect(star.wear(4000)).toBeGreaterThan(0);
  expect(star.wear(6000)).toBeGreaterThan(star.wear(4000) * 3);
});

test("good class L shields stand near 35%, fail in ~60s at 20%, and no shield holds >30s over a yellow star", () => {
  const rev = `ship-components-v1@${SHIP_COMPONENT_CATALOG_REVISION}`;
  const bastion = plannedShield(prefabById("fed.l.bastion-plan")!, rev).now;
  const at = (frac: number, h = star) =>
    hazardLoad(ship(1000 + 6000 * frac), h, 60)!;

  expect(shieldEndurance(bastion, at(0.35)).holds).toBe(true);
  const at20 = shieldEndurance(bastion, at(0.2)).failsInS;
  expect(at20).toBeGreaterThan(50);
  expect(at20).toBeLessThan(70);
  const at10 = shieldEndurance(bastion, at(0.1)).failsInS;
  expect(at10).toBeGreaterThan(8);
  expect(at10).toBeLessThan(16);
  expect(shieldEndurance(bastion, at(0)).failsInS).toBeLessThan(15);

  // Even stacked T5 LG generators fail within 30s right over a yellow star.
  const catalog = buildShipComponentCatalog(SHIP_COMPONENT_CATALOG_REVISION);
  const lgT5 = inTechnology(
    catalog.components.find((c) => c.id === "shield-generator.lg")!,
    5,
  )!;
  const gen = { sizeClass: lgT5.sizeClass, ...lgT5.shield! };
  for (const [planId, count] of [
    ["fed.l.bastion-plan", 3],
    ["fed.l.kestrel-plan", 3],
    ["fed.m.wayfarer-plan", 2],
  ] as const) {
    const area = shipOuterAreaM2(prefabById(planId)!);
    const stacked = shieldStrength(Array(count).fill(gen), area);
    expect(shieldEndurance(stacked, at(0)).failsInS).toBeLessThan(30);
  }

  // Hotter star types are proportionally harsher, red dwarfs milder.
  const peakOf = (appearance: string) => {
    const r = starRadiation(appearance)!;
    return starHazard({ id: appearance, x: 0, y: 0, ...r }).harm!.perM2S;
  };
  expect(peakOf("star-blue-giant-r001")).toBeGreaterThan(peakOf("pulsar-r001"));
  expect(peakOf("pulsar-r001")).toBeGreaterThan(peakOf("neutron-star-r001"));
  expect(peakOf("neutron-star-r001")).toBeGreaterThan(
    peakOf("star-white-r001"),
  );
  expect(peakOf("star-white-r001")).toBeGreaterThan(peakOf("star-yellow-r001"));
  expect(peakOf("star-yellow-r001")).toBeGreaterThan(
    peakOf("star-red-dwarf-r001") * 3,
  );
});

test("developer-mode radiation curve settings carry help text and tune the curve live", () => {
  const starSettings = [...economySettings.values()].filter((s) =>
    s.id.startsWith("setting:star-radiation:"),
  );
  expect(starSettings.length).toBeGreaterThanOrEqual(7);
  for (const s of starSettings) {
    expect(s.group).toBe("Radiation");
    expect(s.visible).toBe(true);
    expect(s.description?.trim().length).toBeGreaterThan(10);
  }
  const basePeak = star.harm!.perM2S;
  const doubled = withEconomyFactors(
    { "setting:star-radiation:corePeak": { price: 2 } },
    () => star.harm!.perM2S,
  );
  expect(doubled).toBeGreaterThan(basePeak * 1.8);
});

test("every ship can still fly out from right beside a star with engines worn to HAZARD.leastShare", () => {
  const catalog = defaultPrefabComponentCatalog();
  const raw = buildShipComponentCatalog();
  const worn = componentDamageState(
    HAZARD.leastShare * 100,
    100,
    raw.damageStates,
  );
  expect(worn.performance).toBeGreaterThan(0);

  let slowestEscapeS = 0;
  for (const doc of SHIP_PLANS) {
    const model = prefabFlightModel(doc, catalog);
    const compiled = compileFlightDefinition(
      prefabFlightInput(model, (s) => s, {
        fittings: model.fittings.map((f) => ({
          id: `fit:${f.sourceId}`,
          placedObjectId: f.sourceId,
          definitionId: f.definitionId,
          definitionRevision: f.definitionRevision,
          installed: true,
          powered: true,
          availability: worn.performance,
        })),
      }),
    );
    expect(compiled.status).toBe("ready");
    if (compiled.status !== "ready") continue;
    const { envelope } = compiled;
    const speed = envelope.cruiseSpeed ?? 0;
    expect(envelope.forward).toBeGreaterThan(0);
    expect(speed).toBeGreaterThan(0);
    const tAcc = speed / envelope.forward;
    const dAcc = 0.5 * envelope.forward * tAcc * tAcc;
    const escapeS =
      dAcc >= 6000
        ? Math.sqrt((2 * 6000) / envelope.forward)
        : tAcc + (6000 - dAcc) / speed;
    slowestEscapeS = Math.max(slowestEscapeS, escapeS);
  }
  expect(slowestEscapeS).toBeLessThan(120);
});
test("who creeps along in the dark is a bad mark for lightning, and big rocks catch it", () => {
  const quiet = strikeDraw({
      ...{ speedMs: 10, lit: false, burn: 0, fired: false, dark: true },
    }),
    loud = strikeDraw({
      ...{ speedMs: 150, lit: true, burn: 1, fired: true, dark: false },
    });
  expect(loud / quiet).toBeGreaterThan(8);
  const rock = { x: 60, y: 0, radius: 20 },
    at = { x: 0, y: 0, radiusM: 15 };
  expect(strikeRock(at, [{ ...rock, radius: 5 }, rock], 0.1)).toBe(rock);
  expect(strikeRock(at, [rock], LIGHTNING.rockShare)).toBeUndefined();
  expect(strikeRock(at, [{ ...rock, x: 90 }], 0.1)).toBeUndefined();
});
test("a hazard that is set to nothing is none", () => {
  expect(areaHazards({ look: "grey-fog" })).toBeUndefined();
  expect(
    areaHazards({
      ...{ look: "plasma-storm" },
      hazards: { harm: { kind: "plasma", perM2S: 0, edge: 1 } },
    }),
  ).toBeUndefined();
  expect(ambienceLook("dark-field")!.ambience.hazards?.harm).toBeUndefined();
});

test("star intensity includes the recharge floor and scales wear, with an independent soft rim", () => {
  const base = { id: "s", x: 1000, y: 0, reachM: 6000, perS: 60 };
  const high = starHazard({ ...base, intensity: 3 });
  for (const x of [1000, 2400, 6950]) {
    expect(hazardLoad(ship(x), high, 20)!.perM2S).toBeCloseTo(
      3 * hazardLoad(ship(x), star, 20)!.perM2S,
    );
  }
  expect(high.wear(6000)).toBeCloseTo(3 * star.wear(6000));
  expect(starHazard({ ...base, rim: 0.3 }).share(300)).toBeLessThan(
    star.share(300),
  );
});
