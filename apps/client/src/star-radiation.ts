/** What a pilot is told of a place that harms ships: the radiation of a star (#1716), a plasma storm, an area
 * with lightning. The server decides who is told and harmed; this puts it into words, and gives the ear its
 * share of a star. */
import type { StationWayNotice } from "@sidereal/canvas-ui/station-lift";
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
  shieldEndurance,
  type ShieldStrength,
} from "@sidereal/sim/shield-endurance";
import type { BackgroundField } from "@sidereal/sim/space-background";
import { radiationShare, starHazard } from "@sidereal/sim/stellar-radiation";
import { serverSeconds } from "./station-docking";

export interface KnownHazard extends Hazard {
  readonly title: string;
  /** Of a star: how far its radiation reaches. */
  readonly starReachM?: number;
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
  }[],
  zones: readonly (BackgroundField & { name: string; root?: boolean })[] = [],
): KnownHazard[] {
  return [
    ...bodies.flatMap(({ id, name, x, y, radiationM, radiationPerS = 60 }) =>
      radiationM
        ? [
            {
              ...starHazard({
                ...{ id, x, y, reachM: radiationM, perS: radiationPerS },
              }),
              ...{ title: `Radiation of ${name}`, starReachM: radiationM },
            },
          ]
        : [],
    ),
    ...zones.flatMap((z) => {
      const own = z.root ? undefined : areaHazards(z.ambience);
      return own ? [{ ...areaHazard(z, own), title: z.name }] : [];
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
        text: `${z.name} · ${own.harm ? "wears shields down" : "lightning strikes ships"}`,
      },
    ];
  });
}
/** What the shield of the own ship has now. A full one rests, and then its recharge is not known. */
export function shieldNow(
  rows:
    | readonly {
        powered: boolean;
        chargeHp: number;
        capacityHp: number;
        rechargePerS: number;
      }[]
    | undefined,
): (ShieldStrength & { full: boolean }) | undefined {
  const on = rows?.filter((r) => r.powered && r.capacityHp > 0) ?? [];
  if (!on.length) return;
  const sum = (of: (r: (typeof on)[number]) => number) =>
    on.reduce((n, r) => n + of(r), 0) / SHIELD_FIELD_M2;
  return {
    chargePerM2: sum((r) => r.chargeHp),
    rechargePerM2S: sum((r) => r.rechargePerS),
    full: on.every((r) => r.chargeHp >= r.capacityHp),
  };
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
  /** For the helm. */
  notice: StationWayNotice;
}
export function hazardWarning(
  row: { shipId: string; starId: string; harmMicros: bigint } | undefined,
  hazards: readonly KnownHazard[],
  ship: { x: number; y: number } | undefined,
  shield: ReturnType<typeof shieldNow>,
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
    stands = load && shield && shieldEndurance(shield, load),
    charged = !!shield && shield.chargePerM2 > 0.01;
  return {
    ...{ shipId: row.shipId, starId: h.id, harmMicros: row.harmMicros },
    ...{ inside, star: !!h.starReachM },
    dose: h.starReachM
      ? radiationShare(h.starReachM - depth, h.starReachM)
      : h.share(depth),
    notice: {
      ...{ kind: "hazard", title: h.title, startsAtMs },
      lightning: !!h.strikes,
      stage: !inside
        ? "ahead"
        : !h.harm
          ? "calm"
          : charged
            ? shield.full || stands?.holds
              ? "holds"
              : "fails"
            : h.wear(depth) > 0
              ? "parts"
              : "bare",
      failsInS: !h.harm
        ? undefined
        : inside
          ? stands?.failsInS
          : charged
            ? Math.min(3599, shieldEndurance(shield, h.harm).failsInS)
            : 0,
    },
  };
}
