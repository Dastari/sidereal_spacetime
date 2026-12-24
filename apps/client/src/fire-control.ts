import { batteries, type HelmMount } from "./helm-mounts";
import {
  mountEffectiveRange,
  mountTraceRange,
  type MissileVariant,
} from "@sidereal/sim/ship-defense";

export type Bindings = Record<string, number>;
export const validGroup = (n: number) =>
  Number.isInteger(n) && n >= 1 && n <= 6;
// Zero is a local trigger state only. Saved mount assignments stay in 1–6.
export function toggleGroup(current: number, pressed: number) {
  if (!validGroup(pressed)) return current;
  return current === pressed ? 0 : pressed;
}
export function readBindings(key: string): Bindings {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? "{}");
    return Object.fromEntries(
      Object.entries(stored).filter(
        ([, v]) => typeof v === "number" && validGroup(v),
      ),
    ) as Bindings;
  } catch {
    return {};
  }
}

export const assignment = (m: HelmMount, b: Bindings) =>
  validGroup(b[m.mount]) ? b[m.mount] : m.group === "guns" ? 1 : 2;

export function controls(
  mounts: readonly HelmMount[],
  bindings: Bindings,
  requested: number,
  inspected: string | undefined,
  disabled: Parameters<typeof batteries>[2],
  blocked?: string,
) {
  const groups = Array.from({ length: 6 }, (_, i) => {
    const fits = mounts.filter((m) => assignment(m, bindings) === i + 1);
    return {
      number: i + 1,
      guns: fits.filter((m) => m.group === "guns").length,
      missiles: fits.filter((m) => m.group === "missiles").length,
    };
  });
  const number =
    requested === 0 || mounts.some((m) => assignment(m, bindings) === requested)
      ? requested
      : (groups.find((g) => g.guns + g.missiles)?.number ?? 1);
  const chosen = mounts.filter((m) => assignment(m, bindings) === number);
  const service =
    chosen.find((m) => m.mount === inspected)?.group ??
    (chosen.some((m) => m.group === "missiles") ? "missiles" : "guns");
  const banks = batteries(chosen, service, disabled, blocked);
  const enabled = [...banks.guns.enabled, ...banks.missiles.enabled];
  const active = {
    count: chosen.length,
    blocked:
      blocked ??
      (!enabled.length
        ? chosen.length
          ? "Destroyed"
          : "Empty group"
        : undefined),
    enabled,
  };
  return { ...banks, active, number, groups };
}

export function weaponReadings(
  m: HelmMount,
  telemetry:
    | {
        powered: boolean;
        ammoLeft: number;
        ammoCapacity: number;
        unlimited: boolean;
        cooldownMs?: number;
        heatJ?: number;
        heatCapacityJ?: number;
        energyPerShotJ?: number;
        heatPerShotJ?: number;
        coolingW?: number;
        roundsPerShot?: number;
        damagePerShot?: number;
        maxFeedRounds?: number;
      }
    | undefined,
  variant: MissileVariant,
  warhead: "he" | "emp" | "cluster" = "he",
) {
  const mode = m.group === "missiles" ? variant : "standard";
  const range = mountTraceRange(m, mode);
  const effective = mountEffectiveRange(m, mode);
  const rounds = telemetry?.roundsPerShot ?? m.rounds;
  const cadence = telemetry?.cooldownMs || Math.max(400, 60000 / m.rpm);
  const kj = (j: number) => Number((j / 1000).toFixed(2));
  return [
    {
      label: "Magazine",
      value: !telemetry
        ? "Awaiting telemetry"
        : telemetry.ammoLeft < 0
          ? "Energy feed"
          : (telemetry.unlimited ? "∞ · " : "") +
            telemetry.ammoLeft +
            " / " +
            telemetry.ammoCapacity +
            (m.group === "missiles" ? " missiles" : " rounds") +
            (!telemetry.unlimited &&
            rounds > 1 &&
            telemetry.ammoLeft > 0 &&
            telemetry.maxFeedRounds !== undefined &&
            telemetry.maxFeedRounds < rounds
              ? ` · reload needed (< ${rounds} in one feed)`
              : ""),
    },
    {
      label: "Damage type",
      value:
        m.group === "missiles"
          ? {
              he: "High explosive",
              emp: "EMP · disruption",
              cluster: "Cluster · area",
            }[warhead]
          : m.damageType === "thermal"
            ? "Energy"
            : m.damageType === "explosive"
              ? "Explosive"
              : "Ballistic",
    },
    {
      label: "Fire rate",
      value:
        (60000 / cadence).toLocaleString("en", {
          maximumFractionDigits: 1,
        }) +
        " / min" +
        (rounds > 1 ? " · ×" + rounds : ""),
    },
    ...(m.chargeMs
      ? [{ label: "Charge", value: m.chargeMs / 1000 + " s / shot" }]
      : []),
    ...(telemetry?.heatCapacityJ
      ? [
          {
            label: "Heat",
            value:
              kj(telemetry.heatJ ?? 0) +
              " / " +
              kj(telemetry.heatCapacityJ) +
              " kJ",
          },
          {
            label: "Heat / trigger",
            value: kj(telemetry.heatPerShotJ ?? 0) + " kJ",
          },
          { label: "Cooling", value: kj(telemetry.coolingW ?? 0) + " kW" },
          ...(telemetry.energyPerShotJ
            ? [
                {
                  label: "Grid / trigger",
                  value: kj(telemetry.energyPerShotJ) + " kJ",
                },
              ]
            : []),
        ]
      : []),
    ...(telemetry?.damagePerShot
      ? [
          {
            label:
              m.group === "missiles" && warhead === "emp"
                ? "Disruption"
                : "Damage",
            value:
              Number(
                (
                  telemetry.damagePerShot * (mode === "breaker" ? 1.65 : 1)
                ).toFixed(1),
              ) + " / trigger",
          },
        ]
      : []),
    {
      label: "Traverse",
      value:
        m.arcDeg +
        "° · " +
        (m.traverseDegPerS >= 3600
          ? "Instant"
          : m.kind === "fixed"
            ? "Fixed"
            : m.traverseDegPerS + "°/s"),
    },
    {
      label: "Effective / max",
      value: Math.round(effective) + " / " + Math.round(range) + " m",
    },
  ];
}
