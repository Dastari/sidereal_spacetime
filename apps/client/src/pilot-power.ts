const STALE_POWER =
  "Ship power state is stale; wait for the next server power tick";
export function isStalePower(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message === STALE_POWER || message === "SenderError: " + STALE_POWER;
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
