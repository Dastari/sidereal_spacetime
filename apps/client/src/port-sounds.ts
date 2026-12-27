import type { StationMoment } from "@sidereal/render";
import type { SoundCue, SoundState } from "@sidereal/render/game-sound";

type Loops = NonNullable<SoundState["loops"]>;
/** Only the listener's room has a bed. The crowd is a fixed, indistinct
 * broadcast. No voices or activity are sampled from neighbouring rooms. */
export function portBeds(room: string, light: number): Loops {
  const level = Math.min(1, Math.max(0, light));
  const loops: Loops[number][] = [
    {
      kind: "port-mains",
      distance: 0,
      pan: 0,
      level: (room === "plant" ? 0.31 : 0.16) * level,
      rate: 0.72 + 0.28 * level,
    },
  ];
  if (/^(hall|walk|pit|pier|store)$/.test(room))
    loops.push({
      kind: "port-races",
      distance: 0,
      pan: -0.22,
      level: 0.23 * level,
    });
  else if (/^(wash|clinic|tanks|workshop|assay)$/.test(room))
    loops.push({ kind: "port-pipes", distance: 0, pan: 0.24, level: 0.24 });
  else if (/^(quay|lookout|pad-bay|hangar-)/.test(room))
    loops.push({ kind: "port-draft", distance: 0, pan: -0.16, level: 0.24 });
  else
    loops.push({
      kind: "port-fan",
      distance: 0,
      pan: 0.18,
      level: 0.25 * level,
      rate: 0.62 + 0.38 * level,
    });
  if (room === "pit")
    loops.push({ kind: "port-draft", distance: 0, pan: 0.34, level: 0.15 });
  if (room === "lookout")
    loops.push({
      kind: "port-races",
      distance: 0,
      pan: 0.29,
      level: 0.13 * level,
      muffle: 0.44,
    });
  return loops;
}

export function portDoor(kind: string): SoundCue | undefined {
  if (kind === "sliding" || kind === "cargo") return "port-door";
  if (kind === "staff") return "port-cage";
}

/** The local lamp circuit already follows the station's clock. Quantise
 * its level and use hysteresis to avoid chatter at the threshold. */
export function createPortSounds(play: (cue: SoundCue, level: number) => void) {
  let room: string | undefined,
    light = 1,
    dim = false,
    tripped = false,
    blank = false,
    quiet = false,
    next = -Infinity;
  let loops: Loops = [];
  function clear() {
    room = undefined;
    loops = [];
    next = -Infinity;
  }
  return {
    clear,
    loops: () => loops,
    moment(
      m: Pick<StationMoment, "lightOf" | "picture" | "steadyLights">,
      here: string | undefined,
      time: number,
    ) {
      if (!here || here.startsWith("own-hangar-")) {
        if (!room) return false;
        clear();
        return true;
      }
      if (room === here && time < next) return false;
      next = time + 0.12;
      const value = Math.round((m.lightOf?.(here) ?? 1) * 12) / 12;
      const lost = here === "lookout" && (m.picture ?? 1) < 0.5;
      const same = room === here && !quiet && !m.steadyLights;
      quiet = !!m.steadyLights;
      if (same && lost !== blank) play("screen-broken", lost ? 0.2 : 0.13);
      blank = lost;
      if (room === here && light === value) return false;
      // A tired circuit can already be brown before the entire port dips.
      // Release the heavy relay at half light, and catch it only once.
      const low = value < (room === here && dim ? 0.93 : 0.84);
      const trip = value < (room === here && tripped ? 0.54 : 0.47);
      if (same && trip !== tripped) play("port-relay", trip ? 0.24 : 0.32);
      else if (same && low !== dim) play("port-relay", low ? 0.12 : 0.17);
      tripped = trip;
      light = value;
      dim = low;
      room = here;
      loops = portBeds(room, light);
      return true;
    },
    plate: () =>
      !!room && /^(quay|pier|walk|hall|pit|workshop|store)$/.test(room),
  };
}
