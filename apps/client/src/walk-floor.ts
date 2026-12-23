/** Tells the server on which floor the walk commands after this one are made (world walk-floor.ts).
 * Once for each change: a ship at a berth is turned against the station, and the server turns the
 * commands that were still on their way. It must be offered before the first command made there. */
export function createWalkFloor<T extends object>(options: {
  now: () => number;
  tell: (connection: T, floorId: string) => Promise<unknown>;
}) {
  type Told = {
    connection: T;
    characterId: string;
    floorId: string;
    tries: number;
    /** After a refusal: ask again from then on. */
    again?: number;
  };
  let told: Told | undefined;
  return {
    offer(connection: T, characterId: string, floorId: string | undefined) {
      if (!floorId) return;
      const known =
        told?.connection === connection &&
        told.characterId === characterId &&
        told.floorId === floorId;
      if (known) {
        if (told!.again === undefined || options.now() < told!.again) return;
        // For example a review ship, which is no floor of the world.
        if (told!.tries >= 8) return;
      }
      const next: Told = {
        connection,
        characterId,
        floorId,
        tries: known ? told!.tries + 1 : 1,
      };
      told = next;
      // The person may already stand somewhere else: refused, and told again soon.
      options.tell(connection, floorId).catch(() => {
        next.again = options.now() + 250;
      });
    },
  };
}
