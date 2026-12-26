import { STATION_DOCKING } from "@sidereal/sim/station-docking";
import type { SoundCue } from "@sidereal/render/game-sound";
import type { gameAudio } from "./game-audio";
import { PAD, PAD_SECONDS, padMotion } from "@sidereal/sim/station-pad";

export type PadVisit = {
  shipId: string;
  stationId: string;
  berthId: string;
  phase: string;
  pad?: { elapsed: number; approach: number };
};

export function preparePad(phase: string, soon: SoundCue[]) {
  switch (phase) {
    case "assigned":
      soon.push("struts-out");
      break;
    case "clamping":
      soon.push("struts-out", "pad-settle", "pad-down");
      break;
    case "sinking":
      soon.push("roof-close", "stairs-out", "pad-lock");
      break;
    case "docked":
      soon.push("stairs-in");
      break;
    case "releasing":
      soon.push("roof-open", "pad-up");
      break;
    case "rising":
      soon.push("struts-in");
      break;
  }
}

/** The hull carries its own pad. No public berth list or sound through space. */
export function createPadSounds({
  play,
  stop,
}: Pick<typeof gameAudio, "play" | "stop">) {
  let last: PadVisit | undefined;
  let active: SoundCue | undefined;
  return (visit?: PadVisit) => {
    const before = last;
    last = visit;
    if (
      !visit?.pad ||
      !before?.pad ||
      visit.shipId !== before.shipId ||
      visit.stationId !== before.stationId ||
      visit.berthId !== before.berthId
    ) {
      if (active) stop(active);
      active = undefined;
      return;
    }
    const { moveSeconds, hatchSeconds, strutSeconds } = PAD;
    const { elapsed, approach } = visit.pad;
    const motion = padMotion(visit.phase, elapsed, approach);
    const changed = before.phase !== visit.phase;
    const priorTime = before.pad.elapsed;
    // A late first snapshot must not replay the start of a move. Once the
    // next edge is observed, use its actual offset in the recorded take.
    let current: SoundCue | undefined;
    function move(
      cue: SoundCue,
      level: number,
      start: number,
      duration: number,
      grace = 0,
    ) {
      if (elapsed < start + grace || elapsed >= start + duration) return;
      current = cue;
      if (active === cue || (!changed && priorTime >= start + grace)) return;
      if (active) stop(active);
      play(cue, level, 0, 0, 1, {
        motion: { elapsed: elapsed - start, duration },
      });
      active = cue;
    }
    switch (visit.phase) {
      case "clamping": {
        const length = Math.min(approach, strutSeconds);
        move("struts-out", 0.63, approach - length, length);
        break;
      }
      case "sinking":
        if (elapsed >= PAD_SECONDS) break;
        if (changed && before.phase === "clamping" && elapsed < 0.25)
          play("pad-settle", 0.72);
        if (motion.down < 1) move("pad-down", 0.56, 0, moveSeconds);
        move("roof-close", 0.53, moveSeconds, hatchSeconds);
        break;
      case "docked":
        if (changed && before.phase === "sinking" && elapsed < 0.25)
          play("pad-lock", 0.64);
        move("stairs-out", 0.63, 0, STATION_DOCKING.collarSeconds);
        break;
      case "releasing":
        // Each obstruction restarts the server clock. Wait for the doorway
        // to stay clear, then seek into the take. A rewind stops this voice.
        move("stairs-in", 0.63, 0, STATION_DOCKING.collarSeconds, 0.2);
        break;
      case "rising":
        if (elapsed >= PAD_SECONDS) break;
        if (motion.hatch < 1) move("roof-open", 0.53, 0, hatchSeconds);
        move("pad-up", 0.56, hatchSeconds, moveSeconds);
        break;
      case "departing":
        move("struts-in", 0.63, 0, strutSeconds);
        break;
    }
    if (active && !current) {
      stop(active);
      active = undefined;
    }
  };
}
