/**
 * The details window for things on a station (#727). Everybody reads the same
 * public facts: the plan and the words of `station-things.ts`, and rows the
 * server sends to everybody who stands there. What is inside a thing, who used
 * it and how a place is guarded is not known here.
 */
import type { ObjectDetailsState } from "@sidereal/canvas-ui";
import { machineName } from "@sidereal/canvas-ui/machines";
import {
  publicFactionName,
  FACTION_EMBLEMS,
} from "@sidereal/content/faction-emblems";
import { STATION_SEATS } from "@sidereal/content/seating";
import { NPC_MANNER_TEXT, shopNpc } from "@sidereal/content/npcs";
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
import type { FactoryLayout } from "@sidereal/sim/conveyor-layout";
import { DRONES, type DroneType } from "@sidereal/sim/drones";
import type { FactoryLineRow } from "@sidereal/sim/factory-line-client";
import {
  stationPowerAnswers,
  type StationSectionState,
} from "@sidereal/sim/station-sections";
import { stationSeatsInReach } from "@sidereal/sim/station-seats";
import {
  hostedStation,
  stationFixtureSize,
  stationOpeningAlwaysOpen,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import type {
  StationDoorRow,
  StationLiftRow,
} from "@sidereal/sim/station-ways-client";
import type { FixtureAction, StationSpot } from "./station-arena";
import type { StationWayAction } from "./station-ways";

export { STATION_THING_PREFIX };
/** What the window can do for the player: the same as the key does nearby. */
export type StationUse =
  | { kind: "sit"; objectId: string }
  | { kind: "panel"; panel: string }
  | { kind: "fixture"; action: FixtureAction }
  | { kind: "way" };
export const STATION_USE = "station-use";

export interface StationObjectsInput {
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
  /** What the player can use from here now. */
  near: {
    shop?: { panel: string; label: string };
    fixture?: FixtureAction;
    mapId?: string;
    way?: { kind: string; id?: string; label: string };
  };
  /** Somebody who sits stands up first. */
  seated: boolean;
}
type Details = ObjectDetailsState & { use?: StationUse };
type Stat = ObjectDetailsState["stats"][number];

const factionName = (id: string | undefined) =>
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

export function stationObjectDetails(
  selected: string | undefined,
  input: StationObjectsInput,
): Details | undefined {
  const read = readStationThingId(selected),
    { spot, near } = input,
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
      use?: { label: string; now?: StationUse };
    },
  ): Details | undefined => {
    if (!text) return undefined;
    const { use } = rest,
      room = rest.room ? station.rooms.get(rest.room) : undefined,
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
        ...(room?.name ? [{ label: "Where", value: room.name }] : []),
        ...(owner ? [{ label: "Belongs to", value: owner }] : []),
        ...(rest.stats ?? []),
      ],
      ...(at && {
        // No marker at the edge of the view: the outline shows where it is.
        distance: Math.hypot(at[0] - spot.x, at[1] - spot.y),
      }),
      status:
        rest.status ??
        (use && !use.now
          ? `Come closer to ${use.label.toLowerCase()}`
          : undefined),
      actions: use
        ? [{ id: STATION_USE, label: use.label, enabled: !!use.now }]
        : [],
      use: use?.now,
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
  const shopUse = (piece: string) => {
    const shop = shopOf(station, piece);
    if (!shop) return undefined;
    const here =
      near.shop?.panel.split(":")[1] === shop.id ? near.shop : undefined;
    return {
      name: shop.name,
      use: {
        label: shop.service === "freight" ? "Collect freight" : "Shop",
        now: here && ({ kind: "panel", panel: here.panel } as const),
      },
    };
  };
  const fixtureUse = (fixture: string, label: string) => {
    const action = near.fixture;
    return {
      label,
      now:
        action &&
        (action.id === fixture || action.id.startsWith(`${fixture}/bay-`))
          ? ({ kind: "fixture", action } as const)
          : undefined,
    };
  };
  const wayUse = (label: string) => ({
    label: near.way?.id === id ? near.way.label : label,
    now: near.way?.id === id ? ({ kind: "way" } as const) : undefined,
  });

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
        shop = shopUse(id);
      const seats =
        kind in STATION_SEATS
          ? stationSeatsInReach(station, spot, (seat) =>
              [...input.people].some(
                (p) => Math.hypot(p.localX - seat.x, p.localY - seat.y) < 0.05,
              ),
            ).filter((seat) => seat.id.startsWith(`${id}/`))
          : undefined;
      const seat = STATION_SEATS[kind],
        // What it is made for, or the other way to use it when only that is free.
        place = seats?.find(({ main }) => main) ?? seats?.[0];
      return details(text, wingToStation(wingOf(room.wing), [x, y]), {
        room: roomId,
        stats: [
          ...(shop ? [{ label: "Shop", value: shop.name }] : []),
          ...on(text, roomId),
        ],
        use:
          seat && !input.seated
            ? {
                label:
                  (place?.spec ?? seat).pose === "lie"
                    ? "Lie down"
                    : "Sit down",
                now: place && {
                  kind: "sit",
                  objectId: `${spot.station.stationId}/seat/${place.id}`,
                },
              }
            : armouryPiece(roomId, kind)
              ? fixtureUse(id, "Open")
              : shop?.use,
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
        shop = shopUse(id);
      return details(text, wingToStation(wingOf(wing), at), {
        name: shop?.name,
        room,
        stats: on(text, room),
        use:
          kind === "map-kiosk"
            ? {
                label: "Open the map",
                now:
                  near.mapId === id
                    ? { kind: "panel", panel: "station-map" }
                    : undefined,
              }
            : kind === "drone-console" || kind === "damage-board"
              ? fixtureUse(id, "Open")
              : kind === "power-console"
                ? wayUse("Open")
                : shop?.use,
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
          use: near.way?.id === id ? wayUse("Open") : undefined,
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
          use: calls ? wayUse("Call lift") : undefined,
        },
      );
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
              ? [{ label: "Type", value: DRONES[type].name }]
              : []),
            { label: "Level", value: String(drone.level) },
            {
              label: "Towards you",
              value: !guards
                ? "Practice target, shoots back"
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
        npc = shop && shopNpc(shop),
        layout = shop && shopLayout(station, shop),
        keeper = layout?.pieces.find(({ kind }) => kind === "keeper");
      if (!shop || !npc || !layout || !keeper) return undefined;
      const here =
        near.shop?.panel.split(":")[1] === id ? near.shop : undefined;
      const text = stationThingText("person", "staff");
      return details(
        text && { ...text, about: NPC_MANNER_TEXT[npc.manner] },
        wingToStation(wingOf(layout.wing), keeper.at),
        {
          name: npc.name,
          room: layout.rooms[0],
          stats: [
            { label: "Works as", value: npc.role },
            { label: "Works at", value: shop.name },
            {
              label: "Manner",
              value: npc.manner[0]!.toUpperCase() + npc.manner.slice(1),
            },
          ],
          use: shop.closed
            ? undefined
            : {
                label: shop.service === "freight" ? "Collect freight" : "Shop",
                now: here && { kind: "panel", panel: here.panel },
              },
        },
      );
    }
    case "machine": {
      const cut = id.lastIndexOf("#"),
        line = [...input.lines].find((row) => row.id === id.slice(0, cut)),
        spotOf =
          line &&
          (JSON.parse(line.layoutJson) as FactoryLayout).machines.find(
            (m) => m.id === id.slice(cut + 1),
          );
      if (!line || !spotOf) return undefined;
      const at = [line.x + spotOf.x, line.y + spotOf.y] as const,
        room = station.roomAt(spot.deck, ...at)?.id,
        text = stationThingText("piece", `machine.${spotOf.facility}`);
      return details(
        text ?? {
          name: "Machine",
          sort: "Machine",
          about: "Part of a production line.",
        },
        at,
        {
          name: machineName(spotOf.facility, spotOf.size),
          room,
          stats: room ? on(text, room) : [],
          use: fixtureUse(id, "Open"),
        },
      );
    }
  }
}
/** The armoury opens from its racks, cases, islands and stands. */
const armouryPiece = (room: string, kind: string) =>
  room === "armoury" &&
  /^(rack\.gun|case\.wall|island|stand\.armour)$/.test(kind);
