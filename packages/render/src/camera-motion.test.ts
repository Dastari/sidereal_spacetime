import { expect, test } from "vitest";
import {
  ArcRotateCamera,
  Matrix,
  NullEngine,
  Scene,
  Vector3,
  Viewport,
} from "@babylonjs/core";
import { angleDelta, cameraAlpha, RPG_BETA } from "./camera";
import {
  createCameraSpring,
  createPlayerCameraMotion,
  createPlayerViewSelector,
  sameWorldPlace,
  type PlayerCameraInput,
  type PlayerView,
} from "./camera-motion";

const RATES = [30, 60, 144];
const actor = { x: 7, y: 3, z: 0.1875 };
const centre = { x: 0, y: 1 };
const input = (
  view: PlayerView,
  fps = 60,
  over: Partial<PlayerCameraInput> = {},
): PlayerCameraInput => ({
  view,
  actor,
  centre,
  actorWeight: view === "eva" ? 1 : view === "deck" ? 0.6 : 0,
  lift: view === "deck" ? 0.8 : 0,
  halfExtent: view === "eva" ? 7 : view === "deck" ? 12 : 55,
  alpha: cameraAlpha(0.6, view === "deck", 0.45),
  beta: view === "deck" ? RPG_BETA : view === "eva" ? 0.22 : 0.015,
  dt: 1 / fps,
  ...over,
});
type Frame = ReturnType<ReturnType<typeof createPlayerCameraMotion>["frame"]>;
const run = (
  camera: ReturnType<typeof createPlayerCameraMotion>,
  next: PlayerCameraInput,
  seconds: number,
) => {
  const frames: Frame[] = [];
  for (let i = 0; i < Math.round(seconds / next.dt); i++)
    frames.push(camera.frame(next));
  return frames;
};

test("the spring starts gently, never passes its target and ignores frame rate", () => {
  const halfway = RATES.map((fps) => {
    const spring = createCameraSpring(12);
    let previous = 0,
      first = 0,
      fastest = 0;
    for (let i = 0; i < fps / 6; i++) {
      const value = spring.step(1, 1 / fps);
      const step = value - previous;
      if (!i) first = step;
      fastest = Math.max(fastest, step);
      expect(value).toBeGreaterThan(previous);
      expect(value).toBeLessThan(1);
      previous = value;
    }
    if (fps >= 60) expect(first).toBeLessThan(fastest * 0.7);
    return previous;
  });
  expect(halfway[0]).toBeCloseTo(halfway[1], 9);
  expect(halfway[1]).toBeCloseTo(halfway[2], 9);
});

test("the spring reverses at once and stops at a target that moves closer", () => {
  const spring = createCameraSpring(12);
  for (let i = 0; i < 8; i++) spring.step(10, 1 / 60);
  const turned = spring.value;
  let previous = turned;
  for (let i = 0; i < 60; i++) {
    const value = spring.step(0, 1 / 60);
    expect(value).toBeLessThan(previous);
    expect(value).toBeGreaterThan(0);
    previous = value;
  }
  for (let i = 0; i < 8; i++) spring.step(10, 1 / 60);
  const near = spring.value + 0.05;
  for (let i = 0; i < 60; i++)
    expect(spring.step(near, 1 / 60)).toBeLessThanOrEqual(near + 1e-12);
});

test("every view change is short, monotonic and has no large single-frame step", () => {
  const views: PlayerView[] = ["deck", "flight", "eva"];
  for (const fps of RATES)
    for (const from of views)
      for (const to of views) {
        if (from === to) continue;
        const camera = createPlayerCameraMotion();
        let previous = camera.frame(input(from, fps));
        const goal = input(to, fps);
        const turn = angleDelta(previous.alpha, goal.alpha);
        const frames = run(camera, goal, 0.75);
        let travelled = 0;
        for (const frame of frames) {
          for (const [now, before, end] of [
            [frame.beta, previous.beta, goal.beta],
            [frame.halfExtent, previous.halfExtent, goal.halfExtent],
          ])
            expect(Math.abs(now - end)).toBeLessThanOrEqual(
              Math.abs(before - end) + 1e-12,
            );
          // The old linear zoom more than doubled the scale in one 60 Hz frame.
          const ratio = Math.abs(
            Math.log(frame.halfExtent / previous.halfExtent),
          );
          expect(ratio).toBeLessThan(18 / fps);
          travelled += Math.abs(frame.alpha - previous.alpha);
          previous = frame;
        }
        expect(travelled).toBeLessThanOrEqual(Math.abs(turn) + 1e-9);
        expect(Math.abs(turn)).toBeLessThanOrEqual(Math.PI);
        expect(previous.beta).toBeCloseTo(goal.beta, 2);
        expect(angleDelta(previous.alpha, goal.alpha)).toBeCloseTo(0, 1);
        expect(previous.halfExtent / goal.halfExtent).toBeCloseTo(1, 2);
      }
});

test("transitions follow the same path at every frame rate", () => {
  const results = RATES.map((fps) => {
    const camera = createPlayerCameraMotion();
    camera.frame(input("deck", fps));
    return run(camera, input("eva", fps), 1 / 6).at(-1)!;
  });
  for (const result of results.slice(1)) {
    expect(result.alpha).toBeCloseTo(results[0].alpha, 9);
    expect(result.beta).toBeCloseTo(results[0].beta, 9);
    expect(result.halfExtent).toBeCloseTo(results[0].halfExtent, 9);
    expect(result.target.x).toBeCloseTo(results[0].target.x, 9);
  }
});

test("a stalled frame resumes the transition instead of skipping it", () => {
  const camera = createPlayerCameraMotion();
  const start = camera.frame(input("deck"));
  const stalled = camera.frame(input("eva", 60, { dt: 2 }));
  expect(Math.abs(stalled.beta - start.beta)).toBeLessThan(
    0.15 * Math.abs(0.22 - start.beta),
  );
});

test("a reversed boarding returns the short way from where the camera is", () => {
  const camera = createPlayerCameraMotion();
  const deck = camera.frame(input("deck"));
  const part = run(camera, input("eva"), 0.15).at(-1)!;
  let previous = part,
    travelled = 0;
  for (const frame of run(camera, input("deck"), 1)) {
    expect(frame.beta).toBeGreaterThanOrEqual(previous.beta);
    expect(frame.halfExtent).toBeGreaterThanOrEqual(previous.halfExtent);
    travelled += Math.abs(frame.alpha - previous.alpha);
    previous = frame;
  }
  expect(travelled).toBeCloseTo(Math.abs(part.alpha - deck.alpha), 3);
  expect(previous.alpha).toBeCloseTo(deck.alpha, 3);
});

test("a ship turning through the half turn does not flip the rotation", () => {
  const camera = createPlayerCameraMotion();
  // The deck view starts just short of half a turn from north-up, then crosses.
  let heading = Math.PI / 2 - 0.02;
  camera.frame(input("deck", 60, { alpha: cameraAlpha(heading, true, 0) }));
  camera.frame(input("flight"));
  run(camera, input("flight"), 1);
  heading = -Math.PI / 2 + 0.05;
  let previous = camera.frame(
    input("deck", 60, { alpha: cameraAlpha(heading, true, 0) }),
  );
  const direction: number[] = [];
  for (let i = 0; i < 60; i++) {
    heading -= 0.01;
    const frame = camera.frame(
      input("deck", 60, { alpha: cameraAlpha(heading, true, 0) }),
    );
    direction.push(Math.sign(frame.alpha - previous.alpha));
    previous = frame;
  }
  expect(new Set(direction).size).toBe(1);
  expect(
    Math.abs(angleDelta(previous.alpha, cameraAlpha(heading, true, 0))),
  ).toBeLessThan(0.15);
});

test("orbit and wheel input steer a transition that is already running", () => {
  const camera = createPlayerCameraMotion();
  camera.frame(input("eva"));
  run(camera, input("deck"), 0.1);
  const goal = input("deck", 60, { halfExtent: 4 });
  goal.alpha += 0.8;
  const end = run(camera, goal, 1).at(-1)!;
  expect(angleDelta(end.alpha, goal.alpha)).toBeCloseTo(0, 3);
  expect(end.halfExtent).toBeCloseTo(4, 3);
});

test("walking and flight stay locked to the ship while only the view is eased", () => {
  const camera = createPlayerCameraMotion();
  const start = camera.frame(input("deck"));
  const walk = camera.frame(
    input("deck", 60, { actor: { ...actor, x: actor.x + 0.1 } }),
  );
  expect(walk.target.x - start.target.x).toBeCloseTo(0.06, 9);
  // The overview remains centred whatever the seated or walking body does.
  const flight = createPlayerCameraMotion();
  flight.frame(input("flight"));
  const other = flight.frame(
    input("flight", 60, { actor: { x: -4, y: 9, z: 0.1875 } }),
  );
  expect(other.target).toMatchObject(centre);
});

test("a hatch correction is eased, but a relocation is a clean cut", () => {
  const camera = createPlayerCameraMotion();
  camera.frame(input("deck", 60, { actorWeight: 1 }));
  const outside = { x: actor.x + 3, y: actor.y, z: 0.5 };
  const first = camera.frame(input("eva", 60, { actor: outside }));
  expect(first.target.x - actor.x).toBeLessThan(0.2);
  expect(first.target.z - (actor.z + 0.8)).toBeLessThan(0.05);
  const settled = run(camera, input("eva", 60, { actor: outside }), 1).at(-1)!;
  expect(settled.target.x).toBeCloseTo(outside.x, 2);

  const far = { x: 90, y: -40, z: 0.1875 };
  const respawn = camera.frame(input("deck", 60, { actor: far }));
  expect(respawn.halfExtent).toBeCloseTo(12, 9);
  expect(respawn.beta).toBeCloseTo(RPG_BETA, 9);
  expect(respawn.target.x).toBeCloseTo(centre.x * 0.4 + far.x * 0.6, 9);

  // Without a view change the camera stays attached to the moved body.
  run(camera, input("deck", 60, { actor: far }), 1);
  const lift = camera.frame(input("deck", 60, { actor }));
  expect(lift.target.x).toBeCloseTo(centre.x * 0.4 + actor.x * 0.6, 9);
});

test("late accepted positions are still eased while a deck is pending", () => {
  const camera = createPlayerCameraMotion();
  camera.frame(input("eva"));
  run(camera, input("eva", 60, { awaiting: true }), 3);
  const inside = { ...actor, x: actor.x - 3 };
  const frame = camera.frame(
    input("eva", 60, { awaiting: true, actor: inside }),
  );
  expect(actor.x - frame.target.x).toBeLessThan(0.2);
});

test("a new overview centre is eased when a revised deck installs", () => {
  const camera = createPlayerCameraMotion();
  const before = camera.frame(input("deck"));
  const moved = input("deck", 60, { centre: { x: 5, y: 1 } });
  const after = camera.frame(moved);
  expect(after.target.x - before.target.x).toBeLessThan(0.1);
  expect(run(camera, moved, 1).at(-1)!.target.x).toBeCloseTo(6.2, 2);
});

test("changing the reference ship keeps the drawn world still", () => {
  const camera = createPlayerCameraMotion();
  const world = (
    ship: { x: number; y: number; heading: number },
    p: { x: number; y: number },
  ) => {
    const c = Math.cos(ship.heading),
      s = Math.sin(ship.heading);
    return [ship.x + p.x * c - p.y * s, ship.y + p.x * s + p.y * c];
  };
  const a = { x: 1e5, y: -2e5, heading: 0.4 },
    b = { x: 1e5 + 14, y: -2e5 + 6, heading: 2.1 };
  const before = world(a, camera.frame(input("deck")).target);
  const [wx, wy] = world(a, actor);
  const c = Math.cos(b.heading),
    s = Math.sin(b.heading);
  const local = {
    x: (wx - b.x) * c + (wy - b.y) * s,
    y: -(wx - b.x) * s + (wy - b.y) * c,
    z: actor.z,
  };
  camera.rebase(a.heading - b.heading);
  const after = world(
    b,
    camera.frame(input("deck", 60, { actor: local })).target,
  );
  expect(Math.hypot(after[0] - before[0], after[1] - before[1])).toBeLessThan(
    0.15,
  );
  const pose = (ship: typeof a, p: { x: number; y: number }) => ({
    ...ship,
    localX: p.x,
    localY: p.y,
  });
  expect(sameWorldPlace(pose(a, actor), pose(b, local))).toBe(true);
  expect(sameWorldPlace(pose(a, actor), pose(b, { x: 60, y: 0 }))).toBe(false);
  // A fast ship advances between rows. A deck without a flight pose is at zero.
  expect(
    sameWorldPlace(pose(a, actor), {
      ...pose({ ...a, x: a.x + 60 }, actor),
      vx: 200,
    }),
  ).toBe(true);
  expect(
    sameWorldPlace(pose(a, actor), pose({ x: 0, y: 0, heading: 0 }, actor)),
  ).toBe(true);
});

test("first spawn, explicit cuts and reduced motion show the final view directly", () => {
  const camera = createPlayerCameraMotion();
  const exact = (frame: Frame, goal: PlayerCameraInput) => {
    expect(frame.alpha).toBe(goal.alpha);
    expect(frame.beta).toBe(goal.beta);
    expect(frame.halfExtent).toBeCloseTo(goal.halfExtent, 9);
    expect(frame.target.x).toBeCloseTo(
      centre.x * (1 - goal.actorWeight) + actor.x * goal.actorWeight,
      9,
    );
  };
  exact(camera.frame(input("flight")), input("flight"));
  const cut = input("deck", 60, { cut: true });
  exact(camera.frame(cut), cut);
  const reduced = input("eva", 60, { reducedMotion: true });
  exact(camera.frame(reduced), reduced);
  camera.reset();
  exact(camera.frame(input("deck")), input("deck"));
});

test("pending rows and graphics hold the current view on both sides of an airlock", () => {
  const select = createPlayerViewSelector();
  const at = (eva: boolean, deck: boolean, awaiting: boolean) =>
    select({ eva, deck, awaiting, vesselPresented: deck }).view;
  expect(at(false, true, false)).toBe("deck");
  expect(at(true, false, false)).toBe("eva");
  expect(at(false, false, true)).toBe("eva");
  // Cancelled, then completed.
  expect(at(true, false, false)).toBe("eva");
  expect(at(false, false, true)).toBe("eva");
  expect(at(false, true, false)).toBe("deck");
  // A ship edit rebuilds the deck without a detour through the flight view.
  expect(at(false, false, true)).toBe("deck");
  expect(at(false, true, false)).toBe("deck");
  // The flight view stays a player preference across the same edit.
  expect(at(false, false, false)).toBe("flight");
  expect(at(false, false, true)).toBe("flight");
});

test("the first usable view is a cut and later ones are not", () => {
  const select = createPlayerViewSelector();
  const idle = {
    eva: false,
    deck: false,
    awaiting: false,
    vesselPresented: false,
  };
  select(idle);
  select({ ...idle, awaiting: true });
  const deck = { ...idle, deck: true, vesselPresented: true };
  expect(select(deck)).toEqual({ view: "deck", cut: true });
  expect(select(deck).cut).toBe(false);
  expect(select({ ...idle, eva: true })).toEqual({ view: "eva", cut: false });
  expect(select(deck).cut).toBe(false);
});

test("the body stays on screen and moves smoothly through an EVA round trip", () => {
  for (const fps of RATES) {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const view = new ArcRotateCamera("trip", 0, 1, 10, Vector3.Zero(), scene);
    view.fov = 0.5;
    const camera = createPlayerCameraMotion();
    const heading = 0.6;
    const outside = { x: 9.5, y: 3, z: 0.5 };
    let previous: Vector3 | undefined;
    const show = (next: PlayerCameraInput) => {
      const frame = camera.frame(next);
      const c = Math.cos(heading),
        s = Math.sin(heading);
      view.alpha = frame.alpha;
      view.beta = frame.beta;
      view.radius = frame.halfExtent / Math.tan(view.fov / 2);
      view.target.set(
        frame.target.x * c - frame.target.y * s,
        frame.target.z,
        -(frame.target.x * s + frame.target.y * c),
      );
      view.getViewMatrix(true);
      scene.updateTransformMatrix(true);
      // A fixed point of the hull: it moves only when the camera does.
      const hatch = Vector3.Project(
        new Vector3(8, 0.2, -3),
        Matrix.RotationY(heading),
        scene.getTransformMatrix(),
        new Viewport(0, 0, 1, 1),
      );
      expect(hatch.x).toBeGreaterThan(0);
      expect(hatch.x).toBeLessThan(1);
      expect(hatch.y).toBeGreaterThan(0);
      expect(hatch.y).toBeLessThan(1);
      if (previous)
        expect(
          Math.hypot(hatch.x - previous.x, hatch.y - previous.y),
        ).toBeLessThan(2.4 / fps);
      previous = hatch;
    };
    try {
      const steps = (next: PlayerCameraInput, seconds: number) => {
        for (let i = 0; i < seconds * fps; i++) show(next);
      };
      steps(input("deck", fps), 0.5);
      steps(input("eva", fps, { actor: outside }), 0.8);
      steps(input("eva", fps, { awaiting: true }), 0.5);
      steps(input("deck", fps), 0.8);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  }
});
