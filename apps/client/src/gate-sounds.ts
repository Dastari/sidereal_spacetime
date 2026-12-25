/** What a jump gate sounds like (#248): its hum, the charge, and a ship that goes into the light, travels
 * and comes out. Everything is read from what the server says about the gates; nothing here decides.
 * Proposal, not owner-approved. */
import type { SoundCue, SoundState } from "@sidereal/render/game-sound";
import { JUMP_ENTRY_S } from "@sidereal/render/environment/jump-look";
import { gateLook } from "@sidereal/content/jump-gates";
import { DEFAULT_TRANSIT_DURATIONS_MICROS } from "@sidereal/sim/transit-gate";
import type { jumpGateScene } from "./jump-gate";
import { falloff } from "./station-sounds";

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
  ) => void,
  stop: (cue: SoundCue) => void,
) {
  let scene: Scene;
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

  return {
    clear() {
      for (const cue of new Set(charging.values())) stop(cue);
      scene = undefined;
      charging.clear();
      seen.clear();
    },
    /** In each frame. True when something begins or ends that keeps sounding. */
    moment(next: Scene, listener: GateListener): boolean {
      const gates = next?.gates ?? [],
        jump = next?.jump,
        before = scene;
      let turned = before?.jump?.phase !== jump?.phase;
      // Aboard it is heard in full, also when the other gate is in another star system.
      if (turned && before && jump && jump.elapsed < FRESH_S) {
        if (jump.phase === "travel") play("jump-enter");
        if (jump.phase === "exit") play("jump-exit");
      }
      scene = next;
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
          const waited = old && (untilLight(old) ?? 0) > 0,
            mine = gate.shipId === listener.shipId;
          if (waited && !mine && left > -FRESH_S)
            play("jump-enter", level, pan);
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
        if (!jump && gate.arriving === 1 && old && old.arriving < 1)
          play("jump-exit", level, pan);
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
      let near = !!jump;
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
      return { loops, soon: [...soon] };
    },
  };
}
