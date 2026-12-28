import { PLAYER_ACTIONS, type ActionId } from "./actions";

const NAME = "sidereal-known-keys";
/** Pressed so often, a key needs no words any more. */
const TWICE = 2;
/** The keys this player has used, kept in this browser. A hint stands beside a job only while its key
 * is new to them. */
export function createKnownKeys(
  store: Pick<Storage, "getItem" | "setItem"> | undefined,
) {
  const uses = new Map<ActionId, number>();
  try {
    for (const id of (store?.getItem(NAME) ?? "").split(" "))
      if (id in PLAYER_ACTIONS) uses.set(id as ActionId, TWICE);
  } catch {
    // Without a store it is learned again next time.
  }
  const known = (id: ActionId) => (uses.get(id) ?? 0) >= TWICE;
  return {
    /** True when this press made it known. */
    use(id: ActionId) {
      if (known(id)) return false;
      uses.set(id, (uses.get(id) ?? 0) + 1);
      if (!known(id)) return false;
      try {
        store?.setItem(NAME, [...uses.keys()].filter(known).join(" "));
      } catch {
        // As above.
      }
      return true;
    },
    /** Of keys that belong together, such as those to walk, half of them are enough. */
    learned: (ids: readonly ActionId[]) =>
      ids.filter(known).length * 2 >= ids.length,
  };
}
