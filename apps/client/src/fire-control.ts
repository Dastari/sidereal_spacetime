import {
  groupModes,
  type GroupMode,
  type BarBadge,
  type BatterySlot,
} from "@sidereal/canvas-ui";
import {
  formatTimerSeconds,
  RING_TIMER_FLASH_MS,
  RING_TIMER_MIN_MS,
  type RingTimer,
} from "@sidereal/canvas-ui/kit";
import { RUNNING_DARK, type DarkState } from "@sidereal/sim/running-dark";
import { planTurn, type ShotBudget } from "./fire-turn";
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

export type GroupModes = Partial<Record<number, GroupMode>>;
export function readGroupModes(key: string): GroupModes {
  try {
    const stored = JSON.parse(localStorage.getItem(key + ":modes") ?? "{}");
    return Object.fromEntries(
      Object.entries(stored).filter(
        ([n, mode]) =>
          /^[1-6]$/.test(n) && groupModes.some((value) => mode === value),
      ),
    ) as GroupModes;
  } catch {
    return {};
  }
}
export function saveGroupMode(key: string, group: number, mode: GroupMode) {
  if (!key || !validGroup(group) || !groupModes.includes(mode)) return;
  localStorage.setItem(
    key + ":modes",
    JSON.stringify({ ...readGroupModes(key), [group]: mode }),
  );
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
  switchedOff: ReadonlySet<string> = new Set(),
  modes: GroupModes = {},
) {
  const groups = Array.from({ length: 6 }, (_, i) => {
    const fits = mounts.filter((m) => assignment(m, bindings) === i + 1);
    return {
      number: i + 1,
      mode: modes[i + 1] ?? "Together",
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
  const banks = batteries(chosen, service, disabled, blocked, switchedOff);
  // Keep the original aim order. Rotation uses the full installed order in members.
  const enabled = [...banks.guns.enabled, ...banks.missiles.enabled];
  const active = {
    count: chosen.length,
    members: chosen,
    mode: modes[number] ?? "Together",
    blocked:
      blocked ??
      (!enabled.length
        ? chosen.length
          ? chosen.some((m) => switchedOff.has(m.mount))
            ? "Switched off"
            : "Destroyed"
          : "Empty group"
        : undefined),
    enabled,
  };
  return { ...banks, active, number, groups };
}

export interface WeaponGroupTelemetry {
  readonly mountId: string;
  readonly component: string;
  readonly powered: boolean;
  readonly ammoLeft: number;
  readonly ammoCapacity: number;
  readonly unlimited: boolean;
  readonly cooldownMs: number;
  readonly nextFireMicros: bigint;
  readonly lastFiredMicros: bigint;
  readonly roundsPerShot: number;
  readonly energyPerShotJ: number;
  readonly heatJ?: number;
  readonly heatPerShotJ?: number;
  readonly heatCapacityJ?: number;
  // Private weapon telemetry from #3171. Older bindings only know powered.
  readonly switchedOn?: boolean;
  readonly mountOnline?: boolean;
  readonly energyBudgetId?: string;
  readonly energyBudgetAvailableJ?: number;
  readonly shotEnergyNeededJ?: number;
  readonly chargeMs?: number;
  readonly chargeStartedMicros?: bigint;
  readonly chargeReadyMicros?: bigint;
  readonly chargeFunded?: boolean;
  readonly chargeFundedJ?: number;
  readonly altBanksMask?: number;
  readonly rrLastGroupsMask?: number;
}
export function shotBudget(
  row: WeaponGroupTelemetry | undefined,
): ShotBudget | undefined {
  if (!row || row.switchedOn === false) return;
  if (
    row.mountOnline === false ||
    (!row.unlimited && row.ammoLeft >= 0 && row.ammoLeft < row.roundsPerShot) ||
    (!row.chargeStartedMicros &&
      (row.heatJ ?? 0) + (row.heatPerShotJ ?? 0) >
        (row.heatCapacityJ ?? Infinity))
  )
    return;
  if (
    row.shotEnergyNeededJ === undefined &&
    !row.powered &&
    !row.component.startsWith("railgun.")
  )
    return;
  return {
    bank: row.energyBudgetId ?? row.mountId,
    availableJ: row.energyBudgetAvailableJ ?? 0,
    costJ: row.shotEnergyNeededJ ?? 0,
  };
}

/** Active holds are completed only by the input release path. */
export function canOffer(
  row: WeaponGroupTelemetry,
  now: number,
  local: (micros: bigint) => number,
) {
  return (
    !row.chargeStartedMicros &&
    (!row.nextFireMicros || local(row.nextFireMicros) <= now)
  );
}

export interface RailChargeTelemetry {
  readonly mountId: string;
  readonly active?: boolean;
  readonly startedMicros: bigint;
  readonly readyMicros: bigint;
}
export interface SpareRoundsInfo {
  readonly ammoType: string;
  readonly aboard: number;
}

const formatCount = (n: number) =>
  n >= 10_000 ? Math.floor(n / 1000) + "k" : String(Math.max(0, n));
/** Ignore sentinel future timestamps (e.g. Overcharge lockout `1n << 60n`). */
const MAX_WAIT_MS = 3_600_000;

/** Enriches fire groups 1-6 with server-authoritative ammo/tubes/capacitor badges,
 * anti-flicker ring timers (time until NEXT weapon fires), and full tooltip breakdowns. */
export function groupReadouts(
  groups: readonly BatterySlot[],
  mounts: readonly HelmMount[],
  bindings: Bindings,
  disabled: readonly { objectId: string; hp: number }[],
  telemetry: readonly WeaponGroupTelemetry[],
  options: {
    readonly switchedOff?: ReadonlySet<string>;
    readonly missilesLockedOut?: boolean;
    readonly railCharges?: readonly RailChargeTelemetry[];
    readonly sparesOf?: (component: string) => SpareRoundsInfo | undefined;
    readonly capacitors?: {
      readonly percent: number;
      readonly direction: number;
    };
    readonly now: number;
    readonly toLocalMs: (micros: bigint) => number;
  },
): BatterySlot[] {
  const broken = new Set(
    disabled
      .filter((d) => d.hp <= 0 && d.objectId.startsWith("mount:"))
      .map((d) => d.objectId.slice("mount:".length)),
  );
  const byMount = new Map(telemetry.map((t) => [t.mountId, t]));
  const chargeByMount = new Map(
    (options.railCharges ?? [])
      .filter((c) => c.active !== false)
      .map((c) => [c.mountId, c]),
  );
  const { now, toLocalMs, capacitors, sparesOf } = options;

  return groups.map((g) => {
    const inGroup = mounts.filter((m) => assignment(m, bindings) === g.number);
    if (!inGroup.length) return { ...g };
    const off = (m: HelmMount) =>
      options.switchedOff?.has(m.mount) ||
      byMount.get(m.mount)?.switchedOn === false;
    const enabled = inGroup.filter((m) => !broken.has(m.mount) && !off(m));
    const header = [
      g.guns && `${g.guns} ${g.guns === 1 ? "gun" : "guns"}`,
      g.missiles &&
        `${g.missiles} ${g.missiles === 1 ? "launcher" : "launchers"}`,
    ]
      .filter(Boolean)
      .join(", ");
    if (!enabled.length) {
      return {
        ...g,
        badge: { text: inGroup.some(off) ? "OFF" : "0", tone: "empty" },
        detail: `${header} · ${inGroup.some(off) ? "Switched off" : "Destroyed"}`,
      };
    }
    const rows = enabled
      .map((m) => ({ mount: m, row: byMount.get(m.mount) }))
      .filter(
        (x): x is { mount: HelmMount; row: WeaponGroupTelemetry } => !!x.row,
      );
    if (!rows.length) return { ...g, detail: header };

    const finite = rows.filter((x) => x.row.ammoLeft >= 0);
    const energy = rows.filter((x) => x.row.ammoLeft < 0);
    const pureMissiles =
      enabled.every((m) => m.group === "missiles") && finite.length > 0;
    const pureEnergy = finite.length === 0 && energy.length > 0;

    // Deduplicate spare rounds aboard by ammoType so twin mounts sharing one hold don't double-count.
    const sparesByType = new Map<string, number>();
    for (const { row } of finite) {
      const spare = sparesOf?.(row.component);
      if (spare && !sparesByType.has(spare.ammoType))
        sparesByType.set(spare.ammoType, spare.aboard);
    }
    const totalSpares =
      sparesByType.size > 0
        ? [...sparesByType.values()].reduce((a, b) => a + b, 0)
        : undefined;

    let badge: BarBadge;
    const mode = g.mode ?? "Together";
    const lines: string[] = [header + " · " + mode];
    const budget = (m: HelmMount) => {
      if (
        !enabled.includes(m) ||
        (m.group === "missiles" && options.missilesLockedOut)
      )
        return;
      return shotBudget(byMount.get(m.mount));
    };
    const bit = 1 << (g.number - 1);
    const cursor =
      mode === "Alternate"
        ? Number(!!((rows[0].row.altBanksMask ?? 0) & bit))
        : mode === "Round robin"
          ? inGroup.findIndex(
              (m) => !!((byMount.get(m.mount)?.rrLastGroupsMask ?? 0) & bit),
            ) + 1
          : 0;
    // Forecast the next eligible turn. If the entire group is cooling, retain
    // its energy warning alongside the ring until a shot becomes affordable.
    const next = planTurn(
      {
        ...g,
        mode,
        members: inGroup,
        budget: (m) => {
          const row = byMount.get(m.mount);
          return row &&
            (row.chargeStartedMicros || canOffer(row, now, toLocalMs))
            ? budget(m)
            : undefined;
        },
      },
      cursor,
    );
    const turn = next.candidates
      ? next
      : planTurn({ ...g, mode, members: inGroup, budget }, cursor);
    const funded = turn.shots;
    const warning: BarBadge | undefined =
      funded >= turn.candidates
        ? undefined
        : funded
          ? { text: funded + "/" + turn.candidates, tone: "low" }
          : { text: "PWR", tone: "empty" };
    if (warning)
      lines.push(
        funded
          ? `Energy for ${funded} of ${turn.candidates} shots`
          : "Not enough energy for a shot",
      );

    if (pureMissiles) {
      const allUnlimited = finite.every((x) => x.row.unlimited);
      const loaded = finite.reduce(
        (s, x) => s + Math.max(0, x.row.ammoLeft),
        0,
      );
      const capacity = finite.reduce(
        (s, x) => s + Math.max(0, x.row.ammoCapacity),
        0,
      );
      if (allUnlimited) {
        badge = { text: "∞", tone: "normal" };
        lines.push("∞ missiles (unlimited)");
      } else {
        const tone: BarBadge["tone"] =
          loaded <= 0
            ? "empty"
            : loaded <= Math.max(1, Math.floor(capacity * 0.25))
              ? "low"
              : "normal";
        badge = { text: `${loaded}/${capacity}`, tone };
        const prefix =
          tone === "empty" ? "EMPTY · " : tone === "low" ? "LOW · " : "";
        lines.push(
          `${prefix}${loaded} / ${capacity} tubes` +
            (totalSpares !== undefined
              ? ` · ${totalSpares.toLocaleString("en")} aboard`
              : ""),
        );
      }
    } else if (pureEnergy) {
      if (capacitors !== undefined) {
        const pct = Math.max(0, Math.min(100, Math.round(capacitors.percent)));
        badge = { text: `${pct}%`, tone: "normal" };
        lines.push(`Capacitors ${pct}% · ∞ rounds`);
      } else {
        badge = { text: "∞", tone: "normal" };
        lines.push("∞ rounds · energy feed");
      }
    } else {
      const allUnlimited = finite.every((x) => x.row.unlimited);
      const loaded = finite.reduce(
        (s, x) => s + Math.max(0, x.row.ammoLeft),
        0,
      );
      const capacity = finite.reduce(
        (s, x) => s + Math.max(0, x.row.ammoCapacity),
        0,
      );
      const canFireFinite = finite.some(
        (x) =>
          x.row.unlimited || x.row.ammoLeft >= Math.max(1, x.row.roundsPerShot),
      );
      const canFireEnergy = energy.some((x) => x.row.powered);
      if (allUnlimited) {
        badge = { text: "∞", tone: "normal" };
        lines.push("∞ rounds (unlimited)");
      } else {
        const tone: BarBadge["tone"] =
          (!canFireFinite && !canFireEnergy) || loaded <= 0
            ? "empty"
            : capacity > 0 && loaded / capacity <= 0.25
              ? "low"
              : "normal";
        badge = { text: formatCount(loaded), tone };
        const prefix =
          tone === "empty" ? "EMPTY · " : tone === "low" ? "LOW · " : "";
        lines.push(
          `${prefix}${loaded.toLocaleString("en")} / ${capacity.toLocaleString("en")} loaded` +
            (totalSpares !== undefined
              ? ` · ${totalSpares.toLocaleString("en")} aboard`
              : ""),
        );
      }
    }

    // Per-mount recharge/reload timers (skipping fast guns < RING_TIMER_MIN_MS to avoid flicker).
    let chargeStatus: BatterySlot["chargeStatus"];
    const waiting: RingTimer[] = [];
    const recentDone: RingTimer[] = [];
    let readyCount = 0;

    for (const { mount, row } of rows) {
      const charge =
        row.chargeStartedMicros && row.chargeReadyMicros
          ? {
              startedMicros: row.chargeStartedMicros,
              readyMicros: row.chargeReadyMicros,
            }
          : chargeByMount.get(mount.mount);
      let mountTimer: RingTimer | undefined;
      if (charge && charge.readyMicros > charge.startedMicros) {
        const startedAt = toLocalMs(charge.startedMicros);
        const readyAt = toLocalMs(charge.readyMicros);
        if (row.chargeStartedMicros) {
          if (row.chargeFunded && now >= readyAt)
            chargeStatus = "Release to fire";
          else chargeStatus ??= "Charging";
        }
        if (readyAt - startedAt >= RING_TIMER_MIN_MS)
          mountTimer = { startedAt, readyAt };
      }
      if (!mountTimer && row.nextFireMicros > 0n) {
        const readyAt = toLocalMs(row.nextFireMicros);
        const remainingMs = readyAt - now;
        if (remainingMs <= MAX_WAIT_MS) {
          const spanMs =
            row.lastFiredMicros > 0n && row.nextFireMicros > row.lastFiredMicros
              ? Math.max(
                  row.cooldownMs,
                  Number(row.nextFireMicros - row.lastFiredMicros) / 1000,
                )
              : row.cooldownMs;
          if (spanMs >= RING_TIMER_MIN_MS && spanMs <= MAX_WAIT_MS) {
            mountTimer = { startedAt: readyAt - spanMs, readyAt };
          }
        }
      }
      if (mountTimer && mountTimer.readyAt > now) {
        waiting.push(mountTimer);
      } else {
        readyCount++;
        if (
          mountTimer &&
          now >= mountTimer.readyAt &&
          now - mountTimer.readyAt < RING_TIMER_FLASH_MS
        )
          recentDone.push(mountTimer);
      }
    }

    let timer: RingTimer | undefined;
    if (waiting.length > 0 && readyCount === 0) {
      // Show time until the NEXT weapon in the group can fire.
      waiting.sort((a, b) => a.readyAt - b.readyAt);
      timer = waiting[0];
      if (waiting.length > 1) {
        const slowestS = (waiting[waiting.length - 1]!.readyAt - now) / 1000;
        const nextS = (waiting[0]!.readyAt - now) / 1000;
        if (slowestS - nextS >= 0.2)
          lines.push(
            `Next in ${formatTimerSeconds(nextS)} s · all ready in ${formatTimerSeconds(slowestS)} s`,
          );
      }
    } else {
      if (waiting.length > 0 && rows.length > 1) {
        const slowestS = Math.max(
          ...waiting.map((t) => (t.readyAt - now) / 1000),
        );
        lines.push(
          `${readyCount} of ${rows.length} ready · ${waiting.length} recharging (${formatTimerSeconds(slowestS)} s)`,
        );
      }
      if (recentDone.length > 0) {
        recentDone.sort((a, b) => b.readyAt - a.readyAt);
        timer = recentDone[0];
      }
    }

    if (chargeStatus) lines.push(chargeStatus);
    return {
      ...g,
      badge,
      warning,
      chargeStatus,
      timer,
      detail: lines.join("\n"),
    };
  });
}

/** Converts `ownSensorPing` server timestamps into a clock-corrected monotonic `RingTimer`. */
export function pingTimerFromRow(
  row:
    | {
        readonly reason: string;
        readonly startMicros: bigint;
        readonly readyMicros: bigint;
      }
    | undefined,
  toLocalMs: (micros: bigint) => number,
): RingTimer | undefined {
  if (!row || row.reason || !row.readyMicros) return undefined;
  const readyAt = toLocalMs(row.readyMicros);
  const startedAt =
    row.startMicros > 0n && row.readyMicros > row.startMicros
      ? toLocalMs(row.startMicros)
      : readyAt - 12_000;
  return readyAt > startedAt ? { startedAt, readyAt } : undefined;
}

/** Converts `ownShipRunningDark` server timestamps into a clock-corrected monotonic `RingTimer`. */
export function darkTimerFromRow(
  row: (DarkState & { readonly ended: string }) | undefined,
  toLocalMs: (micros: bigint) => number,
): RingTimer | undefined {
  if (!row || row.dark) return undefined;
  const coolS = Math.max(
    0,
    (row.heat - RUNNING_DARK.startHeat) * RUNNING_DARK.emptyS,
  );
  const totalS = Math.max(RUNNING_DARK.restS, coolS);
  const startedAt = toLocalMs(row.sinceMicros);
  return { startedAt, readyAt: startedAt + Math.round(totalS * 1000) };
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
        /** Of its kind in crates on the cargo grid. */
        aboard?: number;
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
      label: "Rounds",
      value: !telemetry
        ? "Awaiting telemetry"
        : telemetry.ammoLeft < 0
          ? "Energy feed"
          : (telemetry.unlimited ? "∞ · " : "") +
            telemetry.ammoLeft +
            " / " +
            telemetry.ammoCapacity +
            (telemetry.aboard === undefined
              ? ""
              : ` · ${telemetry.aboard.toLocaleString("en")} more aboard`),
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
