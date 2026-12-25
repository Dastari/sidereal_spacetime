/** What a jump gate sounds like (#248): its hum, the charge, and a ship that goes into the light, travels
 * and comes out. Everything is read from what the server says about the gates; nothing here decides.
 * Proposal, not owner-approved. */
import type {
  SoundCue,
  SoundState,
  SoundFrom,
} from "@sidereal/render/game-sound";
import type { JumpWave } from "@sidereal/render/environment/jump-wave";
import { JUMP_ENTRY_S } from "@sidereal/render/environment/jump-look";
import { gateLook } from "@sidereal/content/jump-gates";
import { DEFAULT_TRANSIT_DURATIONS_MICROS } from "@sidereal/sim/transit-gate";
import type { jumpGateScene } from "./jump-gate";
import { falloff } from "./station-sounds";

// Give Web Audio the last fraction of a second to hit the shared instant
// between frames. A new arrival without a visible approach is immediate.
const SCHEDULE_S = 0.075;

type Scene = ReturnType<typeof jumpGateScene>;
type Gate = NonNullable<Scene>["gates"][number];
export type GateListener = {
  shipId?: string;
  /** Straight way to a point of the world. Undefined: nothing carries it there. */
  placeOf: (
    x: number,
    y: number,
  ) => { metres: number; pan: number } | undefined;
};

const OPENING_S =
  Number(DEFAULT_TRANSIT_DURATIONS_MICROS.jump_gate.openingMicros) / 1e6;
// Recorded lengths in ship r003. The ring includes the run to its last light.
const chargeSeconds = { "gate-charge": 5.5, "gate-charge-ring": 7.1 } as const;
const chargeOf = (gate: Gate) =>
  gateLook(gate.look)?.light.kind === "rings"
    ? "gate-charge-ring"
    : "gate-charge";
/** Something that began longer ago came into view; it did not start now. */
const FRESH_S = 0.6;
/** Farther from the place where ships wait nothing of a gate is heard; its sounds load a little earlier. */
const HEARD_M = 60,
  LOAD_M = 600;

/** Seconds until the ship is at the light. Undefined: no ship is on its way there. */
function untilLight({ look, phase, elapsed, length }: Gate) {
  const light = gateLook(look)?.light,
    // A gate with rings (#1069) runs the ship through them before the light.
    pullS = light && "pullS" in light ? Number(light.pullS) : 0,
    runS = Math.max(0, pullS - JUMP_ENTRY_S);
  switch (phase) {
    case "charging":
      // The server says when the energy will be there; the length follows the power.
      return length - elapsed + OPENING_S + runS;
    case "opening":
      return length - elapsed + runS;
    case "transit":
      return runS - elapsed;
  }
}

export function createGateSounds(
  play: (
    cue: SoundCue,
    level?: number,
    pan?: number,
    delay?: number,
    rate?: number,
    from?: SoundFrom,
  ) => void,
  stop: (cue: SoundCue) => void,
) {
  let scene: Scene,
    live = false;
  const seen = new Map<string, Gate>(),
    charging = new Map<string, keyof typeof chargeSeconds>();
  function cancel(id: string) {
    const cue = charging.get(id);
    charging.delete(id);
    if (cue) stop(cue);
  }
  /** A gate is as large as the way in front of it: a ship that waits there hears it in full. */
  function heard(gate: Gate, { placeOf }: GateListener) {
    const at = placeOf(gate.x, gate.y);
    if (!at) return { distance: Infinity, level: 0, pan: 0 };
    const distance = Math.max(0, at.metres - (gateLook(gate.look)?.waitM ?? 0));
    return {
      distance,
      level: distance > HEARD_M ? 0 : falloff(distance),
      pan: at.pan * 0.6,
    };
  }

  function waveSound(
    w: JumpWave,
    previous: JumpWave | undefined,
    listener: GateListener,
  ) {
    const leaving = w.kind === "leave",
      lead = w.at < -SCHEDULE_S;
    if (lead) {
      if (previous || w.at > -0.12) return;
    } else if ((previous && previous.at >= -SCHEDULE_S) || w.at > 0.1) return;
    // On a remote drive the position first arrives part way through the
    // sweep. Join at that offset and keep the impact on the landing.
    const impact = w.drive
      ? leaving
        ? "drive-enter"
        : "drive-exit"
      : leaving
        ? "jump-enter"
        : "jump-exit";
    const cue = lead ? (leaving ? "jump-pull" : "jump-front") : impact;
    const waveRemaining = lead ? -w.at : undefined;
    const delay = lead ? 0 : Math.max(0, -w.at);
    if (w.own) {
      play(cue, 1, 0, delay, 1, { waveRemaining });
      return;
    }
    const point = listener.placeOf(w.x, w.y);
    if (!point) return;
    // At the gate's waiting line a hull is still alongside its field.
    const gate = !w.drive && scene?.gates.find((g) => g.shipId === w.shipId);
    const distance = Math.max(
      0,
      point.metres - (gate ? (gateLook(gate.look)?.waitM ?? 0) : 0),
    );
    if (distance < HEARD_M)
      play(cue, falloff(distance) * 0.75, point.pan, delay, 1, {
        who: w.key,
        muffle: 0.6,
        waveRemaining,
      });
  }
  function stopLead() {
    if (scene?.jump?.phase === "build-up") stop("jump-pull");
    if (scene?.jump?.phase === "travel") stop("jump-front");
  }

  return {
    clear() {
      stopLead();
      for (const cue of new Set(charging.values())) stop(cue);
      scene = undefined;
      live = false;
      charging.clear();
      seen.clear();
    },
    /** In each frame. True when something begins or ends that keeps sounding. */
    moment(next: Scene, listener: GateListener): boolean {
      const gates = next?.gates ?? [],
        jump = next?.jump,
        before = scene;
      let turned = before?.jump?.phase !== jump?.phase;
      if (!jump && before?.jump) stopLead();
      scene = next;
      for (const wave of next?.waves ?? []) {
        const old = before?.waves?.find((w) => w.key === wave.key);
        if (!old) turned = true;
        if (live) waveSound(wave, old, listener);
      }
      live = true;
      for (const gate of gates) {
        const { id } = gate,
          old = seen.get(id),
          left = untilLight(gate),
          cue = chargeOf(gate),
          duration = chargeSeconds[cue],
          { level, pan } = heard(gate, listener);
        seen.set(id, gate);
        turned ||= !!old && old.phase !== gate.phase;
        if (left === undefined) {
          cancel(id);
        } else if (left <= 0) {
          charging.delete(id);
        } else if (left <= duration && !charging.has(id)) {
          // Power can extend the wait. A fresh shorter charge, or a late
          // first frame, still has to finish at the server's light.
          const started =
            gate.phase === "charging" &&
            old?.phase !== "charging" &&
            gate.elapsed < FRESH_S;
          const crossed =
            old &&
            (untilLight(old) ?? 0) > duration &&
            left > duration - FRESH_S;
          if (old && level > 0 && (started || crossed)) {
            charging.set(id, cue);
            play(cue, level, pan, 0, duration / left);
          }
        }
      }
      for (const id of seen.keys())
        if (!gates.some((gate) => gate.id === id)) {
          seen.delete(id);
          cancel(id);
        }
      return turned;
    },
    /** With each accepted state: what keeps sounding and what to load. */
    update(listener: GateListener): Pick<SoundState, "loops" | "soon"> {
      const jump = scene?.jump,
        loops: NonNullable<SoundState["loops"]>[number][] = [];
      const soon = new Set<SoundCue>();
      let near = !!jump?.mouth;
      if (
        (jump && !jump.mouth) ||
        scene?.drive?.phase === "charging" ||
        scene?.waves?.some(
          (w) =>
            w.drive &&
            (w.own ||
              (listener.placeOf(w.x, w.y)?.metres ?? Infinity) < LOAD_M),
        )
      ) {
        soon.add("drive-enter");
        soon.add("drive-exit");
      }
      for (const gate of scene?.gates ?? []) {
        const { distance, pan } = heard(gate, listener);
        if (distance < LOAD_M) {
          soon.add(chargeOf(gate));
          near = true;
        }
        if (jump?.phase === "travel" || /fault|power_loss/.test(gate.phase))
          continue;
        if (distance < HEARD_M) loops.push({ kind: "gate-hum", distance, pan });
      }
      // It runs unheard while the light opens, so that it is loaded when the ship goes in.
      if (jump && jump.phase !== "exit")
        loops.push({
          ...{ kind: "jump-travel", distance: 0, pan: 0 },
          level: jump.phase === "travel" ? 1 : 0.001,
        });
      if (near) {
        soon.add("jump-enter");
        soon.add("jump-exit");
      }
      if (near || soon.has("drive-enter")) {
        soon.add("jump-pull");
        soon.add("jump-front");
      }
      return { loops, soon: [...soon] };
    },
  };
}
