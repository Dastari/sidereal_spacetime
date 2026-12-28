/** Wall buttons and skylights of a ship design (#2475): each press is one step of the draft. */
import {
  createFittingsWindow,
  type FittingsState,
} from "@sidereal/canvas-ui/fittings-window";
import { nameText } from "@sidereal/canvas-ui/kit";
import { NORMAL_VECTOR } from "@sidereal/content/construction-grammar";
import {
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import {
  buttonDoors,
  buttonPlaceAt,
  editFittings,
  shutIn,
  SKYLIGHT_SIZES,
  type VesselFittingCommand,
  wallButtons,
} from "@sidereal/sim/vessel-fittings";
import { shipDecks } from "../component-control-ship";

type Point = readonly [number, number];
export function fittingsOf(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): Omit<FittingsState, "busy" | "canUndo" | "refusal"> {
  const toShip = prefabToShipMetres(doc),
    [deck] = shipDecks(doc, ["deck-0"]),
    names = (text: string) =>
      text
        .split(" and ")
        .map((part) => nameText(part))
        .join(" and ");
  const shut = shutIn(doc, catalog);
  return {
    areas: [
      ...deck!.areas,
      ...doc.rooms
        .filter((r) => r.deck === 0)
        .map(({ id, label, rect: [x0, y0, x1, y1] }) => ({
          ...{ id: `room-${id}`, name: nameText(label) },
          // "Wash" stands in a washroom of two metres, where the whole word has no place (#2528).
          short: nameText(label)
            .split(" ")[0]!
            .replace(/(?<=.)room$/i, ""),
          loops: [
            [
              toShip([x0, y0]),
              toShip([x1, y0]),
              toShip([x1, y1]),
              toShip([x0, y1]),
            ],
          ],
        })),
    ],
    walls: deck!.walls ?? [],
    buttons: wallButtons(doc, catalog).map(({ at, normal, ...b }) => {
      const [nx, ny] = NORMAL_VECTOR[normal],
        [x, y] = toShip(at),
        [ix, iy] = toShip([at[0] + nx, at[1] + ny]);
      return {
        ...{ id: b.id, name: nameText(b.name), doors: b.doors },
        ...{ at: [x, y], into: [ix - x, iy - y] },
        ...(b.airlock && {
          fixed: "Use Airlock wiring to change or disconnect this button.",
        }),
      };
    }),
    doors: buttonDoors(doc, catalog).map((d) => ({
      ...{ id: d.id, name: names(d.name), refusal: d.refusal },
      ...{ a: toShip([...d.a]), b: toShip([...d.b]) },
    })),
    skylights: doc.skylights.map(({ id, at, size }) => {
      const [a, b] = [
        toShip(at),
        toShip([at[0] + size[0], at[1] + size[1]]),
      ] as const;
      return {
        id,
        box: [
          ...[Math.min(a[0], b[0]), Math.min(a[1], b[1])],
          ...[Math.max(a[0], b[0]), Math.max(a[1], b[1])],
        ] as [number, number, number, number],
      };
    }),
    warning: shut && {
      title: `Shut from ${nameText(shut.room)}`,
      detail: `Nobody in ${nameText(shut.room)} can open the door between ${names(shut.door)}. Add a button there.`,
    },
  };
}

/** Undefined for the document: the draft is gone, and the window with it. */
export function createDesignFittings(host: {
  document: () => ShipPrefabDocumentV1 | undefined;
  catalog: PrefabComponentCatalog;
  busy: () => boolean;
  bounds: () => { x: number; y: number; w: number; h: number };
  /** One more step of the draft. */
  step: (command: VesselFittingCommand) => void;
  undo: () => (() => void) | undefined;
  close: () => void;
  changed: () => void;
}) {
  const { catalog } = host;
  let read:
      | { doc: ShipPrefabDocumentV1; state: ReturnType<typeof fittingsOf> }
      | undefined,
    refusal: { doc: ShipPrefabDocumentV1; text: string } | undefined;
  const does = (
    make: (doc: ShipPrefabDocumentV1) => VesselFittingCommand | string,
  ) => {
    const doc = host.document();
    if (!doc || host.busy()) return;
    const command = make(doc),
      // The server decides; this only says at once what it would refuse.
      wrong =
        typeof command === "string"
          ? command
          : ((done) => "refusal" in done && done.refusal)(
              editFittings(doc, command, catalog),
            );
    refusal = wrong ? { doc, text: wrong } : undefined;
    if (!wrong && typeof command !== "string") host.step(command);
    host.changed();
  };
  /** Metres on the map to metres of the design. */
  const toDesign = (doc: ShipPrefabDocumentV1, [x, y]: Point): Point => {
    const [ox, oy] = prefabOrigin(doc);
    return [y + ox, oy - x];
  };
  const NO_WALL = "No wall for a button there. Press closer to a wall";
  /** The skylight whose middle is there. */
  const corner = ([x, y]: Point, [w, d]: Point): [number, number] => [
    Math.round(x - w / 2),
    Math.round(y - d / 2),
  ];
  return createFittingsWindow(
    () => {
      const doc = host.document()!;
      if (read?.doc !== doc) read = { doc, state: fittingsOf(doc, catalog) };
      return {
        ...read.state,
        ...{ busy: host.busy(), canUndo: !!host.undo() },
        refusal: refusal?.doc === doc ? refusal.text : undefined,
      };
    },
    {
      close: host.close,
      undo: () => host.undo()?.(),
      addButton: (at) =>
        does((doc) => {
          const place = buttonPlaceAt(doc, toDesign(doc, at), catalog);
          if (!place) return NO_WALL;
          // The nearest door that it can open is what somebody most likely means.
          const [door] = buttonDoors(doc, catalog)
            .filter((d) => !d.refusal)
            .map((d) => ({
              id: d.id,
              far: Math.hypot(d.at[0] - place.at[0], d.at[1] - place.at[1]),
            }))
            .sort((a, b) => a.far - b.far);
          return { do: "add-button", ...place, doors: door ? [door.id] : [] };
        }),
      moveButton: (id, at) =>
        does((doc) => {
          const place = buttonPlaceAt(doc, toDesign(doc, at), catalog);
          return place ? { do: "move-button", id, ...place } : NO_WALL;
        }),
      buttonDoors: (id, doors) =>
        does(() => ({ do: "button-doors", id, doors })),
      takeButton: (id) => does(() => ({ do: "take-button", id })),
      addSkylight: (at) =>
        does((doc) => {
          const size = SKYLIGHT_SIZES[0]!,
            spot = corner(toDesign(doc, at), size);
          return { do: "add-skylight", at: spot, size: [size[0], size[1]] };
        }),
      moveSkylight: (id, at) =>
        does((doc) => {
          const old = doc.skylights.find((s) => s.id === id);
          return old
            ? {
                do: "move-skylight",
                id,
                at: corner(toDesign(doc, at), old.size),
                size: old.size,
              }
            : "That skylight is gone";
        }),
      turnSkylight: (id) =>
        does((doc) => {
          const old = doc.skylights.find((s) => s.id === id);
          if (!old) return "That skylight is gone";
          const [w, d] = old.size;
          return {
            do: "move-skylight",
            id,
            at: corner([old.at[0] + w / 2, old.at[1] + d / 2], [d, w]),
            size: [d, w],
          };
        }),
      takeSkylight: (id) => does(() => ({ do: "take-skylight", id })),
    },
    { bounds: host.bounds },
  );
}
