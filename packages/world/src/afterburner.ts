import {
  cruiseBrakes,
  isMainDrive,
  overdrive,
  scaleThrust,
  stepEngineHeat,
  type OverdriveMode,
} from "@sidereal/sim/afterburner";
import type {
  SystemFlightControl,
  SystemSpaceStep,
} from "@sidereal/sim/system-space";

export type AfterburnerRow = {
  shipId: string;
  characterId: string;
  connectionId: string;
  requested: boolean;
  mode: string;
  heat: number;
  locked: boolean;
};
export interface AfterburnerHooks {
  read(shipId: string): AfterburnerRow | null | undefined;
  write(row: AfterburnerRow): void;
  /** Current solved power without a brownout. */
  supplied(shipId: string): boolean;
  /** The main engines stay out: their heat was dumped just now (#471). */
  vented?(shipId: string): boolean;
  /** Whether this pilot may burn past the heat limit with these engines. */
  redline?(row: AfterburnerRow, mains: ReadonlySet<string>): boolean;
}
export type Overdriven = { mode: OverdriveMode; mains: ReadonlySet<string> };

/** Choose this tick's engine mode from already validated pilot authority. */
export function applyOverdrive(
  control: SystemFlightControl,
  motion: { heading: number; vx: number; vy: number },
  ordinaryLimit: number,
  burnLimit: number,
  input: { sprint: boolean },
  pilot: { characterId: string; connectionId: string | undefined },
  hooks: AfterburnerHooks,
): { control: SystemFlightControl; overdriven: Overdriven } {
  const row = hooks.read(control.bodyId);
  if (hooks.vented?.(control.bodyId))
    return {
      control: scaleThrust(
        control,
        isMainDrive,
        "forward",
        0,
        control.mass.massKg,
      ),
      overdriven: { mode: "", mains: new Set() },
    };
  // A main drive without power or switched off neither burns nor heats up.
  const mains = new Set(
    control.actuators
      .filter((a) => a.availability > 0 && isMainDrive(a))
      .map((a) => a.id),
  );
  let mode: OverdriveMode = "";
  const brakes = input.sprint ? [] : cruiseBrakes(motion, ordinaryLimit);
  if (control.enabled) {
    if (
      row?.requested &&
      !row.locked &&
      row.characterId === pilot.characterId &&
      row.connectionId === pilot.connectionId &&
      control.intent.throttle > 0 &&
      mains.size > 0 &&
      hooks.supplied(control.bodyId)
    )
      mode = "burn";
    else if (brakes.length) mode = "brake";
  }
  const next = overdrive(control, mode, control.mass.massKg, brakes);
  return {
    control:
      mode === "burn"
        ? {
            ...next,
            maxForwardSpeed: Math.max(next.maxForwardSpeed, burnLimit),
          }
        : next,
    overdriven: { mode, mains },
  };
}

/** One temperature step per admitted ship, after its commands are accepted. */
export function recordEngineHeat(
  ships: readonly { shipId: string }[],
  overdriven: ReadonlyMap<string, Overdriven>,
  commands: SystemSpaceStep["commands"],
  hooks: AfterburnerHooks,
) {
  const byShip = new Map(commands.map((c) => [c.bodyId, c.actuators]));
  for (const { shipId } of ships) {
    const old = hooks.read(shipId);
    const { mode, mains } = overdriven.get(shipId) ?? {
      mode: "" as const,
      mains: new Set<string>(),
    };
    let load = 0;
    for (const a of byShip.get(shipId) ?? [])
      if (mains.has(a.id)) load = Math.max(load, a.throttle);
    if (!old && !load && !mode) continue;
    const redline =
      mode === "burn" &&
      !!old &&
      old.heat > 0.95 &&
      !!hooks.redline?.(old, mains);
    const next = stepEngineHeat(
      old ?? { heat: 0, locked: false },
      load,
      mode,
      redline,
    );
    // A browned-out bus drops the request. The pilot has to light it again.
    const requested = !!old?.requested && hooks.supplied(shipId);
    if (
      old &&
      old.heat === next.heat &&
      old.locked === next.locked &&
      old.mode === mode &&
      old.requested === requested
    )
      continue;
    hooks.write({
      characterId: "",
      connectionId: "",
      ...old,
      shipId,
      requested,
      mode,
      ...next,
    });
  }
}
