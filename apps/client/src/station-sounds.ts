import { stationSurface, wetFloor } from "@sidereal/render/floor-contact";
import { createPortSounds, portDoor } from "./port-sounds";
import { stationAcoustics } from "./room-acoustics";
import { inHangarRoom } from "@sidereal/sim/station-pad";
/** Doors, lifts and combat drones of the station the player is on (#490). The
 * renderer hands over what moves in each frame, so sound and picture start
 * together; the drones come with the accepted rows. Nothing here decides. */
import type {
  SceneState,
  StationCraneRow,
  StationMoment,
} from "@sidereal/render";
import type {
  SoundCue,
  SoundFrom,
  SoundState,
} from "@sidereal/render/game-sound";
import type { StationDoorKind } from "@sidereal/content/station-plan";
import { MAX_DRONE_LEVEL, type DroneType } from "@sidereal/sim/drones";
import { ALARM_REACH_M } from "@sidereal/sim/station-alarm-rooms";
import {
  stationDoorFraction,
  type StationDoorState,
} from "@sidereal/sim/station-door";
import {
  stationLiftRideSeconds,
  type StationLiftState,
} from "@sidereal/sim/station-lift";
import {
  stationToWing,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import type { StationDoorway, StationShaft } from "@sidereal/sim/station-ways";
import { createCraneSounds } from "./station-crane-sounds";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import {
  createSoundPaths,
  stationSoundPlan,
  type SoundPaths,
  type SoundWay,
} from "@sidereal/sim/sound-path";

type Play = (
  cue: SoundCue,
  level?: number,
  pan?: number,
  delay?: number,
  rate?: number,
  from?: SoundFrom,
) => void;
type Drones = NonNullable<SceneState["drones"]>;
type Loops = NonNullable<SoundState["loops"]>;

/** Farther than this nothing on a station is heard. */
const HEARD_M = 40;
/** Their sounds are loaded from here on. */
const LOAD_M = 16;
/** While leaves run, what stands behind them is heard anew this often. */
const EASE_S = 0.08;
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
const DRONE_CUES: SoundCue[] = [
  "drone-slew",
  "drone-wake",
  "drone-alert",
  "drone-down",
];
/** A camera that is shot to pieces, and its wires that touch now and then. */
const CAMERA_FAULTS = {
  break: { cue: "drone-down", level: 0.75, rate: 1.35 },
  spark: { cue: "fault", level: 0.22, rate: 1.25 },
} satisfies Record<string, { cue: SoundCue; level: number; rate: number }>;
const CAMERA_CUES = Object.values(CAMERA_FAULTS).map(({ cue }) => cue);

/** The calls of the panels (#1816). They hang everywhere, so a call comes from no side. */
const CALLS = {
  /** Everybody out: again after so many seconds. */
  againS: 8,
  out: 0.466,
  /** Later ones are softer: by then everybody knows. */
  outLater: 0.29,
  laterS: 40,
  clear: 0.453,
  notice: 0.389,
  /** Under it the panels turn their page. */
  turn: 0.32,
} as const;

export const falloff = (metres: number) => 1 / (1 + metres / 8);
const since = (now: bigint, then: bigint) => Number(now - then) / 1e6;
const fit = (clip: number, real: number) =>
  Math.min(1.25, Math.max(0.75, clip / real));

const plans = new WeakMap<
  CompiledStation,
  ReturnType<typeof stationSoundPlan>
>();
function planOf(station: CompiledStation) {
  let plan = plans.get(station);
  if (!plan) plans.set(station, (plan = stationSoundPlan(station)));
  return plan;
}

export function createStationSounds(
  play: Play,
  panOf: (x: number, y: number) => number,
  steady: () => number = () => performance.now() / 1000,
) {
  const port = createPortSounds(play);
  let place = "",
    stair = false,
    ladder = false,
    craneRows: readonly StationCraneRow[] = [],
    privateBay = false,
    loadAt = 0,
    ways: SoundCue[] = [],
    cabins: Loops = [],
    seenDrones: Drones | undefined,
    acoustic: ReturnType<typeof stationAcoustics> | undefined,
    surrounds: SoundState["surroundings"],
    paths: SoundPaths | undefined,
    wear: StationMoment["wearByDeck"],
    floorDeck = 0,
    heardOn: CompiledStation | undefined,
    movesUntil = 0,
    easedAt = 0,
    localAlert: { sinceMs: number; audible: boolean } | undefined,
    /** What the panels said last. */
    called: { level: string; atS: number } | undefined,
    callAt = Infinity;
  const doors = new Map<string, StationDoorState>(),
    lifts = new Map<string, StationLiftState>(),
    stopped = new Map<string, bigint>(),
    drones = new Map<string, string>(),
    droneSaid = new Map<string, number>(),
    cranes = createCraneSounds(play);

  /** How loud a sound arrives, on which side, and through what. */
  function arrives(way: SoundWay | undefined) {
    if (!way) return { metres: Infinity, level: 0, pan: 0, muffle: 0 };
    return {
      metres: way.metres,
      level: way.metres > HEARD_M ? 0 : falloff(way.metres),
      pan: panOf(way.x, way.y),
      muffle: way.shut,
    };
  }
  const middle = ({ a, b }: Pick<StationDoorway, "a" | "b">) =>
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const;
  function heard(
    m: StationMoment,
    wingId: string,
    at: readonly [number, number],
    deck: number,
    room: string | undefined,
  ) {
    const wing = m.station.plan.wings.find(({ id }) => id === wingId)!,
      [x, y] = wingToStation(wing, [...at]);
    return arrives(paths?.from(x, y, deck, { room }));
  }
  // The leaves themselves are heard on both sides.
  const doorHeard = (m: StationMoment, way: StationDoorway) =>
    way.door.deck === m.deck && paths?.door(way.door.id)
      ? arrives(paths.door(way.door.id))
      : heard(m, way.door.wing, middle(way), way.door.deck, way.door.a);
  /** 0 open, 1 shut, 2 both doors of an airlock. */
  function doorClosure(gap: { id: string }, m: StationMoment) {
    return shutOf(m, gap.id);
  }
  function shutOf(m: StationMoment, id: string) {
    const { doorways } = stationWaysOf(m.station),
      way = doorways.get(id);
    if (!way) return 1;
    return (
      1 -
      stationDoorFraction(m.live.door(id), way.timing, m.now) +
      (way.pair
        ? 1 - stationDoorFraction(m.live.door(way.pair), way.timing, m.now)
        : 0)
    );
  }
  const liftHeard = (m: StationMoment, shaft: StationShaft, deck: number) => {
    const door = shaft.doors.get(deck),
      stop = shaft.link.stops.find((s) => s.deck === deck),
      riding = m.linkId === shaft.link.id;
    if (!door) return undefined;
    if (riding) return { metres: 0, level: 1, pan: 0, muffle: 0 };
    return heard(m, shaft.link.wing, middle(door), deck, stop?.room);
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
      movesUntil = Math.max(
        movesUntil,
        steady() + 0.2 + (row.open ? way.timing.openS : way.timing.closeS),
      );
      const { level, pan, muffle } = doorHeard(m, way);
      if (!level) continue;
      if (refused && !row.open)
        play("door-refused", level, pan, 0, 1, { muffle });
      // A door that turns round half way has less left to say.
      const left = row.open ? 1 - row.from : row.from;
      if (turned && left > 0.1)
        play(
          (place === "nelcynda" && portDoor(way.door.kind)) ||
            `${clip[0]}-${row.open ? "open" : "close"}`,
          level * (0.4 + 0.6 * left),
          pan,
          0,
          row.open
            ? fit(clip[1], way.timing.openS)
            : fit(clip[2], way.timing.closeS),
          { muffle },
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
              pan: at.pan,
              muffle: at.muffle,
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
        play("lift-arrive", at.level, at.pan, 0, 1, at);
      play(
        `${goods ? "goods" : "lift"}-doors-${opens ? "open" : "close"}`,
        at.level * (people ? 1 : 0.6),
        at.pan,
        0,
        opens
          ? fit(open, shaft.spec.doorOpenS)
          : fit(close, shaft.spec.doorCloseS),
        at,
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
      const worn = place === "nelcynda" && portDoor(way.door.kind);
      if (worn) cues.add(worn);
      else cues.add(`${clip[0]}-open`).add(`${clip[0]}-close`);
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
    if (all.stairs.size || all.gantries.size) cues.add("grating");
    for (const { gantry } of all.gantries.values())
      if (gantry.stairs.some(({ kind }) => kind === "ladder"))
        cues.add("ladder-hand").add("ladder-foot");
    if (place === "nelcynda") cues.add("port-relay").add("port-plate");
    ways = [...cues];
  }

  // The disclosed arena level deepens the motor independently of its chassis.
  const motorRate = (d: Drones[number]) =>
    1 -
    0.22 * Math.min(1, Math.max(0, (d.level ?? 1) - 1) / (MAX_DRONE_LEVEL - 1));
  function flyDrones(s: SceneState): Loops {
    const rows = s.drones ?? [];
    const ways = new Map(
      rows.map((d) => [d.id, placeOf(s, d.x, d.y, { deck: d.deck })]),
    );
    const far = (d: Drones[number]) => ways.get(d.id)!.metres;
    if (rows !== seenDrones) {
      const first = !seenDrones,
        here = new Set<string>(),
        time = steady();
      seenDrones = rows;
      /** A pack that does the same thing at once is a few voices, the nearest. */
      const say = (cue: SoundCue, d: Drones[number], gap: number) => {
        if (time - (droneSaid.get(cue) ?? -Infinity) < gap) return;
        const { x, y, shut } = ways.get(d.id)!;
        if (shut >= 1 || far(d) > HEARD_M) return;
        droneSaid.set(cue, time);
        play(
          cue,
          falloff(far(d)) * (cue === "drone-slew" ? 0.36 : 1),
          panOf(x, y),
          0,
          motorRate(d),
          { muffle: shut },
        );
      };
      for (const d of [...rows].sort((a, b) => far(a) - far(b))) {
        here.add(d.id);
        const before = drones.get(d.id);
        drones.set(d.id, d.intent);
        if (first || before === d.intent) continue;
        if (d.intent === "lock" && before) say("drone-slew", d, 0.24);
        else if (d.intent === "wake") say("drone-wake", d, 0.12);
        else if (d.intent === "dead" && before) say("drone-down", d, 0.06);
        // The long shot is the one to run from, so it is never left out.
        else if (d.intent === "aim")
          say("drone-alert", d, d.droneType === "sniper" ? 0 : 0.35);
      }
      for (const id of drones.keys()) if (!here.has(id)) drones.delete(id);
    }
    return rows.flatMap((d) => {
      const bed = DRONE_BEDS[d.droneType as DroneType];
      if (!bed || d.intent === "dead") return [];
      const { metres, x, y, shut } = ways.get(d.id)!;
      if (shut >= 1 || metres > HEARD_M) return [];
      return [
        {
          ...bed,
          rate: bed.rate * motorRate(d),
          distance: metres,
          pan: panOf(x, y),
          muffle: shut,
        },
      ];
    });
  }
  /** The way of a sound on this station; straight while its doors are unknown. */
  function placeOf(
    s: SceneState,
    x: number,
    y: number,
    { deck, reach }: { deck?: number; reach?: number } = {},
  ): SoundWay {
    return (
      paths?.from(x, y, deck, { reach }) ?? {
        metres: Math.hypot(x - s.localX, y - s.localY),
        ...{ shut: 0, x, y },
      }
    );
  }

  /** One call on entering the affected area, even with several panels.
   * Keep its identity while out of reach so that walking back cannot retrigger it. */
  function alertNearby(s: SceneState) {
    const alarm = s.stationAlarm;
    if (!alarm || !paths) {
      localAlert = undefined;
      return;
    }
    const way = paths.from(alarm.x, alarm.y, alarm.deck);
    // While everybody has to leave, only the call for that is heard, and this one is not made up for.
    const leaving = s.stationState?.level === "evacuation",
      audible =
        !leaving && !!way && way.shut === 0 && way.metres <= ALARM_REACH_M;
    if (localAlert?.sinceMs === alarm.sinceMs) {
      localAlert.audible = audible;
      return;
    }
    localAlert = undefined;
    if (!audible && !leaving) return;
    const call = { sinceMs: alarm.sinceMs, audible };
    localAlert = call;
    if (!way || !audible) return;
    play("guide-alert", 0.398, panOf(way.x, way.y), 0, 1, {
      speechMetres: way.metres,
      stillActive: () => localAlert === call && call.audible,
    });
  }

  /** One call when the panels change, and one again and again while everybody has to leave. Whoever
   * arrives later hears only that one. */
  function panelCalls({ stationState: row, stationAlarm }: SceneState) {
    const time = steady(),
      level = row?.level ?? "normal",
      before = called;
    const say = (cue: SoundCue, loud: number) => {
      const now = called;
      play(cue, loud, 0, 0, 1, { stillActive: () => called === now });
    };
    if (before?.level !== level) {
      called = { level, atS: time };
      callAt = level === "evacuation" ? time : Infinity;
      if (before) {
        say("guide-turn", CALLS.turn);
        if (before.level === "evacuation") say("guide-clear", CALLS.clear);
        // Where the alarm is, its own call sounds.
        else if (level === "notice" || (level === "alert" && !stationAlarm))
          say("guide-notice", CALLS.notice);
      }
    }
    if (time < callAt || !called) return;
    callAt = time + CALLS.againS;
    say(
      "guide-evacuate",
      time - called.atS < CALLS.laterS ? CALLS.out : CALLS.outLater,
    );
  }

  function clear() {
    localAlert = called = undefined;
    callAt = Infinity;
    place = "";
    stair = ladder = false;
    craneRows = [];
    cranes.clear();
    port.clear();
    privateBay = false;
    ways = [];
    cabins = [];
    acoustic = surrounds = undefined;
    wear = undefined;
    paths = heardOn = undefined;
    movesUntil = 0;
    for (const map of [doors, lifts, stopped, drones, droneSaid]) map.clear();
    seenDrones = undefined;
  }
  return {
    clear,
    placeOf,
    surroundings: () => surrounds,
    /** The deck of a body that stands at this height. */
    deckAt(elevationM: number): number | undefined {
      let best: number | undefined,
        least = Infinity;
      for (const { deck, elevationM: at } of heardOn?.decks.values() ?? [])
        if (Math.abs(at - elevationM) < least) {
          least = Math.abs(at - elevationM);
          best = deck;
        }
      return best;
    },
    /** The deck that glass is heard on: pieces that fall to the floor of the player are heard there. */
    glassDeck(elevationM: number, fallsM = 0): number | undefined {
      const below = fallsM ? this.deckAt(elevationM - fallsM) : undefined;
      return below === floorDeck ? below : this.deckAt(elevationM);
    },
    wet: (x: number, y: number, deck = floorDeck) =>
      wetFloor(wear?.get(deck), x, y),
    surface: (x: number, y: number, deck = floorDeck, wall = false) =>
      heardOn && stationSurface(heardOn, deck, x, y, wall),
    onStair: () => stair,
    onLadder: () => ladder,
    loosePlates: port.plate,
    /** For each frame on a station with live doors. True when a cabin started or
     * stopped or a door is on its way: that must not wait for the next accepted
     * state. */
    moment(m: StationMoment): boolean {
      const all = stationWaysOf(m.station),
        time = steady(),
        running = cabins.length;
      if (place !== m.station.plan.id) {
        clear();
        place = m.station.plan.id;
        loadAt = 0;
      }
      wear = m.wearByDeck;
      floorDeck = m.deck;
      if (heardOn !== m.station) {
        heardOn = m.station;
        const plan = planOf(m.station);
        paths = createSoundPaths(plan);
        acoustic = stationAcoustics(m.station, plan.gaps);
      }
      const room = paths!.listen(m, ({ id }) => shutOf(m, id));
      const before = surrounds?.room,
        other = surrounds?.through,
        amount = surrounds?.open;
      surrounds = acoustic?.hear(room, m.x, m.y, m, doorClosure);
      const changed =
        (place === "nelcynda" && port.moment(m, room, time)) ||
        before !== surrounds?.room ||
        other !== surrounds?.through ||
        amount !== surrounds?.open;
      // Stairs and gantries are both open steel grating.
      stair = all.stairs.has(m.linkId) || all.gantries.has(m.linkId);
      ladder = !!all.gantries.get(m.linkId)?.gantry.stairs.some((s) => {
        if (s.kind !== "ladder") return false;
        const { wing } = all.gantries.get(m.linkId)!.gantry,
          [x, y] = stationToWing(
            m.station.plan.wings.find(({ id }) => id === wing)!,
            [m.x, m.y],
          ),
          [x0, y0, x1, y1] = s.rect;
        return x >= x0 && x <= x1 && y >= y0 && y <= y1;
      });
      const wasPrivate = privateBay;
      privateBay = inHangarRoom(m.station, m);
      if (time >= loadAt) {
        loadAt = time + 1;
        load(m, all);
      }
      moveDoors(m, all);
      moveLifts(m, all);
      if (m.gestures)
        for (const { id, x, y } of m.gestures) {
          const path = paths!.from(x, y, m.deck);
          if (!path || path.shut >= 1 || path.metres > 6) continue;
          play(
            "sleeve",
            0.45 * falloff(path.metres),
            panOf(path.x, path.y),
            0,
            1,
            { who: id, muffle: path.shut },
          );
        }
      for (const { kind, x, y } of m.faults ?? []) {
        const { level, pan, muffle } = arrives(
            paths!.from(x, y, m.deck, {
              room: m.station.roomAt(m.deck, x, y)?.id,
            }),
          ),
          fault = CAMERA_FAULTS[kind];
        if (level)
          play(fault.cue, level * fault.level, pan, 0, fault.rate, { muffle });
      }
      const motors = cranes.moment(
        m.station.plan.cranes ?? [],
        craneRows,
        m.now,
        time,
        (crane, at) => heard(m, crane.wing, at, crane.deck, crane.room),
      );
      if (
        changed ||
        motors ||
        privateBay !== wasPrivate ||
        cabins.length !== running
      )
        return true;
      if (time > movesUntil || time < easedAt + EASE_S) return false;
      easedAt = time;
      return true;
    },
    /** With each accepted state: what keeps sounding and what to load. */
    update(s: SceneState): Pick<SoundState, "loops" | "soon"> {
      if (!s.stationWays) {
        if (place || seenDrones) clear();
        return {};
      }
      alertNearby(s);
      panelCalls(s);
      craneRows = s.stationWays.cranes ?? [];
      const loops = [
        ...cabins,
        ...cranes.loops(),
        ...flyDrones(s),
        ...(!s.dead && !s.eva ? port.loops() : []),
      ];
      if (privateBay)
        loops.push({ kind: "own-hangar", level: 0.245, distance: 0, pan: 0 });
      const soon = [...ways, ...CAMERA_CUES, ...cranes.soon()];
      if (s.arenaBoard || s.drones?.length) soon.push(...DRONE_CUES);
      return { loops, soon };
    },
  };
}
