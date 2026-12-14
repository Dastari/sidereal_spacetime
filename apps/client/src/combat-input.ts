import { AIM_TIMEOUT_MICROS } from "@sidereal/sim/combat";

/** Browser intent adapter. Energy, reload and firing permission remain server-owned. */
export type CombatInputState = {
  active: boolean;
  allowed: boolean;
  blocked: boolean;
  weapon?: {
    itemId: string;
    revision: bigint;
    energy: number;
    shotCost: number;
    cooldownMs: number;
    /** The weapon accepts a manual reload (a cell or magazine swap). */
    canReload?: boolean;
    /** An accepted reload is still running: the server refuses fire until it completes. */
    reloading?: boolean;
    /** Capacity, so a full weapon is not asked to reload. */
    capacity?: number;
  };
};
// Refresh well before the authoritative timeout even with a stationary pointer.
export const AIM_REFRESH_MS = Number(AIM_TIMEOUT_MICROS) / 3000;
const AIM_ANGLE_DEADBAND_RAD = 0.005;
const angularDelta = (a: number, b: number) =>
  Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
export function createCombatInput(options: {
  state: () => CombatInputState;
  aim: () => number | undefined;
  sendAim: (active: boolean, angle: number) => Promise<unknown>;
  fire: (
    itemId: string,
    revision: bigint,
    aimAngle: number,
  ) => Promise<unknown>;
  /** Request a reload (R, or pulling the trigger on an empty weapon). */
  reload?: (itemId: string, revision: bigint) => Promise<unknown>;
  error: (error: unknown) => void;
  now?: () => number;
}) {
  let held = false,
    busy = false,
    disposed = false,
    lastFire = -Infinity,
    lastReload = -Infinity;
  let lastSentAim:
    { active: boolean; angle: number; sentAt: number } | undefined;
  let pendingPress: string | undefined;
  const now = options.now ?? (() => performance.now());
  const active = () => {
    const s = options.state();
    return s.active && s.allowed && !s.blocked && !disposed;
  };
  /** One reload request per weapon revision and second; the server refuses anything else. */
  async function reload() {
    const weapon = options.state().weapon;
    if (
      !options.reload ||
      !weapon?.canReload ||
      weapon.reloading ||
      !active() ||
      (weapon.capacity !== undefined && weapon.energy >= weapon.capacity) ||
      now() - lastReload < 1000
    )
      return false;
    lastReload = now();
    await options.reload(weapon.itemId, weapon.revision);
    return true;
  }
  async function tick() {
    if (busy || disposed) return;
    busy = true;
    try {
      const rawAngle = active() ? options.aim() : undefined;
      const aiming =
        active() && rawAngle !== undefined && Number.isFinite(rawAngle);
      const angle = aiming ? rawAngle : (lastSentAim?.angle ?? 0);
      const sentAt = now();
      const shouldSendAim = aiming
        ? !lastSentAim ||
          !lastSentAim.active ||
          sentAt - lastSentAim.sentAt >= AIM_REFRESH_MS ||
          angularDelta(angle, lastSentAim.angle) >= AIM_ANGLE_DEADBAND_RAD
        : !!lastSentAim?.active;
      if (shouldSendAim) {
        await options.sendAim(aiming, angle);
        lastSentAim = { active: aiming, angle, sentAt };
      }
      // Recheck after awaiting the heartbeat: a menu/disconnect can intervene.
      const weapon = options.state().weapon;
      const pressed = !!weapon && pendingPress === weapon.itemId;
      pendingPress = undefined;
      if (
        aiming &&
        active() &&
        (held || pressed) &&
        weapon &&
        !weapon.reloading
      ) {
        if (weapon.energy < weapon.shotCost) {
          // Pulling the trigger on an empty weapon reloads it where the weapon allows.
          await reload();
        } else if (now() - lastFire >= weapon.cooldownMs) {
          // A pointer move can land while the previous visibility update is in flight.
          const current = options.aim();
          if (current === undefined || !Number.isFinite(current)) return;
          await options.fire(weapon.itemId, weapon.revision, current);
          lastFire = now();
        }
      }
    } catch (error) {
      pendingPress = undefined;
      if (!disposed) options.error(error);
    } finally {
      busy = false;
    }
  }
  return {
    tick,
    trigger(pressed: boolean) {
      held = pressed;
      if (pressed) {
        pendingPress = active() ? options.state().weapon?.itemId : undefined;
        void tick();
      }
    },
    /** Manual reload intent (R). */
    reload() {
      return reload().catch((error) => {
        if (!disposed) options.error(error);
        return false;
      });
    },
    cancel() {
      held = false;
      pendingPress = undefined;
    },
    dispose() {
      disposed = true;
      held = false;
      pendingPress = undefined;
      lastSentAim = undefined;
    },
  };
}
