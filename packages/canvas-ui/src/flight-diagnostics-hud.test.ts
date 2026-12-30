import { describe, expect, it } from "vitest";
import {
  changedFields,
  changedReadings,
  flightHudDiff,
  flightHudPixels,
} from "./flight-diagnostics-hud";
import type { GameUIState } from "./index";
import { visualStateEqual } from "./toolkit";

type Pixels = ReturnType<typeof flightHudPixels>;

function refWithoutPlate(s: Pixels): Pixels {
  return {
    ...{ ...s, speed: undefined, heading: undefined },
    vitals: s.vitals && { ...s.vitals, health: 0 },
    shipHud: s.shipHud && {
      ...{ ...s.shipHud, grid: undefined, propellant: undefined },
      ...{ shields: undefined, integrity: undefined },
    },
    eva: s.eva && { ...s.eva, reserves: undefined! },
  };
}

function refWithoutStrip(s: Pixels): Pixels {
  return {
    ...{ ...s, helmLine: undefined },
    shipHud: s.shipHud && {
      ...{ ...s.shipHud, transitSpeed: undefined, cruiseSpeed: undefined },
      ...{ route: undefined, afterburner: undefined },
    },
  };
}

function refChangedReadings(prev: GameUIState, next: GameUIState) {
  if (
    next.suitWarning ||
    next.effects?.length ||
    next.shipHud?.dark?.row ||
    !prev.shipHud !== !next.shipHud ||
    !prev.eva !== !next.eva
  )
    return undefined;
  const was = flightHudPixels(prev),
    now = flightHudPixels(next),
    same = (cut: (s: Pixels) => object) => visualStateEqual(cut(was), cut(now));
  if (!same((s) => refWithoutStrip(refWithoutPlate(s)))) return undefined;
  return {
    helm: !same(refWithoutPlate),
    plate:
      !same(refWithoutStrip) ||
      was.shipHud?.transitSpeed !== now.shipHud?.transitSpeed,
  };
}

function refChangedFields(prev: GameUIState, next: GameUIState) {
  const names: string[] = [];
  const compare = (was: object, now: object, before: string) => {
    for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
      const a = (was as Record<string, unknown>)[key],
        b = (now as Record<string, unknown>)[key];
      if (visualStateEqual(a, b)) continue;
      if (key === "shipHud" && a && b) compare(a, b, "shipHud.");
      else names.push(before + key);
    }
  };
  compare(flightHudPixels(prev), flightHudPixels(next), "");
  return names;
}

function baseFlightState(): GameUIState {
  return {
    connected: true,
    status: "ready",
    hasActor: true,
    shipName: "TEAL",
    x: 100,
    y: 200,
    speed: 12.34,
    heading: 90.2,
    vitals: { health: 99.4, maxHealth: 100, hitSequence: 1n },
    floating: { x: 1, y: 2 },
    airlocks: [{ id: "a1" }],
    factions: { rows: [] },
    objectDetails: {
      target: { id: "t1" },
      position: { x: 10, y: 20 },
      title: "Rock",
    },
    inventory: {
      items: [{ id: "i1" }],
      shipFuel: { remainingL: 400, capacityL: 1000 },
    },
    stationNotice: {
      kind: "hazard",
      title: "Radiation",
      stage: "warn",
      seconds: 4,
    },
    shipHud: {
      flight: "Core powered",
      cruiseAvailable: true,
      cruiseActive: false,
      integrity: { hp: 100, maxHp: 100, damaged: 0, count: 4 },
      grid: {
        generationW: 12000,
        demandW: 8400,
        brownout: false,
        capacitors: { percent: 80, direction: 1 },
      },
      propellant: { remainingL: 500.04, capacityL: 1000 },
      afterburner: { active: false, locked: false, heat: 0.25 },
      brake: { mode: "brake", stopM: 12.3 },
      shields: [
        { sector: 0, chargeHp: 49.6, capacityHp: 100, powered: true },
        { sector: 1, chargeHp: 100, capacityHp: 100, powered: true },
      ],
    },
  } as unknown as GameUIState;
}

function assertEquivalent(prev: GameUIState, next: GameUIState) {
  const refEq = visualStateEqual(flightHudPixels(prev), flightHudPixels(next));
  const diff = flightHudDiff(prev, next);
  expect(diff.equal).toBe(refEq);
  expect(changedReadings(prev, next)).toEqual(refChangedReadings(prev, next));
  expect(changedReadings(prev, next, diff)).toEqual(
    refChangedReadings(prev, next),
  );
  expect(changedFields(prev, next).sort()).toEqual(
    refChangedFields(prev, next).sort(),
  );
}

describe("flightHudDiff equivalence with flightHudPixels", () => {
  it("matches reference across steady-flight ticks and edge cases", () => {
    const base = baseFlightState();
    const variants: [string, GameUIState][] = [
      ["same reference", base],
      ["shallow copy", { ...base }],
      [
        "ignored x/y/floating/airlocks/position/shipFuel/hazard seconds",
        {
          ...base,
          x: 999,
          y: -500,
          floating: { x: 99, y: 88 },
          airlocks: [{ id: "a2" }],
          objectDetails: {
            ...(base.objectDetails as unknown as Record<string, unknown>),
            position: { x: 999, y: 888 },
          },
          inventory: {
            ...(base.inventory as unknown as Record<string, unknown>),
            shipFuel: { remainingL: 10, capacityL: 1000 },
          },
          stationNotice: {
            kind: "hazard",
            title: "Radiation",
            stage: "warn",
            seconds: 99,
          },
        } as unknown as GameUIState,
      ],
      [
        "sub-display speed and heading jitter",
        {
          ...base,
          speed: 12.31,
          heading: 90.4,
        },
      ],
      ["visible speed change", { ...base, speed: 12.6 }],
      ["heading wrap and negative zero", { ...base, heading: -0.1 }],
      ["heading zero", { ...base, heading: 0 }],
      ["heading 360 wraps to 0", { ...base, heading: 360 }],
      [
        "vitals sub-ceil change",
        {
          ...base,
          vitals: {
            ...(base.vitals as unknown as Record<string, unknown>),
            health: 99.9,
          },
        } as unknown as GameUIState,
      ],
      [
        "vitals visible heal",
        {
          ...base,
          vitals: {
            ...(base.vitals as unknown as Record<string, unknown>),
            health: 98.1,
          },
        } as unknown as GameUIState,
      ],
      [
        "vitals hit sequence change",
        {
          ...base,
          vitals: {
            ...(base.vitals as unknown as Record<string, unknown>),
            health: 90,
            hitSequence: 2n,
          },
        } as unknown as GameUIState,
      ],
      [
        "propellant minor change",
        {
          ...base,
          shipHud: {
            ...base.shipHud!,
            propellant: { remainingL: 500.01, capacityL: 1000 },
          },
        },
      ],
      [
        "propellant visible change",
        {
          ...base,
          shipHud: {
            ...base.shipHud!,
            propellant: { remainingL: 499.1, capacityL: 1000 },
          },
        },
      ],
      [
        "propellant crosses low-fuel threshold",
        {
          ...base,
          shipHud: {
            ...base.shipHud!,
            propellant: { remainingL: 140, capacityL: 1000 },
          },
        },
      ],
      [
        "shields sub-percent change",
        {
          ...base,
          shipHud: {
            ...base.shipHud!,
            shields: [
              { sector: 0, chargeHp: 49.9, capacityHp: 100, powered: true },
              { sector: 1, chargeHp: 100, capacityHp: 100, powered: true },
            ],
          },
        },
      ],
      [
        "shields visible percent change",
        {
          ...base,
          shipHud: {
            ...base.shipHud!,
            shields: [
              { sector: 0, chargeHp: 52, capacityHp: 100, powered: true },
              { sector: 1, chargeHp: 100, capacityHp: 100, powered: true },
            ],
          },
        },
      ],
      [
        "afterburner cools silently",
        {
          ...base,
          shipHud: {
            ...base.shipHud!,
            afterburner: { active: false, locked: false, heat: 0.1 },
          },
        },
      ],
      [
        "afterburner undefined vs cooling",
        {
          ...base,
          shipHud: { ...base.shipHud!, afterburner: undefined },
        },
      ],
      [
        "afterburner active",
        {
          ...base,
          shipHud: {
            ...base.shipHud!,
            afterburner: { active: true, locked: false, heat: 0.42 },
          },
        },
      ],
      [
        "afterburner locked",
        {
          ...base,
          shipHud: {
            ...base.shipHud!,
            afterburner: { active: false, locked: true, heat: 0.88 },
          },
        },
      ],
      [
        "brake stopM within round",
        {
          ...base,
          shipHud: { ...base.shipHud!, brake: { mode: "brake", stopM: 12.4 } },
        },
      ],
      [
        "brake stopM crosses round",
        {
          ...base,
          shipHud: { ...base.shipHud!, brake: { mode: "brake", stopM: 13.1 } },
        },
      ],
      [
        "transitSpeed triggers both helm and plate",
        {
          ...base,
          shipHud: { ...base.shipHud!, transitSpeed: 1200 },
        },
      ],
      [
        "grid battery level change",
        {
          ...base,
          shipHud: {
            ...base.shipHud!,
            grid: {
              ...base.shipHud!.grid!,
              battery: { source: "battery", level: 0.5, left: "4 min" },
            },
          },
        },
      ],
      [
        "factions becomes non-empty",
        {
          ...base,
          factions: { rows: [{ id: "f1" }] },
        } as unknown as GameUIState,
      ],
      [
        "stationNotice changes stage",
        {
          ...base,
          stationNotice: {
            kind: "hazard",
            title: "Radiation",
            stage: "danger",
            seconds: 4,
          },
        } as unknown as GameUIState,
      ],
      [
        "stationNotice non-hazard",
        {
          ...base,
          stationNotice: { kind: "info", title: "Docking" },
        } as unknown as GameUIState,
      ],
      [
        "objectDetails without target keeps position",
        {
          ...base,
          objectDetails: { position: { x: 1, y: 2 }, title: "Panel" },
        } as unknown as GameUIState,
      ],
      [
        "eva reserves plate-only",
        {
          ...base,
          eva: { label: "EVA", reserves: { o2: 0.8 } },
        } as unknown as GameUIState,
      ],
      [
        "extra key added as undefined",
        {
          ...base,
          extraFlag: undefined,
        } as unknown as GameUIState,
      ],
      [
        "non-reading top-level key changed",
        {
          ...base,
          shipName: "WREN",
        },
      ],
      [
        "suitWarning blocks partial readings",
        {
          ...base,
          speed: 15,
          suitWarning: "Low air",
        } as unknown as GameUIState,
      ],
    ];

    for (const [, variant] of variants) {
      assertEquivalent(base, variant);
      assertEquivalent(variant, base);
    }

    // Cross-check EVA reserve-only vs EVA label change
    const evaA = {
      ...base,
      eva: { label: "EVA", reserves: { o2: 0.8 } },
    } as unknown as GameUIState;
    const evaB = {
      ...base,
      eva: { label: "EVA", reserves: { o2: 0.7 } },
    } as unknown as GameUIState;
    const evaC = {
      ...base,
      eva: { label: "Tethered", reserves: { o2: 0.8 } },
    } as unknown as GameUIState;
    assertEquivalent(evaA, evaB);
    assertEquivalent(evaA, evaC);
  });
});
