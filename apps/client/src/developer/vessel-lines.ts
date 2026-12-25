/**
 * Under the floor of a ship design (#876, #188): the pipes and cables that every ship built from it runs on.
 * The window, the map and the rules are those of a player at the console of their own ship; here every line
 * is a step of the draft, with the undo of the draft.
 */
import {
  createComponentControlWindow,
  type ControlEntry,
} from "@sidereal/canvas-ui/component-control";
import { nameText } from "@sidereal/canvas-ui/kit";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { readControl, sortControl } from "@sidereal/sim/component-control";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import { feedthroughLines, roomsOfLine } from "@sidereal/sim/service-laying";
import {
  channelToServiceNetworkKind,
  derivePrefabServiceEndpoints,
} from "@sidereal/sim/ship-service-routes";
import {
  designLines,
  editDesignLines,
  type VesselLineCommand,
} from "@sidereal/sim/vessel-lines";
import { numbered } from "../component-control-aboard";
import {
  shipDecks,
  shipRisers,
  shipRuns,
  type ControlReadings,
} from "../component-control-ship";

/** What a design says about its machines and lines. */
export function designControl(
  doc: ShipPrefabDocumentV1,
  { revision }: PrefabComponentCatalog,
): ControlReadings {
  const plan = designLines(doc, revision),
    { endpoints } = derivePrefabServiceEndpoints(doc, revision),
    places = new Map(endpoints.map((e) => [e.nodeId, e])),
    defs = new Map(
      shipComponentCatalogFor(revision).components.map((d) => [d.id, d]),
    ),
    names = numbered(
      doc.mounts.flatMap(({ id, component }) => {
        const def = defs.get(component);
        return def ? [[`mount:${id}`, def.name] as const] : [];
      }),
    );
  const toShip = prefabToShipMetres(doc),
    rooms = doc.rooms.map(({ rect: [x0, y0, x1, y1], label, deck }) => {
      const [a, b] = [toShip([x0, y0]), toShip([x1, y1])];
      return {
        ...{ label, deck },
        rect: [
          ...[Math.min(a[0], b[0]), Math.min(a[1], b[1])],
          ...[Math.max(a[0], b[0]), Math.max(a[1], b[1])],
        ] as [number, number, number, number],
      };
    }),
    runs = shipRuns(plan).map((run) => ({
      ...run,
      under: roomsOfLine(
        run.points,
        rooms.filter(({ deck }) => run.deck === `deck-${deck}`),
      )
        .map(({ label }) => label)
        .join(", "),
    }));
  const entries = readControl(
    revision,
    doc.mounts.flatMap(({ id, component }) => {
      const name = names.get(`mount:${id}`);
      return name
        ? [
            {
              ...{ id: `mount:${id}`, component, name },
              ...{ on: true, destroyed: false },
            },
          ]
        : [];
    }),
    [...runs, ...feedthroughLines(plan)],
    true,
  ).map((reading): ControlEntry => {
    const place = places.get(reading.id);
    return {
      ...reading,
      on: true,
      at: place && [place.x, place.y],
      deck: place?.deckId,
    };
  });
  return {
    ...{ title: "Under the floor", alerts: [], meters: [], breakers: [] },
    entries: sortControl(entries),
    decks: shipDecks(doc, new Set(endpoints.map((e) => e.deckId))),
    runs,
    risers: shipRisers(plan),
  };
}
const NO_LINE = /^No .* reaches it$/;
const dark = ({ entries }: ControlReadings) =>
  entries.flatMap(({ id, name, missing }) => {
    const why = missing.find((m) => NO_LINE.test(m));
    return why ? [{ id, name, why }] : [];
  });
const found = new WeakMap<ShipPrefabDocumentV1, ReturnType<typeof dark>>();
/** Machines that need something that no line brings. The standard lines leave out none. */
export function unjoined(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  if (!doc.serviceLines) return [];
  const known = found.get(doc) ?? dark(designControl(doc, catalog));
  found.set(doc, known);
  return known;
}

/** Undefined for the document: the draft is gone, and the window with it. */
export function createDesignLines(host: {
  document: () => ShipPrefabDocumentV1 | undefined;
  catalog: PrefabComponentCatalog;
  busy: () => boolean;
  /** Where the rooms of developer mode are drawn, between its two bars. */
  bounds: () => { x: number; y: number; w: number; h: number };
  /** One more step of the draft, and the design with it. */
  step: (command: VesselLineCommand, next: ShipPrefabDocumentV1) => void;
  /** What to say of lines that somebody laid. */
  laid?: (doc: ShipPrefabDocumentV1) => string;
  /** The last step of the draft, when it was one on the lines. */
  undo: () => (() => void) | undefined;
  close: () => void;
  changed: () => void;
}) {
  let read: { doc: ShipPrefabDocumentV1; state: ControlReadings } | undefined,
    refusal: { doc: ShipPrefabDocumentV1; text: string } | undefined;
  const does = (command: VesselLineCommand) => {
    const doc = host.document();
    if (!doc || host.busy()) return;
    // The server decides; this only says at once what it would refuse.
    const done = editDesignLines(doc, command, host.catalog);
    refusal =
      "refusal" in done
        ? { doc, text: done.refusal }
        : void host.step(command, done.document);
    host.changed();
  };
  return createComponentControlWindow(
    () => {
      const doc = host.document()!;
      if (read?.doc !== doc)
        read = { doc, state: designControl(doc, host.catalog) };
      const { state } = read,
        [first, ...more] = dark(state);
      return {
        ...state,
        ...{ ready: true, error: "", pending: host.busy() ? "lines" : "" },
        laying: {
          active: true,
          changed: false,
          canUndo: !!host.undo(),
          refusal: refusal?.doc === doc ? refusal.text : undefined,
          note: first
            ? {
                bad: true,
                text: `${nameText(first.name)}: ${first.why}${more.length ? `, and ${more.length} more` : ""}`,
              }
            : {
                bad: false,
                text: doc.serviceLines
                  ? (host.laid?.(doc) ??
                    "Ships of this design run on these lines")
                  : "The standard lines. They follow every change of the ship",
              },
        },
      };
    },
    {
      close: host.close,
      flip: () => {},
      lay: {
        start: () => {},
        cancel: host.close,
        undo: () => host.undo()?.(),
        standard: () => does({ do: "standard-lines" }),
        remove: (id) => does({ do: "take-line", id }),
        add({ channel, from, to, corners }) {
          const kind = channelToServiceNetworkKind(channel);
          if (kind)
            does({
              ...{ do: "lay-line", kind, from, to },
              corners: corners.map(([x, y]) => [x, y]),
            });
        },
      },
    },
    { page: "Lines", only: true, bounds: host.bounds },
  );
}
