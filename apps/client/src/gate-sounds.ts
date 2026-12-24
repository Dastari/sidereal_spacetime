/** What a jump gate sounds like (#248): its hum, the charge, and a ship that goes into the light, travels
 * and comes out. Everything is read from what the server says about the gates; nothing here decides.
 * Proposal, not owner-approved. */
import type { SoundCue, SoundState } from "@sidereal/render/game-sound";
import { JUMP_ENTRY_S } from "@sidereal/render/environment/jump-look";
import { gateLook } from "@sidereal/content/jump-gates";
import { DEFAULT_TRANSIT_DURATIONS_MICROS } from "@sidereal/sim/transit-gate";
import {
  createJumpDriveHooks,
  type JumpDriveHooks,
} from "@sidereal/render/jump-drive";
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

/** Length of the recorded charge. It ends when the ship goes into the light. */
const CHARGE_S = 3.5,
  OPENING_S =
    Number(DEFAULT_TRANSIT_DURATIONS_MICROS.jump_gate.openingMicros) / 1e6;
/** Something that began longer ago came into view; it did not start now. */
const FRESH_S = 0.6;
/** Farther from the place where ships wait nothing of a gate is heard; its sounds load a little earlier. */
const HEARD_M = 60,
  LOAD_M = 600;
const CUES: SoundCue[] = ["gate-charge", "jump-enter", "jump-exit"];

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
  play: (cue: SoundCue, level?: number, pan?: number) => void,
  stop: (cue: SoundCue) => void,
  /** The drive of the own ship: each state calls its hook when it begins and when it ends. */
  drive: JumpDriveHooks = () => {},
) {
  let scene: Scene;
  const driveState = createJumpDriveHooks(drive);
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

  return {
    clear() {
      if (charging.size) stop("gate-charge");
      scene = undefined;
      driveState(undefined);
      charging.clear();
      seen.clear();
    },
    /** In each frame. True when something begins or ends that keeps sounding. */
    moment(next: Scene, listener: GateListener): boolean {
      const gates = next?.gates ?? [],
        jump = next?.jump,
        before = scene;
      driveState(next?.drive);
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
          { level, pan } = heard(gate, listener);
        seen.set(id, gate);
        turned ||= !!old && old.phase !== gate.phase;
        if (left === undefined) {
          if (charging.delete(id)) stop("gate-charge");
        } else if (left <= 0) {
          charging.delete(id);
          const waited = old && (untilLight(old) ?? 0) > 0,
            mine = gate.shipId === listener.shipId;
          if (waited && !mine && left > -FRESH_S)
            play("jump-enter", level, pan);
        } else if (left <= CHARGE_S && !charging.has(id)) {
          charging.add(id);
          if (old && left > CHARGE_S - FRESH_S) play("gate-charge", level, pan);
        }
        if (!jump && gate.arriving === 1 && old && old.arriving < 1)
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
