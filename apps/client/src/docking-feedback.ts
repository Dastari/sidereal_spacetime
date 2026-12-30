import type { SoundCue } from "@sidereal/render/game-sound";
import { STATION_DOCKING } from "@sidereal/sim/station-docking";
import type { gameAudio } from "./game-audio";
import { createPadSounds, preparePad, type PadVisit } from "./pad-sound";

export type DockingVisit = PadVisit & {
  kind: string;
  phaseMicros: bigint;
  elapsed: number;
  collarOut: boolean;
  hatch?: { x: number; y: number };
};

const bridge = (v: DockingVisit) => v.kind === "collar" || v.kind === "gate";

export function prepareDocking(v: DockingVisit, soon: SoundCue[]) {
  if (v.phase === "hold") soon.push("console");
  if (v.pad) return preparePad(v.phase, soon);
  if (v.phase === "assigned") soon.push("dock-clamp");
  if (v.phase === "clamping") {
    if (bridge(v)) soon.push("collar-out", "clamps", "collar-seal");
    else soon.push("confirm");
  }
  if (v.phase === "docked") {
    if (bridge(v)) {
      if (!v.collarOut) soon.push("clamps", "collar-seal");
      soon.push("collar-in");
    }
    soon.push("dock-release");
  }
  if (bridge(v) && v.phase === "releasing") soon.push("berth-push");
}

/** Only the private claim of the occupied hull. The first snapshot establishes
 * a baseline, even when it already shows a moving or connected bridge. */
export function createDockingFeedback(
  audio: Pick<typeof gameAudio, "play" | "stop">,
) {
  const pad = createPadSounds(audio);
  let last: DockingVisit | undefined;
  let notice: string | undefined;
  let until = 0;
  let extending = false;
  let retracting = false;
  let released = false;
  let doorPan = 0;
  function reset() {
    if (extending) audio.stop("collar-out");
    if (retracting) audio.stop("collar-in");
    extending = retracting = released = false;
    doorPan = 0;
    last = notice = undefined;
    pad();
  }
  function update(v: DockingVisit | undefined, pan?: number, interior = false) {
    const before = last;
    if (!v) return reset();
    const same =
      before &&
      before.shipId === v.shipId &&
      before.stationId === v.stationId &&
      before.berthId === v.berthId;
    if (!same) reset();
    last = v;
    // The exit marker disappears on release. Keep its last side for the motor.
    if (pan !== undefined) doorPan = pan;
    pad(v);
    if (!same) return;
    const { phase, elapsed } = v;
    const changed = phase !== before.phase;
    const complete = () => {
      until = performance.now() + 5000;
      notice = `${v.shipId}:${v.phaseMicros}`;
    };
    if (changed) notice = undefined;
    if (v.pad) {
      // The pad locks below the closed roof. Stairs have their own sound,
      // and the empty platform returning above is not another arrival.
      if (before.phase === "sinking" && phase === "docked") complete();
      return;
    }

    if (before.phase === "assigned" && phase === "clamping")
      audio.play("dock-clamp", 0.58);
    if (before.phase === "docked" && phase === "releasing") {
      released = true;
      audio.play("dock-release", 0.62);
    }
    const arrived = before.phase === "clamping" && phase === "docked";
    if (!bridge(v)) {
      if (arrived && v.kind === "cargo") {
        audio.play("confirm", 0.64);
        complete();
      }
      return;
    }

    // r002 has 2.5 s of travel followed by 0.7 s of contact and decay.
    // Preserve the strike at 2.48 s instead of squeezing the tail into travel.
    const travel = STATION_DOCKING.collarSeconds;
    const motion = { elapsed, duration: travel + 0.7 };
    const muffle = interior ? 0.24 : 0;
    if (
      extending &&
      (phase !== "docked" || v.phaseMicros !== before.phaseMicros)
    ) {
      audio.stop("collar-out");
      extending = false;
    }
    if (arrived) {
      extending = true;
      if (!v.collarOut && elapsed < travel)
        audio.play("collar-out", 0.85, doorPan, 0, 1, { motion, muffle });
    }
    if (extending && v.collarOut) {
      extending = false;
      audio.play("clamps", 0.86, doorPan, 0, 0.9, { muffle });
      audio.play("collar-seal", 0.98, doorPan, 0.09, 1, { muffle });
      complete();
    }
    // A blocked door restarts the release clock. Cancel the motor and
    // wait for a clear stretch before seeking into the retract take.
    if (retracting && (phase !== "releasing" || elapsed < before.elapsed)) {
      if (phase !== "departing") audio.stop("collar-in");
      retracting = false;
    }
    if (
      released &&
      !retracting &&
      phase === "releasing" &&
      elapsed >= 0.2 &&
      elapsed < travel
    ) {
      audio.play("collar-in", 0.74, doorPan, 0, 1, { motion, muffle });
      retracting = true;
    }
    // The station starts pushing while the claim still says releasing.
    // By "departing" the ship is already clear and under its own power.
    if (released && phase === "releasing" && elapsed >= travel) {
      released = retracting = false;
      audio.play("berth-push", 0.64);
    }
    if (phase !== "releasing") released = false;
  }
  return {
    update,
    reset,
    notice: () => (performance.now() < until ? notice : undefined),
  };
}
