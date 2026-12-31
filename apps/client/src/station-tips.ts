/**
 * What the things on a station offer to a character (#864): seats, doors,
 * lifts, racks, counters, goods on show, screens, machines and airlocks. Only
 * what everybody there can see. Distances are measured as the server measures
 * them, and it checks every request again.
 */
import { DOOR_BUTTON_REACH_M } from "@sidereal/sim/station-ways";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import { FIXTURE_REACH_M } from "@sidereal/sim/station-armoury";
import {
  SCREEN_REACH_M,
  canChoose,
  screenCameras,
  stationScreens,
  turnedCamera,
  type StationScreen,
} from "@sidereal/content/station-screens";
import { FACTION_EMBLEMS } from "@sidereal/content/faction-emblems";
import {
  DESK_REACH_M,
  shopLayout,
} from "@sidereal/content/station-shop-layout";
import { DRILL_REACH_M } from "@sidereal/content/station-panels";
import { npcProfile, shopNpc } from "@sidereal/content/npcs";
import {
  STATION_SHOPS,
  type StationShop,
} from "@sidereal/content/station-shops";
import {
  readStationThingId,
  stationFixtureKind,
  stationPieceRows,
  stationThingId,
  stationThingText,
} from "@sidereal/content/station-things";
import { stationServicesOf } from "@sidereal/content/station-services";
import { canReachOnDeck } from "@sidereal/sim/construction-collision";
import { PART_SWITCH_REACH_M } from "@sidereal/sim/component-control";
import type { FactoryLineRow } from "@sidereal/sim/factory-line-client";
import {
  canStartTalk,
  npcPlaces,
  TALK_START_M,
} from "@sidereal/sim/npc-places";
import {
  READ_REACH_M,
  readablePlaces,
  type ReadablePlace,
} from "@sidereal/sim/station-readables";
import { POWER_CONSOLE_REACH_M } from "@sidereal/sim/station-sections";
import {
  allStationSeats,
  canTakeStationSeat,
  SEAT_REACH_M,
  seatSteps,
  stationSeatAt,
  stationSeatTaken,
  isClinicBed,
  treatmentPrice,
  type StationSeat,
} from "@sidereal/sim/station-seats";
import {
  stationDeckId,
  stationFixtureGapM,
  stationFixtureSize,
  stationToWing,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { rackContainerId } from "@sidereal/sim/station-racks";
import { finishSteps, stepUntil } from "@sidereal/sim/steps";
import {
  inKeyOrder,
  type StorageShortcut,
} from "@sidereal/sim/storage-shortcuts";
import { stationDeckFrame } from "@sidereal/sim/station-walk";
import {
  berthBoardGapM,
  SHUTTLE_LABEL,
  SHUTTLE_REACH_M,
} from "@sidereal/sim/station-shuttle";
import {
  boxGapM,
  ownSeatObject,
  type TipBox,
  type TipObject,
  type TipOffer,
} from "./object-tip";
import type { StationAirlockAction } from "./station-airlock";
import {
  fixtureOffer,
  openableFixtures,
  type StationSpot,
} from "./station-arena";
import { lineStores, machineTips } from "./station-factory";
import { lineStoreTips } from "./ship-tips";
import { pageScreenThing, pageScreenTip, withGlasses } from "./page-screens";
import {
  isScreenIdBroken,
  pieceScreenIds,
} from "@sidereal/sim/broken-screens";
import {
  type PageScreenPlace,
  stationPageScreens,
} from "@sidereal/sim/page-screens";
import { KIOSK_REACH_M, mapSourceDistance } from "@sidereal/sim/station-map";
import { stationMapPanel } from "./station-map-service";
import { seatOffer } from "./station-seat";
import { talkOffer, talkWith } from "./npc-talk";
import type { ShopThings } from "./station-shop-service";
import type { StationWaysView } from "./station-ways";

export interface StationTipsInput {
  captains?: readonly {
    npcId: string;
    stationId: string;
    deck: number;
    room: string;
    x: number;
    y: number;
  }[];
  spot: StationSpot;
  /** Everybody else on the deck, where they are. */
  people: readonly { localX: number; localY: number }[];
  /** The character sits or lies on something here. */
  sitting?: boolean;
  /** Only supplied for a living, injured character whose wallet has loaded. */
  patientCredits?: bigint;
  lines: Iterable<FactoryLineRow>;
  machinePages?: readonly PageScreenPlace[];
  /** Whether the server lets this container be opened from here. */
  opens?: (containerId: string) => boolean;
  ways?: Pick<StationWaysView, "near" | "door" | "call">;
  airlock?: StationAirlockAction;
  /** Hatches one could go out by, if one stood there. */
  hatchFree?: (berthId: string) => boolean;
  shops?: ShopThings;
  /** Who has a job sign over the head, by their id: E talks with them before it takes a stool. */
  work?: Pick<ReadonlyMap<string, unknown>, "has">;
  /** Whom the quests send the player to now, by their id. They come even before those. */
  sentTo?: ReadonlySet<string>;
  /** What a rack does in one press, with the place that is pointed at. */
  rackShortcuts?: (
    rackId: string,
    slotId?: string,
  ) => readonly StorageShortcut[];
  /** The shuttle comes only for somebody whose ship is not docked here. */
  shuttle?: boolean;
  /** An evacuation drill is on. */
  drill?: boolean;
  /** Everybody has to leave: nobody has time to talk. */
  evacuated?: boolean;
  /** What the screens near the player show now. */
  feeds?: readonly { screenId: string; slot: number; cameraId: string }[];
  /** Screens whose glass is broken now (`screen:<id>` stage 3). */
  brokenScreens?: ReadonlySet<string>;
  /** Staff may open and switch the equipment (#337). */
  staff?: boolean;
  /** The own ship here with damage: a workbench of the own hangar mends it. */
  mend?: string;
  /** A station that is new here is worked out over some pictures, this long in
   * each (ms). Until then it offers nothing. Without it: all at once. */
  withinMs?: number;
}
export interface StationTips {
  near: TipObject[];
  object(id: string): TipObject | undefined;
}

/** The panel that a workbench of the own hangar opens (#2528). */
export const BENCH_PANEL = "bench-repair";
/** The rooms where only the owner of the ship on the pad walks. */
const OWN_HANGAR = "own-hangar-",
  BENCH_REACH_M = 2.2;
type Crate = ReturnType<typeof openableFixtures>[number];
/** One thing with something to offer, from the plan alone. */
interface Thing {
  id: string;
  name: string;
  /** Under the name: the work of who serves there. */
  note?: string;
  deck: number;
  room: string;
  box: TipBox;
  accent?: string;
  seats?: StationSeat[];
  crates?: Crate[];
  /** A workbench of the own hangar. With nothing to mend it is furniture. */
  bench?: { x: number; y: number };
  shop?: {
    shop: StationShop;
    rooms: readonly string[];
    desks: { x: number; y: number }[];
    wares: { definitionId: string; x: number; y: number; reachM: number }[];
  };
  fixture?: CompiledStation["plan"]["fixtures"][number];
  screen?: StationScreen;
  /** A screen, a terminal, a note or a pad (#1783). */
  page?: ReadablePlace;
  lock?: { id: string; x: number; y: number; reachM: number; label?: string };
  /** The pages on its glass (#1775). A glass and its computer or its desk are one thing. */
  glasses?: PageScreenPlace[];
}
/** The glass of a wall panel is this near to its middle (m). */
const GLASS_M = 0.35;
const seatSort = (seat: StationSeat) => (seat.fixture ? "fixture" : "piece");
const seatThingId = (seat: StationSeat) =>
  stationThingId(seatSort(seat), seat.piece);
/** The window with something to read: this, and the piece of furniture. */
export const READ_PANEL = "read:";
/** What a computer, a screen and a note on a desk offer. */
const ON_A_DESK: ReadonlySet<string> = new Set([
  "use-lock",
  "use-screen",
  "read",
]);
/** Goods of one shelf in the list: the nearest ones. */
const MOST_WARES = 5;
/** Default search distance for nearby furniture (m). */
const NEAR_M = 2.8;

const colourOf = (id: string | undefined) => {
  const known =
    id && Object.hasOwn(FACTION_EMBLEMS, id)
      ? FACTION_EMBLEMS[id as keyof typeof FACTION_EMBLEMS]
      : undefined;
  return known?.secret ? undefined : known?.color;
};

interface Things {
  byId: Map<string, Thing>;
  byDeck: Map<number, Thing[]>;
  byGlass: Map<string, Thing>;
  counters: Map<string, Thing>;
}
const indexes = new WeakMap<CompiledStation, Things>(),
  begun = new WeakMap<CompiledStation, Generator<void, Things>>();
const thingsOf = (station: CompiledStation) =>
  indexes.get(station) ?? finishSteps(thingSteps(station));
/** The same, a little in each picture: undefined until it is done. */
function thingsSoon(station: CompiledStation, ms: number) {
  if (indexes.has(station)) return indexes.get(station);
  let work = begun.get(station);
  if (!work) begun.set(station, (work = thingSteps(station)));
  return stepUntil(work, performance.now() + ms)?.value;
}
function* thingSteps(station: CompiledStation): Generator<void, Things> {
  yield* seatSteps(station);
  for (const shop of STATION_SHOPS)
    if (shop.planId === station.plan.id) {
      shopLayout(station, shop);
      yield;
    }
  const crates = openableFixtures(station);
  yield;
  const screens = stationPageScreens(station);
  yield;
  const { plan } = station,
    byId = new Map<string, Thing>(),
    byDeck = new Map<number, Thing[]>(),
    byGlass = new Map<string, Thing>(),
    counters = new Map<string, Thing>();
  const wingOf = (id: string) => plan.wings.find((w) => w.id === id)!;
  /** The thing with this id; made when it is asked for the first time. */
  const thing = (
    sort: "piece" | "fixture",
    id: string,
    room: string,
  ): Thing | undefined => {
    const key = stationThingId(sort, id),
      known = byId.get(key);
    if (known) return known;
    const at = station.rooms.get(room);
    if (!at) return undefined;
    let name: string | undefined,
      point: readonly [number, number] | undefined,
      half = 0.4,
      high = 1;
    if (sort === "piece") {
      const row = stationPieceRows(station.furnish, room).find(
        (piece) => piece.id === id,
      )?.row;
      name = row && stationThingText("piece", row[0])?.name;
      point = row && wingToStation(wingOf(at.wing), [row[1], row[2]]);
    } else {
      const fixture = plan.fixtures.find((f) => f.id === id);
      if (fixture) {
        const size = stationFixtureSize(fixture);
        name = stationThingText(
          "fixture",
          stationFixtureKind({
            kind: fixture.kind,
            material: fixture.material,
            heightM: size?.[2],
          }),
        )?.name;
        point = wingToStation(wingOf(fixture.wing), fixture.at);
        half = Math.max(half, Math.min(size?.[0] ?? 0, size?.[1] ?? 0) / 2);
        high = size?.[2] ?? high;
      }
    }
    if (!name || !point) return undefined;
    const [x, y] = point,
      made: Thing = {
        id: key,
        name,
        deck: at.deck,
        room,
        box: [x - half, y - half, 0, x + half, y + half, high],
        accent: colourOf(at.factionId),
      };
    byId.set(key, made);
    const here = byDeck.get(at.deck);
    if (here) here.push(made);
    else byDeck.set(at.deck, [made]);
    return made;
  };
  for (const seat of allStationSeats(station)) {
    const made = thing(seatSort(seat), seat.piece, seat.room);
    if (!made) continue;
    (made.seats ??= []).push(seat);
    // A long bench is as near as its nearest place.
    const [x0, y0, z0, x1, y1] = made.box;
    made.box = [
      Math.min(x0, seat.x - 0.3),
      Math.min(y0, seat.y - 0.3),
      z0,
      Math.max(x1, seat.x + 0.3),
      Math.max(y1, seat.y + 0.3),
      1,
    ];
  }
  for (const crate of crates) {
    const [piece] = crate.id.split("/bay-"),
      made = plan.fixtures.some((f) => f.id === piece)
        ? thing("fixture", piece!, crate.room)
        : thing("piece", piece!, crate.room);
    if (!made) continue;
    (made.crates ??= []).push(crate);
    // The room brings the desk of a drone console: pointing at it is pointing at that.
    if (crate.kind === "drone-console")
      for (const { id, row } of stationPieceRows(station.furnish, crate.room)) {
        if (row[0] !== "console.drone") continue;
        const [x, y] = wingToStation(
          wingOf(station.rooms.get(crate.room)!.wing),
          [row[1], row[2]],
        );
        if (
          x > made.box[0] &&
          x < made.box[3] &&
          y > made.box[1] &&
          y < made.box[4]
        )
          byId.set(stationThingId("piece", id), made);
      }
  }
  yield;
  const pages = new Map<string, PageScreenPlace[]>();
  for (const page of screens) {
    if (!(page.reachM > 0)) continue;
    const here = pages.get(page.room);
    if (here) here.push(page);
    else pages.set(page.room, [page]);
  }
  for (const room of station.rooms.values()) {
    if (room.secret) continue;
    yield;
    const inRoom = pages.get(room.id) ?? [];
    for (const [index, { id, row }] of stationPieceRows(
      station.furnish,
      room.id,
    ).entries()) {
      const locker = room.lockers?.[id];
      const computer = /^(top\.(monitor|terminal)|screen\.wall\.)/.test(row[0]),
        [x, y] = wingToStation(wingOf(room.wing), [row[1], row[2]]),
        glasses = locker
          ? []
          : inRoom.filter(
              (page) =>
                page.id.startsWith(`device:${room.id}:${index}:`) ||
                (computer &&
                  Math.hypot(page.at[0] - x, page.at[1] - y) < GLASS_M),
            );
      if (!locker && !computer && !glasses.length) continue;
      const made = thing("piece", id, room.id);
      if (!made) continue;
      if (locker) made.lock = { id, x, y, reachM: FIXTURE_REACH_M };
      else if (computer)
        made.lock = { id, x, y, reachM: READ_REACH_M, label: "Use Terminal" };
      if (!glasses.length) continue;
      made.glasses = glasses;
      // A desk with a window of its own offers its glass beside that.
      if (!made.crates)
        for (const glass of glasses) byGlass.set(glass.id, made);
    }
  }
  for (const room of station.rooms.values()) {
    if (!room.id.startsWith(OWN_HANGAR)) continue;
    for (const { id, row } of stationPieceRows(station.furnish, room.id)) {
      if (!row[0].startsWith("bench.work.")) continue;
      const made = thing("piece", id, room.id),
        [x, y] = wingToStation(wingOf(room.wing), [row[1], row[2]]);
      if (made) made.bench = { x, y };
    }
  }
  yield;
  for (const page of readablePlaces(station).values()) {
    const { piece, name } = page.readable,
      made = thing("piece", piece, page.room);
    if (!made) continue;
    made.page = page;
    made.name = name;
    // Small things on a table: not the table.
    const half = page.readable.face ? 0.6 : 0.2;
    made.box = [
      page.x - half,
      page.y - half,
      page.readable.face ? 1 : 0.5,
      page.x + half,
      page.y + half,
      page.readable.face ? 2.1 : 1.1,
    ];
  }
  const equipment = new Map(
    stationServicesOf(plan.id, plan.revision, plan.baseRevision)?.equipment.map(
      ({ id, name }) => [id, name],
    ),
  );
  for (const fixture of plan.fixtures)
    if (
      /^(map-kiosk|power-console|berth-board|drill-panel|work-lift|equipment:.*)$/.test(
        fixture.kind,
      )
    ) {
      const made = thing("fixture", fixture.id, fixture.room);
      if (!made) continue;
      made.fixture = fixture;
      made.name = equipment.get(fixture.id) ?? made.name;
    }
  for (const screen of stationScreens(plan.id)) {
    // Only those where somebody can choose, not the ones that turn by themselves.
    // Those with a page of the interface have the choice on it.
    if (screen.page || !screen.slots.some(canChoose)) continue;
    for (const { id, row } of stationPieceRows(station.furnish, screen.room)) {
      const [x, y] = wingToStation(
        wingOf(station.rooms.get(screen.room)!.wing),
        [row[1], row[2]],
      );
      if (
        !/^(screen|chart)\./.test(row[0]) ||
        Math.hypot(x - screen.at[0], y - screen.at[1]) > screen.widthM / 2
      )
        continue;
      const made = thing("piece", id, screen.room);
      if (made) made.screen = screen;
    }
  }
  for (const shop of STATION_SHOPS) {
    if (shop.planId !== plan.id || shop.closed) continue;
    yield;
    const layout = shopLayout(station, shop);
    if (!layout) continue;
    const wing = wingOf(layout.wing),
      kiosk = "fixture" in shop.place ? shop.place.fixture : undefined;
    const add = (piece: string) => {
      const made =
        piece === kiosk ||
        plan.fixtures.some((f) => f.id === piece && f.connection === shop.id)
          ? thing("fixture", piece, layout.rooms[0]!)
          : thing("piece", piece, piece.slice(0, piece.indexOf("/")));
      if (made && !made.shop) {
        made.shop = { shop, rooms: layout.rooms, desks: [], wares: [] };
        made.accent = colourOf(shop.faction) ?? made.accent;
      }
      return made;
    };
    /** A counter is a row of parts, and all of them are one thing. */
    const counterThing = (piece: string) => {
      const known = add(piece),
        counter = layout.pieces.find(({ id }) => id === piece),
        room = layout.rooms[0]!;
      if (known || !counter) return known;
      const turned = ((counter.rotationDeg + wing.angleDeg) * Math.PI) / 180,
        [w, d] = counter.size,
        [c, n] = [Math.abs(Math.cos(turned)), Math.abs(Math.sin(turned))],
        [hx, hy] = [(w * c + d * n) / 2, (w * n + d * c) / 2],
        [x, y] = wingToStation(wing, counter.at);
      const made: Thing = {
        id: stationThingId("piece", piece),
        name: shop.name,
        deck: layout.deck,
        room,
        box: [x - hx, y - hy, 0, x + hx, y + hy, counter.size[2]],
        accent:
          colourOf(shop.faction) ??
          colourOf(station.rooms.get(room)?.factionId),
        shop: { shop, rooms: layout.rooms, desks: [], wares: [] },
      };
      byId.set(made.id, made);
      byDeck.set(made.deck, [...(byDeck.get(made.deck) ?? []), made]);
      for (const { id, row } of stationPieceRows(station.furnish, room))
        if (/^(till|hero|bar)\.(end|mid)\./.test(row[0]) && !row[3]) {
          const [px, py] = wingToStation(wing, [row[1], row[2]]);
          if (Math.abs(px - x) <= hx && Math.abs(py - y) <= hy)
            byId.set(stationThingId("piece", id), made);
        }
      return made;
    };
    for (const desk of layout.desks)
      if (desk.service === "shop") {
        const made = counterThing(desk.piece),
          [x, y] = wingToStation(wing, desk.at);
        if (!made) continue;
        made.shop!.desks.push({ x, y });
        if (!counters.has(shop.id)) counters.set(shop.id, made);
        // The shop has one name everywhere. The person there is who one talks with (#915, #2528).
        const npc = shopNpc(shop, plan);
        if (npc) made.note = `${npc.name}, ${npc.role.toLowerCase()}`;
      }
    for (const ware of layout.displays) {
      const [x, y] = wingToStation(wing, ware.at),
        thing = add(ware.piece);
      // Where somebody serves one talks with them; what they have is in there.
      if (thing?.shop!.desks.length) continue;
      thing?.shop!.wares.push({
        definitionId: ware.definitionId,
        x,
        y,
        reachM: ware.reachM,
      });
    }
  }
  // Around what stands there, so that a long counter is near at both ends.
  for (const { shop, box } of byId.values())
    if (shop?.wares.length) {
      const b = box as unknown as number[];
      for (const { x, y } of shop.wares) {
        b[0] = Math.min(b[0]!, x - 0.2);
        b[1] = Math.min(b[1]!, y - 0.2);
        b[3] = Math.max(b[3]!, x + 0.2);
        b[4] = Math.max(b[4]!, y + 0.2);
      }
    }
  const things = { byId, byDeck, byGlass, counters };
  indexes.set(station, things);
  return things;
}

export function stationTips(
  station: CompiledStation,
  input: StationTipsInput,
): StationTips {
  const things =
    input.withinMs === undefined
      ? thingsOf(station)
      : thingsSoon(station, input.withinMs);
  const { spot, shops, ways } = input,
    { stationId } = spot.station;
  const room = station.roomAt(spot.deck, spot.x, spot.y)?.id;
  const isBroken = (id: string) => isScreenIdBroken(input.brokenScreens, id);
  const pieceBroken = (roomId: string, pieceId: string) =>
    !!input.brokenScreens?.size &&
    pieceScreenIds(station, roomId, pieceId).some(isBroken);
  const opening = (id: string) =>
    station.decks.get(spot.deck)?.openings.find((o) => o.id === id);
  const useLock = (
    id: string,
    distanceM: number,
    reachM: number,
    label = "Use lock",
  ): TipOffer => ({
    id: "use-lock",
    verb: "button",
    label,
    distanceM,
    reachM,
    run: { kind: "lock", id },
  });
  // The curtain is not a door in the plan. It works immediately, even
  // while the client is still indexing the furnishings of a large station.
  const curtain = input.airlock?.curtain && doorThing(input.airlock.hatchId);
  if (!things)
    return {
      near: curtain ? [curtain] : [],
      object: (id) => (curtain?.id === id ? curtain : undefined),
    };
  const { byId, byDeck, byGlass, counters } = things,
    away = (p: { x: number; y: number }) =>
      Math.hypot(p.x - spot.x, p.y - spot.y);
  const occupied = (seat: StationSeat) =>
    input.people.some(
      (p) => Math.hypot(p.localX - seat.x, p.localY - seat.y) < 0.05,
    );

  /** One way to use a piece for each pose: its nearest free place. */
  function seatOffers(thing: Thing, seats: readonly StationSeat[]): TipOffer[] {
    return (["main", "other"] as const).flatMap((use) => {
      const places = seats
        .filter(({ main }) => main === (use === "main"))
        .sort((a, b) => away(a) - away(b));
      const first = places[0];
      if (!first) return [];
      const taken = (seat: StationSeat) =>
          stationSeatTaken(station, seat, occupied),
        free = places.filter((seat) => !taken(seat)),
        here = free.filter(
          (seat) => away(seat) <= SEAT_REACH_M[seat.spec.pose],
        ),
        open = here.find((s) => canTakeStationSeat(station, s, spot)),
        seat = open ?? free[0] ?? first,
        { pose } = seat.spec;
      const objectId = `${stationId}/seat/${seat.id}`;
      const rest: TipOffer = {
        id: pose,
        verb: pose,
        ...seatOffer(pose, thing.name),
        distanceM: away(seat),
        reachM: SEAT_REACH_M[pose],
        blocked: free.length > 0 && !open,
        refusal: free.length ? undefined : "Taken",
        run: { kind: "seat", objectId },
      };
      if (
        input.patientCredits === undefined ||
        input.sitting ||
        !isClinicBed(station.plan.id, seat)
      )
        return [rest];
      const expectedPrice = treatmentPrice(input.patientCredits);
      const treatment: TipOffer = {
        ...rest,
        id: "treatment",
        label: expectedPrice
          ? `Treatment · ${expectedPrice} credits`
          : "Free treatment",
        object: undefined,
        spoken: undefined,
        run: { kind: "treatment", objectId, expectedPrice },
      };
      return [
        {
          ...rest,
          label: "Rest for free",
          object: undefined,
          spoken: undefined,
        },
        treatment,
      ];
    });
  }
  const hasWork = (npc: { id: string } | undefined) =>
    !npc
      ? {}
      : input.sentTo?.has(npc.id)
        ? { priority: 2 }
        : input.work?.has(npc.id)
          ? { priority: 1 }
          : {};
  const listener = { ...spot, room };
  const places = npcPlaces(station);
  function shopOffers({ shop: at }: Thing, staff = false): TipOffer[] {
    if (!at || !shops) return [];
    const outside = !at.rooms.includes(room ?? ""),
      offers: TipOffer[] = [];
    if (at.desks.length) {
      const npc = !input.evacuated && shopNpc(at.shop, station.plan),
        keeper = npc && places.get(npc.id),
        counter = shops.counter(at.shop),
        distance = Math.min(...at.desks.map(away)),
        // At the far end of a long desk one can still use the shop.
        withinVoice = keeper && canStartTalk(keeper, listener),
        talk = keeper && (staff || withinVoice),
        { panel, label, object, detail, spoken, refusal } =
          talk && npc ? talkWith(npc, counter) : counter;
      const desk: TipOffer = {
        id: talk ? "talk" : "shop",
        verb: talk ? "talk" : "screen",
        label,
        ...(object !== undefined && { object }),
        ...(detail !== undefined && { detail }),
        ...(spoken !== undefined && { spoken }),
        distanceM: talk ? away(keeper) : distance,
        reachM: talk ? TALK_START_M : DESK_REACH_M,
        blocked: talk ? !withinVoice : outside,
        refusal,
        run: { kind: "panel", panel },
      };
      offers.push(desk);
      if (counter.trade && !outside && distance <= DESK_REACH_M)
        offers.push({
          id: "contraband",
          verb: "screen",
          distanceM: distance,
          reachM: DESK_REACH_M,
          label: counter.trade,
          object: undefined,
          detail: undefined,
          spoken: undefined,
          run: { kind: "panel", panel: "contraband" },
        });
      return offers;
    }
    const seen = new Set<string>();
    for (const ware of [...at.wares].sort((a, b) => away(a) - away(b))) {
      if (seen.size === MOST_WARES || seen.has(ware.definitionId)) continue;
      const thing = shops.ware(at.shop, ware.definitionId);
      if (!thing) continue;
      seen.add(ware.definitionId);
      offers.push({
        id: `buy:${ware.definitionId}`,
        verb: "screen",
        label: thing.label,
        ...(thing.object !== undefined && { object: thing.object }),
        ...(thing.detail !== undefined && { detail: thing.detail }),
        ...(thing.spoken !== undefined && { spoken: thing.spoken }),
        distanceM: away(ware),
        reachM: ware.reachM,
        blocked: outside,
        refusal: thing.refusal,
        run: { kind: "panel", panel: thing.panel },
      });
    }
    return offers;
  }
  function fixtureOffers({ fixture, deck, name }: Thing): TipOffer[] {
    if (!fixture) return [];
    const wing = station.plan.wings.find((w) => w.id === fixture.wing)!,
      here = stationToWing(wing, [spot.x, spot.y]),
      middle =
        deck === spot.deck
          ? Math.hypot(fixture.at[0] - here[0], fixture.at[1] - here[1])
          : Infinity,
      elsewhere = fixture.room !== room;
    const map = (label: string): TipOffer => ({
      id: "map",
      verb: "screen",
      label,
      distanceM: mapSourceDistance(station, fixture, spot),
      reachM: KIOSK_REACH_M,
      blocked: elsewhere,
      run: { kind: "panel", panel: stationMapPanel({ fixture: fixture.id }) },
    });
    switch (fixture.kind) {
      case "map-kiosk": {
        if (isBroken(`kiosk:${fixture.id}`)) return [];
        const place = stationPageScreens(station).find(
          (p) => p.id === `kiosk:${fixture.id}`,
        );
        return [map("Open the map"), ...(place ? pageThing(place).offers : [])];
      }
      case "power-console": {
        const switchesBroken = isBroken("console:" + fixture.id),
          mapBroken = isBroken("console:" + fixture.id + ":map"),
          screen = switchesBroken
            ? undefined
            : stationPageScreens(station).find(
                (s) => s.id === "console:" + fixture.id,
              );
        return [
          ...(!switchesBroken
            ? [
                {
                  id: "power",
                  verb: "screen" as const,
                  label: "Open",
                  object: name,
                  distanceM: middle,
                  reachM: POWER_CONSOLE_REACH_M,
                  blocked: elsewhere,
                  run: { kind: "panel" as const, panel: "component-control" },
                },
              ]
            : []),
          // Before the map, which has a glass and a key of its own.
          ...(screen ? pageThing(screen).offers : []),
          ...(!mapBroken ? [map("Station map")] : []),
        ];
      }
      case "berth-board": {
        const showMap = !isBroken(fixture.id);
        return input.shuttle
          ? [
              {
                id: "shuttle",
                verb: "board",
                label: SHUTTLE_LABEL,
                distanceM: berthBoardGapM(station.plan, fixture, spot),
                reachM: SHUTTLE_REACH_M,
                run: { kind: "shuttle" },
              },
              ...(showMap ? [map("Station map")] : []),
            ]
          : showMap
            ? [map("Station map")]
            : [];
      }
      case "work-lift": {
        const call = fixture.connection && ways?.call(fixture.connection);
        return call
          ? [{ ...call, object: name, blocked: elsewhere, distanceM: middle }]
          : [];
      }
      case "drill-panel":
        return [
          {
            id: "drill",
            verb: "switch",
            label: input.drill ? "End the drill" : "Start a drill",
            distanceM: stationFixtureGapM(station.plan, fixture, spot),
            reachM: DRILL_REACH_M,
            blocked: elsewhere,
            run: { kind: "drill", on: !input.drill },
          },
        ];
      default:
        return input.staff && fixture.kind.startsWith("equipment:")
          ? [
              {
                id: "machine",
                verb: "switch",
                label: "Open",
                object: name,
                distanceM: stationFixtureGapM(station.plan, fixture, spot),
                reachM: PART_SWITCH_REACH_M,
                blocked: elsewhere,
                run: {
                  kind: "panel",
                  panel: "component-control",
                  focus: fixture.id,
                },
              },
            ]
          : [];
    }
  }
  /** Its large picture goes to the next camera, or back to the one before. */
  function screenOffers({ screen }: Thing): TipOffer[] {
    const slot = screen?.slots.findIndex(({ main }) => main) ?? -1,
      now = input.feeds?.find(
        (feed) => feed.screenId === screen?.id && feed.slot === slot,
      )?.cameraId;
    // Dark, broken or too far away: there is nothing to switch.
    if (!screen || !now || isBroken(screen.id)) return [];
    const { plan } = station,
      cameras = screenCameras(
        plan.id,
        plan.revision,
        screen,
        (id) => station.rooms.get(id)?.access === "public",
      );
    return ([1, -1] as const).flatMap((step) => {
      const cameraId = turnedCamera(cameras, now, step);
      return cameraId && cameraId !== now
        ? [
            {
              id: step > 0 ? "camera-next" : "camera-back",
              verb: "switch" as const,
              label: step > 0 ? "Next camera" : "Previous camera",
              distanceM: away({ x: screen.at[0], y: screen.at[1] }),
              reachM: SCREEN_REACH_M,
              blocked: room !== screen.room,
              run: {
                kind: "screen" as const,
                screenId: screen.id,
                slot,
                cameraId,
              },
            },
          ]
        : [];
    });
  }
  const under =
    input.sitting && stationSeatAt(station, spot.deck, spot.x, spot.y);
  const rackSight = {
    stationId: spot.station.stationId,
    frame: stationDeckFrame(
      station,
      spot.station.stationId,
      spot.deck,
      { doors: new Set() },
      spot,
    ),
  };
  const rackOffers = (rackId: string, open: TipOffer, slotId?: string) =>
    inKeyOrder<TipOffer>(
      [open],
      (input.rackShortcuts?.(rackId, slotId) ?? []).map((shortcut) => ({
        direct: shortcut.direct,
        offer: {
          ...open,
          id: shortcut.id,
          label: shortcut.label,
          object: shortcut.object,
          spoken: shortcut.spoken,
          run: {
            kind: "storage",
            containerId: rackContainerId(stationId, rackId),
            rackId,
            shortcut,
          },
        },
      })),
    );
  /** One weapon in a rack, when the pointer is on it. */
  function goodThing(id: string): TipObject | undefined {
    const [rackId = "", slotId = ""] = id.slice("armoury:".length).split("|"),
      crate =
        id.startsWith("armoury:") &&
        openableFixtures(station).find((f) => f.id === rackId);
    if (!crate) return undefined;
    const open = fixtureOffer(station, crate, spot, rackSight),
      { wing, at, half } = crate,
      a = wingToStation(wing, [at[0] - half[0], at[1] - half[1]]),
      b = wingToStation(wing, [at[0] + half[0], at[1] + half[1]]);
    return {
      id: stationThingId("good", id),
      name: open.run.kind === "fixture" ? open.run.action.label : open.label,
      box: [
        Math.min(a[0], b[0]),
        Math.min(a[1], b[1]),
        0,
        Math.max(a[0], b[0]),
        Math.max(a[1], b[1]),
        2,
      ],
      offers: rackOffers(rackId, open, slotId),
    };
  }
  const pageOffers = ({ page, name }: Thing): TipOffer[] =>
    page &&
    (page.readable.kind === "note" ||
      !pieceBroken(page.room, page.readable.piece))
      ? [
          {
            id: "read",
            verb: "screen",
            label: "Read",
            object: name,
            distanceM: away(page),
            reachM: READ_REACH_M,
            blocked: page.room !== room,
            run: { kind: "panel", panel: READ_PANEL + page.readable.piece },
          },
        ]
      : [];
  const benchOffers = ({ bench, room: at }: Thing): TipOffer[] =>
    bench && input.mend
      ? [
          {
            id: "mend",
            verb: "screen",
            label: "Repair",
            object: input.mend,
            distanceM: away(bench),
            reachM: BENCH_REACH_M,
            blocked: at !== room,
            run: { kind: "panel", panel: BENCH_PANEL },
          },
        ]
      : [];
  function read(thing: Thing): TipObject {
    const { id, note, accent, seats, crates } = thing;
    let { name } = thing;
    if (under && id === seatThingId(under))
      return { ...ownSeatObject("seated", spot, id, name), accent };
    let { box } = thing,
      part = false;
    // What the glass shows comes first, then what else the thing can do.
    const glass = nearGlass(thing),
      page = glass && !crates && pageThing(glass),
      offers: TipOffer[] = page ? [...page.offers] : [];
    if (page) ({ name, box } = page);
    if (crates) {
      // An island of lockers is four racks: prefer one with clear sight, then nearest.
      const offer = crates
        .map((crate) => ({
          crate,
          offer: fixtureOffer(station, crate, spot, rackSight),
        }))
        .reduce((a, b) => {
          const aBlocked = !!a.offer.blocked,
            bBlocked = !!b.offer.blocked;
          if (aBlocked !== bBlocked) return bBlocked ? a : b;
          return b.offer.distanceM < a.offer.distanceM ? b : a;
        });
      const crateBroken =
        (offer.crate.kind === "drone-console" &&
          isBroken("console:" + offer.crate.id)) ||
        (offer.crate.kind === "damage-board" && isBroken(offer.crate.id)) ||
        (offer.crate.kind === "crane-desk" &&
          pieceBroken(offer.crate.room, offer.crate.id));
      if (!crateBroken) {
        offers.push(...rackOffers(offer.crate.id, offer.offer));
        if (offer.crate.kind === "drone-console") {
          const screen = stationPageScreens(station).find(
            (s) => s.id === "console:" + offer.crate.id,
          );
          if (screen && !isBroken(screen.id))
            offers.push(...pageThing(screen).offers);
        } else if (glass) offers.push(...pageThing(glass).offers);
      }
      if (offer.offer.run.kind === "fixture")
        name = offer.offer.run.action.label;
      if (crates.length > 1) {
        const { wing, at, half } = offer.crate,
          a = wingToStation(wing, [at[0] - half[0], at[1] - half[1]]),
          b = wingToStation(wing, [at[0] + half[0], at[1] + half[1]]);
        box = [
          Math.min(a[0], b[0]),
          Math.min(a[1], b[1]),
          0,
          Math.max(a[0], b[0]),
          Math.max(a[1], b[1]),
          box[5],
        ];
        part = true;
      }
    }
    if (seats) offers.push(...seatOffers(thing, seats));
    offers.push(
      ...shopOffers(thing),
      ...fixtureOffers(thing),
      ...screenOffers(thing),
      ...pageOffers(thing),
      ...benchOffers(thing),
    );
    if (
      thing.lock &&
      room === thing.room &&
      away(thing.lock) <= thing.lock.reachM &&
      !(
        thing.lock.label === "Use Terminal" &&
        pieceBroken(thing.room, thing.lock.id)
      )
    )
      offers.push(
        useLock(
          thing.lock.id,
          away(thing.lock),
          thing.lock.reachM,
          thing.lock.label,
        ),
      );
    return {
      id,
      name,
      ...(thing.shop?.desks.length &&
        hasWork(shopNpc(thing.shop.shop, station.plan))),
      // Without their ship here nothing at this place matters more: not the row of seats in front.
      ...(input.shuttle &&
        thing.fixture?.kind === "berth-board" && { priority: 2 }),
      ...(note && { note }),
      box,
      ...(part && { part }),
      ...(accent && { accent }),
      ...(thing.fixture?.kind.startsWith("equipment:") && { quiet: true }),
      offers,
    };
  }

  function doorThing(id: string): TipObject | undefined {
    const at = input.airlock?.hatchId === id && input.airlock.curtain;
    const open = at
      ? { a: at, b: at, kind: "curtain" as const, rooms: [] as string[] }
      : opening(id);
    if (!open) return undefined;
    const { a, b, kind, rooms } = open,
      hatch = input.airlock?.hatchId === id ? input.airlock : undefined,
      door = ways?.door(id),
      box: TipBox = [
        Math.min(a[0], b[0]) - 0.15,
        Math.min(a[1], b[1]) - 0.15,
        0,
        Math.max(a[0], b[0]) + 0.15,
        Math.max(a[1], b[1]) + 0.15,
        2.2,
      ],
      name = at ? "Bay" : (stationThingText("door", kind)?.name ?? "Door"),
      offers: TipOffer[] = door ? [{ ...door, object: name }] : [];
    const way = stationWaysOf(station).doorways.get(id);
    const area = way && station.rooms.get(way.inner)?.area;
    if (
      way &&
      !way.pad &&
      !way.pair &&
      area &&
      area !== "public" &&
      room &&
      rooms.includes(room) &&
      !rooms.some((r) => station.rooms.get(r)?.secret)
    ) {
      const gap = Math.hypot(
        Math.max(
          Math.min(a[0], b[0]) - spot.x,
          0,
          spot.x - Math.max(a[0], b[0]),
        ),
        Math.max(
          Math.min(a[1], b[1]) - spot.y,
          0,
          spot.y - Math.max(a[1], b[1]),
        ),
      );
      if (gap <= DOOR_BUTTON_REACH_M)
        offers.push(useLock(id, gap, DOOR_BUTTON_REACH_M));
    }
    if (hatch || input.hatchFree?.(id))
      offers.push({
        id: "airlock",
        verb: "board",
        label: hatch?.label ?? "Go out into space",
        // The rule of the airlock itself says whether one stands right.
        distanceM: hatch ? 0 : Infinity,
        reachM: 1,
        refusal: hatch?.refusal,
        run: { kind: "airlock", stationId },
      });
    const owner = rooms
      .map((r) => station.rooms.get(r)?.factionId)
      .find((faction) => faction);
    return {
      id: stationThingId("door", id),
      name,
      box,
      speaks: true,
      accent: colourOf(owner),
      offers,
    };
  }
  function liftThing(id: string): TipObject | undefined {
    const area = station.decks.get(spot.deck)?.links.find((l) => l.id === id),
      kind = station.plan.links.find((l) => l.id === id)?.kind,
      call = ways?.call(id);
    if (!area || !kind) return undefined;
    const xs = area.polygon.map(([x]) => x),
      ys = area.polygon.map(([, y]) => y),
      name = stationThingText("link", kind)?.name ?? "Lift";
    return {
      id: stationThingId("link", id),
      name,
      box: [
        Math.min(...xs),
        Math.min(...ys),
        0,
        Math.max(...xs),
        Math.max(...ys),
        2.2,
      ],
      speaks: true,
      offers: call ? [{ ...call, object: name }] : [],
    };
  }
  /** Pick the body independently of the furniture, including from behind the desk. */
  const persons = [
    ...places.values(),
    ...(input.captains ?? [])
      .filter((c) => c.stationId === stationId)
      .map((c) => ({
        ...c,
        id: c.npcId,
        pieceId: c.npcId,
        rooms: [c.room],
        shopId: undefined,
      })),
  ].filter((npc) => npc.deck === spot.deck && !input.evacuated);
  /** Whoever walks up to somebody wants the person, not the computer, the screen
   * or the note on the desk. Those still answer when they are pointed at. */
  function afterPeople(things: TipObject[]): TipObject[] {
    const talks = things.some((thing) =>
      thing.offers.some(
        (offer) =>
          offer.verb === "talk" &&
          !offer.blocked &&
          offer.distanceM <= TALK_START_M,
      ),
    );
    if (!talks) return things;
    // The lock of a door and a board on the wall are not on a desk.
    const walls = new Set(
      pageThings
        .filter(({ mount }) => mount === "wall")
        .map(({ id }) => pageScreenThing(id)),
    );
    return things.map((thing) =>
      thing.offers.every(({ id }) => ON_A_DESK.has(id)) &&
      !walls.has(thing.id) &&
      readStationThingId(thing.id)?.sort !== "door"
        ? { ...thing, priority: -1 }
        : thing,
    );
  }
  // Visiting captains stand on open floor. As on the server, a solid
  // obstacle between them and the player stops the conversation.
  function captainInReach(at: { x: number; y: number }) {
    const { frame } = rackSight;
    if (!frame) return false;
    const location = { shipId: stationId, deckId: frame.deckId };
    return canReachOnDeck(
      frame,
      { ...location, position: [spot.x, spot.y] },
      { ...location, position: [at.x, at.y] },
      TALK_START_M,
    );
  }
  function personThing(id: string): TipObject | undefined {
    const at = persons.find((npc) => (npc.shopId ?? npc.pieceId) === id),
      npc = at && npcProfile(at.id);
    if (!npc) return undefined;
    const counter = shops && at.shopId && counters.get(at.shopId);
    const { panel, label, object, spoken } = talkOffer(npc);
    return {
      id: stationThingId("staff", id),
      name: npc.name,
      note: npc.role,
      ...hasWork(at),
      box: [at.x - 0.3, at.y - 0.3, 0, at.x + 0.3, at.y + 0.3, 1.7],
      offers: counter
        ? shopOffers(counter, true)
        : [
            {
              id: "talk",
              verb: "talk",
              label,
              object,
              spoken,
              distanceM: away(at),
              reachM: TALK_START_M,
              blocked:
                "blocksTalk" in at
                  ? !canStartTalk(at, listener)
                  : at.room !== room || !captainInReach(at),
              run: { kind: "panel", panel },
            },
          ],
    };
  }
  let machines: TipObject[] | undefined;
  const machineThings = () =>
    (machines ??= withGlasses(
      machineTips(
        {
          deckId: stationDeckId(stationId, spot.deck),
          x: spot.x,
          y: spot.y,
        },
        input.lines,
      ).map((machine) =>
        isBroken(machine.id)
          ? {
              ...machine,
              offers: machine.offers.filter(
                (offer) =>
                  offer.id !== "open" ||
                  (offer.run.kind === "fixture" && !!offer.run.action.byHand),
              ),
            }
          : machine,
      ),
      (input.machinePages ?? []).filter((p) => !isBroken(p.id)),
      glassUse,
    ));
  let stores: TipObject[] | undefined;
  /** Only the lines whose crates one may use name them, so there is nothing to refuse. */
  const storeThings = () =>
    (stores ??= lineStoreTips(
      lineStores(stationDeckId(stationId, spot.deck), input.lines),
      spot,
      input.opens,
    ));

  /** The page is the window of the counter, so the same rule says who gets it. */
  const pageThing = (place: PageScreenPlace) =>
    pageScreenTip(place, glassUse(place));
  function glassUse(place: PageScreenPlace) {
    const counter = counters.get(place.about)?.shop,
      board = place.mount !== "desk" || place.page === "switches";
    return {
      distanceM:
        counter && !board
          ? Math.min(...counter.desks.map(away))
          : away({ x: place.at[0], y: place.at[1] }),
      blocked: !(board ? [place.room] : (counter?.rooms ?? [])).includes(
        room ?? "",
      ),
      refusal:
        counter &&
        (shops?.counter(counter.shop).refusal ||
          (place.mount === "built" &&
          !counter.desks.some((d) => away(d) <= DESK_REACH_M)
            ? "Go to the counter"
            : undefined)),
    };
  }
  /** Of an island with two of them, that on this side. */
  function nearGlass({ glasses = [] }: Thing) {
    const intact = input.brokenScreens?.size
      ? glasses.filter((g) => !isBroken(g.id))
      : glasses;
    const far = ({ at: [x, y] }: PageScreenPlace) => away({ x, y });
    return intact.length > 1
      ? intact.reduce((a, b) => (far(b) < far(a) ? b : a))
      : intact[0];
  }
  /** A glass in a monitor, a desk or a wall panel is that thing, by its own id. */
  function glassThing(place: PageScreenPlace): TipObject {
    const thing = byGlass.get(place.id);
    return thing && nearGlass(thing) === place
      ? { ...read(thing), id: pageScreenThing(place.id) }
      : pageThing(place);
  }
  const pageThings = [
    ...stationPageScreens(station),
    ...(input.machinePages ?? []),
  ].filter(
    ({ id, deck, reachM }) =>
      deck === spot.deck && reachM > 0 && !isBroken(id),
  );

  const here = (box: TipBox) => boxGapM(box, spot.x, spot.y);
  return {
    get near() {
      return afterPeople([
        ...(byDeck.get(spot.deck) ?? []).flatMap((thing) =>
          // It comes with the glasses below.
          (!thing.glasses || thing.crates) &&
          here(thing.box) <=
            (thing.fixture?.kind === "berth-board"
              ? SHUTTLE_REACH_M + 1
              : thing.screen
                ? SCREEN_REACH_M
                : NEAR_M)
            ? [read(thing)]
            : [],
        ),
        ...[
          ...new Set([
            ...(ways?.near ?? []).map(
              ({ sort, id }) => `${sort}:${id.replace(/~b$/, "")}`,
            ),
            ...(input.airlock ? [`door:${input.airlock.hatchId}`] : []),
          ]),
        ].flatMap((key) => {
          const cut = key.indexOf(":"),
            id = key.slice(cut + 1);
          return (
            (key.slice(0, cut) === "door" ? doorThing(id) : liftThing(id)) ?? []
          );
        }),
        ...[...machineThings(), ...storeThings()].filter(
          ({ box }) => here(box) <= NEAR_M,
        ),
        ...pageThings
          .filter(
            (place) =>
              // A machine offers its glass itself.
              !input.machinePages?.includes(place) &&
              away({ x: place.at[0], y: place.at[1] }) <= NEAR_M + 1,
          )
          .map(glassThing),
        ...persons.flatMap((at) => {
          if (away(at) > TALK_START_M) return [];
          return personThing(at.shopId ?? at.pieceId) ?? [];
        }),
      ]);
    },
    object(id) {
      const about = readStationThingId(id);
      switch (about?.sort) {
        case "piece":
        case "fixture": {
          const thing = byId.get(id);
          return thing && { ...read(thing), id };
        }
        case "door":
          return doorThing(about.id);
        case "good":
          return goodThing(about.id);
        case "link":
          return liftThing(about.id);
        case "machine":
          return (
            machineThings().find((machine) => machine.id === id) ??
            pageThings
              .filter((place) => pageScreenThing(place.id) === id)
              .map(glassThing)[0]
          );
        case "store":
          return storeThings().find((store) => store.id === id);
        case "staff":
          return personThing(about.id);
        default:
          return undefined;
      }
    },
  };
}
