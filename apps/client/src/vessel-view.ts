/** Request third person once when entry is accepted. Graphics installation gates
 * disclosure separately; the first ready frame must already have its final view.
 * Later ship edits preserve the player's chosen deck/flight preference. */
export function createDeckViewRestoration() {
  let aboard = false;
  return (acceptedKey: string | undefined): boolean | undefined => {
    if (acceptedKey === undefined) {
      aboard = false;
      return false;
    }
    const entering = !aboard;
    aboard = true;
    return entering ? true : undefined;
  };
}

/** ownEvaBody can clear before the separately filtered location/instance rows
 * arrive. Hold the camera across that interval, without claiming deck access. */
export function awaitingDeckPresentation(input: {
  connected: boolean;
  shipId: string | undefined;
  hasEva: boolean;
  interiorReady: boolean;
}) {
  return (
    input.connected && !!input.shipId && !input.hasEva && !input.interiorReady
  );
}

/** Only a character observed without a ship is waiting for its first deck.
 * Returning from EVA or updating an installed vessel is already in-world. */
export function assignmentPresentation(
  waitingFor: string | undefined,
  actor: { id: string; shipId: string } | undefined,
  awaitingInterior: boolean,
  failed: boolean,
) {
  if (!actor) return {};
  if (!actor.shipId) return { waitingFor: actor.id };
  if (waitingFor !== actor.id || !awaitingInterior) return {};
  return {
    waitingFor,
    notice: failed
      ? { title: "Deck unavailable", lines: ["Reconnect to reload the ship."] }
      : {
          title: "Boarding ship",
          lines: ["Loading the deck and its fittings…"],
        },
  };
}
