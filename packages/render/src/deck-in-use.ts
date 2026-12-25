/** Which deck the picture stands on, and whether another visit may start from it again. */
export function createDeckInUse<Deck>() {
  let shown: Deck | undefined, untouched: Deck | undefined;
  return {
    show(deck: Deck) {
      shown = untouched = deck;
    },
    /** The owner moved furniture: this deck stays in the picture, but is no longer as it was built. */
    furnishingsMoved() {
      untouched = undefined;
    },
    leave() {
      shown = untouched = undefined;
    },
    get shown() {
      return shown;
    },
    /** As built: it may be parked and shown again to a visitor of the same input. */
    get untouched() {
      return untouched;
    },
    /** Rooms that were made out of view come onto this deck, or are thrown away when nobody waits for
     * them any more. */
    receive(rooms: { drop(): void }, wanted: boolean): Deck | undefined {
      if (wanted && shown) return shown;
      rooms.drop();
    },
  };
}
