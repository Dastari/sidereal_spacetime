import { expect, it } from "vitest";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { createGateSounds } from "./gate-sounds";

const WAIT = GATE_LOOKS.halves!.waitM;
type Scene = NonNullable<
  Parameters<ReturnType<typeof createGateSounds>["moment"]>[0]
>;
/** Charging takes 5 s here, longer than the recording. */
const PHASES = [
  ["standby", 1],
  ["charging", 5],
  ["opening", 1.5],
  ["transit", 6],
  ["exit", 1.5],
  ["cooldown", 2],
] as const;
/** Gate `a` sends the ship "wren" to gate `b`; the listener stands `metres` from one of them. */
function watch(aboard: boolean, by: "a" | "b", metres: number, stopAt = 99) {
  const heard: string[] = [],
    loops = new Map<string, number[]>();
  let t = 0;
  const say = (cue: string, level = 1) =>
      heard.push(`${cue} ${t.toFixed(1)} ${level.toFixed(2)}`),
    sounds = createGateSounds(say, (cue) => say(`stop ${cue}`, 0));
  for (let step = 0; step < 170; step++) {
    t = step / 10;
    let elapsed = t,
      i = 0;
    while (i < 5 && elapsed >= PHASES[i]![1] - 1e-9) elapsed -= PHASES[i++]![1];
    let [phase, length]: readonly [string, number] = PHASES[i]!;
    if (t >= stopAt) [phase, length, elapsed] = ["cancelled", 1.5, t - stopAt];
    const gate = {
        ...{ look: "halves", factionId: "", heading: 0, busy: false, y: 0 },
        ...{ phase: "standby", elapsed: 0, length: 0, arriving: 0, shipId: "" },
      },
      jumping = { opening: "build-up", transit: "travel", exit: "exit" }[phase];
    const scene = {
      gates: [
        { ...gate, id: "a", x: 0, phase, elapsed, length, shipId: "wren" },
        { ...gate, id: "b", x: 5e7, arriving: phase === "exit" ? 1 : 0 },
      ],
      jump: aboard && jumping ? { phase: jumping } : undefined,
    } as unknown as Scene;
    const there = aboard && i > 3 ? "b" : by,
      listener = {
        shipId: aboard ? "wren" : "other",
        placeOf: (x: number) => ({
          metres: (x === 0) === (there === "a") ? metres : 5e7,
          pan: 0,
        }),
      };
    sounds.moment(scene, listener);
    for (const { kind, level = 1 } of sounds.update(listener).loops ?? [])
      if (level > 0.01)
        loops.set(kind, [
          Math.min(t, loops.get(kind)?.[0] ?? t),
          Math.max(t, loops.get(kind)?.[1] ?? t),
        ]);
  }
  return { heard, loops };
}

it("plays charge, strike, tunnel and arrival in time with the light, once each", () => {
  const { heard, loops } = watch(true, "a", WAIT);
  // The charge ends with the opening at 7.5 s, however long the energy takes.
  expect(heard).toEqual([
    "gate-charge 4.0 1.00",
    "jump-enter 7.5 1.00",
    "jump-exit 13.5 1.00",
  ]);
  expect(loops.get("jump-travel")).toEqual([7.5, 13.4]);
  expect(loops.get("gate-hum")).toEqual([0, 16.9]);
});

it("lets others hear a ship only near the gate where it is", () => {
  const cues = (by: "a" | "b", metres: number) =>
    watch(false, by, metres).heard.filter((said) => !said.endsWith("0.00"));
  expect(cues("a", WAIT + 8)).toEqual([
    "gate-charge 4.0 0.50",
    "jump-enter 7.5 0.50",
  ]);
  expect(cues("b", WAIT + 8)).toEqual(["jump-exit 13.5 0.50"]);
  expect(cues("a", WAIT + 80)).toEqual([]);
  expect(watch(false, "a", WAIT).loops.has("jump-travel")).toBe(false);
});

it("breaks the charge off when the pilot stops the gate", () => {
  expect(watch(true, "a", WAIT, 5).heard).toEqual([
    "gate-charge 4.0 1.00",
    "stop gate-charge 5.0 0.00",
  ]);
});
