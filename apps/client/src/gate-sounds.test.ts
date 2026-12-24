import { expect, it } from "vitest";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { createGateSounds } from "./gate-sounds";

const LOOKS = Object.keys(GATE_LOOKS);
const waitOf = (look: string) => GATE_LOOKS[look]!.waitM;
/** How long a gate runs the ship through its rings before the light. */
function runOf(look: string) {
  const { light } = GATE_LOOKS[look]!;
  return Math.max(0, ("pullS" in light ? Number(light.pullS) : 0) - 0.8);
}
type Scene = NonNullable<
  Parameters<ReturnType<typeof createGateSounds>["moment"]>[0]
>;
/** Charging takes 5 s here, longer than the recording. */
const phasesOf = (run: number) =>
  [
    ["standby", 1],
    ["charging", 5],
    ["opening", 1.5],
    ["transit", 6 + run],
    ["exit", 1.5],
    ["cooldown", 2],
  ] as const;
/**
 * Gate `a` sends the ship "wren" to gate `b` in another star system; the listener stands `metres` from
 * one of them and sees only the gate of the system it is in.
 */
function watch(
  look: string,
  aboard: boolean,
  by: "a" | "b",
  metres: number,
  stopAt = 99,
) {
  const run = runOf(look),
    PHASES = phasesOf(run),
    heard: string[] = [],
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
        ...{ look, factionId: "", heading: 0, busy: false, y: 0 },
        ...{ phase: "standby", elapsed: 0, length: 0, arriving: 0, shipId: "" },
      },
      running = phase === "transit" && elapsed < run - 1e-9,
      jumping = running
        ? "build-up"
        : { opening: "build-up", transit: "travel", exit: "exit" }[phase],
      there = aboard && i > 3 ? "b" : by;
    const gates = [
        {
          ...gate,
          id: "a",
          x: 0,
          phase,
          elapsed: elapsed + 1e-6,
          length,
          shipId: "wren",
        },
        { ...gate, id: "b", x: 5e7, arriving: phase === "exit" ? 1 : 0 },
      ],
      since = elapsed - (phase === "transit" && !running ? run : 0),
      scene = {
        gates: gates.filter(({ id }) => id === there),
        jump:
          aboard && jumping ? { phase: jumping, elapsed: since } : undefined,
      } as unknown as Scene,
      listener = {
        shipId: aboard ? "wren" : "other",
        placeOf: () => ({ metres, pan: 0 }),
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

it.each(LOOKS)(
  "%s: charge, strike, tunnel and arrival in time with the light, once each",
  (look) => {
    const { heard, loops } = watch(look, true, "a", waitOf(look)),
      strike = 7.5 + runOf(look),
      at = (t: number) => t.toFixed(1);
    // The charge ends with the strike, however long the energy takes.
    expect(heard).toEqual([
      `gate-charge ${at(strike - 3.5)} 1.00`,
      `jump-enter ${at(strike)} 1.00`,
      `jump-exit ${at(strike + 6)} 1.00`,
    ]);
    const [from, to] = loops.get("jump-travel")!;
    expect(from).toBeCloseTo(strike);
    expect(to).toBeCloseTo(strike + 5.9);
    expect(loops.get("gate-hum")![0]).toBe(0);
  },
);

it.each(LOOKS)("%s: others hear a ship only near its gate", (look) => {
  const cues = (by: "a" | "b", metres: number) =>
      watch(look, false, by, waitOf(look) + metres).heard.filter(
        (said) => !said.endsWith("0.00"),
      ),
    strike = 7.5 + runOf(look);
  expect(cues("a", 8)).toEqual([
    `gate-charge ${(strike - 3.5).toFixed(1)} 0.50`,
    `jump-enter ${strike.toFixed(1)} 0.50`,
  ]);
  expect(cues("b", 8)).toEqual([`jump-exit ${(strike + 6).toFixed(1)} 0.50`]);
  expect(cues("a", 80)).toEqual([]);
  expect(watch(look, false, "a", 0).loops.has("jump-travel")).toBe(false);
});

it("breaks the charge off when the pilot stops the gate", () => {
  expect(watch("halves", true, "a", 0, 5).heard).toEqual([
    "gate-charge 4.0 1.00",
    "stop gate-charge 5.0 0.00",
  ]);
});
