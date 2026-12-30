import { AIM_TIMEOUT_MICROS, SPIN_KEEPS_MS } from "@sidereal/sim/combat";

/** Browser intent adapter. Energy, reload and firing permission remain server-owned. */
export type CombatInputState = {
  active: boolean;
  allowed: boolean;
  blocked: boolean;
  /** Passive HUD hover suspends targeting without holstering. */
  pointerBlocked?: boolean;
  weapon?: {
    itemId: string;
    revision: bigint;
    energy: number;
    shotCost: number;
    cooldownMs: number;
    /** The barrels turn this long before the first shot. */
    spinUpMs?: number;
    /** The weapon accepts a manual reload (a cell or magazine swap). */
    canReload?: boolean;
    /** An accepted reload is still running: the server refuses fire until it completes. */
    reloading?: boolean;
    /** Half Load: reloading again stops early and keeps the rounds that are in. */
    canStopReload?: boolean;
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
  presentStance?: (active: boolean) => void;
  /** Release targeting but keep the item in hand during UI capture. */
  holdWeapon?: () => Promise<unknown>;
  sendAim: (active: boolean, angle: number) => Promise<unknown>;
  fire: (
    itemId: string,
    revision: bigint,
    aimAngle: number,
  ) => Promise<unknown>;
  /** Request a reload (R, or pulling the trigger on an empty weapon). */
  reload?: (itemId: string, revision: bigint) => Promise<unknown>;
  /** The trigger was pulled on an empty weapon: once per pull. */
  empty?: () => void;
  error: (error: unknown) => void;
  now?: () => number;
}) {
  let held = false,
    clicked = false,
    busy = false,
    disposed = false,
    lastFire = -Infinity,
    lastReload = -Infinity;
  /** The barrels the server set turning for this item, at speed from `readyAt` on. */
  let spin: { itemId: string; readyAt: number } | undefined;
  let lastSentAim:
    | { active: boolean; drawn: boolean; angle: number; sentAt: number }
    | undefined;
  let pendingPress: string | undefined;
  const now = options.now ?? (() => performance.now());
  const inStance = (s: CombatInputState) =>
    s.active && s.allowed && !s.blocked && !disposed;
  let presented = false;
  function present(next: boolean) {
    if (presented === next) return;
    presented = next;
    options.presentStance?.(next);
  }
  const active = () => {
    const s = options.state();
    return inStance(s) && !s.pointerBlocked;
  };
  /** One reload request per weapon revision and second; the server refuses anything else. */
  async function reload(byHand = false) {
    const weapon = options.state().weapon;
    if (!options.reload || !weapon || !active()) return false;
    // No spare is needed to stop: the last one may be the one going in.
    const stop = byHand && weapon.reloading && weapon.canStopReload;
    if (!stop && !weapon.canReload) return false;
    if (
      !stop &&
      (weapon.reloading ||
        (weapon.capacity !== undefined && weapon.energy >= weapon.capacity) ||
        now() - lastReload < 1000)
    )
      return false;
    lastReload = now();
    spin = undefined;
    await options.reload(weapon.itemId, weapon.revision);
    return true;
  }
  /** Ask for the spin-up before the first shot. True: hold the shot for now. */
  async function spinsUp(weapon: NonNullable<CombatInputState["weapon"]>) {
    if (!weapon.spinUpMs) return false;
    // Sooner than the server lets them come to rest, so that both agree.
    const turning =
      spin?.itemId === weapon.itemId &&
      now() < Math.max(spin.readyAt, lastFire) + SPIN_KEEPS_MS - 250;
    if (turning) return now() < spin!.readyAt;
    const angle = options.aim();
    if (angle === undefined || !Number.isFinite(angle)) return true;
    await options.fire(weapon.itemId, weapon.revision, angle);
    spin = { itemId: weapon.itemId, readyAt: now() + weapon.spinUpMs };
    return true;
  }
  async function tick() {
    if (disposed) return;
    // Local posture must survive slow RPCs, stale aim echoes and a cursor crossing
    // the body. Permission to send an action is checked separately on every use.
    const state = options.state();
    const targeting = inStance(state) && !state.pointerBlocked;
    present(targeting);
    if (!targeting) {
      held = false;
      pendingPress = undefined;
    }
    if (busy) return;
    busy = true;
    try {
      const rawAngle = targeting ? options.aim() : undefined;
      const aiming = rawAngle !== undefined && Number.isFinite(rawAngle);
      const angle = aiming ? rawAngle : (lastSentAim?.angle ?? 0);
      const sentAt = now();
      const hold =
        !aiming &&
        state.active &&
        state.allowed &&
        state.weapon &&
        options.holdWeapon;
      const drawn = aiming || !!hold;
      const shouldSendAim = drawn
        ? !lastSentAim?.drawn ||
          lastSentAim.active !== aiming ||
          sentAt - lastSentAim.sentAt >= AIM_REFRESH_MS ||
          angularDelta(angle, lastSentAim.angle) >= AIM_ANGLE_DEADBAND_RAD
        : !!lastSentAim?.drawn;
      if (shouldSendAim) {
        if (hold) await hold();
        else await options.sendAim(aiming, angle);
        lastSentAim = { active: aiming, drawn, angle, sentAt };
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
          if (!clicked) options.empty?.();
          clicked = true;
          // Pulling the trigger on an empty weapon reloads it where the weapon allows.
          await reload();
        } else if (now() - lastFire >= weapon.cooldownMs) {
          if (weapon.spinUpMs && (await spinsUp(weapon))) return;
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
        clicked = false;
        pendingPress = active() ? options.state().weapon?.itemId : undefined;
        void tick();
      }
    },
    /** Manual reload intent (R). */
    reload() {
      return reload(true).catch((error) => {
        if (!disposed) options.error(error);
        return false;
      });
    },
    cancel() {
      held = false;
      pendingPress = undefined;
    },
    /** Clear held trigger, pending click and aim heartbeat on transport loss. */
    reset() {
      held = false;
      spin = undefined;
      pendingPress = undefined;
      lastSentAim = undefined;
      present(false);
    },
    dispose() {
      disposed = true;
      present(false);
      held = false;
      pendingPress = undefined;
      lastSentAim = undefined;
    },
  };
}
