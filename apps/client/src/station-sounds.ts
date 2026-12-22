/** Doors, lifts and combat drones of the station the player is on (#490). The
 * renderer hands over what moves in each frame, so sound and picture start
 * together; the drones come with the accepted rows. Nothing here decides. */
import type { SceneState, StationMoment } from "@sidereal/render";
import type { SoundCue, SoundState } from "@sidereal/render/game-sound";
import type { StationDoorKind } from "@sidereal/content/station-plan";
import type { DroneType } from "@sidereal/sim/drones";
import type { StationDoorState } from "@sidereal/sim/station-door";
import {
  stationLiftRideSeconds,
  type StationLiftState,
} from "@sidereal/sim/station-lift";
import { wingToStation } from "@sidereal/sim/station-structure";
import type { StationDoorway, StationShaft } from "@sidereal/sim/station-ways";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";

type Play = (
  cue: SoundCue,
  level?: number,
  pan?: number,
  delay?: number,
  rate?: number,
) => void;
type Drones = NonNullable<SceneState["drones"]>;
type Loops = NonNullable<SoundState["loops"]>;

/** Farther than this nothing on a station is heard. */
const HEARD_M = 40;
/** Their sounds are loaded from here on. */
const LOAD_M = 16;
/** Behind a wall or on another deck. */
const WALL = 0.4;
/** A movement that began longer ago came into view; it did not start now. */
const FRESH_S = 0.6;
/** Seconds the leaves run in each recording: [cue, opening, closing]. */
const DOOR_CLIPS: Partial<
  Record<
    StationDoorKind,
    readonly [
      "glass-door" | "station-door" | "cargo-door" | "blast-door",
      number,
      number,
    ]
  >
> = {
  glass: ["glass-door", 0.46, 0.6],
  sliding: ["station-door", 0.55, 0.72],
  staff: ["station-door", 0.55, 0.72],
  airlock: ["cargo-door", 1.5, 1.95],
  cargo: ["cargo-door", 1.5, 1.95],
  blast: ["blast-door", 1.75, 2.25],
};
/** The recorded stop of a cabin ends this long after it begins. */
const STOP_S = 0.64;
const DRONE_BEDS: Record<
  DroneType,
  { kind: "drone-hover" | "drone-heavy"; rate: number; level: number }
> = {
  scout: { kind: "drone-hover", rate: 1.18, level: 0.6 },
  sniper: { kind: "drone-hover", rate: 1.06, level: 0.6 },
  trooper: { kind: "drone-hover", rate: 1, level: 0.75 },
  shield: { kind: "drone-hover", rate: 0.88, level: 0.85 },
  brute: { kind: "drone-heavy", rate: 1, level: 1 },
};
const DRONE_CUES: SoundCue[] = ["drone-wake", "drone-alert", "drone-down"];

const falloff = (metres: number) => 1 / (1 + metres / 8);
const since = (now: bigint, then: bigint) => Number(now - then) / 1e6;
const fit = (clip: number, real: number) =>
  Math.min(1.25, Math.max(0.75, clip / real));

export function createStationSounds(
  play: Play,
  panOf: (x: number, y: number) => number,
  steady: () => number = () => performance.now() / 1000,
) {
  let place = "",
    stair = false,
    loadAt = 0,
    ways: SoundCue[] = [],
    cabins: Loops = [],
    seenDrones: Drones | undefined;
  const doors = new Map<string, StationDoorState>(),
    lifts = new Map<string, StationLiftState>(),
    stopped = new Map<string, bigint>(),
    drones = new Map<string, string>(),
    droneSaid = new Map<string, number>();

  /** How loud a place is from here, and on which side. */
  function heard(
    m: StationMoment,
    wingId: string,
    [px, py]: readonly [number, number],
    deck: number,
    rooms: readonly string[],
  ) {
    const wing = m.station.plan.wings.find(({ id }) => id === wingId)!,
      [x, y] = wingToStation(wing, [px, py]),
      decks = Math.abs(deck - m.deck),
      metres = Math.hypot(x - m.x, y - m.y, decks * m.station.plan.deckPitchM);
    const here = m.station.roomAt(m.deck, m.x, m.y)?.id,
      open = !decks && !!here && rooms.includes(here);
    return {
      metres,
      level: metres > HEARD_M ? 0 : falloff(metres) * (open ? 1 : WALL),
      pan: panOf(x, y),
    };
  }
  const middle = ({ a, b }: Pick<StationDoorway, "a" | "b">) =>
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const;
  const doorHeard = (m: StationMoment, way: StationDoorway) =>
    heard(m, way.door.wing, middle(way), way.door.deck, [
      way.door.a,
      way.door.b,
    ]);
  const liftHeard = (m: StationMoment, shaft: StationShaft, deck: number) => {
    const door = shaft.doors.get(deck),
      stop = shaft.link.stops.find((s) => s.deck === deck),
      riding = m.linkId === shaft.link.id;
    if (!door) return undefined;
    const at = heard(
      m,
      shaft.link.wing,
      middle(door),
      deck,
      stop ? [stop.room] : [],
    );
    return riding ? { ...at, metres: 0, level: 1 } : at;
  };

  function moveDoors(m: StationMoment, all: ReturnType<typeof stationWaysOf>) {
    for (const id of new Set([...doors.keys(), ...m.live.openRows])) {
      const row = m.live.door(id),
        old = doors.get(id),
        way = all.doorways.get(id);
      if (row) doors.set(id, row);
      else doors.delete(id);
      const clip = way && DOOR_CLIPS[way.door.kind];
      if (!row || !clip || since(m.now, row.since) > FRESH_S) continue;
      const turned = row.open !== !!old?.open,
        refused = row.refused && !old?.refused;
      if (!turned && !refused) continue;
      const { level, pan } = doorHeard(m, way);
      if (!level) continue;
      if (refused && !row.open) play("door-refused", level, pan);
      // A door that turns round half way has less left to say.
      const left = row.open ? 1 - row.from : row.from;
      if (turned && left > 0.1)
        play(
          `${clip[0]}-${row.open ? "open" : "close"}`,
          level * (0.4 + 0.6 * left),
          pan,
          0,
          row.open
            ? fit(clip[1], way.timing.openS)
            : fit(clip[2], way.timing.closeS),
        );
    }
  }

  function moveLifts(m: StationMoment, all: ReturnType<typeof stationWaysOf>) {
    cabins = [];
    for (const [id, shaft] of all.shafts) {
      const row = m.live.lift(id),
        old = lifts.get(id);
      if (!row) {
        lifts.delete(id);
        continue;
      }
      lifts.set(id, row);
      const age = since(m.now, row.since),
        riding = m.linkId === id,
        people = shaft.spec.capacity > 0;
      if (row.phase === "moving") {
        const total = stationLiftRideSeconds(shaft.spec, row.from, row.to),
          left = total - age,
          at = liftHeard(m, shaft, row.to);
        if (!at || left <= 0) continue;
        if (at.metres < LOAD_M)
          cabins = [
            ...cabins,
            {
              kind: "lift-cabin",
              distance: at.metres,
              pan: riding ? 0 : at.pan,
              level: riding ? 0.8 : 0.3,
              rate: people ? (shaft.spec.capacity > 10 ? 0.85 : 1) : 1.1,
            },
          ];
        // The cabin brakes before it arrives, and its stop falls on the arrival.
        if (riding && left < STOP_S + 0.05 && stopped.get(id) !== row.since) {
          stopped.set(id, row.since);
          play("cabin-stop", 1, 0, Math.max(0, left - STOP_S));
        }
        continue;
      }
      if (row.phase === old?.phase && row.since === old.since) continue;
      if (age > FRESH_S || (row.phase !== "opening" && row.phase !== "closing"))
        continue;
      const at = liftHeard(m, shaft, row.to);
      if (!at?.level) continue;
      const goods = shaft.spec.capacity > 10,
        opens = row.phase === "opening",
        [open, close] = goods ? [1.4, 1.8] : [0.7, 0.9];
      if (opens && people && old?.phase === "moving")
        play("lift-arrive", at.level, at.pan);
      play(
        `${goods ? "goods" : "lift"}-doors-${opens ? "open" : "close"}`,
        at.level * (people ? 1 : 0.6),
        at.pan,
        0,
        opens
          ? fit(open, shaft.spec.doorOpenS)
          : fit(close, shaft.spec.doorCloseS),
      );
    }
  }

  /** What stands near enough to be used soon. */
  function load(m: StationMoment, all: ReturnType<typeof stationWaysOf>) {
    const cues = new Set<SoundCue>();
    for (const way of all.doorways.values()) {
      const clip = DOOR_CLIPS[way.door.kind];
      if (!clip || way.door.deck !== m.deck) continue;
      if (doorHeard(m, way).metres > LOAD_M) continue;
      cues.add(`${clip[0]}-open`).add(`${clip[0]}-close`);
      if (way.staffOnly || way.timing.mode === "button")
        cues.add("door-refused");
    }
    for (const shaft of all.shafts.values()) {
      const at = liftHeard(m, shaft, m.deck);
      if (!at || at.metres > LOAD_M) continue;
      const kind = shaft.spec.capacity > 10 ? "goods-doors" : "lift-doors";
      cues.add(`${kind}-open`).add(`${kind}-close`);
      if (shaft.spec.capacity) cues.add("lift-arrive").add("cabin-stop");
    }
    if (all.stairs.size) cues.add("grating");
    ways = [...cues];
  }

  function flyDrones(s: SceneState): Loops {
    const rows = s.drones ?? [];
    const far = (d: Drones[number]) =>
      Math.hypot(d.x - s.localX, d.y - s.localY);
    if (rows !== seenDrones) {
      const first = !seenDrones,
        here = new Set<string>(),
        time = steady();
      seenDrones = rows;
      /** A pack that does the same thing at once is a few voices, the nearest. */
      const say = (cue: SoundCue, d: Drones[number], gap: number) => {
        if (time - (droneSaid.get(cue) ?? -Infinity) < gap) return;
        droneSaid.set(cue, time);
        play(cue, falloff(far(d)), panOf(d.x, d.y));
      };
      for (const d of [...rows].sort((a, b) => far(a) - far(b))) {
        here.add(d.id);
        const before = drones.get(d.id);
        drones.set(d.id, d.intent);
        if (first || before === d.intent) continue;
        if (d.intent === "wake") say("drone-wake", d, 0.12);
        else if (d.intent === "dead" && before) say("drone-down", d, 0.06);
        // The long shot is the one to run from, so it is never left out.
        else if (d.intent === "aim")
          say("drone-alert", d, d.droneType === "sniper" ? 0 : 0.35);
      }
      for (const id of drones.keys()) if (!here.has(id)) drones.delete(id);
    }
    return rows.flatMap((d) => {
      const bed = DRONE_BEDS[d.droneType as DroneType];
      return bed && d.intent !== "dead"
        ? [{ ...bed, distance: far(d), pan: panOf(d.x, d.y) }]
        : [];
    });
  }

  function clear() {
    place = "";
    stair = false;
    ways = [];
    cabins = [];
    for (const map of [doors, lifts, stopped, drones, droneSaid]) map.clear();
    seenDrones = undefined;
  }
  return {
    clear,
    onStair: () => stair,
    /** For each frame on a station with live doors. True when a cabin started or
     * stopped, which must not wait for the next accepted state. */
    moment(m: StationMoment): boolean {
      const all = stationWaysOf(m.station),
        time = steady(),
        running = cabins.length;
      if (place !== m.station.plan.id) {
        clear();
        place = m.station.plan.id;
        loadAt = 0;
      }
      stair = all.stairs.has(m.linkId);
      if (time >= loadAt) {
        loadAt = time + 1;
        load(m, all);
      }
      moveDoors(m, all);
      moveLifts(m, all);
      return cabins.length !== running;
    },
    /** With each accepted state: what keeps sounding and what to load. */
    update(s: SceneState): Pick<SoundState, "loops" | "soon"> {
      if (!s.stationWays) {
        if (place || seenDrones) clear();
        return {};
      }
      const loops = [...cabins, ...flyDrones(s)];
      return {
        loops,
        soon:
          s.arenaBoard || s.drones?.length ? [...ways, ...DRONE_CUES] : ways,
      };
    },
  };
}
