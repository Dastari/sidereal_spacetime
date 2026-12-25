/** Only the acting player's own grip, harness or controls. No sound at a
 * target and no per-recipient count, even for Cover Me and Map Swap. */
import type { gameAudio } from "./game-audio";
import type { SoundCue } from "@sidereal/render/game-sound";
type Stroke = readonly [cue: SoundCue, gain: number, rate: number];
const skillStrokes: Readonly<Partial<Record<string, Stroke>>> = {
  brace: ["crouch", 0.48, 0.86],
  "slow-dose": ["equip", 0.5, 0.78],
  "jury-rig": ["hull-patch", 0.51, 1.16],
  // The same hand on a ship part as Jury Rig, until it gets a sound of its own.
  "push-it": ["hull-patch", 0.51, 1.16],
  "map-swap": ["console", 0.44, 1.22],
  "throw-line": ["feed", 0.49, 0.92],
  "cover-me": ["equip", 0.5, 0.96],
  "throw-medkit": ["pickup", 0.59, 1.11],
  "shift-shields": ["engine-switch", 0.55, 0.87],
  "called-shot": ["console", 0.54, 0.81],
  "redline+": ["puff", 0.65, 0.74],
  "push-it": ["engine-switch", 0.6, 1.14],
  "strip-it": ["item-composite", 0.51, 0.77],
};
export async function soundOnSuccess(
  audio: Pick<typeof gameAudio, "play" | "prepare">,
  skill: string,
  request: () => Promise<unknown>,
  stillHere: () => boolean,
) {
  const stroke = Object.hasOwn(skillStrokes, skill)
    ? skillStrokes[skill]
    : undefined;
  if (stroke) audio.prepare(stroke[0]);
  await request();
  if (stroke && stillHere()) audio.play(stroke[0], stroke[1], 0, 0, stroke[2]);
}
