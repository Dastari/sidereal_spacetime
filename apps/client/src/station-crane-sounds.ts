/** What the cranes of a station sound like (#1823). The renderer hands over the moment that it draws; this turns the
 * trip of each crane into its recorded parts. Nothing here decides. */
import { dockTrip, type DockRun } from "@sidereal/sim/station-cargo";
import type { StationCraneRow } from "@sidereal/render";
import type {
  SoundCue,
  SoundFrom,
  SoundState,
} from "@sidereal/render/game-sound";
import type { Crane } from "@sidereal/content/gantry";
import type { StationPoint } from "@sidereal/content/station-plan";
import {
  craneNow,
  cranePart,
  type CranePart,
  type CraneRun,
} from "@sidereal/sim/crane-work";

type Loops = NonNullable<SoundState["loops"]>;
export interface CraneHeard {
  metres: number;
  level: number;
  pan: number;
  muffle: number;
}
type Play = (
  cue: SoundCue,
  level?: number,
  pan?: number,
  delay?: number,
  rate?: number,
  from?: SoundFrom,
) => void;

/** Longer without a look, and it is not known what happened in between. */
const FRESH_S = 0.6;
/** The grab opens when the crate has settled. */
const OPEN_AFTER_S = 0.28;
/** The motors are heard this far. */
const MOTOR_M = 22;
export const CRANE_CUES: SoundCue[] = [
  ...(["crane-start", "crane-stop", "crane-carry", "arm-turn"] as const),
  ...(["grab-close", "grab-open", "crate-set"] as const),
  ...(["crane-hold", "crane-resume", "crane-power-loss"] as const),
];

export function createCraneSounds(play: Play) {
  const seen = new Map<
    string,
    { part: CranePart; paused: boolean; powered: boolean }
  >();
  let lookedAt = -Infinity,
    carryAt = 0,
    loops: Loops = [],
    near = false;

  /** For each frame. True when a motor began or ended. */
  function moment(
    cranes: readonly Crane[],
    rows: readonly StationCraneRow[],
    now: bigint,
    time: number,
    heard: (crane: Crane, at: StationPoint) => CraneHeard,
  ): boolean {
    const all = rows
      .flatMap((row) => {
        const crane = cranes.find(({ id }) => id === row.craneId);
        if (!crane) return [];
        const run = { ...row, stage: row.stage as CraneRun["stage"] },
          way = heard(crane, craneNow(crane, run, now).at),
          seenNow = {
            part: cranePart(crane, run, now),
            paused: !!run.stage && row.pausedMicros > 0n,
            powered: row.powered,
          };
        return [
          { crane, row, way, ...seenNow, was: seen.get(crane.id), seenNow },
        ];
      })
      .sort((a, b) => a.way.metres - b.way.metres);
    return mix(all, time);
  }

  function dock(
    row:
      | (DockRun & { heading: number; atSeconds: number; markSeconds: number })
      | undefined,
    serverSeconds: number,
    time: number,
    heard: (at: StationPoint) => CraneHeard,
  ) {
    if (!row) return mix([], time);
    const frame = dockTrip(row).frame(
      row.atSeconds + row.heading * (serverSeconds - row.markSeconds),
    );
    const reverse: Record<CranePart, CranePart> = {
      up: "down",
      down: "up",
      grip: "release",
      release: "grip",
      travel: "travel",
      rest: "rest",
    };
    const part = row.heading < 0 ? reverse[frame.part] : frame.part;
    const seenNow = { part, paused: !row.heading, powered: true };
    return mix(
      [
        {
          crane: { id: "dock", kind: "dock" },
          row: {
            stage: !frame.beam && frame.pose.z > 0 ? "carry" : "fetch",
            note: "people",
          },
          way: heard(frame.hook),
          ...seenNow,
          seenNow,
          was: seen.get("dock"),
        },
      ],
      time,
    );
  }

  type Moment = { part: CranePart; paused: boolean; powered: boolean };
  function mix(
    all: (Moment & {
      crane: Pick<Crane, "id" | "kind">;
      row: Pick<StationCraneRow, "stage" | "note">;
      way: CraneHeard;
      was: Moment | undefined;
      seenNow: Moment;
    })[],
    time: number,
  ) {
    const fresh = time - lookedAt < FRESH_S,
      before = loops[0]?.kind;
    lookedAt = time;
    seen.clear();
    for (const { crane, seenNow } of all) seen.set(crane.id, seenNow);
    near = !!all[0] && all[0].way.metres < MOTOR_M;
    loops = [];
    // The nearest crane at work is the one that is heard: two of them are no louder, and never two alarms at once.
    const one =
      all.find(({ part, was }) => part !== "rest" || was?.part !== part) ??
      all[0];
    if (!one?.way.level) return before !== undefined;
    const { crane, row, way, part, paused, powered, was } = one,
      { level, pan, muffle } = way,
      bridge = crane.kind === "bridge" || crane.kind === "dock",
      say = (cue: SoundCue, gain = 1, delay = 0) =>
        play(cue, level * gain, pan, delay, 1, { muffle });
    if (fresh && was) {
      if (was.powered && !powered) {
        // One at rest says nothing when the hall goes dark.
        if (row.stage) say("crane-power-loss");
      } else if (paused && !was.paused && powered) {
        if (row.note === "people") say("crane-hold");
      } else if (was.paused && !paused && powered) say("crane-resume");
      else if (part !== was.part && powered && !paused) {
        if (was.part === "travel" && bridge) say("crane-stop", 0.8);
        if (part === "travel") {
          say(bridge ? "crane-start" : "arm-turn", bridge ? 0.9 : 0.7);
          carryAt = time + 1;
        } else if (part === "grip") say("grab-close");
        else if (bridge && part === "up" && was.part === "grip")
          say("hoist-load", 0.62);
        else if (part === "release") {
          say("crate-set");
          say("grab-open", 0.8, OPEN_AFTER_S);
        }
      }
    }
    const motor =
      powered && !paused && way.metres < MOTOR_M && crane.kind !== "arm"
        ? part === "travel" && bridge
          ? "crane-travel"
          : part === "up"
            ? "winch-up"
            : part === "down"
              ? "winch-down"
              : undefined
        : undefined;
    if (motor)
      loops = [
        {
          kind: motor,
          distance: way.metres,
          ...{ pan, muffle },
          level: bridge ? 0.6 : 0.4,
        },
      ];
    // A quiet sign once a second that a load is under way over people's heads.
    if (
      part === "travel" &&
      row.stage === "carry" &&
      powered &&
      !paused &&
      time >= carryAt
    ) {
      carryAt = time + 1;
      say("crane-carry", 0.45);
    }
    return before !== motor;
  }
  return {
    moment,
    dock,
    loops: () => loops,
    soon: () => (near ? CRANE_CUES : []),
    clear() {
      seen.clear();
      loops = [];
      near = false;
      lookedAt = -Infinity;
    },
  };
}
