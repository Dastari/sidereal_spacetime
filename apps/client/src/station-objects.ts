import { gradeMark, stockId } from "@sidereal/content/material-stock";
import { nameText } from "@sidereal/canvas-ui/kit";
/**
 * The details window for things on a station (#727). Everybody reads the same
 * public facts: the plan and the words of `station-things.ts`, and rows the
 * server sends to everybody who stands there. What is inside a thing, who used
 * it and how a place is guarded is not known here.
 */
import { cameraEyes } from "@sidereal/sim/station-cameras";
import type { ObjectDetailsState } from "@sidereal/canvas-ui";
import { machineName } from "@sidereal/canvas-ui/machines";
import {
  publicFactionName,
  FACTION_EMBLEMS,
} from "@sidereal/content/faction-emblems";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import {
  NPC_MANNER_TEXT,
  npcId,
  npcIn,
  npcProfile,
} from "@sidereal/content/npcs";
import { shipPartSize } from "@sidereal/content/ship-part-items";
import { stationServicesOf } from "@sidereal/content/station-services";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import {
  STATION_SHOPS,
  type StationShop,
} from "@sidereal/content/station-shops";
import {
  readStationThingId,
  STATION_THING_PREFIX,
  stationFixtureKind,
  stationPieceRows,
  stationThingText,
  type StationThingText,
} from "@sidereal/content/station-things";
import {
  stationDoorSigns,
  stationSigns,
} from "@sidereal/content/station-wayfinding";
import type { FactoryLayout } from "@sidereal/sim/conveyor-layout";
import { DRONES, type DroneType } from "@sidereal/sim/drones";
import type { FactoryLineRow } from "@sidereal/sim/factory-line-client";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { npcPlaces } from "@sidereal/sim/npc-places";
import { ARMOURY_ROOM } from "@sidereal/sim/station-armoury";
import { stationBatteries } from "@sidereal/sim/station-guns";
import { stationRacks } from "@sidereal/sim/station-racks";
import { stationNeons } from "@sidereal/sim/station-sign-shadow";
import {
  stationPowerAnswers,
  type StationSectionState,
} from "@sidereal/sim/station-sections";
import {
  hostedStation,
  stationFixtureGapM,
  stationFixtureSize,
  stationOpeningAlwaysOpen,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import type {
  StationDoorRow,
  StationLiftRow,
} from "@sidereal/sim/station-ways-client";
import type { StationSpot } from "./station-arena";
import { storeName } from "./station-factory";

export { STATION_THING_PREFIX };

export interface StationObjectsInput {
  captains?: readonly { npcId: string; room: string; x: number; y: number }[];
  spot: StationSpot & {
    station: { name: string; factionId: string; stationId: string };
  };
  drones: Iterable<{
    id: string;
    droneType: string;
    level: number;
    x: number;
    y: number;
    health: number;
    maxHealth: number;
    guard: number;
    maxGuard: number;
    paint: string;
    signal: string;
  }>;
  /** Everybody else on the deck. */
  people: Iterable<{
    id: string;
    name: string;
    localX: number;
    localY: number;
    seated: boolean;
    dead: boolean;
  }>;
  doors: Iterable<StationDoorRow>;
  lifts: Iterable<StationLiftRow>;
  sections: Iterable<Omit<StationSectionState, "level"> & { level: string }>;
  lines: Iterable<FactoryLineRow>;
  brokenCameras?: ReadonlySet<string>;
  rackSlots?: Iterable<{
    rackId: string;
    slotId: string;
    definitionId: string;
  }>;
}
type Stat = ObjectDetailsState["stats"][number];

const safeInventoryDefinition = (id: string) => {
  try {
    return inventoryDefinition(id);
  } catch {
    return undefined;
  }
};

export const factionName = (id: string | undefined) =>
  id &&
  Object.hasOwn(FACTION_EMBLEMS, id) &&
  !FACTION_EMBLEMS[id as keyof typeof FACTION_EMBLEMS].secret
    ? publicFactionName(id as keyof typeof FACTION_EMBLEMS)
    : undefined;
/** Things that go dark with their room. */
const POWERED = new Set([
  "Machine",
  "Screen",
  "Vending machine",
  "Control",
  "Information",
]);

const shops = new WeakMap<CompiledStation, Map<string, StationShop>>();
/** The shop that a counter, a shelf or a kiosk belongs to. */
function shopOf(station: CompiledStation, id: string) {
  let of = shops.get(station);
  if (!of) {
    of = new Map();
    for (const shop of STATION_SHOPS) {
      if (shop.planId !== station.plan.id || shop.closed) continue;
      const layout = shopLayout(station, shop);
      for (const { piece } of [
        ...(layout?.desks ?? []),
        ...(layout?.displays ?? []),
      ])
        of.set(piece, shop);
      if ("fixture" in shop.place) of.set(shop.place.fixture, shop);
    }
    shops.set(station, of);
  }
  return of.get(id);
}

/** A machine, a belt or a load of a production line, wherever the line stands. */
function linePart(
  read: NonNullable<ReturnType<typeof readStationThingId>>,
  lines: Iterable<FactoryLineRow>,
):
  | {
      text: StationThingText | undefined;
      at: readonly [number, number];
      name?: string;
      stats: Stat[];
    }
  | undefined {
  const { sort, id } = read,
    cut = id.lastIndexOf("#"),
    line =
      cut < 0
        ? undefined
        : [...lines].find((row) => row.id === id.slice(0, cut)),
    part = id.slice(cut + 1);
  if (!line) return undefined;
  const layout = JSON.parse(line.layoutJson) as FactoryLayout,
    itemName = (item: string) => {
      const id = stockId(item);
      const name =
        manufacturingCatalog().get(id)?.name ??
        safeInventoryDefinition(id)?.name;
      return name && name + gradeMark(item);
    };
  switch (sort) {
    case "machine": {
      const machine = layout.machines.find((m) => m.id === part);
      return (
        machine && {
          text: stationThingText("piece", `machine.${machine.facility}`) ?? {
            name: "Machine",
            sort: "Machine",
            about: "Part of a production line.",
          },
          at: [line.x + machine.x, line.y + machine.y],
          name: machineName(machine.facility, machine.size),
          stats: [],
        }
      );
    }
    case "store": {
      const spot = layout.stores.find((s) => s.id === part);
      return (
        spot && {
          text: {
            name: "Line crate",
            sort: "Storage",
            about:
              "A large crate at the end of a production line. Its belts take goods out of it or bring them in.",
          },
          at: [line.x + spot.x, line.y + spot.y],
          name: storeName(line.designId, part),
          stats: [],
        }
      );
    }
    case "belt": {
      const piece = /^\d+$/.test(part)
        ? layout.pieces[Number(part)]
        : undefined;
      if (!piece) return undefined;
      const sorts = (piece.filter ?? []).map((item) =>
        nameText(itemName(item) ?? item),
      );
      return {
        text:
          stationThingText("belt", piece.kind) ??
          stationThingText("belt", "straight"),
        at: [line.x + piece.x + 0.5, line.y + piece.y + 0.5],
        stats: [
          ...(piece.level > 0
            ? [{ label: "Level", value: String(piece.level + 1) }]
            : []),
          ...(sorts.length
            ? [{ label: "Sorts", value: sorts.join(", ") }]
            : []),
        ],
      };
    }
    case "crate": {
      const colon = part.indexOf(":"),
        found = colon < 0 ? undefined : itemName(part.slice(colon + 1)),
        product = found && nameText(found),
        { x0, x1, y0, y1 } = layout.bounds;
      return {
        text: stationThingText("crate", "load"),
        at: [line.x + (x0 + x1) / 2, line.y + (y0 + y1) / 2],
        name: product,
        stats: product ? [{ label: "Carrying", value: product }] : [],
      };
    }
    default:
      return undefined;
  }
}

/** The same window for a part of a line that was built aboard a ship (#1536). */
export function shipLineDetails(
  selected: string | undefined,
  input: { lines: Iterable<FactoryLineRow>; from: { x: number; y: number } },
): ObjectDetailsState | undefined {
  const read = readStationThingId(selected),
    part = read && linePart(read, input.lines);
  if (!selected || !part?.text) return undefined;
  const { text, at, name, stats } = part;
  return {
    placementId: selected,
    name: name ?? text.name,
    category: text.sort,
    about: text.about,
    stats,
    distance: Math.hypot(at[0] - input.from.x, at[1] - input.from.y),
    actions: [],
  };
}

export function stationObjectDetails(
  selected: string | undefined,
  input: StationObjectsInput,
): ObjectDetailsState | undefined {
  const read = readStationThingId(selected),
    { spot } = input,
    station = hostedStation(spot.station);
  if (!read || !station || !selected) return undefined;
  const { plan } = station,
    { id } = read,
    wingOf = (wing: string) => plan.wings.find((w) => w.id === wing)!,
    power = () => {
      const rows = new Map(
        [...input.sections].map((s) => [
          s.sectionId,
          s as unknown as StationSectionState,
        ]),
      );
      return stationPowerAnswers(plan, (section) => rows.get(section));
    };
  /** One window for every sort of thing. */
  const details = (
    text: StationThingText | undefined,
    at: readonly [number, number] | undefined,
    rest: {
      name?: string;
      room?: string;
      owner?: string | null;
      stats?: readonly Stat[];
      status?: string;
      gapM?: number;
    },
  ): ObjectDetailsState | undefined => {
    if (!text) return undefined;
    const room = rest.room ? station.rooms.get(rest.room) : undefined,
      owner =
        rest.owner === null
          ? undefined
          : (rest.owner ??
            factionName(room?.factionId) ??
            factionName(spot.station.factionId) ??
            spot.station.name);
    return {
      placementId: selected,
      name: rest.name ?? text.name,
      category: text.sort,
      about: text.about,
      stats: [
        ...(room?.name ? [{ label: "Where", value: nameText(room.name) }] : []),
        ...(owner ? [{ label: "Belongs to", value: nameText(owner) }] : []),
        ...(rest.stats ?? []),
      ],
      ...(at && {
        // No marker at the edge of the view: the outline shows where it is.
        distance: rest.gapM ?? Math.hypot(at[0] - spot.x, at[1] - spot.y),
      }),
      status: rest.status,
      // What it offers stands in the tooltip beside it.
      actions: [],
    };
  };
  const on = (text: StationThingText | undefined, room: string): Stat[] =>
    text && POWERED.has(text.sort)
      ? [
          {
            label: "Power",
            value: power().room(room).level === "mains" ? "On" : "Off",
          },
        ]
      : [];
  switch (read.sort) {
    case "piece": {
      const roomId = id.slice(0, id.indexOf("/")),
        piece = stationPieceRows(station.furnish, roomId).find(
          (row) => row.id === id,
        ),
        room = station.rooms.get(roomId);
      if (!piece || !room) return undefined;
      const [kind, x, y] = piece.row,
        text = stationThingText("piece", kind),
        shop = shopOf(station, id);
      return details(text, wingToStation(wingOf(room.wing), [x, y]), {
        room: roomId,
        stats: [
          ...(shop ? [{ label: "Shop", value: nameText(shop.name) }] : []),
          ...on(text, roomId),
        ],
      });
    }
    case "fixture": {
      const fixture = plan.fixtures.find((f) => f.id === id);
      if (!fixture) return undefined;
      const { kind, room, wing, at, material } = fixture,
        text = stationThingText(
          "fixture",
          stationFixtureKind({
            kind,
            material,
            heightM: stationFixtureSize(fixture)?.[2],
          }),
        ),
        shop = shopOf(station, id);
      if (kind === "neon") {
        const match = stationNeons(plan, stationDoorSigns(plan)).find(
          (entry) => entry.fixture.id === id,
        );
        const label = fixture.text ?? match?.door.name;
        const shownRoom = match?.door.from ?? room;
        return details(
          text,
          match?.door.at ?? wingToStation(wingOf(wing), at),
          {
            name: label ? nameText(label) : undefined,
            room: shownRoom,
            stats: [
              ...(label ? [{ label: "Reads", value: nameText(label) }] : []),
              ...on(text, room),
            ],
          },
        );
      }
      return details(text, wingToStation(wingOf(wing), at), {
        name: shop?.name,
        // The ring round a tree is 10 m wide: as far as its edge, not its middle.
        gapM: stationFixtureGapM(plan, fixture, spot),
        room,
        stats: [
          ...(kind === "route-map"
            ? [{ label: "Deck", value: String(fixture.deck) }]
            : []),
          ...on(text, room),
        ],
      });
    }
    case "door": {
      const { deck } = spot,
        opening = station.decks.get(deck)?.openings.find((o) => o.id === id);
      if (!opening) return undefined;
      const { a, b, kind, rooms } = opening,
        live = [...input.doors].find(
          ({ wayId }) => wayId === id || wayId === `${id}~b`,
        ),
        to = rooms
          .map((room) => station.rooms.get(room)?.name)
          .filter((name): name is string => !!name),
        moves = kind !== "window" && !stationOpeningAlwaysOpen(kind);
      return details(
        stationThingText("door", kind),
        [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
        {
          room: rooms.find((room) => room),
          stats: [
            ...(kind !== "window" && to.length > 1
              ? [{ label: "Between", value: [...new Set(to)].join(" and ") }]
              : []),
            ...(moves
              ? [
                  {
                    label: "State",
                    value: live?.locked
                      ? "Locked"
                      : live?.open
                        ? "Open"
                        : "Closed",
                  },
                  ...(power().door(id).level === "mains"
                    ? []
                    : [{ label: "Power", value: "Off" }]),
                ]
              : []),
          ],
        },
      );
    }
    case "link": {
      const link = plan.links.find((l) => l.id === id),
        area = station.decks.get(spot.deck)?.links.find((l) => l.id === id);
      if (!link || !area) return undefined;
      const [p, , q] = area.polygon,
        lift = [...input.lifts].find(({ liftId }) => liftId === id),
        calls = link.kind === "lift" || link.kind === "goods-lift";
      return details(
        stationThingText("link", link.kind),
        [(p![0] + q![0]) / 2, (p![1] + q![1]) / 2],
        {
          room: area.room,
          stats: [
            {
              label: "Decks",
              value: [...new Set(link.stops.map(({ deck }) => deck))]
                .sort((m, n) => m - n)
                .join(", "),
            },
            ...(lift && calls
              ? [
                  {
                    label: "Now",
                    value:
                      lift.phase === "moving"
                        ? `On its way to deck ${lift.toDeck}`
                        : `At deck ${lift.toDeck}`,
                  },
                ]
              : []),
            ...(calls && power().link(id).level !== "mains"
              ? [{ label: "Power", value: "Off" }]
              : []),
          ],
        },
      );
    }
    case "camera": {
      const eye = cameraEyes(station).get(id);
      if (!eye) return undefined;
      return details(stationThingText("camera", "security"), [eye.x, eye.y], {
        room: eye.room,
        status: input.brokenCameras?.has(id)
          ? "Out of order"
          : power().room(eye.room).level === "emergency"
            ? "No power"
            : undefined,
      });
    }
    case "drone": {
      const drone = [...input.drones].find((d) => d.id === id);
      if (!drone) return undefined;
      const type = Object.hasOwn(DRONES, drone.droneType)
          ? (drone.droneType as DroneType)
          : undefined,
        // A drone in a faction's colours guards the station; the plain ones
        // are there for practice.
        guards = !!drone.paint,
        calm = drone.signal === "patrol" || drone.signal === "off",
        text = type && stationThingText("drone", type),
        part = (now: number, most: number) =>
          Math.max(0, Math.min(1, now / most));
      return details(
        text && guards
          ? {
              ...text,
              name: "Sentry drone",
              about:
                "Keeps watch over the station. Leave people alone, and it leaves you alone.",
            }
          : text,
        [drone.x, drone.y],
        {
          room: station.roomAt(spot.deck, drone.x, drone.y)?.id,
          owner: guards ? (factionName(drone.paint) ?? "Unknown") : undefined,
          stats: [
            ...(guards && type
              ? [{ label: "Type", value: nameText(DRONES[type].name) }]
              : []),
            { label: "Level", value: String(drone.level) },
            {
              label: "Towards you",
              value: !guards
                ? "Practice target"
                : calm
                  ? "Friendly"
                  : "On alert",
            },
            {
              label: "Health",
              value: `${Math.ceil(drone.health)} / ${Math.ceil(drone.maxHealth)}`,
              meter: part(drone.health, drone.maxHealth),
            },
            ...(drone.maxGuard > 0
              ? [
                  {
                    label: "Shield",
                    value: `${Math.ceil(drone.guard)} / ${Math.ceil(drone.maxGuard)}`,
                    meter: part(drone.guard, drone.maxGuard),
                  },
                ]
              : []),
          ],
        },
      );
    }
    case "person": {
      const person = [...input.people].find((p) => p.id === id);
      if (!person) return undefined;
      return details(
        stationThingText("person", "player"),
        [person.localX, person.localY],
        {
          name: person.name,
          room: station.roomAt(spot.deck, person.localX, person.localY)?.id,
          owner: null,
          status: person.dead
            ? "Knocked out"
            : person.seated
              ? "Sitting"
              : undefined,
        },
      );
    }
    case "staff": {
      const shop = STATION_SHOPS.find(
          (s) => s.id === id && s.planId === plan.id,
        ),
        captain = input.captains?.find((c) => c.npcId === id),
        npc = captain ? npcProfile(id) : npcIn(plan, npcId(plan.id, id)),
        place = captain
          ? { ...captain, rooms: [captain.room] }
          : npc && npcPlaces(station).get(npc.id);
      if (!npc || !place) return undefined;
      const text = stationThingText("person", "staff");
      return details(
        text && { ...text, about: NPC_MANNER_TEXT[npc.manner] },
        [place.x, place.y],
        {
          name: npc.name,
          room: place.rooms[0],
          stats: [
            { label: "Works as", value: npc.role },
            ...(shop
              ? [{ label: "Works at", value: nameText(shop.name) }]
              : []),
            {
              label: "Manner",
              value: npc.manner[0]!.toUpperCase() + npc.manner.slice(1),
            },
          ],
        },
      );
    }
    case "machine":
    case "belt":
    case "store":
    case "crate": {
      const part = linePart(read, input.lines);
      if (!part) return undefined;
      const room = station.roomAt(spot.deck, ...part.at)?.id;
      return details(part.text, part.at, {
        name: part.name,
        room,
        stats: [
          ...part.stats,
          ...(room && read.sort !== "crate" ? on(part.text, room) : []),
        ],
      });
    }
    case "sign": {
      let found: ReturnType<typeof stationSigns>[number] | undefined;
      for (const s of stationSigns(plan)) {
        if (s.id === id) {
          found = s;
          break;
        }
        if (s.second?.id === id) {
          found = s.second;
          break;
        }
      }
      if (!found) return undefined;
      const text = stationThingText("sign", "overhead");
      const names = [
        ...new Set(
          found.across.flatMap((facing) =>
            found!.faces[facing].rows.map((r) => nameText(r.name)),
          ),
        ),
      ];
      return details(text, found.at, {
        room: found.room,
        stats: [
          ...(names.length
            ? [{ label: "Shows", value: names.slice(0, 6).join(", ") }]
            : []),
          ...on(text, found.room),
        ],
      });
    }
    case "good": {
      if (id.startsWith("shop:")) {
        const cut = id.indexOf("|", 5);
        if (cut < 0) return undefined;
        const shopId = id.slice(5, cut),
          displayId = id.slice(cut + 1),
          shop = STATION_SHOPS.find(
            (s) => s.id === shopId && s.planId === plan.id,
          ),
          layout = shop && shopLayout(station, shop),
          display = layout?.displays.find((d) => d.id === displayId),
          def = display && safeInventoryDefinition(display.definitionId);
        if (!shop || !layout || !display || !def) return undefined;
        const text = stationThingText("good", "shop"),
          size = shipPartSize(def.id),
          at = wingToStation(wingOf(layout.wing), display.at);
        return details(text, at, {
          name: nameText(def.name),
          room: layout.rooms[0],
          stats: [
            { label: "Shop", value: nameText(shop.name) },
            ...(def.role ? [{ label: "Role", value: def.role }] : []),
            ...(size
              ? [{ label: "Size", value: `${size.tiles} (${size.metres})` }]
              : [{ label: "Mass", value: `${def.massKg} kg` }]),
          ],
        });
      }
      if (id.startsWith("armoury:drone:")) {
        const type = id.slice("armoury:drone:".length) as DroneType;
        if (!Object.hasOwn(DRONES, type)) return undefined;
        const text = stationThingText("drone", type),
          room = station.rooms.get(ARMOURY_ROOM);
        return details(
          text && { ...text, sort: "Armoury" },
          room ? [spot.x, spot.y] : undefined,
          {
            name: nameText(DRONES[type].name),
            room: ARMOURY_ROOM,
            stats: [{ label: "Display", value: "Armoury plinth" }],
          },
        );
      }
      if (id.startsWith("armoury:")) {
        const cut = id.indexOf("|", 8);
        if (cut < 0) return undefined;
        const rackId = id.slice(8, cut),
          slotId = id.slice(cut + 1),
          rack = stationRacks(station).get(rackId),
          slot = rack?.slots.find((s) => s.spec.slotId === slotId);
        if (!rack || !slot) return undefined;
        const override = [...(input.rackSlots ?? [])].find(
          (r) => r.rackId === rackId && r.slotId === slotId,
        );
        const defId = override
          ? override.definitionId
          : slot.stock?.definitionId;
        const def = defId ? safeInventoryDefinition(defId) : undefined;
        if (!def) return undefined;
        const text = stationThingText("good", "armoury"),
          armouryRoom = station.rooms.get(ARMOURY_ROOM),
          at = armouryRoom
            ? wingToStation(wingOf(armouryRoom.wing), slot.good.place.at)
            : undefined;
        return details(text, at, {
          name: nameText(def.name),
          room: ARMOURY_ROOM,
          stats: [
            ...(def.role ? [{ label: "Role", value: def.role }] : []),
            { label: "Mass", value: `${def.massKg} kg` },
          ],
        });
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

/** Public details for a loose item lying on a station deck or ship floor (#742). */
export function groundItemDetails(
  selected: string,
  item: {
    id: string;
    definitionId: string;
    quantity?: number;
    localX: number;
    localY: number;
  },
  from: { x: number; y: number },
  station?: { spot: StationSpot; name: string; factionId: string },
): ObjectDetailsState {
  const def = safeInventoryDefinition(item.definitionId);
  const text = stationThingText("good", "ground");
  const compiled = station ? hostedStation(station.spot.station) : undefined;
  const room = compiled?.roomAt(station!.spot.deck, item.localX, item.localY);
  const stats: Stat[] = [];
  if (room?.name) stats.push({ label: "Where", value: nameText(room.name) });
  if (def?.role) stats.push({ label: "Role", value: def.role });
  if ((item.quantity ?? 1) > 1)
    stats.push({ label: "Quantity", value: String(item.quantity) });
  if (def) {
    stats.push({ label: "Size", value: `${def.width} × ${def.height}` });
    stats.push({ label: "Mass", value: `${def.massKg} kg` });
  }
  return {
    placementId: selected,
    name: def ? nameText(def.name) : "LOOSE ITEM",
    category: def?.category
      ? def.category[0]!.toUpperCase() + def.category.slice(1)
      : (text?.sort ?? "Item"),
    about: text?.about,
    stats,
    distance: Math.hypot(item.localX - from.x, item.localY - from.y),
    actions: [],
  };
}

/** Public details for guns and shield pylons on the outside of a station (#742). */
export function stationOutsideDetails(
  selected: string | undefined,
  input: {
    stations: Iterable<{
      stationId: string;
      name: string;
      factionId: string;
      planId: string;
      planRevision: number;
      x: number;
      y: number;
      heading: number;
    }>;
    from: { x: number; y: number };
  },
): ObjectDetailsState | undefined {
  const read = readStationThingId(selected);
  if (!selected || !read || (read.sort !== "gun" && read.sort !== "pylon"))
    return undefined;
  const cut = read.id.indexOf("/");
  if (cut < 0) return undefined;
  const stationId = read.id.slice(0, cut),
    targetId = read.id.slice(cut + 1);
  const row = [...input.stations].find((s) => s.stationId === stationId);
  if (!row) return undefined;
  const compiled = hostedStation(row);
  if (!compiled) return undefined;
  const { plan } = compiled;
  const owner = factionName(row.factionId) ?? row.name;
  const c = Math.cos(row.heading),
    s = Math.sin(row.heading);
  const worldXY = (lx: number, ly: number) =>
    [row.x + lx * c - ly * s, row.y + lx * s + ly * c] as const;

  if (read.sort === "gun") {
    const services = stationServicesOf(plan.id, plan.revision);
    const guns = services
      ? stationBatteries(plan, services).flatMap((b) => b.guns)
      : [];
    const gun = guns.find((g) => g.mount === targetId);
    if (!gun) return undefined;
    const def = prefabComponentDefinition(gun.component);
    const text = stationThingText("outside", "turret")!;
    const [wx, wy] = worldXY(gun.at[0], gun.at[1]);
    return {
      placementId: selected,
      name: nameText(def?.name ?? text.name),
      category: text.sort,
      about: text.about,
      stats: [
        { label: "Station", value: nameText(row.name) },
        { label: "Belongs to", value: nameText(owner) },
      ],
      distance: Math.hypot(wx - input.from.x, wy - input.from.y),
      actions: [],
    };
  }
  const pylon = plan.outside?.find(
    (item) => item.kind === "shield-pylon" && item.id === targetId,
  );
  if (!pylon) return undefined;
  const text = stationThingText("outside", "shield-pylon")!;
  const [wx, wy] = worldXY(pylon.at[0], pylon.at[1]);
  return {
    placementId: selected,
    name: nameText(text.name),
    category: text.sort,
    about: text.about,
    stats: [
      { label: "Station", value: nameText(row.name) },
      { label: "Belongs to", value: nameText(owner) },
    ],
    distance: Math.hypot(wx - input.from.x, wy - input.from.y),
    actions: [],
  };
}
