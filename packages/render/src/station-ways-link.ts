/** Joins the live doors, stairs, lifts and gates of a station to the station that
 * is drawn and to the player's own feet. The rows come from the server; this
 * draws them, walks against them and says which deck and rooms to show. */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPoint } from "@sidereal/content/station-plan";
import { stationDoorFraction } from "@sidereal/sim/station-door";
import {
  stationToWing,
  type CompiledStation,
  type StationOpening,
  type StationPassages,
} from "@sidereal/sim/station-structure";
import {
  stationDoorDrive,
  stationPowerAnswers,
  type StationSectionState,
} from "@sidereal/sim/station-sections";
import { shownStationRooms } from "@sidereal/sim/station-visibility";
import {
  createStationClock,
  createStationDoorGuess,
  createStationFooting,
  stationLiveOfRows,
  type StationDoorRow,
  type StationGateRow,
  type StationLiftRow,
  type StationStanding,
} from "@sidereal/sim/station-ways-client";
import type { BerthPassages } from "@sidereal/sim/station-berth-floor";
import { onGantry } from "@sidereal/sim/gantry";
import { liftOf } from "@sidereal/sim/station-ways";
import {
  settleStationWalk,
  stationWaysOf,
  stationWaysPassages,
  wingPlace,
} from "@sidereal/sim/station-ways-passages";
import {
  createStationPieces,
  STATION_WALL_FACE_M,
  type StationPieceSet,
} from "./station/pieces";
import type { StationBatteryRow } from "./station-battery-lamps";
import type { StationCraneRow } from "./cranes";
import type { StationMachineRow } from "./station-machines";
import { stationLadderAt } from "./station-ladder";
import type { StationKit } from "./station-kit/kit-file";
import { portalFor } from "./station-kit/runs";
import { stationPortalTop } from "./station-ways-pieces";
import {
  createStationWaysView,
  stationShownDeck,
  stationGroundNear,
  type StationWaysPainters,
} from "./station-ways-view";

/** What the client hands over with the scene: the rows it was sent. */
export interface StationWaysState {
  /** Character, station and visit. Another one is a relocation. */
  visit: string;
  /** The deck the server has the body on. */
  deck: number;
  /** The stair, lift or gantry the server has it on, or "". */
  linkId?: string;
  doors: readonly StationDoorRow[];
  lifts: readonly StationLiftRow[];
  gates: readonly StationGateRow[];
  /** Sections of the station that do not have all their power. */
  sections?: readonly StationSectionState[];
  /** What the lamps of its batteries show. */
  batteries?: readonly StationBatteryRow[];
  /** Which of its other machines run. */
  machines?: readonly StationMachineRow[];
  brokenEquipment?: readonly string[];
  /** What its cranes do. */
  cranes?: readonly StationCraneRow[];
}

/** Kinds of opening whose portal and leaves are drawn here. */
export const STATION_WAY_KINDS: ReadonlySet<StationOpening["kind"]> = new Set([
  "sliding",
  "glass",
  "staff",
  "cargo",
  "blast",
  "airlock",
]);

/** The station's pieces without those drawn here. Over a portal only the wall
 * itself stays in the mesh of the room. */
export function stationPiecesWithoutWays(
  given: Partial<StationPieceSet> = {},
  kit?: StationKit,
): StationPieceSet {
  const pieces = createStationPieces(given),
    none = () => {};
  return {
    ...pieces,
    link: { stair: none, lift: none, "goods-lift": none, hoist: none },
    fixture: { ...pieces.fixture, "scanner-gate": none },
    opening(sink, spec) {
      if (!STATION_WAY_KINDS.has(spec.kind)) return pieces.opening(sink, spec);
      // The frame belongs to the wall, its lamps to the door. An airlock has two
      // frames beside the wall line, so both are drawn with the door.
      const portal =
        kit && spec.kind !== "airlock"
          ? portalFor(kit, spec.kind, spec.width)
          : undefined;
      if (portal) {
        if (spec.low) pieces.opening(sink, spec);
        else
          kit!.stamp(sink, portal.id, spec.width / 2, 0, 0, Math.PI, {
            stretch: [portal.stretch, 1, 1],
          });
        return;
      }
      const top = stationPortalTop(spec.kind);
      if (!spec.low && spec.wallHeight > top)
        sink.box(
          "primary",
          [-spec.width / 2, 0, top],
          [spec.width / 2, STATION_WALL_FACE_M - 0.02, spec.wallHeight],
        );
    },
  };
}

type Live = ReturnType<typeof stationLiveOfRows>;
/** The station as it moves in this frame, for sound: on the clock of what is drawn. */
export interface StationMoment {
  /** If a deck has painted wear, share the shader's map with foot contacts. */
  wearByDeck?: ReadonlyMap<
    number,
    import("@sidereal/content/surface-wear").WearMap
  >;
  station: CompiledStation;
  live: Live;
  now: bigint;
  /** The player's own feet. `linkId`: the stair or lift they are on, else "". */
  deck: number;
  linkId: string;
  x: number;
  y: number;
  /** Fraction at the lamp in the occupied room, including its switchboard. */
  lightOf?: (room: string) => number;
  /** Nearby moving sleeves, only while the person is in view. */
  gestures?: readonly { id: string; x: number; y: number }[];
  /** Cameras that broke or gave off sparks just now. */
  faults?: readonly { kind: "break" | "spark"; x: number; y: number }[];
}
interface At {
  x: number;
  y: number;
}

/** Somebody stored this far over the floor of a deck is up on something. */
const UP_M = 0.1;
export function createStationWaysLink(
  scene: Scene,
  parent: TransformNode,
  station: CompiledStation,
  stationId: string,
  /** The computer's clock in milliseconds. */
  localMs: () => number = Date.now,
  /** Draws with the station kit; plain boxes without it. */
  painters?: StationWaysPainters,
) {
  const ways = stationWaysOf(station),
    { plan } = station,
    wingsById = new Map(plan.wings.map((w) => [w.id, w]));
  const views = plan.wings.map((wing) =>
    createStationWaysView(scene, ways, wing.id, parent, painters),
  );
  const clock = createStationClock(),
    guess = createStationDoorGuess(),
    footing = createStationFooting();
  let rows: StationWaysState | undefined,
    /** When each row we know last began to move. */
    begun: ReadonlyMap<string, bigint> | undefined,
    received: Live = stationLiveOfRows({ doors: [], lifts: [], gates: [] }),
    live = received,
    now = 0n,
    visit = "",
    feet = { deck: ways.zeroDeck, z: 0, linkId: "" },
    shown: number | undefined,
    inView: ReadonlySet<string> = new Set(),
    lamps: {
      parts: (readonly Float32Array[])[];
      all: readonly Float32Array[];
    } = { parts: [], all: [] };

  const power = stationPowerAnswers(plan, (sectionId) =>
    rows?.sections?.find((s) => s.sectionId === sectionId),
  );
  function read(next: StationWaysState) {
    if (next === rows) return;
    const { doors, lifts, gates } = next;
    if (
      doors !== rows?.doors ||
      lifts !== rows.lifts ||
      gates !== rows.gates ||
      next.visit !== rows.visit
    ) {
      const since = new Map<string, bigint>();
      for (const row of doors) since.set(`door ${row.wayId}`, row.sinceMicros);
      for (const row of lifts) since.set(`lift ${row.liftId}`, row.sinceMicros);
      for (const row of gates) since.set(`gate ${row.gateId}`, row.sinceMicros);
      if (begun && next.visit === rows?.visit)
        for (const [id, micros] of since) {
          const before = begun.get(id);
          // A row that comes into view may be old; one that changed is not.
          if (before !== micros)
            clock.sample(micros, localMs(), before !== undefined);
        }
      begun = since;
      received = stationLiveOfRows(next);
    }
    rows = next;
  }
  /** The stored height waits for the arrival while a cabin moves. */
  const floorAt = (at: At, storedZ: number) => {
    const decks = storedZ / plan.deckPitchM + ways.zeroDeck;
    if (ways.gantries.size) {
      const deck = Math.floor(decks + UP_M / plan.deckPitchM),
        place =
          storedZ - (deck - ways.zeroDeck) * plan.deckPitchM > UP_M &&
          wingPlace(station, { deck, ...at });
      const model =
        place &&
        ways.gantriesOn
          .get(`${place.wing}:${deck}`)
          ?.find((m) => onGantry(m, place.x, place.y, true));
      if (model)
        return settleStationWalk(
          station,
          received,
          { deck, x: at.x, y: at.y },
          now,
          model.gantry.id,
        ).z;
    }
    // Crew and loose items carry an accepted elevation, not a link. Never
    // promote a floor position under a flight, or put a climber on the floor.
    if (
      Math.abs(decks - Math.round(decks)) * plan.deckPitchM > UP_M &&
      !shaftUnder(at.x, at.y)
    )
      return storedZ;
    return settleStationWalk(
      station,
      received,
      { deck: Math.round(decks), x: at.x, y: at.y },
      now,
    ).z;
  };
  const shaftUnder = (x: number, y: number) =>
    [...ways.shafts.values()].find(({ link }) => {
      const [px, py] = stationToWing(
          plan.wings.find(({ id }) => id === link.wing)!,
          [x, y],
        ),
        [x0, y0, x1, y1] = link.rect;
      return px >= x0 && px <= x1 && py >= y0 && py <= y1;
    });
  // The upper half still belongs to the visible flight even though its
  // nearest deck (and therefore its stored room) has already changed.
  function visibleFlight(x: number, y: number, z: number) {
    if (shown === undefined) return false;
    const up = z - (shown - ways.zeroDeck) * plan.deckPitchM;
    if (up < plan.deckPitchM / 2 || up >= plan.deckPitchM) return false;
    const place = wingPlace(station, { x, y, deck: shown });
    if (!place) return false;
    return (
      ways.decks
        .get(place.wing + ":" + shown)
        ?.stairs.some(({ link, lower }) => {
          const [a, b, c, d] = link.rect;
          return (
            lower === shown &&
            place.x >= a &&
            place.y >= b &&
            place.x <= c &&
            place.y <= d &&
            link.stops.some((s) => s.deck === lower && inView.has(s.room))
          );
        }) ?? false
    );
  }
  const doorsSeen = () => {
    const open = new Set<string>();
    for (const id of live.openRows) {
      const way = ways.doorways.get(id);
      if (way && stationDoorFraction(live.door(id), way.timing, now) > 0.02)
        open.add(way.door.id);
    }
    return open;
  };

  return {
    /** Start of a frame, before the body is walked. */
    begin(next: StationWaysState, displayed: At, accepted: At, dt: number) {
      read(next);
      now = clock.now(localMs(), Math.min(dt, 1));
      const at = next.visit === visit ? displayed : accepted;
      visit = next.visit;
      feet = footing.settle(
        station,
        received,
        visit,
        next,
        { x: at.x, y: at.y },
        now,
        Math.min(dt, 1),
      );
      live = guess(
        station,
        received,
        { deck: feet.deck, x: at.x, y: at.y },
        now,
        next.sections?.length
          ? (id) => stationDoorDrive(power.door(id), now) === "crank"
          : undefined,
      );
    },
    moment: (
      { x, y }: At,
      circuit?: (room: string) => number,
    ): StationMoment => {
      const { deck, linkId } = feet;
      return {
        station,
        live,
        now,
        deck,
        linkId,
        x,
        y,
        lightOf(room) {
          const level = power.room(room).level;
          return level === "mains"
            ? (circuit?.(room) ?? 1)
            : level === "low"
              ? 0.5
              : 0;
        },
      };
    },
    /** Walls, doors and shafts of the deck under the feet, for prediction. */
    walkFrame: (
      dt: number,
      berths?: BerthPassages,
      standing?: StationStanding,
      load?: import("@sidereal/sim/station-ways").StairLoad,
    ) =>
      footing.frame(
        station,
        stationId,
        live,
        now,
        Math.min(dt, 1),
        berths,
        standing,
        load,
      ),
    /** After the walk: the floor under the body where it is drawn. */
    settle(displayed: At) {
      if (rows)
        feet = footing.settle(
          station,
          live,
          visit,
          rows,
          { x: displayed.x, y: displayed.y },
          now,
        );
      return feet;
    },
    /** The steps at the feet of somebody drawn here, on a stair and just before and
     * after it; nothing on a flat floor. */
    groundAt: (at: At, z: number) => stationGroundNear(ways, at.x, at.y, z),
    /** Where somebody on the ladder of a gantry is drawn. */
    ladderAt: (at: At, z: number) => stationLadderAt(ways, at.x, at.y, z),
    /** The floor under somebody else, from where they are drawn, or undefined
     * while that deck is not drawn. */
    visibleFlight,
    heightOf(at: At, storedZ: number) {
      const z = floorAt(at, storedZ);
      return shown === undefined ||
        stationShownDeck(ways, z) <= shown ||
        visibleFlight(at.x, at.y, z)
        ? z
        : undefined;
    },
    /** Loose things: those in a cabin travel with it, those on a deck that is not
     * drawn are left out. The same array while neither happens. */
    carry<T extends { localX: number; localY: number; elevationM?: number }>(
      items: readonly T[],
    ): readonly T[] {
      let changed = false;
      const out: T[] = [];
      for (const item of items) {
        const stored = item.elevationM ?? 0,
          elevationM = floorAt({ x: item.localX, y: item.localY }, stored);
        if (shown !== undefined && stationShownDeck(ways, elevationM) > shown) {
          changed = true;
          continue;
        }
        // Only a cabin moves things; on the slope of a stair they lie as stored.
        const carried =
          Math.abs(elevationM - stored) > 1e-6 &&
          !!shaftUnder(item.localX, item.localY);
        if (carried) changed = true;
        out.push(carried ? { ...item, elevationM } : item);
      }
      return changed ? out : items;
    },
    passages: (): StationPassages =>
      stationWaysPassages(station, live, live.openRows, now),
    /** The deck and rooms to draw. A stair joins two decks, and a glass cabin
     * passes them; nothing above the eyes is ever drawn over the player. */
    look(displayed: At): { deck: number; rooms: ReadonlySet<string> } {
      const { x, y } = displayed;
      shown = stationShownDeck(ways, feet.z, shown);
      const stair = ways.stairs.get(feet.linkId),
        moving = ways.shafts.has(feet.linkId);
      const deck = stair || moving ? shown : feet.deck,
        decks = stair
          ? [stair.lower, stair.upper].filter((d) => d <= shown!)
          : [deck],
        doors = doorsSeen(),
        rooms = new Set<string>();
      for (const d of decks)
        for (const id of shownStationRooms(station, d, x, y, doors, inView))
          rooms.add(id);
      inView = rooms;
      return { deck, rooms };
    },
    /** How far a door is open in the picture, and whether it is cut low. */
    leaf(id: string) {
      for (const view of views) {
        const leaf = view.leaf(id);
        if (leaf) return leaf;
      }
      return undefined;
    },
    /** True when something drawn changed. */
    draw(
      displayed: At,
      toCamera: StationPoint,
      rooms: ReadonlySet<string>,
      ms?: number,
    ): boolean {
      let changed = false;
      const wing =
        station.roomAt(feet.deck, displayed.x, displayed.y)?.wing ??
        plan.wings[0]!.id;
      const [x, y] = stationToWing(wingsById.get(wing)!, [
        displayed.x,
        displayed.y,
      ]);
      const sharedUntil =
        ms !== undefined && Number.isFinite(ms)
          ? performance.now() + ms
          : undefined;
      for (const view of views) {
        const left =
          sharedUntil !== undefined
            ? Math.max(0, sharedUntil - performance.now())
            : ms;
        if (
          view.update(
            live,
            now,
            { wing, x, y, height: feet.z, camera: toCamera, rooms },
            left,
          )
        )
          changed = true;
      }
      return changed;
    },
    /** Doors, stairs and lifts behind the hatch of a docked ship, before their
     * states are known here: all closed, and nobody sees them yet. */
    ahead(
      deck: number,
      at: At,
      toCamera: StationPoint,
      rooms: ReadonlySet<string>,
      ms: number,
    ) {
      const wing = station.roomAt(deck, at.x, at.y)?.wing ?? plan.wings[0]!.id,
        [x, y] = stationToWing(wingsById.get(wing)!, [at.x, at.y]),
        height = (deck - ways.zeroDeck) * plan.deckPitchM,
        sharedUntil = Number.isFinite(ms) ? performance.now() + ms : undefined;
      for (const view of views) {
        const left =
          sharedUntil !== undefined
            ? Math.max(0, sharedUntil - performance.now())
            : ms;
        view.update(
          live,
          now,
          { wing, x, y, height, camera: toCamera, rooms },
          left,
        );
      }
    },
    settled: () => views.every((view) => view.settled()),
    /** Glow cards of the lamps in view; the same array while nothing changes. */
    glows() {
      const now = views.map((view) => view.glows());
      if (now.some((cards, i) => cards !== lamps.parts[i]))
        lamps = { parts: now, all: now.flat() };
      return lamps.all;
    },
    /** The server's clock as well as it is known here, milliseconds. */
    nowMs: () => Number(now) / 1000,
    /** For the panel in a cabin: the lift the player stands in, as it is now. */
    lift() {
      const shaft = ways.shafts.get(feet.linkId);
      return shaft && { shaft, state: liftOf(shaft, live), z: feet.z };
    },
    dispose() {
      for (const view of views) view.dispose();
      painters?.dispose?.();
    },
  };
}
export type StationWaysLink = ReturnType<typeof createStationWaysLink>;
