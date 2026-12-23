/** Request third person once when entry is accepted. Graphics installation gates
 * disclosure separately; the first ready frame must already have its final view.
 * Later ship edits preserve the player's chosen deck/flight preference. A step
 * from a docked ship onto a station is an entry too: a station on foot has no
 * outside view. */
export function createDeckViewRestoration() {
  let aboard = false,
    station: string | undefined;
  return (
    acceptedKey: string | undefined,
    stationId?: string,
  ): boolean | undefined => {
    if (acceptedKey === undefined) {
      aboard = false;
      station = undefined;
      return false;
    }
    const entering =
      !aboard || (stationId !== undefined && stationId !== station);
    aboard = true;
    station = stationId;
    return entering ? true : undefined;
  };
}

/** Shown to somebody on foot in a station who asks for the outside view. */
export const OUTSIDE_VIEW_HINT = {
  title: "The outside view needs a helm",
  lines: [],
  seconds: 4,
};

/** What a press on the view switch does, from any input. The outside view comes
 * from a place with sensors, so there is none for a person on foot in a
 * station, also not for its owner. */
export function viewSwitch(input: {
  canDeck: boolean;
  blocked: boolean;
  onStation: boolean;
}): "switch" | "hint" | undefined {
  if (!input.canDeck || input.blocked) return;
  return input.onStation ? "hint" : "switch";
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
