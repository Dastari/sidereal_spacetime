type Command = { mode: string; facing: number; facingActive: boolean };
type Sample = Command & { at: number };

/** A single in-flight suit request. The normal movement tick samples the newest
 * heading when the request settles. The HUD always reads the server's suit. */
export function createEvaSuitInput() {
  let last: Sample | undefined;
  let pending: Sample | undefined;
  let requested: string | undefined;
  let retryAt = 0;

  function reset() {
    last = pending = undefined;
    requested = undefined;
    retryAt = 0;
  }

  function mode(projected: string) {
    // When X is tapped twice, the old projection may already match the
    // second request while the first accepted change is still in transit.
    if (requested === projected && !pending && last?.mode === projected)
      requested = undefined;
    return requested ?? projected;
  }

  function toggle(projected: string) {
    requested = mode(projected) === "free" ? "hold" : "free";
    retryAt = 0;
  }

  async function offer(
    input: Command,
    now: number,
    send: (command: Command) => Promise<unknown>,
    report: (message: string) => void,
  ) {
    if (pending || now < retryAt) return;
    if (
      last &&
      last.mode === input.mode &&
      last.facingActive === input.facingActive
    ) {
      const delta = input.facing - last.facing;
      if (
        !input.facingActive ||
        now - last.at < 100 ||
        Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) <= 0.02
      )
        return;
    }
    const sample = { ...input, at: now };
    pending = sample;
    try {
      await send(input);
      if (pending !== sample) return;
      last = sample;
    } catch (error) {
      if (pending !== sample) return;
      // Drop the rejected override. Keep the last accepted sample for the
      // rollback and avoid resending a denied pointer heading at 20 Hz.
      if (requested === sample.mode) requested = undefined;
      retryAt = now + 1000;
      const reason = error instanceof Error ? error.message : String(error);
      report("EVA controls · " + reason.replace(/^SenderError: /, ""));
    } finally {
      if (pending === sample) pending = undefined;
    }
  }

  return { mode, toggle, offer, reset };
}
