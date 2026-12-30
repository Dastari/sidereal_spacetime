import {
  cruiseBrakes,
  isMainDrive,
  pilotDrive,
  scaleThrust,
  stepEngineHeat,
  type OverdriveMode,
} from "@sidereal/sim/afterburner";
import {
  applySpaceBrake,
  IDLE_FLIP_MEMORY,
  type BrakeMode,
  type FlipMemory,
} from "@sidereal/sim/space-brake";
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
  brakeMode?: string;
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
  redline?(row: AfterburnerRow, engines: ReadonlySet<string>): boolean;
}
export type Overdriven = {
  mode: OverdriveMode;
  brakeMode?: BrakeMode;
  reverse?: boolean;
  /** Emergency stop boosted all helping actuators (retro, side, turning, main). */
  allBoosted?: boolean;
  flipping?: boolean;
  engines: ReadonlySet<string>;
};

/** Per-ship transient flip-and-burn commit state. Only populated while a ship
 * has committed to or completed a flip during the current Space-brake hold;
 * zero cost for all other ships. */
const FLIP_STATE = new Map<string, FlipMemory>();
export function clearSpaceBrakeFlip(shipId?: string) {
  if (shipId === undefined) FLIP_STATE.clear();
  else FLIP_STATE.delete(shipId);
}

/** Choose this tick's engine mode from already validated pilot authority. */
export function applyOverdrive(
  control: SystemFlightControl,
  motion: { heading: number; vx: number; vy: number; omega?: number },
  ordinaryLimit: number,
  input: { sprint: boolean; brake?: boolean },
  pilot: { characterId: string; connectionId: string | undefined },
  hooks: AfterburnerHooks,
): { control: SystemFlightControl; overdriven: Overdriven } {
  const row = hooks.read(control.bodyId);
  const vented = !!hooks.vented?.(control.bodyId);
  const baseControl = vented
    ? scaleThrust(control, isMainDrive, "forward", 0, control.mass.massKg)
    : control;

  if (input.brake && baseControl.enabled) {
    const emergencyRequested = !!(
      row?.requested &&
      row.characterId === pilot.characterId &&
      row.connectionId === pilot.connectionId
    );
    const emergencyAllowed = !!(
      emergencyRequested &&
      !row?.locked &&
      !vented &&
      hooks.supplied(control.bodyId)
    );
    const prevFlip =
      FLIP_STATE.size > 0
        ? (FLIP_STATE.get(control.bodyId) ?? IDLE_FLIP_MEMORY)
        : IDLE_FLIP_MEMORY;
    const stopped = applySpaceBrake(
      baseControl,
      { ...motion, omega: motion.omega ?? 0 },
      ordinaryLimit,
      {
        brake: true,
        emergency: emergencyAllowed,
        emergencyRequested,
        prevFlip,
      },
    );
    if (stopped.flipMemory.phase !== "idle")
      FLIP_STATE.set(control.bodyId, stopped.flipMemory);
    else if (FLIP_STATE.size > 0) FLIP_STATE.delete(control.bodyId);
    return {
      control: stopped.control,
      overdriven: {
        mode: stopped.mode,
        brakeMode: stopped.brakeMode,
        allBoosted: stopped.allBoosted,
        flipping: stopped.flipping,
        engines: stopped.engines,
      },
    };
  }

  if (FLIP_STATE.size > 0) FLIP_STATE.delete(control.bodyId);
  if (vented)
    return {
      control: baseControl,
      overdriven: { mode: "", brakeMode: "", engines: new Set() },
    };
  const requested = !!(
    control.enabled &&
    row?.requested &&
    !row.locked &&
    row.characterId === pilot.characterId &&
    row.connectionId === pilot.connectionId &&
    control.intent.throttle !== 0 &&
    hooks.supplied(control.bodyId)
  );
  const { control: next, ...overdriven } = pilotDrive(
    control,
    input.sprint ? [] : cruiseBrakes(motion, ordinaryLimit),
    requested,
    ordinaryLimit,
  );
  return { control: next, overdriven: { ...overdriven, brakeMode: "" } };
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
    const {
      mode,
      brakeMode = "",
      engines,
    } = overdriven.get(shipId) ?? {
      mode: "" as const,
      brakeMode: "" as const,
      engines: new Set<string>(),
    };
    let load = 0;
    for (const a of byShip.get(shipId) ?? [])
      if (engines.has(a.id)) load = Math.max(load, a.throttle);
    if (!old && !load && !mode && !brakeMode) continue;
    const redline =
      mode === "burn" &&
      !!old &&
      old.heat > 0.95 &&
      !!hooks.redline?.(old, engines);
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
      (old.brakeMode ?? "") === brakeMode &&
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
      brakeMode,
      ...next,
    });
  }
}
