import { SenderError } from "spacetimedb/server";
import {
  readShipPrefab,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1 as Doc,
} from "@sidereal/content/ship-prefab";
import {
  addDraftDeck,
  copyDraftDeck,
  removeTopDeck,
  mergeDeck,
  projectDeck,
  topDeck,
  UPPER_DECK_PROFILE,
  vesselStepWords,
} from "@sidereal/sim/vessel-draft";
import {
  DEVELOPER_PROFILE,
  editVessel,
  readVesselCommands,
} from "@sidereal/sim/vessel-edit";

const refuse = (message: string): never => {
  throw new SenderError(message);
};

/** Work on a local deck. Keep the main deck's equipment and all other decks
 * out of both the bench's coordinate tests and its write set. */
export function changeDeck(
  before: Doc,
  given: unknown,
  catalog: PrefabComponentCatalog,
  again: boolean,
) {
  const c = Array.isArray(given) && given.length === 1 ? given[0] : undefined;
  const roof = topDeck(before);
  if (c?.do === "deck-restore") {
    if (!again) return refuse("Only undo can restore a removed deck");
    const { decks, volumes, rooms, edges } = c;
    return {
      document: readShipPrefab({ ...before, decks, volumes, rooms, edges }),
      commands: [c],
      undo: [],
      words: "Restored the top deck",
    };
  }
  if (c?.do === "deck-remove") {
    if (!roof || c.index !== roof || before.authoredGameplay)
      return refuse("Only the top deck above the main deck can be removed");
    const { decks, volumes, rooms, edges } = before;
    return {
      document: removeTopDeck(before),
      commands: [{ do: c.do, index: roof }],
      undo: [{ do: "deck-restore", decks, volumes, rooms, edges }],
      words: "Removed deck " + (roof + 1),
    };
  }
  if (c?.do === "deck-add" || c?.do === "deck-copy") {
    const copy = c.do === "deck-copy";
    const next = copy
      ? copyDraftDeck(before, c.from)
      : addDraftDeck(before, catalog);
    if (next === before)
      return refuse(
        roof >= 7
          ? "A design can have up to eight decks"
          : copy
            ? "Cannot copy that deck within the design limits"
            : "No clear roof space for a bridge within the design limits",
      );
    return {
      document: readShipPrefab(next),
      commands: [copy ? { do: c.do, from: c.from } : { do: c.do }],
      undo: [{ do: "deck-remove", index: roof + 1 }],
      words: copy
        ? "Copied deck " + (c.from + 1) + " to deck " + (roof + 2)
        : "Added a bridge on deck " + (roof + 2),
    };
  }
  const upper = c?.do === "deck-edit";
  const index = upper ? c.index : 0;
  if (upper && (!index || !before.decks.some((d) => d.index === index)))
    return refuse("Choose an existing upper deck");
  const commands = readVesselCommands(upper ? c.commands : given);
  if (
    upper &&
    !again &&
    commands.some(
      (step) =>
        ![
          "hull-add",
          "hull-remove",
          "wall",
          "room-stamp",
          "room-move",
          "room-remove",
        ].includes(step.do),
    )
  )
    return refuse(
      "Only hull, room and wall tools are available above the main deck",
    );
  const local = projectDeck(before, index);
  const done = editVessel(local, commands, {
    catalog,
    profile: upper ? UPPER_DECK_PROFILE : DEVELOPER_PROFILE,
  });
  if (!done.ok) return refuse(done.problems.map(({ text }) => text).join("; "));
  if (
    upper &&
    (done.document.mounts.length ||
      done.document.fixtures?.length ||
      done.document.logic)
  )
    return refuse("Equipment belongs on the main deck");
  const document = mergeDeck(before, index, { doc: done.document }).doc;
  // Rewriting an id on collision would invalidate the inverse edit.
  if (roof) {
    const slice = projectDeck(document, index);
    for (const key of ["volumes", "rooms", "edges"] as const)
      if (slice[key].some((row, i) => row.id !== done.document[key][i].id))
        return refuse("That name is in use on another deck");
    readShipPrefab(document);
  }
  const wrap = (steps: typeof commands) =>
    upper ? [{ do: "deck-edit", index, commands: steps }] : steps;
  return {
    document,
    commands: wrap(commands),
    undo: wrap(done.undo),
    words:
      (upper ? "Deck " + (index + 1) + " · " : "") +
      vesselStepWords(local, commands, catalog),
  };
}
