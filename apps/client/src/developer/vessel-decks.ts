import type { PaletteCommand } from "@sidereal/canvas-ui/kit";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { topDeck, type VesselDeckCommand } from "@sidereal/sim/vessel-draft";

/** Deck numbers shown to designers start at one. No equipment or services
 * are copied, and picking a deck never writes the draft. */
export function chooseDeck(
  doc: ShipPrefabDocumentV1,
  choose: (title: string, rows: readonly PaletteCommand[]) => void,
  edit: (index: number) => void,
  change: (command: VesselDeckCommand) => void,
) {
  const roof = topDeck(doc);
  const full = roof >= 7 ? "Eight decks already" : undefined;
  const decks = doc.decks.map(({ index }) => {
    const rooms = doc.rooms.filter((r) => r.deck === index).length;
    const tiles = doc.volumes
      .filter((v) => v.deck === index && v.kind === "hull")
      .reduce((n, v) => n + v.tiles.length, 0);
    return {
      index,
      label: index ? "Deck " + (index + 1) : "Deck 1 · Main",
      detail:
        tiles + " hull tiles · " + rooms + (rooms === 1 ? " room" : " rooms"),
    };
  });
  const menu = () =>
    choose("Design decks · only deck 1 is playable", [
      ...decks.map(({ label, index, detail }) => ({
        id: "edit-" + index,
        label,
        detail,
        group: "Edit on the 3D bench",
        run: () => edit(index),
      })),
      {
        id: "bridge",
        group: "Change the design",
        label: "Add upper bridge",
        detail: "Find a clear spot on the roof",
        disabledReason: full,
        run: () => change({ do: "deck-add" }),
      },
      {
        id: "copy",
        group: "Change the design",
        label: "Copy a deck",
        detail: "Hull, rooms and inside walls",
        disabledReason: full,
        run: () =>
          choose(
            "Copy to a new top deck",
            decks.map(({ index, label, detail }) => ({
              id: "copy-" + index,
              label,
              detail,
              run: () => change({ do: "deck-copy", from: index }),
            })),
          ),
      },
      ...(roof
        ? [
            {
              id: "remove",
              group: "Change the design",
              label: "Remove top deck",
              detail: "Deck " + (roof + 1),
              run: () =>
                choose("Remove deck " + (roof + 1) + " and its rooms?", [
                  { id: "back", label: "Keep deck", run: menu },
                  {
                    id: "confirm",
                    label: "Remove deck " + (roof + 1),
                    run: () => change({ do: "deck-remove", index: roof }),
                  },
                ]),
            },
          ]
        : []),
    ]);
  menu();
}
