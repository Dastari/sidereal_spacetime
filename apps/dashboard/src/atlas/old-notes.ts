export const ATLAS_DRAFT_PREFIX = "sidereal.atlas.drafts.v1.";

// Export original strings, even when an interrupted save left malformed JSON.
// Never read unrelated keys (including sign-in data on the same origin).
export function oldNotes(storage: Pick<Storage, "length" | "key" | "getItem">) {
  const notes: Record<string, string> = {};
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (
      !key ||
      !(
        key.startsWith(ATLAS_DRAFT_PREFIX) ||
        key.startsWith("sidereal.prefab.draft.v1:") ||
        key === "sidereal.definitions.edits.v1"
      )
    )
      continue;
    const original = storage.getItem(key);
    if (original !== null) notes[key] = original;
  }
  return notes;
}
