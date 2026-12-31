/**
 * What the things on a ship and outside of one offer to a character (#864):
 * seats and beds, the helm, wall buttons, crates, lights, equipment and things
 * on the floor. Reach and access come from the server's own rows where it sends
 * them, and it checks every request again. Everything is in the frame of the
 * ship the picture is drawn from.
 */
import { DOOR_BUTTON_REACH_M } from "@sidereal/sim/station-ways";
import { HELM_REACH_M } from "@sidereal/sim/construction-pilot";
import { liftGoodsOffers } from "./crew-carry";
import type { ObjectDetailsState } from "@sidereal/canvas-ui";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  COMMAND_POST,
  PILOT_CHAIR,
  prefabOrigin,
  prefabPilotChair,
} from "@sidereal/content/ship-prefab";
import type { InteractionRow } from "@sidereal/net";
import { shipToWorld, worldToShip, type ShipPose } from "@sidereal/sim/eva";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "@sidereal/sim/cargo-containers";
import { cannotFlyYet } from "@sidereal/sim/ship-new";
import type { HullButton } from "@sidereal/sim/structure/from-ship";
import type { FireSceneRow } from "@sidereal/sim/ship-fire";
import type { ActionVerb } from "@sidereal/sim/object-actions";
import {
  inKeyOrder,
  type StorageShortcut,
} from "@sidereal/sim/storage-shortcuts";
import {
  planRectToShip,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";
import { ammoStoreMount } from "@sidereal/sim/ship-ammo-store";
import { shipSeatPose } from "@sidereal/sim/prefab-seats";
import { isScreenIdBroken } from "@sidereal/sim/broken-screens";
import { shipPageScreens } from "@sidereal/sim/page-screens";
import {
  inChamber,
  LOGIC_PANEL_HEIGHT_M,
  LOGIC_PANEL_REACH_M,
  type ShipLogicModel,
} from "@sidereal/sim/ship-logic-model";
import {
  placedName,
  prefabStorageSocketKey,
  type PrefabShipBinding,
} from "./container-selection";
import { doorPanelAction, type EvaAction } from "./eva";
import {
  boxAt,
  boxGapM,
  ownSeatObject,
  type TipBox,
  type TipObject,
  type TipOffer,
} from "./object-tip";
import { interactionAction, interactionOffer } from "./objects";
import {
  HAND_START,
  PREFAB_OBJECT_PREFIX,
  prefabObjectName,
} from "./prefab-objects";
import { screenPanelFor } from "./page-screens";
import type { LineStore } from "./station-factory";
import { REFILL_SUIT_PROPELLANT } from "./suit-propellant";

export const HELM_OBJECT = PREFAB_OBJECT_PREFIX + "mount:helm";
const helmObjects = new WeakMap<PrefabShipBinding, string>();
/** What one takes the helm at: the chair in front of the console, or the console itself. */
export function helmObject(ship: PrefabShipBinding | undefined) {
  if (!ship) return HELM_OBJECT;
  let id = helmObjects.get(ship);
  if (!id) {
    const chair = prefabPilotChair(ship.doc, ship.catalog);
    const drawn =
      chair &&
      prefabShipObjects(ship.doc, ship.catalog, ship.furnishings).find(
        (o) =>
          o.designId === PILOT_CHAIR &&
          Math.abs((o.min[0] + o.max[0]) / 2 - chair.at[0]) < 1e-6 &&
          Math.abs((o.min[1] + o.max[1]) / 2 - chair.at[1]) < 1e-6,
      );
    id = drawn ? PREFAB_OBJECT_PREFIX + drawn.id : HELM_OBJECT;
    helmObjects.set(ship, id);
  }
  return id;
}
/** Everything on a deck that has no reach of its own (m). */
const REACH_M = 1.8;
function manageLock(id: string, name?: string): TipOffer {
  return {
    id: "manage-lock",
    label: "Lock",
    ...(name && { object: name }),
    verb: "button",
    distanceM: 0,
    reachM: REACH_M,
    clickOnly: true,
    run: { kind: "lock", id },
  };
}
/** Furniture is moved from a step further away (m). */
const ARRANGE_REACH_M = 3;

/** The server says whether it can be done. Without its yes, the distance tells
 * whether it is too far away or whether something stands between. */
const granted = (ok: boolean, distanceM: number, reachM = REACH_M) =>
  ok ? { distanceM: 0, reachM } : { distanceM, reachM, blocked: true };

/** Going closer does not open it. */
const NOT_YOURS = {
  distanceM: 0,
  blocked: false,
  refusal: "Not your ship",
};

/** What a friend with the right to the cargo reads at the clothes of the owner. */
const OWNERS_ONLY = { ...NOT_YOURS, refusal: "Only for the owner of the ship" };

/** What the large crates of a line offer. `reachable`: the server says it can be opened now.
 * Out of reach the pointer still finds them, and says so (#1732). */
export const lineStoreTips = (
  stores: Iterable<LineStore>,
  at: { x: number; y: number },
  reachable?: (containerId: string) => boolean,
): TipObject[] =>
  [...stores].map(({ id, containerId, name, box }) => {
    const open = !!reachable?.(containerId);
    return {
      ...{ id, name, box, quiet: !open },
      offers: [
        {
          id: "open-storage",
          verb: "crate",
          label: "Open",
          object: name,
          ...granted(open, boxGapM(box, at.x, at.y)),
          run: open
            ? { kind: "container", id: containerId }
            : { kind: "object", action: "open-storage" },
        },
      ],
    };
  });

const boxes = new WeakMap<PrefabShipBinding, Map<string, TipBox>>();
/** The boxes of the placed things of a ship, by the id the picture knows. */
export function shipObjectBoxes(ship: PrefabShipBinding) {
  let of = boxes.get(ship);
  if (!of) {
    const [ox, oy] = prefabOrigin(ship.doc);
    of = new Map(
      prefabShipObjects(ship.doc, ship.catalog, ship.furnishings).map((o) => [
        PREFAB_OBJECT_PREFIX + o.id,
        [
          -(o.max[1] - oy),
          o.min[0] - ox,
          o.min[2],
          -(o.min[1] - oy),
          o.max[0] - ox,
          o.max[2],
        ],
      ]),
    );
    boxes.set(ship, of);
  }
  return of;
}
const names = new WeakMap<PrefabShipBinding, Map<string, string>>();
/** What the card calls a placed thing of the ship, for the tooltip as well. */
function shipObjectName(ship: PrefabShipBinding, id: string) {
  let of = names.get(ship);
  if (!of) names.set(ship, (of = new Map()));
  let name = of.get(id);
  if (name === undefined) {
    const object = id.startsWith(PREFAB_OBJECT_PREFIX)
      ? id.slice(PREFAB_OBJECT_PREFIX.length)
      : undefined;
    name = (object && prefabObjectName(ship.doc, ship.catalog, object)) || "";
    of.set(id, name);
  }
  return name || undefined;
}
const crates = new WeakMap<PrefabShipBinding, Map<string, string>>();
/** The thing that holds a container, by the end of the container's place. */
function crateObjects(ship: PrefabShipBinding) {
  let of = crates.get(ship);
  if (!of) {
    of = new Map();
    for (const id of shipObjectBoxes(ship).keys()) {
      const key = prefabStorageSocketKey(id, ship);
      if (key) of.set(key, id);
    }
    crates.set(ship, of);
  }
  return of;
}

/** The round desk that carries the camera pictures. */
function cameraDesk(
  ship: PrefabShipBinding,
  broken?: ReadonlySet<string>,
) {
  const design = ({ designId }: { designId: string | null }) =>
      designId === COMMAND_POST,
    object = prefabShipObjects(ship.doc, ship.catalog, ship.furnishings).find(
      design,
    ),
    fixture = ship.doc.fixtures?.find(({ design: d }) => d === COMMAND_POST);
  if (!object || !fixture) return undefined;
  const screenId = ["main", "port", "starboard"]
    .map((part) => `${fixture.id}/${part}`)
    .find((id) => !isScreenIdBroken(broken, id));
  return screenId
    ? { id: PREFAB_OBJECT_PREFIX + object.id, slot: `${screenId}:0` }
    : undefined;
}

export interface ShipTipsInput {
  at: { x: number; y: number };
  ship?: PrefabShipBinding;
  /** `<instance>:<deck>:`, how the places of this deck begin. */
  place?: string;
  interactions: readonly InteractionRow[];
  /** The control seat. */
  helm?: { x: number; y: number; taken: boolean };
  /** The character has the helm, or sits or lies somewhere on this ship. */
  sits?: "helm" | "seated";
  /** The wall button in reach. */
  button?: NonNullable<EvaAction>;
  logic?: ShipLogicModel | null;
  /** Rows of a door in the picture, from `doorPanelCommands`. */
  doorButtons?: (
    doorId: string,
  ) => readonly { id: string; label: string; enabled: boolean }[];
  shipId?: string;
  owner?: boolean;
  /** Somebody else's ship: its storage stays shut. */
  foreign?: boolean;
  /** The server cycles the desk's cameras. Crew may lack the plan of the next room. */
  cameras?: boolean;
  /** Screens whose glass is broken now (`screen:<id>` stage 3). */
  brokenScreens?: ReadonlySet<string>;
  /** For a friend with the right to the cargo: does this storage stay with the owner? */
  ownersOnly?: (objectId: string) => boolean;
  /** With a controller there is no pointer: the way the character looks takes its place. */
  byFacing?: boolean;
  /** Extinguisher boards are separate from the prefab furniture. */
  fireScene?: readonly Pick<
    FireSceneRow,
    "kind" | "id" | "x" | "y" | "dx" | "dy"
  >[];
  /** Crates in reach, as the server disclosed them. */
  containers: readonly { id: string; name: string; placedObjectId: string }[];
  /** What one of them does in one press, beside opening it. */
  shortcuts?: (containerId: string) => readonly StorageShortcut[];
  /** Everything stowed, with its place on the deck. */
  cargo: readonly {
    id: string;
    sizeClass: string;
    /** The corner of its footprint, in the plan of the ship. */
    x: number;
    y: number;
    baseZm: number;
    quarterTurns: number;
    sealed?: boolean;
  }[];
  ground: Iterable<{
    id: string;
    definitionId: string;
    quantity: number;
    localX: number;
    localY: number;
    elevationM: number;
    reachable: boolean;
  }>;
  machines: readonly TipObject[];
  /** Reactors at rest within reach. In a dark ship one of them is what the player came for, so
   * it needs no pointing at. */
  reactors?: readonly string[];
  /** The large crates of the lines aboard. */
  stores?: readonly LineStore[];
  /** The crate in the own beam, and where its middle hangs. */
  carried?: { id: string; name: string; x: number; y: number };
  /** Personal tractor beam tooltip offers for a ship cargo crate. */
  tractorOffers?: (crateId: string, distanceM: number) => readonly TipOffer[];
  /** The details of any object: name and the commands that need them. */
  details: (id: string) => ObjectDetailsState | undefined;
}

/** The commands of the details of an object, as offers beside it. */
function detailOffers(
  { actions, distance = 0 }: ObjectDetailsState,
  shut?: typeof NOT_YOURS,
) {
  return actions.flatMap(
    ({
      id,
      label,
      object,
      detail,
      spoken,
      enabled,
      remote,
      why,
    }): TipOffer[] => {
      const offer = (
        verb: ActionVerb,
        rest: Partial<TipOffer> = {},
        reachM = REACH_M,
      ): TipOffer[] => [
        {
          id,
          verb,
          label,
          ...(object !== undefined && { object }),
          ...(detail !== undefined && { detail }),
          ...(spoken !== undefined && { spoken }),
          ...granted(enabled, distance, reachM),
          run: { kind: "object", action: id },
          ...rest,
        },
      ];
      if (id === "open-storage") return offer("crate", enabled ? {} : shut);
      if (id.startsWith("furnishing-"))
        return offer("crate", { clickOnly: true }, ARRANGE_REACH_M);
      if (id === "repair-stock") return offer("crate");
      // Sent over the ship's network, from anywhere aboard.
      if (id === "component-control") return offer("screen");
      if (id.startsWith("repair-bay:"))
        return offer("switch", { distanceM: 0, clickOnly: true });
      // Over the ship's network only for whoever means it: the key stays with what is close by.
      if (remote) return offer("switch", { clickOnly: true });
      if (id.startsWith("switch:") || id.startsWith(HAND_START))
        return offer(
          "switch",
          why ? { distanceM: 0, blocked: false, refusal: why } : {},
        );
      return [];
    },
  );
}

export function shipTips(input: ShipTipsInput): {
  near: TipObject[];
  object(id: string): TipObject | undefined;
} {
  const { at, ship, interactions, helm, sits } = input,
    away = (x: number, y: number) => Math.hypot(x - at.x, y - at.y),
    boxOf = (id: string) => ship && shipObjectBoxes(ship).get(id),
    nameOf = (id: string, name: string) =>
      (ship && shipObjectName(ship, id)) ?? name,
    found = new Map<string, TipObject>();
  const add = (id: string, name: string, box: TipBox, offers: TipOffer[]) => {
    const known = found.get(id);
    if (known)
      found.set(id, { ...known, offers: [...known.offers, ...offers] });
    else found.set(id, { id, name, box, offers });
  };

  // The places of one bed or sofa are one object with a way to use it each.
  const seats = new Map<string, InteractionRow[]>();
  for (const row of interactions) {
    const id = row.placementId.replace(/:(?:edge-)?\d+$/, "");
    const known = id !== row.placementId && boxOf(row.placementId);
    const key = known ? row.placementId : boxOf(id) ? id : row.placementId;
    if (row.kind === "seat") seats.set(key, [...(seats.get(key) ?? []), row]);
    else
      add(
        key,
        nameOf(key, row.name),
        boxOf(key) ?? boxAt(row.localX, row.localY),
        [
          {
            id: `light:${row.id}`,
            verb: "switch",
            ...interactionOffer(row),
            ...granted(row.reachable, away(row.localX, row.localY)),
            run: {
              kind: "place",
              objectId: row.id,
              action: interactionAction(row),
              revision: row.revision,
            },
          },
        ],
      );
  }
  for (const [id, rows] of seats) {
    const own = rows.find((row) => row.seatedByYou),
      box = boxOf(id) ?? boxAt(rows[0]!.localX, rows[0]!.localY);
    if (own) {
      found.set(id, {
        ...ownSeatObject("seated", at, id, nameOf(id, own.name)),
        box,
      });
      continue;
    }
    const offers = (["lie", "sit"] as const).flatMap((pose): TipOffer[] => {
      const places = rows
        .filter((row) => row.enabled && shipSeatPose(row) === pose)
        .sort((a, b) => away(a.localX, a.localY) - away(b.localX, b.localY));
      const free = places.filter((row) => !row.occupied),
        row = free.find((r) => r.reachable) ?? free[0] ?? places[0];
      return row
        ? [
            {
              id: pose,
              verb: pose,
              ...interactionOffer(row),
              ...granted(
                row.reachable || !free.length,
                away(row.localX, row.localY),
              ),
              ...(!free.length && {
                distanceM: away(row.localX, row.localY),
                refusal: "Taken",
              }),
              run: {
                kind: "place",
                objectId: row.id,
                action: "sit",
                revision: row.revision,
              },
            },
          ]
        : [];
    });
    add(id, nameOf(id, rows[0]!.name), box, offers);
  }
  const atHelm = helmObject(ship),
    helmBox = boxOf(atHelm);
  if (sits === "helm")
    found.set(atHelm, {
      ...ownSeatObject("helm", at, atHelm, nameOf(atHelm, "Helm")),
      ...(helmBox && { box: helmBox }),
    });
  else if (helm) {
    const unbuilt = ship && cannotFlyYet(ship.doc, ship.catalog);
    add(atHelm, nameOf(atHelm, "Helm"), helmBox ?? boxAt(helm.x, helm.y), [
      {
        id: "helm",
        verb: "helm",
        label: "Take the helm",
        distanceM: away(helm.x, helm.y),
        reachM: HELM_REACH_M,
        refusal: helm.taken ? "Taken" : unbuilt,
        run: { kind: "helm" },
      },
    ]);
    // On a small bridge a locker is as near as the chair, but the chair is what one comes for.
    if (!helm.taken)
      found.set(atHelm, {
        ...found.get(atHelm)!,
        ...{ priority: 1, speaks: !!unbuilt },
      });
  }

  const { button, logic } = input;
  const panel =
    button?.shipId === input.shipId &&
    logic?.panels.find(({ deviceId }) => deviceId === button!.deviceId);
  if (button && panel) {
    const insideAirlock =
        !!button.airlock &&
        !!logic?.chambers.some(
          (c) =>
            c.controllerId === button.airlock!.controllerId &&
            inChamber(c, [at.x, at.y]),
        ),
      { door } = button;
    const id = `panel:${button.deviceId}`;
    const offers = [buttonOffer(button)];
    if (
      button.airlock ||
      button.door ||
      logic?.doors.some((d) => doorPanelAction(logic, button, d.doorId))
    )
      offers[0]!.passage = true;
    if (input.owner) {
      const nearest = logic?.doors
        .filter((d) => away(...d.center) <= DOOR_BUTTON_REACH_M)
        .sort((a, b) => away(...a.center) - away(...b.center))[0];
      if (nearest)
        offers.push(
          manageLock(nearest.deviceId, door ? "Airlock door" : undefined),
        );
    }
    add(
      id,
      door ? "Airlock door" : "Wall button",
      panelBox(door ?? panel.surface),
      offers,
    );
    // Behind a shut inner door it is that door one wants to open, not a crate beside it.
    if (insideAirlock || door) {
      const entry = found.get(id);
      if (entry)
        found.set(id, {
          ...entry,
          ...(input.byFacing ? { byFacing: true } : { priority: 1 }),
        });
    }
  }

  function wallStorage(placedObjectId: string) {
    const board = input.fireScene?.find(
      (f) => f.kind === "holder" && f.id === placedObjectId,
    );
    // Bottle centre and wall plate, including the sign above it. Without a
    // known position keep the offer accessible without inventing a hit area.
    return board
      ? boxAt(
          board.x + board.dx * 0.15,
          board.y + board.dy * 0.15,
          0.25,
          0.4,
          1.6,
        )
      : boxAt(at.x, at.y, 0, 0, 0);
  }
  for (const row of input.containers) {
    const key =
        input.place && row.placedObjectId.startsWith(input.place)
          ? row.placedObjectId.slice(input.place.length)
          : undefined,
      crate = input.stores?.find((c) => c.containerId === row.id),
      id =
        crate?.id ||
        (key && ship && crateObjects(ship).get(key)) ||
        (input.cargo.some((c) => c.id === row.id)
          ? `cargo:${row.id}`
          : row.placedObjectId),
      stowed = input.cargo.find((c) => c.id === row.id);
    const box =
        crate?.box ??
        boxOf(id) ??
        (stowed ? cargoBox(stowed, ship) : wallStorage(row.placedObjectId)),
      name = placedName(row);
    add(id, name, box, [
      ...inKeyOrder<TipOffer>(
        [
          {
            id: "open-storage",
            verb: "crate",
            label: "Open",
            object: name,
            distanceM: 0,
            reachM: REACH_M,
            run: { kind: "container", id: row.id },
          },
          ...(input.owner ? [manageLock(row.id, name)] : []),
        ],
        (input.shortcuts?.(row.id) ?? []).map((shortcut) => ({
          direct: shortcut.direct,
          offer: {
            id: shortcut.id,
            verb: "crate",
            label: shortcut.label,
            ...(shortcut.object !== undefined && { object: shortcut.object }),
            ...(shortcut.spoken !== undefined && { spoken: shortcut.spoken }),
            distanceM: 0,
            reachM: REACH_M,
            refusal: shortcut.refusal,
            run: { kind: "storage", containerId: row.id, shortcut },
          },
        })),
      ),
      ...(stowed && input.tractorOffers
        ? input.tractorOffers(stowed.id, boxGapM(box, at.x, at.y))
        : []),
    ]);
  }
  for (const store of lineStoreTips(input.stores ?? [], at))
    if (!found.has(store.id))
      found.set(store.id, {
        ...store,
        offers: store.offers.map((offer) => ({
          ...offer,
          ...(input.foreign && NOT_YOURS),
        })),
      });
  // The picture shows only where it would land, so nothing there can be pointed at. While it
  // hangs in the beam it is moved or let go, not opened.
  const { carried } = input;
  if (carried && input.tractorOffers) {
    const id = `cargo:${carried.id}`,
      box = boxAt(carried.x, carried.y, 0.5);
    found.set(id, {
      ...{ id, name: carried.name, box, part: true, held: true },
      offers: input.tractorOffers(carried.id, boxGapM(box, at.x, at.y)),
    });
  }
  for (const thing of [...input.machines, ...groundTips(input.ground, at)])
    found.set(thing.id, thing);
  const { cameras } = input,
    desk = cameras && ship && cameraDesk(ship, input.brokenScreens),
    deskBox = desk && boxOf(desk.id);
  // Only for the pointer: the key at the desk takes the helm.
  if (cameras && desk && deskBox)
    add(
      desk.id,
      nameOf(desk.id, "Desk"),
      deskBox,
      (["next", "previous"] as const).map((cameraId): TipOffer => ({
        id: cameraId === "next" ? "camera-next" : "camera-back",
        verb: "switch",
        label: cameraId === "next" ? "Next camera" : "Previous camera",
        distanceM: boxGapM(deskBox, at.x, at.y),
        reachM: REACH_M,
        clickOnly: true,
        run: { kind: "ship-screen", slot: desk.slot, cameraId },
      })),
    );
  for (const mount of input.reactors ?? []) {
    const id = PREFAB_OBJECT_PREFIX + mount,
      details = input.details(id),
      box = boxOf(id);
    const start =
      details &&
      detailOffers(details, input.foreign ? NOT_YOURS : undefined).filter(
        (offer) => offer.id.startsWith(HAND_START),
      );
    if (details && box && start?.length) {
      add(id, details.name, box, start);
      found.set(id, { ...found.get(id)!, priority: 1 });
    }
  }

  return {
    near: [...found.values()],
    object(id) {
      const base = found.get(id);
      if (base?.own) return base;
      if (id.startsWith("cargo:")) {
        const stowed = input.cargo.find((c) => `cargo:${c.id}` === id),
          details = input.details(id);
        if (base || !stowed || !details) return base;
        const box = cargoBox(stowed, ship);
        const gap = boxGapM(box, at.x, at.y);
        return {
          id,
          name: details.name,
          box,
          offers: [
            ...cargoOffers(details, gap, {
              foreign: input.foreign,
              sealed: stowed.sealed,
            }),
            ...(input.tractorOffers ? input.tractorOffers(stowed.id, gap) : []),
          ],
        };
      }
      if (!id.startsWith(PREFAB_OBJECT_PREFIX)) return base;
      const details = input.details(id),
        box = boxOf(id) ?? base?.box;
      if (!details || !box) return base;
      const known = new Set(base?.offers.map((offer) => offer.id)),
        sideDesk =
          ship && (input.owner || input.cameras)
            ? (() => {
                const obj = prefabShipObjects(
                  ship.doc,
                  ship.catalog,
                  ship.furnishings,
                ).find((o) => PREFAB_OBJECT_PREFIX + o.id === id);
                if (obj?.designId !== "cabin.command.side") return [];
                const cx = (box[0] + box[3]) / 2,
                  cy = (box[1] + box[4]) / 2,
                  glasses = shipPageScreens(ship.doc).filter(
                    (p) =>
                      !isScreenIdBroken(input.brokenScreens, p.id) &&
                      Math.hypot(p.at[0] - cx, p.at[1] - cy) < 0.8,
                  ),
                  main = input.owner
                    ? (glasses.find((p) => p.page === "power") ?? glasses[0])
                    : glasses.find((p) => p.page === "cameras");
                return main
                  ? [
                      {
                        id: "use-screen",
                        verb: "screen" as const,
                        label: "Use the screen",
                        distanceM: boxGapM(box, at.x, at.y),
                        reachM: main.reachM,
                        blocked: !!input.sits,
                        run: {
                          kind: "panel" as const,
                          panel: screenPanelFor(main),
                        },
                      },
                    ]
                  : [];
              })()
            : [],
        offers = [
          ...(base?.offers ?? []),
          ...sideDesk,
          // The console in front of the chair is the helm too: E on it takes or
          // leaves the helm before it switches the console off.
          ...((!base && id === HELM_OBJECT && found.get(atHelm)?.offers) || []),
          ...detailOffers(
            details,
            input.foreign
              ? NOT_YOURS
              : input.ownersOnly?.(id)
                ? OWNERS_ONLY
                : undefined,
          ).filter((offer) => !known.has(offer.id)),
        ];
      const door = PREFAB_OBJECT_PREFIX + "door:";
      if (id.startsWith(door) && input.shipId)
        for (const row of input.doorButtons?.(id.slice(door.length)) ?? []) {
          const deviceId = row.id.slice("panel:".length),
            front = logic?.panels.find((p) => p.deviceId === deviceId)?.front;
          offers.push({
            id: row.id,
            passage: true,
            verb: "button",
            label: row.label,
            ...granted(
              row.enabled,
              front ? away(...front) : Infinity,
              LOGIC_PANEL_REACH_M,
            ),
            run: { kind: "button", shipId: input.shipId, deviceId },
          });
        }
      if (input.owner && id.startsWith(door)) {
        const lock = logic?.doors.find(
          (d) => d.doorId === id.slice(door.length),
        );
        if (lock && away(...lock.center) <= DOOR_BUTTON_REACH_M)
          offers.push(manageLock(lock.deviceId, details.name));
      }
      return { id, name: details.name, box, offers };
    },
  };
}

/** Where a crate stands aboard. Its row has the coordinates of the plan of the ship (#1241). */
function cargoBox(
  row: ShipTipsInput["cargo"][number],
  ship: PrefabShipBinding | undefined,
): TipBox {
  const spec = cargoContainerSpec(row.sizeClass),
    face = spec && cargoFootprintForRotation(spec, row.quarterTurns),
    right = row.x + (face?.width ?? 0.5),
    top = row.y + (face?.height ?? 0.5),
    [min, , max] = ship
      ? planRectToShip(ship.doc, [row.x, row.y, right, top])
      : [[row.x, row.y] as const, , [right, top] as const];
  return [...min!, row.baseZm, ...max!, row.baseZm + (spec?.heightM ?? 0.5)];
}
/** A tank that fills the suit, or a crate that is sealed or out of reach. */
function cargoOffers(
  { actions, name }: ObjectDetailsState,
  distanceM: number,
  { foreign, sealed }: { foreign?: boolean; sealed?: boolean } = {},
): TipOffer[] {
  const refill = actions.find(({ id }) => id === REFILL_SUIT_PROPELLANT);
  if (!refill)
    return [
      {
        id: "open-storage",
        verb: "crate",
        label: "Open",
        object: name,
        ...granted(!!sealed, distanceM),
        ...(sealed && { refusal: "It is sealed" }),
        ...(foreign && NOT_YOURS),
        run: { kind: "object", action: "open-storage" },
      },
    ];
  // A label that says why not is the reason: "Suit propellant full".
  const reason = /full$/.test(refill.label)
    ? "The suit is full"
    : /empty$/.test(refill.label)
      ? "The tank is empty"
      : undefined;
  return [
    {
      id: refill.id,
      verb: "crate",
      label: "Refill suit propellant",
      ...granted(refill.enabled || !!reason, distanceM),
      refusal: reason,
      run: { kind: "object", action: refill.id },
    },
  ];
}

const panelBox = (
  [x, y]: readonly [number, number],
  height = LOGIC_PANEL_HEIGHT_M,
): TipBox => boxAt(x, y, 0.15, height - 0.2, height + 0.2);
/** Only the button that can be pressed is known by name, so it is in reach. */
const buttonOffer = (
  { step, label, shipId, deviceId }: NonNullable<EvaAction>,
  outside = false,
): TipOffer => ({
  id: "button",
  verb: "button",
  label: step ?? label,
  distanceM: 0,
  reachM: LOGIC_PANEL_REACH_M,
  ...(outside && { outside, passage: true }),
  run: { kind: "button", shipId, deviceId },
});

/** Things on the floor, of a ship or a station. */
export const groundTips = (
  rows: ShipTipsInput["ground"],
  at: { x: number; y: number },
): TipObject[] =>
  [...rows].map((row) => {
    const name = inventoryDefinition(row.definitionId)?.name ?? "Item";
    return {
      id: `ground:${row.id}`,
      name: row.quantity > 1 ? `${name} ×${row.quantity}` : name,
      box: boxAt(row.localX, row.localY, 0.2, 0, 0.25),
      offers: [
        ...liftGoodsOffers(
          row,
          Math.hypot(row.localX - at.x, row.localY - at.y),
        ),
        {
          id: "pickup",
          verb: "pick-up",
          label: "Pick up",
          object: name,
          ...granted(
            row.reachable,
            Math.hypot(row.localX - at.x, row.localY - at.y),
          ),
          run: { kind: "object", action: "pickup" },
        },
      ],
    };
  });

/** The storage of a weapon that an arm reaches on a spacewalk. The server lists only those. */
export function weaponStorageTips({
  containers,
  ship,
  pose,
  other,
  at,
}: {
  containers: Iterable<{ id: string; name: string; placedObjectId: string }>;
  /** Its published outside: aboard nobody is, so the document of the ship is not there. */
  ship?: PrefabShipBinding | null;
  /** Where that ship is: the picture is drawn from it. */
  pose: ShipPose & { id: string };
  /** The ship of a friend: its published outside, and where it is. */
  other: (
    shipId: string,
  ) => { pose: ShipPose; ship?: PrefabShipBinding | null } | undefined;
  at: { x: number; y: number };
}): TipObject[] {
  return [...containers].flatMap((row): TipObject[] => {
    const mountId = ammoStoreMount(row.placedObjectId);
    if (!mountId) return [];
    const shipId = row.placedObjectId.slice(0, row.placedObjectId.indexOf(":")),
      own = shipId === pose.id,
      object = `${PREFAB_OBJECT_PREFIX}mount:${mountId}`,
      id = own ? object : `weapon:${row.id}`,
      friend = own ? undefined : other(shipId),
      of = own ? ship : friend?.ship;
    let box = of && shipObjectBoxes(of).get(object);
    if (box && friend) {
      const [x, y] = worldToShip(
        pose,
        shipToWorld(friend.pose, [
          (box[0] + box[3]) / 2,
          (box[1] + box[4]) / 2,
        ]),
      );
      box = boxAt(
        x,
        y,
        Math.min(box[3] - box[0], box[4] - box[1]) / 2,
        box[2],
        box[5],
      );
    }
    return [
      {
        ...{ id, name: row.name, box: box || boxAt(at.x, at.y, 0, 0, 0) },
        // The server says that an arm reaches it.
        ...(!own && { farOff: true }),
        offers: [
          {
            id: "open-storage",
            verb: "crate",
            label: "Open",
            object: row.name,
            distanceM: 0,
            reachM: REACH_M,
            run: { kind: "container", id: row.id },
          },
        ],
      },
    ];
  });
}
/** In space: a button on a hull, and the way into a station. `ship` is the one
 * the picture is drawn from; the others are where they float now. */
export function spaceTips(input: {
  ship: ShipPose;
  button?: NonNullable<EvaAction>;
  /** The ship with the button, and its panels. */
  hull?: { pose: ShipPose; logic: ShipLogicModel; button?: HullButton };
  hatch?: {
    id: string;
    stationId: string;
    name: string;
    label: string;
    object?: string;
    spoken?: string;
    refusal?: string;
    /** In the world. */
    x: number;
    y: number;
  };
}): TipObject[] {
  const { ship, button, hull, hatch } = input,
    out: TipObject[] = [];
  const panel =
    button &&
    hull?.logic.panels.find(({ deviceId }) => deviceId === button.deviceId);
  if (button && panel) {
    const { height, out: off = 0 } = hull!.button ?? {},
      { surface, normal } = panel;
    out.push({
      id: `panel:${button.deviceId}`,
      name: "Hull button",
      facingBody: true,
      box: panelBox(
        worldToShip(
          ship,
          shipToWorld(hull!.pose, [
            surface[0] + normal[0] * off,
            surface[1] + normal[1] * off,
          ]),
        ),
        height,
      ),
      offers: [buttonOffer(button, true)],
    });
  }
  if (hatch)
    out.push({
      id: `hatch:${hatch.id}`,
      name: hatch.name,
      box: boxAt(...worldToShip(ship, [hatch.x, hatch.y]), 0.6, 0, 2.2),
      speaks: true,
      facingBody: true,
      offers: [
        {
          id: "airlock",
          verb: "board",
          label: hatch.label,
          ...(hatch.object !== undefined && { object: hatch.object }),
          ...(hatch.spoken !== undefined && { spoken: hatch.spoken }),
          distanceM: 0,
          reachM: 1,
          refusal: hatch.refusal,
          run: { kind: "airlock", stationId: hatch.stationId },
        },
      ],
    });
  return out;
}
