const keyOf = (characterId: string) =>
  "sidereal.target-window.v1:" + characterId;

/** Whether a player wants the whole window of a target in flight, or only its card. Kept in this
 * browser for each character. */
export function targetWindowChoice(character: () => string | undefined) {
  const kept = new Map<string, boolean>();
  return {
    read() {
      const id = character() ?? "";
      let whole = kept.get(id);
      if (whole === undefined) {
        try {
          whole = !!id && localStorage.getItem(keyOf(id)) === "whole";
        } catch {
          whole = false;
        }
        kept.set(id, whole);
      }
      return whole;
    },
    save(whole: boolean) {
      const id = character() ?? "";
      kept.set(id, whole);
      if (!id) return;
      try {
        localStorage.setItem(keyOf(id), whole ? "whole" : "card");
      } catch {
        // Storage is blocked: it is remembered until the page closes.
      }
    },
  };
}
