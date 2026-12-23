import { vaultPlace, vaultSeconds, type Vault } from "@sidereal/sim/vault";

/** A vault the server has accepted. `at` tells one from the next. */
export interface AcceptedVault {
  at: bigint;
  over: Vault;
}
/** A vault that began longer ago than this was over before it could be shown, seconds. */
const STALE_S = 1.5;
/** So long the player's own body waits on the other side for the server's answer, seconds. */
const ANSWER_S = 0.7;

/**
 * One body's way over an obstacle, from the moment it is known until it stands on the other side.
 * The server puts the body on its landing place at once, so its place is taken from here meanwhile.
 * The player's own begins with the key press, before the server has answered.
 */
export function createVaultRun() {
  let seen: bigint | undefined,
    running: { over: Vault; seconds: number; own: boolean } | undefined,
    begun = false;
  return {
    /** Shows the player's own vault ahead of the server. */
    begin(over: Vault) {
      running = { over, seconds: 0, own: true };
    },
    /** The server refused it. */
    cancel() {
      if (running?.own) running = undefined;
    },
    /** The row of the server; `from` is where the body is drawn now. */
    accept(
      row: AcceptedVault | undefined,
      from: { x: number; y: number },
      agoS = 0,
    ) {
      const first = !begun;
      begun = true;
      if (!row || row.at === seen) return;
      seen = row.at;
      // One from before this body was in view is not shown again.
      if (first || agoS > STALE_S) return;
      const { over } = row;
      if (running?.own) {
        // Already on the way: only the landing place may differ a little.
        running.over = { ...running.over, toX: over.toX, toY: over.toY };
        running.own = false;
        return;
      }
      // It sets off from where the body is drawn, on the same line.
      const length = Math.hypot(over.toX - over.fromX, over.toY - over.fromY),
        dx = (over.toX - over.fromX) / (length || 1),
        dy = (over.toY - over.fromY) / (length || 1),
        gone = Math.min(
          over.nearM - 0.3,
          (from.x - over.fromX) * dx + (from.y - over.fromY) * dy,
        );
      const near = Math.abs(gone) < 1.2;
      running = {
        over: near
          ? {
              ...over,
              fromX: from.x,
              fromY: from.y,
              nearM: over.nearM - gone,
              farM: over.farM - gone,
              highNearM: over.highNearM - gone,
              highFarM: over.highFarM - gone,
            }
          : over,
        seconds: 0,
        own: false,
      };
    },
    /** Where the body is this frame, or undefined when it is on its own feet. */
    frame(dt: number) {
      if (!running) return undefined;
      running.seconds += dt;
      const { over, seconds } = running;
      const landed = seconds >= vaultSeconds(over);
      if (landed && (!running.own || seconds > vaultSeconds(over) + ANSWER_S)) {
        running = undefined;
        return undefined;
      }
      return {
        /** What the body shows; nothing once it only waits for the answer. */
        shown: landed ? undefined : { over, seconds },
        place: vaultPlace(over, seconds),
        yaw: -Math.atan2(over.toX - over.fromX, over.toY - over.fromY),
      };
    },
    get active() {
      return !!running;
    },
  };
}
export type VaultRun = ReturnType<typeof createVaultRun>;
