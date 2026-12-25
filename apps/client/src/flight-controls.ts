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
    sync(currentRelation: string | undefined) {
      if (relation !== currentRelation) this.cancel();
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
      this.sync(blocked ? undefined : currentRelation);
      if (manualThrottle < 0) this.cancel();
      return blocked ? 0 : this.active ? throttle : manualThrottle;
    },
  };
}

/** Longest gap in power or flight readings that keeps an engaged flight. */
export const HELM_GRACE_MS = 750;
/** A damage or refit solve can remove one reading for a moment. Ride through it
 * for the same pilot and seat. Losing the seat, ship or connection ends at once.
 * This is convenience only. The server checks every command itself. */
export function createHelmContinuity(now = () => performance.now()) {
  let held: string | undefined;
  let readyAt = 0;
  return (identity: string | undefined, ready: boolean) => {
    if (identity && ready) {
      held = identity;
      readyAt = now();
      return identity;
    }
    if (identity && identity === held && now() - readyAt < HELM_GRACE_MS)
      return identity;
    held = undefined;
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
