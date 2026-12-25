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

/** What the server says about the place somebody occupies. */
export interface OutsideViewInput {
  /** In the pilot seat of the ship. */
  atHelm: boolean;
}

/** The places that show the outside view. Anywhere else one could not act on
 * what it shows, nor move. Turret computers and the console of a station join
 * this list later. */
const OUTSIDE_VIEW_PLACES: readonly {
  id: string;
  occupied: (input: OutsideViewInput) => boolean;
}[] = [{ id: "helm", occupied: ({ atHelm }) => atHelm }];

export const allowsOutsideView = (input: OutsideViewInput) =>
  OUTSIDE_VIEW_PLACES.some(({ occupied }) => occupied(input));

/** Answers a click on the button of the outside view, for anybody else. The key
 * stays silent on foot, like every key that only works at the helm. */
export const OUTSIDE_VIEW_HINT = {
  title: "Take the helm to see outside",
  lines: [],
  seconds: 4,
};

/** What a press on the view switch does. A spacewalker has one camera only: no
 * deck to switch from, so nothing happens. */
export function viewSwitch(input: {
  /** A key or gamepad button, or the button on the screen. */
  from: "key" | "click";
  canDeck: boolean;
  blocked: boolean;
  allowed: boolean;
}): "switch" | "hint" | undefined {
  if (!input.canDeck || input.blocked) return;
  if (input.allowed) return "switch";
  return input.from === "click" ? "hint" : undefined;
}

/** Whether the outside view has to close: its place was left, for any reason.
 * Without an accepted deck (spacewalk, loading, disconnect) there is none to
 * go back to; `createDeckViewRestoration` opens the next one. */
export const closesOutsideView = (input: {
  accepted: boolean;
  deckView: boolean;
  allowed: boolean;
}) => input.accepted && !input.deckView && !input.allowed;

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
