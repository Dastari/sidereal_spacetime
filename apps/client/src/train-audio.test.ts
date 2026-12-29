import { expect, it, vi } from "vitest";
import { createWorkSounds, materialCue } from "./train-audio";
import type { SceneState } from "@sidereal/render";
type Work = NonNullable<Parameters<ReturnType<typeof createWorkSounds>>[1]>;
function rows(change: Record<string, unknown> = {}): Work {
  return {
    shipId: "a",
    quests: [],
    pirates: [],
    shapes: [],
    rocks: [],
    impacts: [],
    launchers: [],
    items: [],
    pressure: [],
    holes: 0,
    beams: [],
    veins: [],
    chunks: new Map(),
    holds: new Map([["hold", 1n]]),
    ...change,
  } as unknown as Work;
}
const s = {
  selfCharacterId: "me",
  interior: true,
  mountShipId: "a",
  shipSystems: { shipId: "a", revision: 1n },
} as unknown as SceneState;
it("hears only the local mining pass, even if the beam stops on the last unit", () => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  const before = rows({
    chunks: new Map([["rock", {}]]),
    beams: [{ rockId: "x" }],
    veins: [{ rockId: "x", remainingUnits: 1 }],
  });
  expect(work(s, before).loops.map((b) => b.kind)).toEqual(["rock-beam"]);
  expect(play).not.toHaveBeenCalled();
  const end = rows({
    veins: [{ rockId: "x", remainingUnits: 0 }],
    full: true,
    holds: new Map([["hold", 2n]]),
  });
  expect(work(s, end).loops).toEqual([]);
  work(s, end);
  expect(play.mock.calls.map((c) => c[0])).toEqual([
    "hold-full",
    "ore-catch",
    "vein-break",
  ]);
  expect(work({ ...s, mountShipId: "b" }, before).loops).toEqual([]);
});
it("does not replay first-job progress on join or mistake abandonment for completion", () => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  const quest = (have: number, state = "active") =>
    rows({ quests: [{ questId: "first", state, steps: [{ have }] }] });
  work(s, quest(0));
  work(s, rows());
  work(s, quest(0));
  work(s, quest(1));
  work(s, quest(2, "ready"));
  work(s, rows());
  expect(play.mock.calls.map((c) => c[0])).toEqual([
    "quest-accept",
    "quest-step",
    "quest-done",
  ]);
});
it("routes material moves once, and keeps escaping air in the affected compartment", () => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  const damage = (holes: number, kpa: number) =>
    rows({
      holes,
      pressure: [{ compartmentId: "c", pressureKpa: kpa }],
      items: [{ id: "i", definitionId: "titanium-ore", x: holes }],
    });
  work(s, damage(0, 100), "c");
  expect(work(s, damage(1, 80), "c").material).toBe(true);
  expect(work(s, damage(1, 80), "c").loops.map((b) => b.kind)).toEqual([
    "hull-air",
  ]);
  expect(work(s, damage(1, 60), "d").loops).toEqual([]);
  work(s, damage(0, 60), "d");
  expect(play.mock.calls.map((c) => c[0])).toEqual([
    "item-titanium",
    "plate-torn",
    "breach-wind",
    "item-titanium",
    "hull-patch",
  ]);
  expect(materialCue("ordinary-tool")).toBeUndefined();
});
it("uses one swarm for all drones and stops it when paused", () => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  const build = rows({
    queue: { status: "active", shipId: "a", currentStep: 0, totalSteps: 2 },
  });
  const scene = (stage: number, paused = false) =>
    ({
      ...s,
      repairBays: [
        {
          deviceId: "build-queue:a",
          buildStageJson: JSON.stringify({ stage, paused }),
          dronesJson: JSON.stringify([
            { phase: "outbound" },
            { phase: "outbound" },
            { phase: "welding" },
          ]),
        },
      ],
    }) as unknown as SceneState;
  work(s, rows());
  expect(work(scene(0), build).loops.map((b) => b.kind)).toEqual([
    "builder-fly",
    "builder-weld",
    "hologram-hold",
  ]);
  work(scene(1), build);
  work(scene(3), build);
  expect(work(scene(3, true), build).loops).toEqual([]);
  expect(play.mock.calls.map((c) => c[0])).toEqual([
    "hologram-open",
    "builder-clamp",
    "hologram-solid",
  ]);
});

it("waits for the hold when a chunk leaves view, including after the beam stops", () => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  work(s, rows({ chunks: new Map([["c", {}]]) }));
  work(s, rows());
  expect(play).not.toHaveBeenCalled();
  work(s, rows({ chunks: new Map([["d", {}]]) }));
  work(s, rows({ holds: new Map([["hold", 2n]]) }));
  expect(play.mock.calls.map((c) => c[0])).toEqual(["ore-catch"]);
});

it("separates tool contact, chipping and the last visible fragment from discovery loss", () => {
  const beam = { rockId: "r", rockX: 10, rockY: 0, radius: 8 };
  const cut = (remainingUnits: number) =>
    rows({
      beams: [beam],
      veins: [{ rockId: "r", remainingUnits, systemId: "home" }],
    });
  const fragment = (x: number) =>
    rows({ chunks: new Map([["p", { id: "p", x, y: 0, systemId: "home" }]]) });
  const play = vi.fn(),
    work = createWorkSounds(play);
  work(s, rows());
  work(s, cut(10));
  work(s, cut(10));
  work(s, cut(5));
  work(s, fragment(24));
  expect(play.mock.calls.map((c) => c[0])).toEqual([
    "cutter-bite",
    "rock-laser",
    "vein-break",
  ]);
  for (const after of [rows(), fragment(80)]) {
    const join = createWorkSounds(play);
    play.mockClear();
    join(s, cut(5));
    join(s, after);
    expect(play).not.toHaveBeenCalled();
  }
});

it("requires the ship's own trace or missile at the visible rock that changed", () => {
  const vein = (rockId: string, remainingUnits: number) => ({
    rockId,
    remainingUnits,
    systemId: "home",
  });
  function heard(
    component: string,
    target: string,
    after: string,
    split = false,
  ) {
    const play = vi.fn(),
      work = createWorkSounds(play);
    const rocks = [
      { id: "r", x: 0, y: 100, radius: 10 },
      { id: "other", x: 500, y: 30, radius: 7 },
    ];
    const ship = {
      ...s,
      x: 0,
      y: 0,
      heading: 0,
      pilotMounts: [{ mount: "gun", x: 0, y: 0, component }],
    } as unknown as SceneState;
    const frame = rows({ rocks, veins: [vein("r", 90), vein("other", 90)] });
    work(ship, frame);
    const shot =
      target === "missile"
        ? []
        : [
            {
              key: "gun",
              mountId: "gun",
              shipId: target,
              sequence: 2n,
              activatedMicros: 1n,
              hit: true,
              distanceM: 90,
              localHeading: 0,
            },
          ];
    const impacts = target === "missile" ? [{ id: "rocket", x: 0, y: 90 }] : [];
    const firing = { ...ship, mountEvents: shot };
    work(firing, rows({ ...frame, impacts }));
    const next = rows({
      rocks,
      impacts,
      shapes: after === "bare" ? [{ rockId: "r", cellsLeft: "cut" }] : [],
      veins: frame.veins.map((v) =>
        v.rockId === after ? vein(split ? after + "~0.0" : after, 30) : v,
      ),
    });
    work(firing, next);
    work(firing, next);
    return play.mock.calls.map(([cue]) => cue);
  }
  expect(heard("cannon", "a", "r")).toEqual(["rock-round"]);
  expect(heard("cannon", "a", "bare")).toEqual(["rock-round"]);
  expect(heard("laser", "a", "r")).toEqual(["rock-laser"]);
  expect(heard("cannon", "missile", "r")).toEqual(["rock-blast"]);
  expect(heard("cannon", "a", "r", true)).toEqual(["rock-shatter"]);
  expect(heard("cannon", "a", "other")).toEqual([]);
  expect(heard("cannon", "b", "r")).toEqual([]);
});
it("reports accepted tube fills and the last shot, never the first snapshot or a removed round", () => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  const tick = (ammoLeft: number, lastFiredMicros: bigint) =>
    work(
      { ...s, seated: true },
      rows({
        launchers: [
          {
            mountId: "tube",
            component: "missile-pod.sm",
            ammoCapacity: 4,
            ammoLeft,
            lastFiredMicros,
          },
        ],
      }),
    );
  tick(2, 0n);
  tick(0, 0n);
  tick(1, 0n);
  tick(1, 0n);
  tick(0, 1n);
  tick(0, 1n);
  expect(play.mock.calls).toEqual([
    ["missile-load", 0.6],
    ["empty", 0.52],
  ]);
});
it("hears a rock break into parts, a part break again and a part leave a rock that stays", () => {
  const vein = (rockId: string, remainingUnits: number) => ({
      ...{ rockId, remainingUnits, systemId: "home" },
    }),
    heard = (from: string, before: unknown[], after: unknown[]) => {
      const play = vi.fn(),
        work = createWorkSounds(play),
        beams = [{ rockId: from, rockX: 10, rockY: 0, radius: 8 }];
      work(s, rows({ beams, veins: before }));
      play.mockClear();
      work(s, rows({ beams, veins: after }));
      return play.mock.calls.map((c) => c[0]);
    };
  expect(
    heard("r", [vein("r", 90)], [vein("r~0.0", 50), vein("r~0.1", 35)]),
  ).toEqual(["rock-shatter"]);
  expect(heard("r~0.1", [vein("r~0.1", 35)], [vein("r~0.1.0", 20)])).toEqual([
    "rock-shatter",
  ]);
  expect(
    heard("r", [vein("r", 900)], [vein("r", 700), vein("r~3.0", 195)]),
  ).toEqual(["rock-breakaway", "rock-shatter"]);
  // A neighbour whose name begins alike, or a part seen before, is no break.
  expect(
    heard(
      "r~0.1",
      [vein("r~0.1", 35), vein("r~0.2", 9)],
      [vein("r~0.1", 30), vein("r~0.2", 9), vein("r~0.12", 9)],
    ),
  ).toEqual(["rock-laser"]);
});

it("warns once as the occupied compartment becomes unbreathable and resets on recovery", () => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  const read = (pressureKpa: number, id = "c", scene = s) =>
    work(scene, rows({ pressure: [{ compartmentId: id, pressureKpa }] }), id);
  read(35);
  read(70);
  read(59);
  read(60);
  read(59);
  read(40);
  expect(play.mock.calls).toEqual([["air-loss", 0.53]]);
  read(65);
  read(0);
  expect(play).toHaveBeenCalledTimes(2);
  read(90);
  read(30, "other");
  read(90);
  read(30, "c", { ...s, dead: true });
  read(30);
  read(80);
  work(s, rows(), "c");
  read(25);
  expect(play).toHaveBeenCalledTimes(2);
});

it("calls only the same station visitor changing from docked to release", () => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  const concourse = { ...s, stationWays: {} } as SceneState;
  const read = (
    phase: string,
    visitId = "1",
    stationId = "a",
    scene = concourse,
  ) => work(scene, rows({ visitor: { phase, visitId, stationId } }));
  read("releasing");
  expect(read("docked").soon).toContain("departure");
  read("releasing", "2");
  read("docked");
  read("releasing", "1", "elsewhere");
  read("docked");
  work(concourse, rows());
  read("releasing");
  read("docked", "1", "a", s);
  read("releasing");
  expect(play).not.toHaveBeenCalled();
  read("docked");
  read("releasing");
  read("releasing");
  expect(play.mock.calls).toEqual([["departure", 0.44]]);
});

it("acknowledges a new earned level, never a first reading or an ordinary gain", () => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  const progress = (level: number, sequence: bigint, characterId = "me") =>
    work(
      s,
      rows({ progress: { level, sequence, characterId, step: 100, into: 92 } }),
    );
  expect(progress(4, 3n).soon).toContain("builder-finished");
  progress(4, 4n);
  progress(5, 5n);
  progress(5, 5n);
  work(s, rows());
  progress(7, 8n);
  progress(8, 9n, "other");
  expect(play.mock.calls).toEqual([["builder-finished", 0.57]]);
});
it("calls once at the desk deadline for the same witnessed study, independently of collection", () => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  const clock = vi.spyOn(Date, "now").mockReturnValue(5000);
  const job = (startedMicros: bigint, readyMicros: bigint) =>
    rows({
      research: {
        startedMicros,
        readyMicros,
        characterId: "me",
        targetId: "set",
      },
    });
  try {
    const study = job(1n, 6000000n);
    expect(work(s, study).soon).toContain("console");
    clock.mockReturnValue(6100);
    work(s, study);
    work(s, study);
    clock.mockReturnValue(5500);
    work(s, study);
    clock.mockReturnValue(6100);
    work(s, study);
    work(s, rows());
    work(s, study);
    work(s, job(2n, 7000000n));
    work(s, job(3n, 5800000n));
    expect(play.mock.calls).toEqual([["console", 0.59]]);
  } finally {
    clock.mockRestore();
  }
});
it("confirms only a known opponent giving up on the same ship", () => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  const at = (stage: string, stageMicros: bigint, shipId = "a", id = "p") =>
    work(
      { ...s, mountShipId: shipId },
      rows({ shipId, pirates: [{ shipId: id, stage, stageMicros }] }),
    );
  at("beaten", 1n);
  at("attack", 2n);
  at("beaten", 3n, "a", "other");
  at("attack", 4n);
  at("beaten", 5n, "b");
  at("attack", 6n);
  at("leaving", 7n);
  at("beaten", 8n);
  at("beaten", 8n);
  expect(play.mock.calls).toEqual([["confirm", 0.68]]);
});
it("distinguishes a failed quest from taking it again", () => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  const quest = (state: string) =>
    rows({ quests: [{ questId: "again", steps: [], state }] });
  work(s, rows());
  work(s, quest("failed"));
  expect(play).not.toHaveBeenCalled();
  work(s, quest("active"));
  work(s, quest("ready"));
  work(s, quest("done"));
  expect(play.mock.calls.map(([k]) => k)).toEqual([
    "quest-accept",
    "quest-done",
  ]);
});

it("keeps escaping air inside while a plate still transmits through the hull", () => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  const exterior = { ...s, interior: false };
  const sample = (holes: number, pressureKpa: number) =>
    rows({ holes, pressure: [{ compartmentId: "c", pressureKpa }] });
  work(exterior, sample(0, 100), "c");
  expect(work(exterior, sample(1, 85), "c").loops).toEqual([]);
  expect(play.mock.calls.map(([cue]) => cue)).toEqual(["plate-torn"]);
});
