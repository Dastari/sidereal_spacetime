/** Client convenience only: a latched, leased pilot speed intent. The server still
 * validates every command and scheduled consumption; this grants no authority. */
export function createCruiseControl() {
  let relation: string | undefined;
  let throttle = 0;
  return {
    get active() {
      return relation !== undefined;
    },
    get throttle() {
      return throttle;
    },
    cancel() {
      relation = undefined;
      throttle = 0;
    },
    /** A missing socket cannot tell us the pilot has lost the helm. A fresh
     * snapshot can, even while we are still waiting for the input lease. */
    revalidate(
      online: boolean,
      currentRelation: string | undefined,
      ordered: boolean,
    ) {
      if (!online || !this.active || (!ordered && relation === currentRelation))
        return false;
      this.cancel();
      return true;
    },
    toggle(
      currentRelation: string | undefined,
      forwardSpeed: number,
      maximumSpeed: number,
    ) {
      if (this.active) {
        this.cancel();
        return;
      }
      if (
        !currentRelation ||
        !Number.isFinite(forwardSpeed) ||
        !Number.isFinite(maximumSpeed) ||
        !(maximumSpeed > 0)
      )
        return;
      // Capture the current forward speed. At rest, request the ordinary forward cap.
      throttle =
        forwardSpeed > 0.1 ? Math.min(1, forwardSpeed / maximumSpeed) : 1;
      relation = currentRelation;
    },
    demand(
      manualThrottle: number,
      currentRelation: string | undefined,
      blocked: boolean,
    ) {
      if (blocked || relation !== currentRelation || manualThrottle < 0)
        this.cancel();
      return blocked ? 0 : this.active ? throttle : manualThrottle;
    },
  };
}

/** Longest gap in power or flight readings that keeps an engaged flight. */
export const HELM_GRACE_MS = 750;
/** Measure a missing reading from the first observation of the gap. A sleeping
 * page has no evidence that the drive was unavailable while it was asleep. */
export function createHelmContinuity(now = () => performance.now()) {
  let held: string | undefined;
  let missingSince: number | undefined;
  return (identity: string | undefined, ready: boolean) => {
    if (identity && ready) {
      held = identity;
      missingSince = undefined;
      return identity;
    }
    if (identity && identity === held) {
      const at = now();
      missingSince ??= at;
      if (at - missingSince < HELM_GRACE_MS) return identity;
    }
    held = undefined;
  };
}

/** Browsers can deliver the activating press just before or just after window
 * focus. Only the first press of that gesture belongs to the window manager. */
export function createFlightFocus() {
  let through = -Infinity;
  return {
    blur() {
      through = Infinity;
    },
    focus(at: number) {
      if (through === Infinity) through = at + 150;
    },
    consume(at: number) {
      const returning = at <= through;
      through = -Infinity;
      return returning;
    },
  };
}

export type HeldInputContext = {
  /** Increments on every render, so an unmount (no next render) is detectable. */
  render: number;
  inEva: boolean;
  seated: boolean;
  interior: boolean;
  ready: boolean;
  connected: boolean;
};

/** Whether keys physically held through an input-effect re-run still mean the
 * same command. Re-running only because the deck view or scene settled after
 * login must not drop a held walk key: the keyboard sends no new keydown until
 * OS auto-repeat (~500 ms), which reads as a step, a pause, then a lurch. A
 * seat change, an inactive session or an unmount still releases everything. */
export function retainsHeldInput(
  previous: HeldInputContext,
  next: HeldInputContext,
) {
  return (
    next.render !== previous.render &&
    previous.ready &&
    previous.connected &&
    previous.inEva === next.inEva &&
    next.ready &&
    next.connected &&
    next.seated === previous.seated &&
    (next.interior === previous.interior ||
      (!next.seated && !next.inEva && next.interior))
  );
}

/** Keys already down when a flight mode engages are not a takeover. Forget them
 * until they are released and pressed again, including keyboard auto-repeat. */
export const DIRECTIONS = ["forward", "left", "back", "right"] as const;
export function createKeyHandover(keys: Set<string>, onGuided?: () => void) {
  let mode: "" | "cruise" | "guided" = "";
  return {
    /** "guided": the ship steers itself. In cruise the pilot still turns it. */
    sync(next: typeof mode) {
      if (next && next !== mode) {
        for (const key of next === "cruise" ? ["forward", "back"] : DIRECTIONS)
          keys.delete(key);
        // A stick that is still pushed is not a takeover either.
        if (next === "guided") onGuided?.();
      }
      mode = next;
    },
    press(code: string, repeat: boolean) {
      if (repeat && mode) return false;
      keys.add(code);
      return true;
    },
  };
}

/** Sends only the edges of the held burner key. If the server drops a request,
 * for example in a brownout, the pilot must release and press again. */
export function createAfterburnerControl() {
  let connection: object | undefined;
  let sent = false;
  let relation: string | undefined;
  return {
    offer(
      current: object,
      held: boolean,
      currentRelation: string | undefined,
      send: (enabled: boolean) => Promise<unknown>,
    ) {
      if (connection !== current || relation !== currentRelation) {
        // A new socket or seat starts with no request on this client.
        if (connection !== current) sent = false;
        connection = current;
        relation = currentRelation;
      }
      const wanted = held && !!currentRelation;
      if (wanted === sent) return;
      sent = wanted;
      void send(wanted).catch(() => {});
    },
    reset() {
      connection = undefined;
      sent = false;
      relation = undefined;
    },
  };
}
/** Sends only the edges of the held Space brake key. Server authority rechecks
 * seat, lease, power and flight rights on every physics tick. */
export const createSpaceBrakeControl = createAfterburnerControl;
