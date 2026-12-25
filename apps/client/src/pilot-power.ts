/** The server is only behind: the pilot still holds the controls, so the current controls
 * may be sent again after the next power solve. A refused seat is never in this list. */
const SERVER_BEHIND = [
  "Ship power state is stale; wait for the next server power tick",
  "Steering command arrived too late; send the current controls again",
];
const said = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^SenderError: /,
    "",
  );
export const isStalePower = (error: unknown) =>
  SERVER_BEHIND.includes(said(error));
/** A hit: the ship's systems are worked out anew, the pilot keeps the seat. */
export const isDamageUpdate = (error: unknown) =>
  said(error) === "Ship systems recalculating after damage";

/** The command came from somebody who does not sit at the helm (any more). */
export const isSeatRefused = (error: unknown) =>
  said(error) === "Occupy the control station to pilot";
/** So long the page waits for the news that the seat is gone before it calls that an error. */
export const SEAT_NEWS_MS = 1000;

/** Two world steps: long enough for a server that is behind to solve power again. */
export const SEAT_RETRY_MS = 100;
export const SEAT_ATTEMPTS = 8;
/**
 * For discrete requests: seat entry, which keeps its original CAS and operation id, and the orders
 * from the helm. Repeats only while the server says that it is behind. `powered` is asked before each repeat.
 * Nobody is sent the time of every solve, so this waits by time.
 */
export async function enterOnFreshPower(
  enter: () => Promise<unknown>,
  powered: () => boolean,
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await enter();
    } catch (error) {
      if (
        !(isStalePower(error) || isDamageUpdate(error)) ||
        attempt >= SEAT_ATTEMPTS ||
        !powered()
      )
        throw error;
      await new Promise((resolve) => setTimeout(resolve, SEAT_RETRY_MS));
      if (!powered()) throw error;
    }
  }
}

/** One press, such as fire at will or run dark: a server that is behind is asked once more, quietly. */
export async function pressOnFreshPower(press: () => Promise<unknown>) {
  try {
    return await press();
  } catch (error) {
    if (!isStalePower(error)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 3 * SEAT_RETRY_MS));
    return press();
  }
}
