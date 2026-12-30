/**
 * Builds client-side `ShieldHazardLoad` descriptors from the existing server-authoritative
 * `ownShipRadiation` row, known system hazards, and `ownShipShields` sectors.
 * Kept separate from `shieldImpacts` so steady environmental loads do not trigger combat music
 * or weapon hit sounds.
 */
import {
  fullAreaAmbience,
  type AmbienceRgb,
  type AreaAmbience,
} from "@sidereal/content/ambience";
import { ENERGY_COLOR } from "@sidereal/content/energy-color";
import { starLook, type StarTraits } from "@sidereal/content/stars";
import type { ShieldHazardLoad } from "@sidereal/render";
import { HAZARD } from "@sidereal/sim/area-hazards";
import { radiationShare } from "@sidereal/sim/stellar-radiation";
import type { KnownHazard } from "./star-radiation";
import { serverSeconds } from "./station-docking";

const rgbHex = ([r, g, b]: AmbienceRgb) =>
  (Math.round(Math.min(1, Math.max(0, r)) * 255) << 16) |
  (Math.round(Math.min(1, Math.max(0, g)) * 255) << 8) |
  Math.round(Math.min(1, Math.max(0, b)) * 255);

const mixRgb = (a: AmbienceRgb, b: AmbienceRgb, t: number): AmbienceRgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const PLASMA_COLOR = Number.parseInt(ENERGY_COLOR.plasma.slice(1), 16);
const THERMAL_COLOR = 0xff801a;

function zoneHazardColor(
  ambience: AreaAmbience | undefined,
  kind: "radiation" | "plasma" | "thermal",
) {
  const full = ambience ? fullAreaAmbience(ambience) : undefined;
  const pick =
    full?.storm?.color && (full.storm.brightness ?? 0) > 0
      ? full.storm.color
      : full?.fog?.threadColor && (full.fog.threads ?? 0) > 0
        ? full.fog.threadColor
        : full?.fog?.fleck;
  if (pick && (pick[0] > 0.05 || pick[1] > 0.05 || pick[2] > 0.05))
    return rgbHex(pick);
  return kind === "plasma"
    ? PLASMA_COLOR
    : kind === "thermal"
      ? THERMAL_COLOR
      : undefined;
}

export interface ShieldHazardInput {
  row: { shipId: string; starId: string; harmMicros: bigint } | undefined;
  hazards: readonly KnownHazard[];
  bodies?: readonly {
    id: string;
    x: number;
    y: number;
    appearance?: string;
    star?: StarTraits;
  }[];
  zones?: readonly { id: string; ambience?: AreaAmbience }[];
  ship: { id: string; x: number; y: number } | undefined;
  shields:
    | readonly {
        sector: number;
        powered: boolean;
        chargeHp: number;
        capacityHp: number;
        updatedMicros?: bigint;
      }[]
    | undefined;
  piloted: boolean;
  nowMs?: number;
}

export function shipShieldHazards({
  row,
  hazards,
  bodies,
  zones,
  ship,
  shields,
  piloted,
  nowMs = performance.now(),
}: ShieldHazardInput): ShieldHazardLoad[] | undefined {
  if (!row || !ship || row.shipId !== ship.id) return undefined;
  const told = row.harmMicros - BigInt(HAZARD.tellS * 1e6);
  const times: bigint[] = [told];
  if (shields) {
    for (const s of shields) {
      if (s.updatedMicros !== undefined && s.updatedMicros > 0n)
        times.push(s.updatedMicros);
    }
  }
  const startsAtMs =
    nowMs + (Number(row.harmMicros) / 1e6 - serverSeconds(times)) * 1000;
  let sectors: { sector: number; charge: number }[] | undefined;
  let hasCharge = false;
  const loads: ShieldHazardLoad[] = [];

  for (const h of hazards) {
    if (!h.harm) continue;
    if (h.id !== row.starId && h.harm.kind !== "radiation" && !piloted)
      continue;
    const depth = h.depth(ship);
    if (depth <= 0) continue;
    const share = h.share(depth);
    if (share <= 0) continue;
    const dose = Math.min(
      1,
      (h.intensity ?? 1) *
        (h.starReachM
          ? radiationShare(h.starReachM - depth, h.starReachM)
          : share),
    );
    if (!sectors) {
      sectors = (shields ?? []).map((s) => {
        const charge =
          s.powered && s.capacityHp > 0
            ? Math.min(1, Math.max(0, s.chargeHp / s.capacityHp))
            : 0;
        if (charge > 0.001) hasCharge = true;
        return { sector: s.sector, charge };
      });
    }
    const bare =
      !hasCharge && (h.harm.kind === "radiation" || h.wear(depth) > 0);
    if (!hasCharge && !bare) continue;

    let sourceX: number | undefined,
      sourceY: number | undefined,
      color: number | undefined;
    if (h.starReachM) {
      const star = bodies?.find((b) => b.id === h.id);
      if (star) {
        sourceX = star.x;
        sourceY = star.y;
        const look = starLook(star.appearance, star.star);
        if (look) color = rgbHex(mixRgb(look.corona, look.light, 0.45));
      }
    } else {
      const zone = zones?.find((z) => z.id === h.id);
      color = zoneHazardColor(zone?.ambience, h.harm.kind);
    }

    loads.push({
      shipId: ship.id,
      kind: h.harm.kind,
      dose,
      share,
      startsAtMs,
      sourceX,
      sourceY,
      color,
      sectors,
      bare,
    });
  }
  return loads.length ? loads : undefined;
}
