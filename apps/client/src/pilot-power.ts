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

/** Two world steps: long enough for a server that is behind to solve power again. */
export const SEAT_RETRY_MS = 100;
export const SEAT_ATTEMPTS = 8;
/**
 * Seat entry is a discrete request. Keeps its original CAS and operation id, and repeats it only
 * while the server says that its power solve is too old. `powered` is asked before each repeat.
 * Only a seated pilot sees the solve tick, so this waits by time.
 */
export async function enterOnFreshPower(
  enter: () => Promise<unknown>,
  powered: () => boolean,
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await enter();
    } catch (error) {
      if (!isStalePower(error) || attempt >= SEAT_ATTEMPTS || !powered())
        throw error;
      await new Promise((resolve) => setTimeout(resolve, SEAT_RETRY_MS));
      if (!powered()) throw error;
    }
  }
}
