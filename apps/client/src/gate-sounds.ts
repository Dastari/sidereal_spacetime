/** What a jump gate sounds like (#248): its hum, the charge, and a ship that goes into the light, travels
 * and comes out. Everything is read from what the server says about the gates; nothing here decides.
 * Proposal, not owner-approved. */
import type { SoundCue, SoundState } from "@sidereal/render/game-sound";
import { gateLook } from "@sidereal/content/jump-gates";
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

/** The recorded charge begins this long before the light starts to open, and ends when it is open. */
const CHARGE_S = 2;
/** Something that began longer ago came into view; it did not start now. */
const FRESH_S = 0.6;
/** Farther from the place where ships wait nothing of a gate is heard; its sounds load a little earlier. */
const HEARD_M = 60,
  LOAD_M = 600;
const CUES: SoundCue[] = ["gate-charge", "jump-enter", "jump-exit"];

export function createGateSounds(
  play: (cue: SoundCue, level?: number, pan?: number) => void,
  stop: (cue: SoundCue) => void,
) {
  let scene: Scene;
  const seen = new Map<string, Gate>(),
    charging = new Set<string>();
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
  const rides = (gate: Gate, { shipId }: GateListener) =>
    !!shipId && gate.shipId === shipId;

  return {
    clear() {
      if (charging.size) stop("gate-charge");
      scene = undefined;
      charging.clear();
      seen.clear();
    },
    /** In each frame. True when something begins or ends that keeps sounding. */
    moment(next: Scene, listener: GateListener): boolean {
      scene = next;
      let turned = false;
      const gates = next?.gates ?? [],
        riding = gates.some((gate) => rides(gate, listener));
      for (const gate of gates) {
        const { id, phase, elapsed, length } = gate,
          old = seen.get(id),
          changed = !!old && old.phase !== phase,
          begins = changed && elapsed < FRESH_S;
        seen.set(id, gate);
        turned ||= changed;
        const { level, pan } = heard(gate, listener),
          mine = rides(gate, listener);
        // The server says when the energy will be there; the length follows the power.
        const left = length - elapsed;
        if (phase === "charging" && left <= CHARGE_S && !charging.has(id)) {
          charging.add(id);
          if (old && left > CHARGE_S - FRESH_S) play("gate-charge", level, pan);
        } else if (charging.has(id) && !/charging|opening/.test(phase)) {
          charging.delete(id);
          if (phase !== "transit") stop("gate-charge");
        }
        if (begins && phase === "transit")
          play("jump-enter", mine ? 1 : level, mine ? 0 : pan);
        // Aboard it is heard wherever the other gate is; others hear it at that gate.
        if (begins && phase === "exit" && mine) play("jump-exit");
        if (!riding && gate.arriving === 1 && old && old.arriving < 1)
          play("jump-exit", level, pan);
      }
      for (const id of seen.keys())
        if (!gates.some((gate) => gate.id === id)) {
          seen.delete(id);
          if (charging.delete(id)) stop("gate-charge");
        }
      return turned;
    },
    /** With each accepted state: what keeps sounding and what to load. */
    update(listener: GateListener): Pick<SoundState, "loops" | "soon"> {
      const jump = scene?.jump,
        loops: NonNullable<SoundState["loops"]>[number][] = [];
      let near = !!jump;
      for (const gate of scene?.gates ?? []) {
        const { distance, pan } = heard(gate, listener);
        near ||= distance < LOAD_M;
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
      return { loops, soon: near ? CUES : [] };
    },
  };
}
