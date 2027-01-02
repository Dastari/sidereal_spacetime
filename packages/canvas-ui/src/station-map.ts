import { isMedicalLetter } from "@sidereal/content/station-medical-mark";
import {
  berthName,
  type StationBerth,
  type StationPlan,
  type StationRoom,
} from "@sidereal/content/station-plan";
import {
  berthCode,
  berthRoom,
  codeFrom,
  middle,
  shipGuide,
  shortCode,
  stationGuide,
  stationWays,
  walkingDistance,
  type StationGuide,
  type StationWays,
  type WayPlace,
} from "@sidereal/content/station-wayfinding";
import {
  knownWays,
  stationMapRooms,
  stationSignposts,
  type StationSignpost,
} from "@sidereal/sim/station-map";
import { drawWorkBadge } from "./talk/work-mark";
import { drawSegmented } from "./kit/choices/toggles";
import {
  clamp,
  prefersReducedMotion,
  pushControl,
} from "./kit/data/interaction";
import { drawRowContent } from "./kit/data/list-row";
import {
  clearPlace,
  createMapView,
  overlap,
  symbolSize,
  type MapArea,
  type MapCamera,
  type MapLine,
  type MapMark,
  type MapScene,
  type MapView,
} from "./kit/data/map-view";
import type { OrbitCamera } from "./kit/data/orbit-camera";
import { createVirtualList } from "./kit/data/virtual-list";
import { drawButton, drawIconButton } from "./kit/display/button";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import {
  alpha,
  chamfer,
  drawText,
  nameText,
  textWidth,
} from "./kit/display/text";
import { drawSearchBox } from "./kit/forms/text-fields";
import type { ItemAction } from "./item-actions";
import type { Rect } from "./layout";
import type { CanvasServiceView } from "./ship-systems";
import { OWN_SHIP, type ShipAtBerth } from "./station-hologram";
import {
  createHologramMap,
  type HologramMap,
  type HologramMapFrame,
} from "./station-map-hologram";
import { MAP_MARGIN, stationMapLayout } from "./station-map-layout";
import { drawRoomTile, roomColor } from "./station-map-symbols";
import { CanvasUI, palette } from "./toolkit";
import { createWindowManager } from "./window-manager";

/** One place a visitor can ask for. */
export interface MapPlace {
  room: string;
  name: string;
  code: string;
  district: string;
  deck: number;
  /** Berths, shop names and other words people type. */
  words: string;
  /** Metres to walk from here, or undefined when there is no way. */
  distance?: number;
  /** Only read about on a sign: name and direction, no shape. */
  told?: boolean;
  staff?: boolean;
  /** Not a room but their own ship. */
  ship?: boolean;
}
/** A tracked quest step marker placed on a room of this station. */
export interface StationMapQuestPin {
  readonly room: string;
  readonly name: string;
  readonly ready?: boolean;
  /** Not a quest they have: somebody here offers work, and `name` says who. */
  readonly work?: boolean;
}
const pinText = ({ name, work }: StationMapQuestPin) =>
  work ? `Work from ${nameText(name)}` : nameText(name);
/** What everybody may know of the state of a room, as the sign at its door says it. */
export interface StationMapRoomState {
  readonly label: string;
  readonly icon: KitIcon;
  readonly color: string;
}
export interface StationMapState {
  plan: StationPlan;
  /** Of the station: two may have the same plan. */
  id?: string;
  /** Where this board stands, or the player when the map is their own. Left out for a station that they
   * only remember. */
  here?: WayPlace;
  /** What the character knows. Left out, it is a public board: every public place. */
  known?: {
    readonly seen: ReadonlySet<string>;
    readonly told: ReadonlySet<string>;
  };
  /** Their own ship at a berth of this station. */
  ownShip?: ShipAtBerth & { readonly name: string };
  /** Closed, locked, without air. */
  states?: ReadonlyMap<string, StationMapRoomState>;
  /** The current destination room. */
  guiding?: string;
  /** That way leads on to the own ship. */
  guidingShip?: boolean;
  /** Rooms targeted by tracked quests on this station. */
  questPins?: readonly StationMapQuestPin[];
}

const NOBODY: ReadonlySet<string> = new Set();
/** Every place on the map once, the areas in the plan's order. Without `known`: every public place. */
export function mapPlaces(
  ways: StationWays,
  here: WayPlace | undefined,
  known?: StationMapState["known"],
): MapPlace[] {
  const { plan } = ways;
  const order = new Map(plan.districts.map((d, i) => [d.id, i]));
  const rooms = known
    ? plan.rooms.filter(
        (r) =>
          r.kind !== "void" && (known.seen.has(r.id) || known.told.has(r.id)),
      )
    : [...ways.rooms.values()];
  return rooms
    .map((room): MapPlace => {
      const told = !!known && !known.seen.has(room.id),
        // Nobody knows what is in a room that they have only read about.
        berths = told ? [] : plan.berths.filter((b) => b.room === room.id);
      const said = told
        ? []
        : plan.fixtures
            .filter((f) => f.room === room.id && f.text)
            .map((f) => f.text);
      const codes = berthCode(berths);
      return {
        room: room.id,
        name: room.name,
        code: codes ? `${shortCode(room)} · ${codes}` : shortCode(room),
        district: room.district,
        deck: room.deck,
        words: [
          room.name,
          room.code,
          ...berths.map((b) => `berth ${b.id}`),
          ...said,
          plan.districts.find((d) => d.id === room.district)!.name,
          `deck ${room.deck}`,
        ]
          .join(" ")
          .toLowerCase(),
        distance:
          room.id === here?.room
            ? 0
            : here && ways.next(here, room.id)?.distance,
        ...(told && { told }),
        ...(room.access === "staff" && { staff: true }),
      };
    })
    .sort(
      (a, b) =>
        order.get(a.district)! - order.get(b.district)! ||
        a.deck - b.deck ||
        a.code.localeCompare(b.code),
    );
}
/** Every word must be found; names that start with the text come first. */
export function searchPlaces(places: readonly MapPlace[], text: string) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...places];
  const rank = (p: MapPlace) => {
    const name = p.name.toLowerCase();
    return name.startsWith(words[0]) ? 0 : name.includes(words[0]) ? 1 : 2;
  };
  return places
    .filter((p) => words.every((w) => p.words.includes(w)))
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (a.distance ?? Infinity) - (b.distance ?? Infinity),
    );
}
/** The way in a few short lines, as you would tell a visitor. */
export function guideSteps(plan: StationPlan, guide: StationGuide): string[] {
  const name = (id: string) => plan.rooms.find((r) => r.id === id)!.name;
  const steps: string[] = [];
  let through: string[] = [];
  const flush = (end?: string) => {
    if (through.length) steps.push(`Through ${through.join(", then ")}`);
    if (end) steps.push(end);
    through = [];
  };
  guide.legs.forEach((leg, i) => {
    if (leg.room !== guide.to && i > 0 && guide.legs[i - 1].room !== leg.room)
      through.push(name(leg.room));
    if (leg.link)
      flush(
        `${leg.link.kind === "stair" ? "Stairs" : "Lift"} to deck ${leg.link.toDeck}`,
      );
  });
  const berth = plan.berths.find(({ id }) => id === guide.berth);
  flush(
    berth
      ? `Your ship is at ${berthName(berth)}`
      : `Arrive at ${name(guide.to)}`,
  );
  return steps;
}

/** One deck of a wing for the map part. Every deck has the same bounds, so rooms stay put when the deck
 * changes. With `seen` only those rooms are there, and nothing says that there are more. */
export function deckScene(
  plan: StationPlan,
  wing: string,
  deck: number,
  options: {
    seen?: ReadonlySet<string>;
    /** For the editor of stations: secret rooms too. */
    secrets?: boolean;
    ownBerth?: string;
    /** Filled with the rooms that each door and mark belongs to. */
    owners?: Map<string, readonly string[]>;
  } = {},
) {
  const { seen } = options;
  const color = new Map(plan.districts.map((d) => [d.id, d.color]));
  const byId = new Map(plan.rooms.map((room) => [room.id, room]));
  const shows = (room: StationRoom | undefined) =>
    !!room && (seen ? seen.has(room.id) : options.secrets || !room.secret);
  const shown = plan.rooms.filter(
    (room) =>
      room.deck === deck &&
      room.wing === wing &&
      room.kind !== "void" &&
      shows(room),
  );
  const known = new Set(shown.map((room) => room.id));
  const areas = shown.map((room): MapArea => {
    const [x0, y0, x1, y1] = room.rect,
      open = room.access === "public",
      code = shortCode(room);
    return {
      id: room.id,
      name: nameText(room.name),
      short: open ? code : undefined,
      label: `${room.name}, ${code}`,
      tone: open ? "open" : "quiet",
      color: roomColor(room, (id) => color.get(id)),
      press: open || !!seen,
      loops: [
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ],
      ],
    };
  });
  // A door shows when one side of it is known, but never one to a secret room that nobody has found.
  const quiet = (id: string) => !!byId.get(id)?.secret && !shows(byId.get(id));
  const doors = plan.doors
    .filter(
      (d) =>
        d.deck === deck &&
        d.wing === wing &&
        d.kind !== "window" &&
        (known.has(d.a) || known.has(d.b)) &&
        !quiet(d.a) &&
        !quiet(d.b),
    )
    .map(({ at: [x, y], axis, width, kind, a, b }, i): MapLine => {
      const half = width / 2;
      options.owners?.set(`door-${i}`, [a, b]);
      return {
        id: `door-${i}`,
        look: "door",
        color: alpha(kind === "staff" ? palette.gold : palette.text, 0.75),
        points:
          axis === "x"
            ? [
                [x - half, y],
                [x + half, y],
              ]
            : [
                [x, y - half],
                [x, y + half],
              ],
      };
    });
  for (const room of shown) {
    if (room.secret || room.area !== "restricted") continue;
    const [x, y, u, v] = room.rect;
    const h = v - y;
    for (let t = x + 3; t < u + h; t += 4) {
      const id = "stripe-" + room.id + "-" + t;
      options.owners?.set(id, [room.id]);
      doors.push({
        id,
        look: "door",
        color: alpha(palette.red, 0.4),
        points: [
          [Math.max(x, t - h), Math.min(v, y + t - x)],
          [Math.min(t, u), Math.max(y, y + t - u)],
        ],
      });
    }
  }
  const berthMark = (berth: StationBerth) => {
    const own = berth.id === options.ownBerth;
    return {
      id: own ? OWN_SHIP : `berth-${berth.id}`,
      at: berth.at,
      label: own ? `Your ship, ${berthName(berth)}` : berthName(berth),
      ...(own
        ? { icon: "ship", color: palette.gold, press: true }
        : { text: berth.id }),
      push: berth.normal,
      size: own ? 30 : 20,
    } satisfies MapMark;
  };
  const marks: MapMark[] = [
    ...plan.links
      .filter(
        (link) =>
          link.wing === wing &&
          link.kind !== "hoist" &&
          link.stops.some(
            (stop) => stop.deck === deck && (!seen || known.has(stop.room)),
          ),
      )
      .map((link): MapMark => ({
        id: `link-${link.id}`,
        at: middle(link.rect),
        label: link.kind === "stair" ? "Stairs" : "Lift",
        icon: link.kind === "stair" ? "list-ordered" : "chevrons-up-down",
        color: palette.text,
      })),
    ...plan.berths
      .filter(
        (berth) =>
          known.has(berth.room) && berth.wing === wing && berth.kind !== "eva",
      )
      .map(berthMark),
  ];
  for (const link of plan.links)
    options.owners?.set(
      `link-${link.id}`,
      link.stops.filter((s) => s.deck === deck).map((s) => s.room),
    );
  for (const berth of plan.berths)
    options.owners?.set(
      berth.id === options.ownBerth ? OWN_SHIP : `berth-${berth.id}`,
      [berth.room],
    );
  const { bounds } = plan.wings.find((w) => w.id === wing)!;
  return { bounds, areas, lines: doors, marks } satisfies MapScene;
}

type Item = MapPlace | { heading: string; district: string };
const isHeading = (item: Item): item is Extract<Item, { heading: string }> =>
  "heading" in item;

/** How the map of each station was left, and what stood on it: it opens there again, and what came in
 * since then appears before one's eyes. */
export interface StationMapPlace {
  deck?: number;
  /** all: the whole deck. here: the player in the middle. place: where they moved it to. */
  on: "all" | "here" | "place";
  camera?: MapCamera;
  shown?: ReadonlySet<string>;
  /** Of the hologram: one deck or all of them, and where somebody turned it to. */
  hologram?: { readonly all: boolean; readonly camera?: OrbitCamera };
}
export type StationMapPlaces = Map<string, StationMapPlace>;

/** Metres across the narrow side of the map when it first opens on oneself. */
const NEAR_M = 74;
/** A hologram turns, so its place has one shape for every station. */
const HOLOGRAM_SHAPE = { w: 160, h: 100 };
const REVEAL_MS = 700,
  /** New rooms come one after the other, away from the player. */
  REVEAL_MS_PER_M = 9,
  REVEAL_LAST_MS = 1_500,
  NOTE_MS = 5_000;

/** What the pins and signs need to know of the map that they stand on. */
interface OverMap {
  readonly rect: Rect;
  readonly taken: Rect[];
  /** Where the name or the symbol of a room stands. */
  readonly words: ReadonlyMap<string, Rect>;
  /** Nothing while its deck is not shown. */
  spot(
    wing: string,
    deck: number,
    at: readonly [number, number],
  ): readonly [number, number] | undefined;
  /** The place for what is the matter with a room, or for the work in it. */
  badge(room: StationRoom, work: boolean): Rect | undefined;
}
/**
 * Where the mark of a room's state stands: its upper left corner, smaller where the symbol of the room
 * leaves little beside it, and under the symbol in a room too narrow for that.
 */
export function roomMark(room: Rect, block?: Rect): Rect {
  const corner = { x: room.x + 4, y: room.y + 4, w: 20, h: 20 };
  if (!block) return corner;
  const middle = block.x + block.w / 2,
    symbol = symbolSize(room),
    beside = middle - symbol / 2 - room.x,
    below = room.y + room.h - block.y - block.h,
    small = 14;
  if (beside >= 24 || block.y - room.y >= 24) return corner;
  if (beside >= small)
    return { x: room.x + 1, y: room.y + 2, w: small, h: small };
  if (below >= small)
    return {
      x: middle - small / 2,
      y: room.y + room.h - small - (below - small) / 2,
      w: small,
      h: small,
    };
  return corner;
}
/** The map of a station: what one knows of it, a place to look for, and the way there on the floor. */
export function createStationMap(
  read: () => StationMapState,
  actions: {
    /** Set or clear the destination room. `ship`: on through it to the own ship. */
    guide: (room: string | undefined, ship?: boolean) => void;
    /** They look at it from above rather than in 3D. Kept by the caller, also until the next visit. */
    above?: { get(): boolean; set(above: boolean): void };
    close: () => void;
    reducedMotion?: () => boolean;
    /** The map of space. */
    space?: () => void;
    /** Kept by the caller between two openings. */
    places?: StationMapPlaces;
    /** Opened at a kiosk or a computer: the whole deck first. */
    whole?: boolean;
  },
): CanvasServiceView & {
  select: (room: string | undefined) => void;
  /** Without a window, for a wall board or the component gallery. */
  drawIn: (ui: CanvasUI, r: Rect) => void;
  /** One line over the map for a few seconds. */
  note: (text: string) => void;
} {
  const still = actions.reducedMotion ?? prefersReducedMotion,
    saved: StationMapPlaces = actions.places ?? new Map();
  let manager: ReturnType<typeof createWindowManager> | undefined;
  let list: ReturnType<typeof createVirtualList<Item>> | undefined;
  let owner: CanvasUI | undefined;
  let deck: number | undefined,
    chosen: string | undefined,
    query = "";
  let view: MapView | undefined,
    /** In place of `view` wherever a graphics card draws the interface. */
    hologram: HologramMap | undefined,
    /** The hologram shows the map now. */
    solid = false,
    /** In 3D all decks at once, until somebody chooses one. */
    allDecks = true,
    above = actions.above?.get() ?? false,
    /** A window of its own, for menus. */
    windowed = false,
    scene: ReturnType<typeof deckScene> | undefined,
    owners = new Map<string, readonly string[]>(),
    sceneKey = "",
    wing = "";
  let plan: StationPlan | undefined,
    ways: StationWays | undefined,
    /** For rooms that only the crew may enter. */
    crewWays: StationWays | undefined,
    /** Everything open to visitors: what a sign points along. */
    signWays: StationWays | undefined,
    known: StationMapState["known"],
    knownKey = "",
    /** Counts how often what is known has changed. */
    learned = 0,
    posts: StationSignpost[] = [],
    places: MapPlace[] = [],
    items: Item[] = [],
    itemsKey = "",
    placesKey = "";
  let guide: StationGuide | undefined,
    guideKey = "";
  let nearby: readonly MapArea[] = [];
  let opened: string | undefined,
    count: { have: number; all: number } | undefined,
    /** The map is turned a quarter, because the station is so much larger that way. */
    turned = false,
    note: { text: string; until: number } | undefined;
  /** When each new room begins to show. */
  const reveal = new Map<string, number>();

  const roomOf = (id: string | undefined) =>
    id === undefined ? undefined : plan?.rooms.find((r) => r.id === id);
  let shipBerth: StationBerth | undefined;
  /** The room that is chosen, or the one in which the chosen ship is boarded. */
  const targetRoom = () =>
    roomOf(chosen === OWN_SHIP ? shipBerth && berthRoom(shipBerth) : chosen);
  const seenRoom = (id: string) => !known || known.seen.has(id);
  const waysTo = (room: StationRoom) =>
    !seenRoom(room.id)
      ? signWays!
      : known && room.access === "staff"
        ? crewWays!
        : ways!;
  let placeKey = "";
  const leave = () => {
    if (!view || !plan || opened !== placeKey) return;
    saved.set(placeKey, {
      deck,
      shown: known?.seen,
      ...(solid
        ? { on: "here", hologram: { all: allDecks, camera: hologram!.left } }
        : {
            on: view.fitted ? "all" : view.tracking ? "here" : "place",
            camera: { ...view.target },
          }),
    });
  };
  /** The way to a room, or through one to the own ship. */
  const wayTo = (id: string, here: WayPlace) => {
    const ship = id === OWN_SHIP ? shipBerth : undefined,
      room = roomOf(ship ? berthRoom(ship) : id);
    if (!room) return undefined;
    if (!ship && room.id === here.room) return undefined;
    const by = (ways: StationWays) =>
      ship ? shipGuide(ways, here, ship.id) : stationGuide(ways, here, room.id);
    // Whoever woke up in the clinic knows no way back: then along the signs.
    return by(waysTo(room)) ?? by(signWays!);
  };

  function learn(state: StationMapState) {
    const id = state.id ?? state.plan.id,
      moved = placeKey !== id;
    placeKey = id;
    const pinned = (state.questPins ?? [])
      .filter((p) => !p.work && state.known && !state.known.seen.has(p.room))
      .map((p) => p.room);
    const key = state.known
      ? `${[...state.known.seen].join()}|${[...state.known.told].join()}|${pinned.join()}`
      : "all";
    if (!moved && plan === state.plan && key === knownKey) return;
    const before = moved ? saved.get(id)?.shown : known?.seen;
    if (moved) chosen = undefined;
    learned++;
    plan = state.plan;
    nearby = [];
    knownKey = key;
    known = state.known && {
      seen: state.known.seen,
      // Whoever sends them somewhere has told them the name.
      told: new Set([...state.known.told, ...pinned]),
    };
    signWays = stationWays(plan);
    ways = known ? knownWays(plan, known.seen) : signWays;
    crewWays = known && knownWays(plan, known.seen, "staff");
    posts = known ? stationSignposts(plan, known.seen, known.told) : [];
    sceneKey = placesKey = itemsKey = guideKey = "";
    const open = stationMapRooms(plan, "public");
    count = known && {
      all: open.length,
      have: open.filter((id) => known!.seen.has(id)).length,
    };
    if (!known || !before || still() || owner?.hasHologram) return;
    const now = performance.now(),
      from = state.here;
    for (const id of known.seen) {
      if (before.has(id)) continue;
      const room = roomOf(id);
      if (!room) continue;
      const [x, y] = middle(room.rect),
        far = from ? Math.hypot(x - from.at[0], y - from.at[1]) : 0;
      reveal.set(id, now + Math.min(REVEAL_LAST_MS, far * REVEAL_MS_PER_M));
    }
  }
  function refresh(state: StationMapState) {
    learn(state);
    const { here, ownShip } = state;
    if (chosen === OWN_SHIP && !ownShip) chosen = undefined;
    shipBerth = ownShip && plan!.berths.find(({ id }) => id === ownShip.berth);
    // To the metre: a walking player must not rebuild the list every frame.
    const at = `${
      here
        ? `${here.room}/${here.at.map((v) => Math.round(v / 3)).join()}`
        : "away"
    }/${ownShip?.berth}/${ownShip?.name}`;
    if (at !== placesKey) {
      placesKey = at;
      places = mapPlaces(ways!, here, known).map((p) =>
        // Ways through staff doors, and along the signs.
        p.distance === undefined && here
          ? {
              ...p,
              distance: (
                waysTo(roomOf(p.room)!).next(here, p.room) ??
                signWays!.next(here, p.room)
              )?.distance,
            }
          : p,
      );
      if (ownShip && shipBerth) places.unshift(shipPlace(ownShip.name, here));
      itemsKey = guideKey = "";
    }
    const key = query.trim();
    if (itemsKey !== `q${key}`) {
      itemsKey = `q${key}`;
      const found = searchPlaces(places, key);
      items = [];
      if (key) items.push(...found);
      else {
        items.push(...found.filter(({ ship }) => ship));
        for (const d of state.plan.districts) {
          const own = found.filter((p) => !p.ship && p.district === d.id);
          if (own.length)
            items.push(
              {
                heading: isMedicalLetter(d.letter)
                  ? d.name
                  : `${d.letter}  ${d.name}`,
                district: d.id,
              },
              ...own,
            );
        }
      }
    }
    const goal =
      chosen === OWN_SHIP ? `${chosen}/${shipBerth?.id}` : (chosen ?? "");
    if (!targetRoom()) guide = undefined;
    else if (guideKey !== goal) {
      guideKey = goal;
      guide = here && wayTo(chosen!, here);
    }
  }
  function shipPlace(name: string, here: WayPlace | undefined): MapPlace {
    const berth = shipBerth!,
      room = roomOf(berthRoom(berth))!;
    return {
      room: OWN_SHIP,
      name: name || "Your ship",
      code: berthName(berth),
      district: room.district,
      deck: room.deck,
      words:
        `your own ship ${name} ${berthName(berth)} ${berth.id}`.toLowerCase(),
      distance: here && wayTo(OWN_SHIP, here)?.distance,
      ship: true,
    };
  }
  /** `onMap`: pressed in the picture, which then stays where it is unless it shows all decks. */
  const select = (room: string | undefined, onMap = false) => {
    nearby = [];
    if (owner?.phone) owner.phone.closePlaces(owner);
    chosen = room;
    guideKey = "";
    if (!onMap || (allDecks && !above))
      hologram?.look(room ? "chosen" : "keep");
    const target = targetRoom();
    if (target) {
      // A place that is only a name is shown where the way to it leaves what one knows.
      const post = seenRoom(target.id)
        ? undefined
        : posts.find((p) => p.rooms.includes(target.id));
      if (seenRoom(target.id) || room === OWN_SHIP) deck = target.deck;
      else if (post) deck = post.deck;
      // Zoomed in, the place you ask about comes to the middle.
      if (view && !view.fitted && (post || seenRoom(target.id)))
        view.focus(
          room === OWN_SHIP ? shipBerth!.at : (post?.at ?? middle(target.rect)),
        );
    }
    owner?.invalidate();
  };
  const nearScale = (r: Rect) => NEAR_M / Math.max(1, Math.min(r.w, r.h));
  /** What can be done with a place: with a right click on the map or in the list. */
  function openMenu(
    id: string | undefined,
    at: { readonly x: number; readonly y: number },
  ) {
    const state = read(),
      { here, guiding } = state;
    if (!here) return;
    const lit = guiding && state.guidingShip ? OWN_SHIP : guiding,
      room = roomOf(id),
      place = places.find((p) => p.room === id),
      way = id === undefined ? undefined : wayTo(id, here),
      entries: ItemAction[] = [];
    if (place && id !== lit)
      entries.push({
        id: "guide",
        label: "Set destination",
        icon: "route",
        disabled: !way,
        reason: way
          ? undefined
          : id === here.room
            ? "You are already here"
            : "There is no way there that you know",
        action: () => {
          guideTo(id!);
          if (chosen !== id) select(id, true);
        },
      });
    if (lit)
      entries.push({
        id: "clear",
        label: "Clear destination",
        icon: "close",
        action: () => actions.guide(undefined),
      });
    if (!entries.length) return;
    manager!.openContextMenu({
      windowId: windowed ? "station-map" : undefined,
      anchor: { ...at, w: 0, h: 0 },
      title: place && nameText(place.ship ? "Your ship" : room!.name),
      subtitle:
        place &&
        [place.code, way && `${walkingDistance(way.distance)} on foot`]
          .filter(Boolean)
          .join(" · "),
      entries,
    });
    owner!.invalidate();
  }
  /** Lights the way to a place on the floor. */
  const guideTo = (id: string) =>
    id === OWN_SHIP
      ? shipBerth && actions.guide(berthRoom(shipBerth), true)
      : actions.guide(id);
  /** Wherever a way is lit already, one opens the map to see it. */
  function startHologram(state: StationMapState) {
    const last = actions.whole ? undefined : saved.get(placeKey);
    opened = placeKey;
    // On a phone all of them at once are too small to press.
    allDecks = last?.hologram?.all ?? !owner?.phone;
    deck = last?.deck;
    hologram!.begin(last?.hologram?.camera);
    if (!chosen && state.guiding) {
      select(state.guidingShip ? OWN_SHIP : state.guiding);
      refresh(state);
    }
  }
  /** The first picture: as it was left, or oneself in the middle. */
  function start(r: Rect, state: StationMapState) {
    const last = saved.get(placeKey),
      { here } = state;
    opened = placeKey;
    if (actions.whole || !known || (!last && !here)) return view!.fit();
    if (!last || (last.on === "here" && here)) {
      deck = undefined;
      const scale = last?.camera?.scale ?? nearScale(r);
      view!.start({ x: here!.at[0], y: here!.at[1], scale });
      view!.track(here!.at, scale, 1);
      return;
    }
    deck = last.deck;
    if (last.on === "all" || !last.camera) view!.fit();
    else view!.start(last.camera);
  }

  /** What "show all" fits: the known rooms. The decks above share one frame, so rooms stay put when the deck
   * changes; the landing pads below lie beside the station and have their own. */
  function knownBounds(shown: number): MapScene["bounds"] | undefined {
    if (!known) return;
    const rooms = plan!.rooms.filter(
      (room) =>
        room.wing === wing && room.deck > 0 === shown > 0 && seenRoom(room.id),
    );
    if (!rooms.length) return;
    const side = (i: number, pick: (...v: number[]) => number) =>
      pick(...rooms.map(({ rect }) => rect[i]!));
    const [x0, y0, x1, y1] = [
        side(0, Math.min),
        side(1, Math.min),
        side(2, Math.max),
        side(3, Math.max),
      ],
      more = Math.max(0, (NEAR_M - Math.max(x1 - x0, y1 - y0)) / 2);
    return [x0 - more, y0 - more, x1 + more, y1 + more];
  }
  /** Size of the public decks: it settles how the window is laid out and whether the map is turned, so
   * neither changes while somebody finds more rooms or looks at another deck. */
  function stationSize(state: StationMapState) {
    const part = state.here?.wing ?? wingOfKnown(state.plan),
      own = state.plan.rooms.filter(
        (q) => q.wing === part && q.kind !== "void" && !q.secret,
      ),
      open = own.filter((q) => q.deck > 0 && q.access === "public"),
      rects = (open.length ? open : own).map(({ rect }) => rect);
    if (!rects.length) return { w: NEAR_M, h: NEAR_M };
    const span = (from: 0 | 1, to: 2 | 3) =>
      Math.max(...rects.map((q) => q[to])) -
      Math.min(...rects.map((q) => q[from]));
    return { w: span(0, 2), h: span(1, 3) };
  }
  const wingOfKnown = (plan: StationPlan) =>
    roomOf([...(known?.seen ?? [])][0])?.wing ?? plan.wings[0]!.id;
  /** Names behind the doors at the edge of what one knows. */
  function drawPosts({ rect: r, spot, taken }: OverMap) {
    const ui = owner!,
      c = ui.ctx,
      within = { x: r.x + 4, y: r.y + 4, w: r.w - 8, h: r.h - 8 },
      size = 16,
      h = ui.phone ? 48 : 28;
    for (const post of posts) {
      // Over all decks they would hide each other.
      if (solid && allDecks && !above && !post.rooms.includes(chosen ?? ""))
        continue;
      const foot = spot(post.wing, post.deck, post.at);
      if (!foot) continue;
      const rooms = post.rooms.map((id) => roomOf(id)!),
        here = rooms.find(({ id }) => id === chosen) ?? rooms[0]!,
        more = rooms.length - 1,
        [px, py] = foot;
      if (px < r.x || px > r.x + r.w || py < r.y || py > r.y + r.h) continue;
      const text =
          nameText(here.name) +
          (more ? ` +${more}` : "") +
          (post.toDeck === undefined ? "" : ` · deck ${post.toDeck}`),
        [east, north] = post.push ?? [0, 1],
        out = spot(post.wing, post.deck, [
          post.at[0] + east,
          post.at[1] + north,
        ]) ?? [px, py - 1],
        across = Math.abs(out[0] - px) > Math.abs(out[1] - py),
        // To the right and up on the screen.
        dx = across ? Math.sign(out[0] - px) : 0,
        dy = across ? 0 : Math.sign(py - out[1]),
        on = here.id === chosen;
      // Before the door, then a little to one side or further out. A stair or a lift has four sides.
      const beside = (w: number) => {
        const places: Rect[] = [];
        for (const out of [0, 1, 2, 3])
          for (const [ax, ay] of post.push
            ? [[dx, dy] as const]
            : [
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1],
              ])
            for (const slide of [0, 1, -1, 2, -2]) {
              const far = 14 + out * (h + 4);
              places.push({
                x:
                  px - w / 2 + ax! * (w / 2 + far) + (ay ? (slide * w) / 3 : 0),
                y:
                  py -
                  h / 2 -
                  ay! * (h / 2 + far) +
                  (ax ? slide * (h * 0.7) : 0),
                w,
                h,
              });
            }
        const box = clearPlace(places, taken, within);
        return { box, hides: taken.some((t) => overlap(box, t) > 40) };
      };
      // Where the name would lie on something else, its arrow alone; the list has the name.
      const named = beside(Math.min(within.w, textWidth(ui, text, size) + 38)),
        short = named.hides && !on,
        { box } = short ? beside(h) : named,
        { w } = box;
      taken.push(box);
      const id = `station-map-post-${post.id}`,
        over = ui.hover === id,
        ink = on ? palette.gold : palette.text;
      c.strokeStyle = alpha(ink, 0.6);
      c.lineWidth = 1.5;
      c.setLineDash([4, 4]);
      c.beginPath();
      c.moveTo(px, py);
      c.lineTo(clamp(px, box.x, box.x + w), clamp(py, box.y, box.y + h));
      c.stroke();
      chamfer(ui, box, 6);
      c.fillStyle = alpha("#081421", 0.94);
      c.fill();
      c.strokeStyle = alpha(ink, on || over ? 1 : 0.55);
      c.stroke();
      c.setLineDash([]);
      const arrow: KitIcon =
        post.toDeck !== undefined
          ? post.toDeck > post.deck
            ? "arrow-up"
            : "arrow-down"
          : dx > 0
            ? "arrow-right"
            : dx < 0
              ? "arrow-left"
              : dy > 0
                ? "arrow-up"
                : "arrow-down";
      drawIcon(
        ui,
        {
          x: box.x + (short ? (h - 18) / 2 : 7),
          y: box.y + (h - 18) / 2,
          w: 18,
          h: 18,
        },
        arrow,
        { color: palette.gold },
      );
      if (!short)
        drawText(ui, text, box.x + 29, box.y + (h - 18) / 2, {
          size,
          color: ink,
          width: box.w - 34,
        });
      pushControl(ui, {
        id,
        label: `${here.name}, this way`,
        rect: box,
        a11y: {
          role: "button",
          label: `${here.name}, this way`,
          selected: on,
        },
        action: () => select(here.id),
        context: (e) => openMenu(here.id, e),
      });
    }
  }

  function drawMap(r: Rect, state: StationMapState, shown: number) {
    const { plan, here, ownShip } = state;
    const part = here?.wing ?? wingOfKnown(plan);
    const key = `${plan.id}/${part}/${shown}/${ownShip?.berth}`;
    if (sceneKey !== key) {
      // Another wing has its own frame, so an old view would show nothing.
      if (wing && wing !== part) view!.fit();
      wing = part;
      sceneKey = key;
      const letter = new Map(plan.districts.map((d) => [d.id, d]));
      owners.clear();
      scene = deckScene(plan, part, shown, {
        seen: known?.seen,
        ownBerth: ownShip?.berth,
        owners,
      });
      const around = knownBounds(shown);
      if (around) scene.bounds = [...around];
      scene.areas = scene.areas.map((area) => {
        const room = roomOf(area.id)!;
        return {
          ...area,
          symbol: (ui: CanvasUI, at: Rect) =>
            drawRoomTile(
              ui,
              at,
              room,
              room.access === "public"
                ? letter.get(room.district)!
                : { letter: "", color: palette.muted },
            ),
        };
      });
    }
    if (opened !== placeKey) start(r, state);
    const metre = 1 / view!.camera.scale,
      width = clamp(metre, 4, 7),
      size = clamp(4 * metre, 18, 30);
    const way = (guide?.legs ?? [])
      .filter((leg) => leg.deck === shown && seenRoom(leg.room))
      .map((leg, i): MapLine => ({
        id: `way-${i}`,
        look: "way",
        color: palette.gold,
        width,
        points: leg.points,
      }));
    const now = performance.now();
    let coming = false;
    const share = (id: string) => {
      const from = reveal.get(id);
      if (from === undefined) return undefined;
      const t = (now - from) / REVEAL_MS;
      if (t >= 1) {
        reveal.delete(id);
        return undefined;
      }
      coming = true;
      return t <= 0 ? 0 : 1 - (1 - t) ** 2;
    };
    const areas = reveal.size
      ? scene!.areas.map((area) => {
          const part = share(area.id);
          return part === undefined ? area : { ...area, shown: part };
        })
      : scene!.areas;
    if (coming) owner!.wake(60);
    // A door, a stair or a berth comes with its room, not before it.
    const reached = new Map(areas.map((a) => [a.id, a.shown ?? 1]));
    const there = ({ id }: { id: string }) =>
      !coming ||
      !!owners.get(id)?.some((room) => (reached.get(room) ?? 0) > 0.4);
    view!.draw(
      r,
      {
        ...scene!,
        areas: owner?.phone
          ? areas.map((area) => ({ ...area, press: false }))
          : areas,
        lines: [...scene!.lines.filter(there), ...way],
        // Stairs and lifts shrink with the deck, and on a very small one they are left out: they never hide
        // the rooms.
        marks: scene!.marks
          .filter((m) => there(m) && (metre >= 2 || !m.id.startsWith("link-")))
          .map((m) => (m.id.startsWith("link-") ? { ...m, size } : m)),
        here: here?.deck === shown ? { at: here.at } : undefined,
      },
      {
        selected: chosen,
        onSelect: select,
        onPlace: owner?.phone
          ? (at) => {
              if (!owner?.phone) return;
              const choices = owner.phone.roomsAt(
                areas,
                at,
                view!.camera.scale,
              );
              if (choices.length === 1) select(choices[0]!.id);
              else if (choices.length) {
                nearby = choices;
                owner.invalidate();
              }
            }
          : undefined,
        follow: here?.at,
        turned,
        north: true,
        onContext: openMenu,
        over: ({ pixel, taken, words }) => {
          // The buttons for the zoom.
          taken.push({ x: r.x + r.w - 52, y: r.y + r.h - 132, w: 52, h: 132 });
          const corners = ({ rect: [x0, y0, x1, y1] }: StationRoom) => {
            const a = pixel([x0, y0]),
              b = pixel([x1, y1]);
            return {
              x: Math.min(a[0], b[0]),
              y: Math.min(a[1], b[1]),
              w: Math.abs(a[0] - b[0]),
              h: Math.abs(a[1] - b[1]),
            };
          };
          drawOver(state, {
            ...{ rect: r, taken, words },
            spot: (at, on, p) =>
              at === part && on === shown ? pixel(p) : undefined,
            badge(room, work) {
              if (room.deck !== shown || !seenRoom(room.id)) return;
              const box = corners(room);
              if (!work) return roomMark(box, words.get(room.id));
              // In the corner, so the name of the room stays free.
              const size = 20;
              return {
                ...{ x: box.x + box.w - size - 1, y: box.y + 1 },
                ...{ w: size, h: size },
              };
            },
          });
        },
      },
    );
    drawNote(r, now);
  }
  /** Pins, signs at the edge of what is known, and what is the matter with a room: on both kinds of map. */
  function drawOver(state: StationMapState, over: OverMap) {
    const { rect: r, spot, words, taken } = over,
      ui = owner!,
      target = roomOf(chosen),
      pinSize = 30;
    /** A pin stands on the symbol of a room, or on its name. None for a room out of the picture. */
    const pinAt = (room: StationRoom): Rect | undefined => {
      const at = spot(room.wing, room.deck, middle(room.rect));
      if (!at || !seenRoom(room.id)) return;
      const [x, y] = at,
        name = words.get(room.id),
        foot = name?.y ?? y - 6;
      if (foot < r.y || foot > r.y + r.h || x < r.x || x > r.x + r.w) return;
      const box = (top: number, left = x - pinSize / 2): Rect => ({
        x: left,
        y: Math.max(r.y + 2, top),
        w: pinSize,
        h: pinSize,
      });
      // In a low room it stands in the middle rather than on the name of the next room.
      return clearPlace(
        [
          box(foot - pinSize + 3),
          ...(solid && name
            ? [
                box(foot - 3, name.x + name.w - 2),
                box(foot - 3, name.x - pinSize + 2),
              ]
            : []),
          box(y - pinSize / 2),
        ],
        [...words].flatMap(([id, box]) =>
          id === room.id && !solid ? [] : [box],
        ),
        r,
      );
    };
    const pins: [at: Rect, color: string][] = [];
    const pin = (room: StationRoom | undefined, ready?: boolean) => {
      const at = room && pinAt(room);
      if (!at) return;
      pins.push([at, ready ? palette.green : palette.gold]);
      taken.push(at);
    };
    for (const { room, ready, work } of state.questPins ?? [])
      if (!work && room !== target?.id) pin(roomOf(room), ready);
    if (target && target.id !== state.here?.room)
      pin(target, state.questPins?.find((p) => p.room === target.id)?.ready);
    drawPosts(over);
    for (const [id, { icon, color }] of state.states ?? []) {
      const room = roomOf(id),
        at = room && over.badge(room, false);
      if (at) drawIcon(ui, at, icon, { color, glow: true });
    }
    for (const { room: id, work } of state.questPins ?? []) {
      const room = roomOf(id),
        at = work && room && id !== target?.id && over.badge(room, true);
      // In a room too small for both, its symbol counts more; the list says who has work.
      if (at && !taken.some((t) => overlap(at, t)))
        drawWorkBadge(ui, at, false);
    }
    for (const [at, color] of pins)
      drawIcon(ui, at, "map-pin", { color, glow: true });
  }
  function drawHologram(r: Rect, state: StationMapState, shown: number) {
    hologram!.draw(r, {
      plan: state.plan,
      key: `${learned}`,
      seen: known?.seen,
      here: state.here,
      ownShip: state.ownShip,
      ...{ chosen, guide, above, deck: shown, all: allDecks && !above },
      over(frame: HologramMapFrame) {
        drawOver(state, {
          ...{ rect: r, taken: frame.taken, words: frame.names },
          spot: frame.spot,
          badge({ id }, work) {
            const box = frame.names.get(id),
              size = 18;
            return (
              box && {
                x: work ? box.x + box.w + 1 : box.x - size + 1,
                y: box.y + 2,
                ...{ w: size, h: size },
              }
            );
          },
        });
      },
    });
    drawNote(r, performance.now());
  }
  function drawNote(r: Rect, now: number) {
    if (!note) return;
    if (now >= note.until) {
      note = undefined;
      return;
    }
    const ui = owner!,
      w = Math.min(r.w - 16, textWidth(ui, note.text, 18) + 56),
      box = { x: r.x + (r.w - w) / 2, y: r.y + 12, w, h: 40 };
    chamfer(ui, box, 8);
    ui.ctx.fillStyle = alpha("#0c2b22", 0.96);
    ui.ctx.fill();
    ui.ctx.strokeStyle = palette.green;
    ui.ctx.lineWidth = 1.5;
    ui.ctx.stroke();
    drawIcon(ui, { x: box.x + 12, y: box.y + 10, w: 20, h: 20 }, "check", {
      color: palette.green,
    });
    drawText(ui, note.text, box.x + 40, box.y + 9, {
      size: 18,
      width: w - 50,
    });
    ui.wake(Math.max(60, note.until - now));
  }

  function drawDetail(ui: CanvasUI, r: Rect, state: StationMapState) {
    const { plan, here } = state;
    const ship = chosen === OWN_SHIP ? state.ownShip : undefined,
      room = targetRoom();
    ui.panel(r);
    const x = r.x + 14,
      w = r.w - 28;
    if (!room) {
      const few = !!count && count.have < count.all / 2;
      drawText(ui, "Where do you want to go?", x, r.y + 12, {
        size: 18,
        width: w,
      });
      ui.paragraph(
        few
          ? "The map fills as you walk and read signs. A map kiosk shows every public place."
          : "Tap a room on the map or in the list.",
        { x, y: r.y + 40, w, h: r.h - 46 },
        16,
      );
      return;
    }
    const area = plan.districts.find((d) => d.id === room.district)!,
      told = !ship && !seenRoom(room.id);
    drawText(ui, ship ? ship.name || "Your ship" : room.name, x, r.y + 10, {
      name: !ship,
      size: 20,
      width: ui.phone ? w - 58 : w,
    });
    const distance = !here
      ? ""
      : !ship && room.id === here.room
        ? "You are here"
        : guide
          ? `${walkingDistance(guide.distance)} on foot`
          : "No way there that you know";
    const questPin = ship
        ? undefined
        : state.questPins?.find(
            (p) => p.room === room.id && (!p.work || !told),
          ),
      roomState = told || ship ? undefined : state.states?.get(room.id);
    drawText(
      ui,
      [
        ship
          ? `Your ship · ${berthName(shipBerth!)}`
          : `${codeFrom(room, here?.deck ?? room.deck)} · ${nameText(area.name)}`,
        distance,
      ]
        .filter(Boolean)
        .join(" · "),
      x,
      r.y + 38,
      { size: 16, color: palette.muted, width: ui.phone ? w - 50 : w },
    );
    const [line, color] = questPin
      ? [pinText(questPin), questPin.ready ? palette.green : palette.gold]
      : roomState
        ? [roomState.label, roomState.color]
        : told
          ? ["You only know the name", palette.gold]
          : ship
            ? ["", palette.muted]
            : !room.secret && room.area === "restricted"
              ? ["Restricted · Guards shoot on sight", palette.red]
              : !room.secret && room.area === "private"
                ? ["Private · Crew only", palette.gold]
                : room.access === "staff"
                  ? ["Authorised crew only", palette.gold]
                  : ["", palette.muted];
    if (line) drawText(ui, line, x, r.y + 61, { size: 16, color, width: w });
    if (!here) return;
    const button = {
      x,
      y: r.y + r.h - (ui.phone ? 58 : 52),
      w,
      h: ui.phone ? 48 : 40,
    };
    const top = r.y + (line ? 84 : 62);
    if (guide && button.y - top > 24) {
      const steps = guideSteps(plan, guide);
      // Of rooms that they have not seen, the signs tell and not the map.
      if (told || guide.legs.some((leg) => !seenRoom(leg.room)))
        steps.splice(
          0,
          steps.length - (ship ? 1 : 0),
          "Follow the station signs",
        );
      ui.paragraph(
        steps.join(". ") + ".",
        { x, y: top, w, h: button.y - top - 6 },
        16,
        palette.text,
      );
    }
    const lit = state.guiding === room.id && !state.guidingShip === !ship;
    drawButton(
      ui,
      "station-map-guide",
      ui.phone && w < 280
        ? lit
          ? "Stop guiding"
          : "Guide me"
        : lit
          ? "Clear destination"
          : "Set destination",
      button,
      () => (lit ? actions.guide(undefined) : guideTo(chosen!)),
      {
        icon: lit ? "close" : "route",
        variant: lit ? "secondary" : "primary",
        disabled: !guide && !lit,
        reason:
          !ship && room.id === here.room
            ? "You are already here"
            : guide
              ? undefined
              : "There is no way there that you know",
      },
    );
  }

  /** What the signs on the map mean, where the window has room to spare. Only signs that are on it. */
  function drawLegend(ui: CanvasUI, r: Rect, state: StationMapState) {
    const links = state.plan.links.filter(
        ({ kind, stops }) =>
          kind !== "hoist" && stops.some((stop) => seenRoom(stop.room)),
      ),
      marks = solid
        ? links.map(({ kind }) => ({
            label: kind === "stair" ? "Stairs" : "Lift",
          }))
        : (scene?.marks ?? []),
      pins = state.questPins ?? [],
      icon = (name: KitIcon, color: string) => (at: Rect) =>
        drawIcon(ui, at, name, { color });
    const signs: [boolean, string, (at: Rect) => void][] = [
      [
        !!state.here,
        "You",
        ({ x, y, w, h }) => {
          ui.ctx.fillStyle = palette.red;
          ui.ctx.beginPath();
          ui.ctx.arc(x + w / 2, y + h / 2, 7, 0, Math.PI * 2);
          ui.ctx.fill();
        },
      ],
      [!!state.ownShip, "Your ship", icon("ship", palette.gold)],
      [
        marks.some((m) => m.label === "Lift"),
        "Lift",
        icon("chevrons-up-down", palette.text),
      ],
      [
        marks.some((m) => m.label === "Stairs"),
        "Stairs",
        icon("list-ordered", palette.text),
      ],
      [pins.some((p) => !p.work), "Your job", icon("map-pin", palette.gold)],
      [
        pins.some((p) => p.work),
        "Work offered",
        (at) => drawWorkBadge(ui, at, false),
      ],
      [!!guide, "The way", icon("route", palette.gold)],
      [
        posts.length > 0,
        "Only read on a sign",
        icon("arrow-right", palette.gold),
      ],
    ];
    const shown = signs.filter(([on]) => on),
      columns = r.w >= 300 ? 2 : 1,
      rows = Math.floor((r.h - 20) / 32);
    ui.panel(r);
    shown.slice(0, rows * columns).forEach(([, text, draw], i) => {
      const w = (r.w - 24) / columns,
        x = r.x + 12 + (i % columns) * w,
        y = r.y + 12 + Math.floor(i / columns) * 32;
      draw({ x, y, w: 22, h: 22 });
      drawText(ui, text, x + 32, y + 2, { size: 16, width: w - 36 });
    });
  }

  /** Decks with something on them. */
  const decksOf = (state: StationMapState) => {
    // A hologram shows every part of the station at once.
    const part = solid ? undefined : state.here?.wing;
    return [
      ...new Set(
        state.plan.rooms
          .filter(
            (q) =>
              q.kind !== "void" &&
              (!part || q.wing === part) &&
              (known ? known.seen.has(q.id) : !q.secret),
          )
          .map((q) => q.deck),
      ),
    ].sort((a, b) => b - a);
  };
  function drawBar(
    ui: CanvasUI,
    r: Rect,
    map: Rect,
    state: StationMapState,
    shown: number,
  ) {
    const { here } = state,
      decks = decksOf(state),
      wide = r.w > 560;
    let x = r.x + r.w;
    /** From the right, with its words where there is room for them. */
    const tool = (
      id: string,
      icon: KitIcon,
      label: string,
      words: string,
      width: number,
      run: () => void,
    ) => {
      const w = wide ? width : r.h,
        at = { x: x - w, y: r.y, w, h: r.h };
      if (wide) drawButton(ui, id, words, at, run, { icon });
      else
        drawIconButton(ui, id, icon, label, at, run, { variant: "secondary" });
      x = at.x - 6;
    };
    if (actions.space)
      tool(
        ...(["station-map-space", "star-map", "Space map"] as const),
        ...(["Space map", 148, actions.space] as const),
      );
    if (here)
      tool(
        ...(["station-map-you", "locate", "Find yourself", "You"] as const),
        98,
        () => {
          deck = undefined;
          if (solid) {
            allDecks = false;
            hologram!.look("you");
          } else
            view!.track(here.at, Math.min(view!.camera.scale, nearScale(map)));
          ui.invalidate();
        },
      );
    if (solid) {
      const look = (next: boolean) => {
        if (next === above) return;
        above = next;
        actions.above?.set(next);
        hologram!.look("chosen");
      };
      if (wide && !ui.phone) {
        const w = 118;
        drawSegmented(
          ui,
          "station-map-look",
          { x: x - w, y: r.y, w, h: r.h },
          {
            label: "Look at the map",
            value: above ? "top" : "3d",
            options: [
              { value: "3d", label: "3D" },
              { value: "top", label: "Top" },
            ],
            change: (value) => look(value === "top"),
          },
        );
        x -= w + 6;
      } else {
        const w = Math.max(54, r.h);
        x -= w;
        drawButton(
          ui,
          "station-map-look",
          above ? "3D" : "Top",
          { x, y: r.y, w, h: r.h },
          () => look(!above),
          {
            fontSize: 15,
            description: above ? "Look at it in 3D" : "Look from above",
          },
        );
        x -= 6;
      }
    }
    /** Nothing: all of them. */
    const value = solid && allDecks && !above ? undefined : shown,
      values = solid && !above ? [undefined, ...decks] : decks,
      bar = {
        x: r.x,
        y: r.y,
        w: Math.min(x - r.x - 2, 170 * values.length),
        h: r.h,
      },
      room = bar.w / Math.max(1, values.length);
    const changeDeck = (next: number | undefined) => {
      if (solid) {
        // From one deck to another the view stays as somebody has turned it.
        if (value === undefined || next === undefined || !hologram!.left)
          hologram!.look("keep");
        allDecks = next === undefined;
      }
      deck = next ?? deck;
      // Somebody who looks at another deck is no longer followed on this one.
      if (view!.tracking) view!.focus([view!.camera.x, view!.camera.y]);
      ui.invalidate();
    };
    if (ui.phone) return ui.phone.decks(ui, bar, values, value, changeDeck);
    drawSegmented(ui, "station-map-deck", bar, {
      label: "Deck",
      value: value === undefined ? "all" : String(value),
      options: values.map((d) =>
        d === undefined
          ? { value: "all", label: room > 100 ? "All decks" : "All" }
          : {
              value: String(d),
              label:
                room > 120 && d === here?.deck
                  ? `Deck ${d} · you`
                  : room > 66
                    ? `Deck ${d}`
                    : String(d),
            },
      ),
      change: (next) => changeDeck(next === "all" ? undefined : Number(next)),
    });
  }

  function drawPlaces(ui: CanvasUI, column: Rect, state: StationMapState) {
    const { plan, here } = state,
      { x, w: side } = column;
    drawSearchBox(
      ui,
      "station-map-search",
      { x, y: column.y, w: side },
      {
        value: query,
        change: (text) => {
          query = text;
          ui.invalidate();
        },
        label: "Find a place",
        placeholder: "Find a shop, room or berth",
        results: `${items.filter((i) => !isHeading(i)).length}`,
        submit: () => {
          const first = items.find((i): i is MapPlace => !isHeading(i));
          if (query.trim() && first) select(first.room);
        },
      },
    );
    let under = column.y + 46;
    if (count && count.have < count.all && column.h > 200) {
      drawText(
        ui,
        `You know ${count.have} of ${count.all} public places`,
        x + 2,
        under,
        { size: 16, color: palette.muted, width: side },
      );
      under += 26;
    }
    const pinByRoom = new Map(
      (state.questPins ?? []).map((p) => [p.room, p] as const),
    );
    const bottom = column.y + column.h;
    const color = new Map(plan.districts.map((d) => [d.id, d.color]));
    list!.draw(
      { x, y: under, w: side, h: Math.max(40, bottom - under) },
      {
        items,
        rowHeight: (item) => (isHeading(item) ? 32 : 52),
        layoutKey: itemsKey + knownKey,
        keyOf: (item) => (isHeading(item) ? `h-${item.district}` : item.room),
        labelOf: (item) => (isHeading(item) ? item.heading : item.name),
        isHeading,
        stickyHeadings: true,
        activateOnClick: true,
        mode: "single",
        selected: new Set(chosen ? [chosen] : []),
        onActivate: (item) => !isHeading(item) && select(item.room),
        onContext: (item, _, at) => !isHeading(item) && openMenu(item.room, at),
        status: items.length
          ? undefined
          : {
              kind: "empty",
              title: "Nothing by that name",
              detail: known
                ? "You only find what you know. Try a map kiosk."
                : "Try a shorter word, or a room code from a door.",
            },
        render: (item, row, look) => {
          const c = ui.ctx;
          if (isHeading(item)) {
            c.fillStyle = palette.well;
            c.fillRect(row.x, row.y, row.w, row.h);
            c.fillStyle = color.get(item.district)!;
            c.fillRect(row.x + 4, row.y + 7, 5, 18);
            drawText(ui, item.heading, row.x + 16, row.y + 6, {
              name: true,
              size: 16,
              color: color.get(item.district)!,
            });
            return;
          }
          const pin = pinByRoom.get(item.room);
          drawRowContent(
            ui,
            `station-map-row-${item.room}`,
            row,
            {
              title: item.ship ? item.name : nameText(item.name),
              detail: `${item.ship ? "Your ship · " : ""}${item.code} · deck ${item.deck}${
                pin && !(pin.work && item.told)
                  ? ` · ${pinText(pin)}`
                  : item.told
                    ? " · only the name"
                    : item.staff
                      ? " · crew only"
                      : ""
              }`,
              meta: !here
                ? undefined
                : item.room === here.room
                  ? "Here"
                  : item.distance === undefined
                    ? "No way"
                    : walkingDistance(item.distance),
              icon: (_, at) => {
                c.save();
                if (item.told) c.globalAlpha = 0.5;
                if (item.ship)
                  drawIcon(ui, at, "ship", { color: palette.gold });
                else
                  drawRoomTile(
                    ui,
                    at,
                    item,
                    plan.districts.find((d) => d.id === item.district)!,
                  );
                c.restore();
              },
            },
            look,
          );
        },
      },
    );
  }
  function drawBody(ui: CanvasUI, r: Rect, state: StationMapState) {
    const { here, ownShip } = state;
    // On a card that cannot do it, and for a station with too many decks, the flat map.
    solid =
      ui.hasHologram &&
      !!hologram!.of({
        ...{ plan: state.plan, key: `${learned}`, seen: known?.seen, ownShip },
      });
    if (solid && opened !== placeKey) startHologram(state);
    const shown = deck ?? here?.deck ?? decksOf(state)[0] ?? 0;
    const layout = stationMapLayout(
        r,
        solid ? HOLOGRAM_SHAPE : stationSize(state),
        !!targetRoom(),
      ),
      { map, list: column, detail } = layout,
      plot = (r: Rect) =>
        solid ? drawHologram(r, state, shown) : drawMap(r, state, shown);
    turned = !solid && layout.turned;
    if (ui.phone && nearby.length)
      return ui.phone.roomChoices(ui, r, nearby, (id) => {
        nearby = [];
        if (id) select(id);
        else ui.invalidate();
      });
    if (ui.phone)
      return ui.phone.stationPage(ui, r, !!targetRoom(), {
        bar: (bar, map) => drawBar(ui, bar, map, state, shown),
        plot,
        list: (column) => drawPlaces(ui, column, state),
        details: (detail) => drawDetail(ui, detail, state),
        clear: () => select(undefined),
      });

    drawBar(ui, { x: map.x, y: r.y, w: map.w, h: 40 }, map, state, shown);
    plot(map);
    drawPlaces(ui, column, state);
    drawDetail(ui, detail, state);
    if (layout.legend) drawLegend(ui, layout.legend, state);
  }

  function adopt(ui: CanvasUI) {
    if (manager && owner === ui) return;
    manager?.closeContextMenu();
    owner = ui;
    manager = createWindowManager(ui);
    view = createMapView(ui, "station-map", {
      label: "Station map",
      limits: [0.04, 4],
      margin: [MAP_MARGIN.x, MAP_MARGIN.y],
      side: MAP_MARGIN.side,
      areaId: (room) => `station-map-room-${room}`,
      reducedMotion: still,
    });
    hologram = createHologramMap(ui, {
      still,
      select: (id) => select(id, true),
      context: openMenu,
      tap(ids) {
        const choices = ids.flatMap(
          (id) => places.find((p) => p.room === id) ?? [],
        );
        if (choices.length < 2) return choices[0] && select(ids[0], true);
        nearby = choices.map(({ room, name }) => ({
          id: room,
          name,
          loops: [],
        }));
        ui.invalidate();
      },
      showAll() {
        allDecks = true;
        hologram!.look("whole");
      },
    });
    list = createVirtualList<Item>(ui, "station-map-places", {
      label: "Places",
      reducedMotion: still,
    });
  }
  return {
    allowWalking: true,
    select,
    note(text) {
      note = { text, until: performance.now() + NOTE_MS };
      owner?.invalidate();
    },
    close: () => {
      leave();
      actions.close();
      return true;
    },
    scroll: (delta, x, y) => manager?.scroll(delta, x, y) ?? false,
    drawIn(ui, r) {
      adopt(ui);
      const state = read();
      windowed = false;
      refresh(state);
      drawBody(ui, r, state);
      manager!.draw([]);
    },
    draw(ui) {
      adopt(ui);
      const state = read();
      windowed = true;
      refresh(state);
      // On a very wide or very large screen it grows with it.
      const w = Math.min(Math.max(1680, ui.width * 0.72), ui.width - 24),
        h = Math.min(Math.max(980, ui.height * 0.84), ui.height - 24);
      const rect = {
        x: Math.max(0, (ui.width - w) / 2),
        y: Math.max(0, (ui.height - h) / 2),
        w,
        h,
      };
      if (!manager!.isOpen("station-map")) manager!.open("station-map", rect);
      manager!.draw([
        {
          id: "station-map",
          title: `${state.plan.name} · Station map`,
          compactTitle: "Station map",
          icon: (ui, at, color) => drawIcon(ui, at, "map-pin", { color }),
          rect,
          minimumWidth: 320,
          minimumHeight: 380,
          minimizable: false,
          onClose: () => {
            leave();
            actions.close();
          },
          draw: ({ viewport }) => drawBody(ui, viewport, state),
        },
      ]);
      leave();
    },
  };
}
