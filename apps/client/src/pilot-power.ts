/** The server is only behind: the pilot still holds the controls, so the current controls
 * may be sent again after the next power solve. A refused seat is never in this list. */
const SERVER_BEHIND = [
  "Ship power state is stale; wait for the next server power tick",
  "Steering command arrived too late; send the current controls again",
];
export function isStalePower(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return SERVER_BEHIND.includes(message.replace(/^SenderError: /, ""));
}

// Seat entry is a discrete request. Keep its original CAS and operation id,
// and only retry when the same ship receives a newer powered solve.
export async function enterOnFreshPower(
  enter: () => Promise<unknown>,
  tick: () => bigint | undefined,
) {
  for (let attempt = 0; ; attempt++) {
    const before = tick();
    try {
      return await enter();
    } catch (error) {
      if (!isStalePower(error) || attempt >= 2 || before === undefined)
        throw error;
      const deadline = performance.now() + 350;
      for (;;) {
        const current = tick();
        if (current === undefined || performance.now() >= deadline) throw error;
        if (current > before) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
  }
}
