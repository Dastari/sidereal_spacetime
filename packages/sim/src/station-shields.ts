/**
 * Shields of a station: the ship's generators and emitters by the ship's rules.
 * The field lies on the hull, in the same eight sectors round the middle of each
 * wing. An emitter holds it only over the hull in its reach, so a dead emitter
 * leaves bare hull where no other one reaches. Pure; the server keeps the charge.
 */
import type { StationPlan } from "@sidereal/content/station-plan";
import { SHIELD_SECTORS, shieldSectorOf } from "./combat-damage";
import { shipComponentCatalogFor } from "./prefab-ship-systems";
import {
  stationIslands,
  type StationPowerNet,
  type StationPowerSolve,
  type StationPowerState,
} from "./station-power";
import { wingToStation } from "./station-structure";

type P2 = readonly [number, number];
/** A field stands from this part of its power on, as doors and lights do. */
const ENOUGH = 0.5;

export interface StationShieldEmitter {
  id: string;
  wing: string;
  /** Station frame, metres. */
  at: P2;
  radiusM: number;
  working: boolean;
}
/** Middle of a wing, station frame: its shield sectors are counted from here. */
export function stationWingCentre(wing: StationPlan["wings"][number]): P2 {
  const [x0, y0, x1, y1] = wing.bounds;
  return wingToStation(wing, [(x0 + x1) / 2, (y0 + y1) / 2]);
}
export interface StationShieldBank {
  wing: string;
  centre: P2;
  /** Of the whole bank; a sector holds an eighth of it. */
  capacityHp: number;
  rechargePerS: number;
  rechargeDelayS: number;
}
export interface StationShields {
  emitters: StationShieldEmitter[];
  banks: StationShieldBank[];
}

/** What stands with the power of `solve`. */
export function stationShields(
  plan: StationPlan,
  net: StationPowerNet,
  state: Pick<StationPowerState, "off" | "cut" | "broken">,
  solve: Pick<StationPowerSolve, "supply">,
): StationShields {
  const { services } = net,
    known = new Map(
      shipComponentCatalogFor(services.catalog).components.map((c) => [
        c.id,
        c,
      ]),
    ),
    wings = new Map(plan.wings.map((wing) => [wing.id, wing]));
  const parts = services.equipment.flatMap((e) => {
    const shield = known.get(e.component)?.shield;
    return shield
      ? [
          {
            ...e,
            shield,
            powered:
              !state.off.has(e.id) &&
              !state.broken.has(e.id) &&
              (solve.supply[e.id] ?? 0) >= ENOUGH,
          },
        ]
      : [];
  });
  // An emitter carries the field of generators that a data line joins it to.
  const lines = new Map(
    stationIslands(net, "data", state).flatMap((ids) =>
      ids.map((id) => [id, ids] as const),
    ),
  );
  const generators = parts.filter((p) => p.shield.role === "generator"),
    running = generators.filter((p) => p.powered);
  const emitters = parts
    .filter((p) => p.shield.role === "emitter")
    .map((p): StationShieldEmitter => ({
      id: p.id,
      wing: p.wing,
      at: wingToStation(wings.get(p.wing)!, p.at),
      radiusM: p.shield.radiusM,
      working:
        p.powered &&
        running.some(
          (g) => g.wing === p.wing && lines.get(p.id)?.includes(g.id),
        ),
    }));
  const banks = plan.wings.flatMap((wing): StationShieldBank[] => {
    const own = generators.filter((g) => g.wing === wing.id);
    if (!own.length) return [];
    const on = own.filter((g) => g.powered),
      sum = (value: (g: (typeof own)[number]) => number) =>
        on.reduce((total, g) => total + value(g), 0);
    return [
      {
        wing: wing.id,
        centre: stationWingCentre(wing),
        capacityHp: sum((g) => g.shield.capacityHp),
        rechargePerS: sum((g) => g.shield.rechargePerS * solve.supply[g.id]!),
        rechargeDelayS: Math.max(0, ...on.map((g) => g.shield.rechargeDelayS)),
      },
    ];
  });
  return { emitters, banks };
}

/** Bank and sector that take a hit at this place of a wing, or nothing: the hull
 * there is bare. */
export function stationShieldAt(
  { emitters, banks }: StationShields,
  wing: string,
  [x, y]: P2,
): { bank: StationShieldBank; sector: number } | undefined {
  const bank = banks.find((b) => b.wing === wing);
  if (!bank || !(bank.capacityHp > 0)) return;
  if (
    !emitters.some(
      (e) =>
        e.working &&
        e.wing === wing &&
        Math.hypot(e.at[0] - x, e.at[1] - y) <= e.radiusM,
    )
  )
    return;
  return {
    bank,
    sector: shieldSectorOf([x - bank.centre[0], y - bank.centre[1]]),
  };
}

export interface StationShieldCharge {
  /** Charge at `sinceS`, and when it starts to grow again. */
  chargeHp: number;
  sinceS: number;
  rechargeAtS: number;
}
/** Charge of one sector now. Nothing has to run while it grows: the sectors
 * below capacity share the recharge, `charging` of them. */
export function stationShieldCharge(
  bank: Pick<StationShieldBank, "capacityHp" | "rechargePerS">,
  charge: StationShieldCharge,
  charging: number,
  nowS: number,
): number {
  const full = bank.capacityHp / SHIELD_SECTORS,
    from = Math.max(charge.sinceS, charge.rechargeAtS),
    grown =
      (Math.max(0, nowS - from) * bank.rechargePerS) / Math.max(1, charging);
  return Math.min(full, charge.chargeHp + grown);
}
