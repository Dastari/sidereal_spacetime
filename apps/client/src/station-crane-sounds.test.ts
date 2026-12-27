import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { StationCraneRow } from "@sidereal/render";
import { craneTimes } from "@sidereal/sim/crane";
import { craneTrip } from "@sidereal/sim/crane-work";
import { expect, test } from "vitest";
import { createCraneSounds } from "./station-crane-sounds";

const bridge = KEYSTONE_PLAN.cranes!.find(({ kind }) => kind === "bridge")!,
  [x0, y0, x1, y1] = bridge.field!,
  row: StationCraneRow = {
    ...{ craneId: bridge.id, on: true, powered: true, note: "" },
    ...{ stage: "fetch", restX: x0 + 2, restY: y0 + 2 },
    ...{ fromX: x1 - 2, fromY: y0 + 2, toX: x0 + 4, toY: y1 - 2 },
    ...{ startMicros: 1_000_000n, pausedMicros: 0n },
  },
  times = craneTimes(bridge, craneTrip(row as never));
/** Twenty looks a second, with the row that the server has at that moment. */
function listen(rowsAt: (seconds: number) => StationCraneRow[], until: number) {
  const cues: string[] = [],
    motors: string[] = [],
    sounds = createCraneSounds((cue) => cues.push(cue));
  for (let i = -5; i < until * 20; i++) {
    const seconds = i / 20,
      rows = rowsAt(seconds);
    sounds.moment(
      [bridge, { ...bridge, id: "second" }],
      rows,
      1_000_000n + BigInt(Math.round(seconds * 1e6)),
      100 + seconds,
      (crane) => ({
        ...{ metres: crane.id === "second" ? 9 : 5, level: 0.6 },
        ...{ pan: 0, muffle: 0 },
      }),
    );
    for (const { kind } of sounds.loops())
      if (motors.at(-1) !== kind) motors.push(kind);
  }
  return { cues, motors };
}
const trip = (t: number): StationCraneRow =>
  t < 0
    ? { ...row, stage: "" }
    : t > times.end + 1
      ? { ...row, stage: "", restX: row.toX, restY: row.toY }
      : {
          ...row,
          // The server's word comes a little late.
          stage:
            t < times.held + 0.1
              ? "fetch"
              : t < times.free + 0.1
                ? "carry"
                : "back",
        };

test("a trip is heard part by part, with a quiet sign only while the load travels", () => {
  const { cues, motors } = listen((t) => [trip(t)], times.end + 2);
  expect(cues.filter((cue) => cue !== "crane-carry")).toEqual([
    ...["crane-start", "crane-stop", "grab-close", "hoist-load"],
    ...["crane-start", "crane-stop", "crate-set", "grab-open"],
  ]);
  expect(motors).toEqual([
    ...["crane-travel", "winch-down", "winch-up"],
    ...["crane-travel", "winch-down", "winch-up"],
  ]);
  const signs = cues.filter((cue) => cue === "crane-carry").length;
  expect(signs).toBeGreaterThan(0);
  expect(signs).toBeLessThanOrEqual(Math.ceil(times.there - times.up));
});

test("two cranes that stop for people give one alarm, and nothing runs while they wait", () => {
  const from = (times.up + times.there) / 2,
    at = 1_000_000n + BigInt(Math.round(from * 1e6)),
    both = (t: number) =>
      [bridge.id, "second"].map((craneId) => ({
        ...trip(t),
        craneId,
        ...(t > from ? { note: "people", pausedMicros: at } : {}),
      })),
    { cues, motors } = listen(both, from + 4);
  expect(cues.filter((cue) => cue === "crane-hold")).toHaveLength(1);
  expect(cues.at(-1)).toBe("crane-hold");
  expect(motors.at(-1)).toBe("crane-travel");
});

test("somebody who arrives in the middle of a trip hears no beginning", () => {
  const { cues } = listen(
    (t) => (t < 1 ? [] : [{ ...trip(times.over + 0.5), stage: "fetch" }]),
    1.2,
  );
  expect(cues).toEqual([]);
});
