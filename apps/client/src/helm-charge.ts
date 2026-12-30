import type { HelmMount } from "./helm-mounts";

export type ChargeAction = "begin" | "hold" | "release" | "cancel";
export type ChargeCommand = (
  mountId: string,
  action: ChargeAction,
  heading: number,
) => Promise<unknown>;
export type ChargeAim = (mountId: string) => number | "turning" | undefined;

// A 1 s server lease tolerates missed beats. Only the last physical up can
// release. Cancellation is safe even while a begin is in flight.
export function helmCharges() {
  const active = new Map<
    string,
    { command: ChargeCommand; fail: (reason: unknown) => void }
  >();
  let nextBeat = 0;
  function finish(aim?: ChargeAim) {
    for (const [id, { command, fail }] of active) {
      const heading = aim?.(id);
      const release = typeof heading === "number" && Number.isFinite(heading);
      void command(
        id,
        release ? "release" : "cancel",
        release ? heading : 0,
      ).catch((err) => {
        if (release) fail(err);
      });
    }
    active.clear();
  }
  return {
    finish,
    has: (id: string) => active.has(id),
    get holding() {
      return active.size > 0;
    },
    begin(
      id: string,
      heading: number,
      now: number,
      command: ChargeCommand,
      fail: (reason: unknown) => void,
    ) {
      const hold = { command, fail };
      if (!active.size) nextBeat = now + 250;
      active.set(id, hold);
      return command(id, "begin", heading).catch((error) => {
        if (active.get(id) === hold) active.delete(id);
        throw error;
      });
    },
    tick(now: number, mounts: readonly HelmMount[]) {
      for (const [id, hold] of active) {
        if (mounts.some((m) => m.mount === id && m.chargeMs)) continue;
        active.delete(id);
        void hold.command(id, "cancel", 0).catch(() => {});
      }
      if (!active.size || now < nextBeat) return;
      nextBeat = now + 250;
      // A single keepalive covers all of this pilot's holds on this ship.
      const first = active.values().next().value!;
      void first.command("", "hold", 0).catch((error) => {
        if ([...active.values()].includes(first)) {
          finish();
          first.fail(error);
        }
      });
    },
  };
}
