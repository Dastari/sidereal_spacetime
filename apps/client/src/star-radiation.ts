/** What a pilot is told of a place that harms ships: the radiation of a star (#1716), a plasma storm, an area
 * with lightning. The server decides who is told and harmed; this puts it into words, and gives the ear its
 * share of a star. */
import {
  harmWords,
  type StationWayNotice,
} from "@sidereal/canvas-ui/station-lift";
import type { ChartedHarm } from "@sidereal/canvas-ui";
import { areaHazards } from "@sidereal/content/ambience";
import {
  areaHazard,
  HAZARD,
  hazardLoad,
  type Hazard,
} from "@sidereal/sim/area-hazards";
import {
  SHIELD_FIELD_M2,
  SHIP_SHIELD,
  shieldEndurance,
  type ShieldLoad,
  type ShieldStrength,
} from "@sidereal/sim/shield-endurance";
import { shieldCost } from "@sidereal/sim/combat-damage";
import { plannedShield } from "@sidereal/sim/ship-outer-area";
import type { ShipStrike } from "@sidereal/render";
import type { BackgroundField } from "@sidereal/sim/space-background";
import { radiationShare, starHazard } from "@sidereal/sim/stellar-radiation";
import { serverSeconds } from "./station-docking";
import { systemsDesignSource } from "./systems-design-source";

export interface KnownHazard extends Hazard {
  readonly title: string;
  /** Of a star: how far its radiation reaches. */
  readonly starReachM?: number;
  readonly intensity?: number;
}
/** Everything in a system that harms ships and that everybody may know: it is on the map. */
export function knownHazards(
  bodies: readonly {
    id: string;
    name: string;
    x: number;
    y: number;
    radiationM?: number;
    radiationPerS?: number;
    intensity?: number;
    rim?: number;
  }[],
  zones: readonly (BackgroundField & { name: string; root?: boolean })[] = [],
): KnownHazard[] {
  return [
    ...bodies.flatMap(
      ({ id, x, y, radiationM, radiationPerS = 60, intensity, rim }) =>
        radiationM
          ? [
              {
                ...starHazard({
                  intensity,
                  rim,
                  ...{ id, x, y, reachM: radiationM, perS: radiationPerS },
                }),
                intensity,
                ...{ title: "Radiation", starReachM: radiationM },
              },
            ]
          : [],
    ),
    ...zones.flatMap((z) => {
      const own = z.root ? undefined : areaHazards(z.ambience);
      return own
        ? [
            {
              ...areaHazard(z, own),
              intensity: (z.ambience?.intensityPct ?? 100) / 100,
              title: z.name,
            },
          ]
        : [];
    }),
  ];
}
/** The same areas on the chart. */
export function chartedHarms(
  zones: readonly (BackgroundField & { name: string; root?: boolean })[] = [],
): ChartedHarm[] {
  return zones.flatMap((z) => {
    const own = z.root ? undefined : areaHazards(z.ambience);
    if (!own || z.band) return [];
    const { x, y, width, length } = z,
      loop: [number, number][] =
        z.shape === "ellipsoid"
          ? Array.from({ length: 48 }, (_, i) => {
              const a = (i / 24) * Math.PI;
              return [
                x + (Math.cos(a) * width) / 2,
                y + (Math.sin(a) * length) / 2,
              ];
            })
          : z.shape === "box"
            ? [
                [x - width / 2, y - length / 2],
                [x + width / 2, y - length / 2],
                [x + width / 2, y + length / 2],
                [x - width / 2, y + length / 2],
              ]
            : z.vertices.map((v) => [x + v.x, y + v.y]);
    return [
      {
        ...{ id: z.id, always: !!own.harm, loop },
        text: `${z.name} · ${own.harm ? harmWords(own.harm.kind) : "lightning strikes ships"}`,
      },
    ];
  });
}
/** Before the server flies a ship into an area that harms it, its pilot is asked: the same order again,
 * soon, is the yes. Stars need no question, the autopilot stops before their radiation. */
export function createHarmQuestion(againMs = 12_000) {
  let asked: { x: number; y: number; at: number } | undefined;
  return (
    goal: { x: number; y: number },
    ship: { x: number; y: number } | undefined,
    zones: Parameters<typeof knownHazards>[1],
    now = performance.now(),
  ): string | undefined => {
    const area = knownHazards([], zones).find(
      (h) => h.depth(goal) > 0 && !(ship && h.depth(ship) > 0),
    );
    if (!area) return void (asked = undefined);
    if (
      asked &&
      now - asked.at < againMs &&
      Math.hypot(goal.x - asked.x, goal.y - asked.y) < 50
    )
      return void (asked = undefined);
    asked = { x: goal.x, y: goal.y, at: now };
    return `${area.title}: ${area.harm ? `you will take ${harmWords(area.harm.kind)} in this area` : "lightning strikes ships in this area"}. Give the order again to fly in`;
  };
}
/** The shield of the own ship, side by side: the weakest one decides. */
export interface ShieldNow {
  sides: readonly { chargePerM2: number; waitS: number }[];
  /** Of each side, when all of them recharge at once. */
  rechargePerM2S: number;
}
let planned: { json: string; shield?: ShieldStrength } | undefined;
/** What the shield of a ship gives by its plan. The same document is read only once. */
export function shieldOfDocument(json: string | undefined) {
  if (!json) return;
  if (planned?.json !== json) {
    const source = systemsDesignSource(json);
    planned = {
      json,
      shield: source && plannedShield(source.doc, source.catalogRevision).now,
    };
  }
  return planned.shield;
}
/** The rows of a full shield say that nothing recharges: its generators rest. Under a load they work, so
 * then the plan counts, less what is broken. It is also the most that counts, for a push does not last. */
export function shieldNow(
  rows:
    | readonly {
        powered: boolean;
        chargeHp: number;
        capacityHp: number;
        rechargePerS: number;
        rechargeAtMicros: bigint;
      }[]
    | undefined,
  plan?: ShieldStrength,
  nowS = serverSeconds([]),
): ShieldNow | undefined {
  const on = rows?.filter((r) => r.powered && r.capacityHp > 0) ?? [];
  if (!on.length) return;
  const sum = (of: (r: (typeof on)[number]) => number) =>
      on.reduce((n, r) => n + of(r), 0) / SHIELD_FIELD_M2,
    works = sum((r) => r.rechargePerS),
    most = plan?.chargePerM2
      ? (plan.rechargePerM2S * sum((r) => r.capacityHp)) / plan.chargePerM2
      : works;
  return {
    sides: on.map((r) => ({
      chargePerM2: r.chargeHp / SHIP_SHIELD.sideM2,
      waitS: Math.max(0, Number(r.rechargeAtMicros) / 1e6 - nowS || 0),
    })),
    rechargePerM2S: works > 0 ? Math.min(works, most) : most,
  };
}
/** Seconds until the first side is gone, Infinity when all stand. A side that was hit does not recharge at
 * first, so this may say too little, but not too much. */
export function shieldLasts(shield: ShieldNow, load: ShieldLoad) {
  const wears = Math.max(0, load.perM2S) * shieldCost(load.kind);
  return Math.min(
    ...shield.sides.map(({ chargePerM2, waitS }) => {
      const left = chargePerM2 - wears * waitS;
      if (left <= 0 && wears > 0) return chargePerM2 / wears;
      const { rechargePerM2S } = shield;
      return (
        waitS +
        shieldEndurance({ chargePerM2: left, rechargePerM2S }, load).failsInS
      );
    }),
  );
}
export interface HazardWarning {
  shipId: string;
  starId: string;
  harmMicros: bigint;
  /** The ship is inside. */
  inside: boolean;
  /** 0 at the edge and outside, 1 in the heart. */
  dose: number;
  star: boolean;
  /** It wears the shield all the time. */
  harm: boolean;
  /** What it takes from the shield, against what the generators give: from 1 on the shield wears. */
  strain: number;
  /** For the helm. */
  notice: Extract<StationWayNotice, { kind: "hazard" }>;
}
export function hazardWarning(
  row: { shipId: string; starId: string; harmMicros: bigint } | undefined,
  hazards: readonly KnownHazard[],
  ship: { x: number; y: number } | undefined,
  shield: ShieldNow | undefined,
  nowMs = performance.now(),
): HazardWarning | undefined {
  const h = row && hazards.find(({ id }) => id === row.starId);
  if (!row || !h || !ship) return;
  const depth = h.depth(ship),
    inside = depth > 0,
    told = row.harmMicros - BigInt(HAZARD.tellS * 1e6),
    startsAtMs =
      nowMs + (Number(row.harmMicros) / 1e6 - serverSeconds([told])) * 1000,
    load = hazardLoad(ship, h, HAZARD.tellS),
    charged = shield?.sides.some((s) => s.chargePerM2 > 0.01) && shield,
    lasts = load && charged ? shieldLasts(charged, load) : 0,
    takes = load ? load.perM2S * shieldCost(load.kind) : 0;
  return {
    ...{ shipId: row.shipId, starId: h.id, harmMicros: row.harmMicros },
    ...{ inside, star: !!h.starReachM, harm: !!h.harm },
    strain: takes ? takes / (charged ? charged.rechargePerM2S : 0) : 0,
    dose: Math.min(
      1,
      (h.intensity ?? 1) *
        (h.starReachM
          ? radiationShare(h.starReachM - depth, h.starReachM)
          : h.share(depth)),
    ),
    notice: {
      ...{ kind: "hazard", title: h.title, startsAtMs },
      ...{ harm: h.harm?.kind, lightning: !!h.strikes },
      stage: !inside
        ? "ahead"
        : !h.harm
          ? "calm"
          : charged
            ? !load || lasts === Infinity
              ? "holds"
              : "fails"
            : h.wear(depth) > 0
              ? "parts"
              : "bare",
      failsInS: !h.harm
        ? undefined
        : inside
          ? lasts
          : charged
            ? shieldLasts(charged, h.harm)
            : 0,
    },
  };
}

/** Lightning that goes for ships in view, by the clock of this computer. It is drawn as soon as it is told,
 * so that the thin leader has its whole time. */
export const shipLightning = (
  rows: Iterable<{
    shipId: string;
    seed: number;
    startMicros: bigint;
    hitMicros: bigint;
    localX: number;
    localY: number;
    caught: boolean;
    x: number;
    y: number;
    result: string;
  }>,
): ShipStrike[] =>
  [...rows].map(({ startMicros, hitMicros, ...row }) => {
    const startMs =
      Date.now() +
      (Number(startMicros) / 1e6 - serverSeconds([startMicros])) * 1000;
    return {
      ...{ ...row, startMs, hitMicros },
      hitMs: startMs + Number(hitMicros - startMicros) / 1000,
    };
  });
