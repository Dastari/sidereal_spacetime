import {
  canOccupyDeck,
  sweepDeckCircle,
  withoutPenetratedObstacles,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";

/** The held walking command, exactly as it is sent to the server. */
export interface WalkCommand {
  dx: number;
  dy: number;
  sprint: boolean;
}
export interface WalkPredictionInput {
  /** Character, ship and deck. A change is a relocation, never a walk. */
  place: string;
  accepted: { x: number; y: number };
  /** Changes with every accepted server step, even when the body stands still. */
  serverStep?: unknown;
  command?: WalkCommand;
  /** Speed the server would use for this command on this deck. */
  speedMps: number;
  frame: DeckCollisionFrame;
  /** Real time since the last frame. A slow frame must not cost walking time. */
  seconds: number;
}
type Point = [number, number];
type Shown = { localX: number; localY: number };
/** Walking the server has not confirmed yet. x and y are its end. */
type Step = {
  seconds: number;
  vx: number;
  vy: number;
  x: number;
  y: number;
  moved: boolean;
};

const BODY_RADIUS_M = 0.3;
const STEP_S = 0.05;
/** A dead connection slows the body after this much unconfirmed walking and
 * then stops it. Ordinary gaps, up to 800 ms plus the round trip, stay below. */
const SLOW_AFTER_S = 1.15;
const STOP_AFTER_S = 1.45;
/** Accepted positions this far from the predicted path did not come from walking. */
const RELOCATED_M = 1.5;
/** A step tests the walls within this distance of the body and not the whole ship. */
const NEAR_M = 6;
/** Steady walking changes speed by at most 4% to correct itself. */
const ALONG = 0.04;
const ACROSS = 0.08;
/** Below the pace where the legs move, so a small correction at rest is a drift. */
const REST_MPS = 0.25;
const LARGE_M = 0.6;
/** The server can only have lost walking time if every recent sample is this late. */
const LOST_S = 0.06;

/** The part of a deck that one walking step around `at` can touch. */
export function nearby(
  frame: DeckCollisionFrame,
  at: Point,
): DeckCollisionFrame {
  const touches = (points: readonly (readonly [number, number])[], pad = 0) =>
    [0, 1].every((axis) => {
      const values = points.map((point) => point[axis]);
      return (
        Math.min(...values) - pad <= at[axis] + NEAR_M &&
        Math.max(...values) + pad >= at[axis] - NEAR_M
      );
    });
  return {
    ...frame,
    segments: frame.segments.filter((s) => touches([s.a, s.b], s.halfWidthM)),
    floors: frame.floors.filter((floor) => touches(floor)),
    obstacles: frame.obstacles.filter((obstacle) => touches(obstacle.vertices)),
  };
}

/** Shows the player's own body where the held command has already taken it.
 *
 * Presentation only. The server walks the same command later; every accepted
 * position replaces the start of the unconfirmed path, the rest is walked again
 * from there with the server's collision rules, and the drawn body eases onto the
 * result. An accepted position on the path therefore changes nothing on screen. */
export function createWalkPrediction() {
  let place: string | undefined;
  let accepted: Point = [0, 0];
  let serverStep: unknown;
  let steps: Step[] = [];
  /** Usual age of an accepted position. */
  let latency: number | undefined;
  let ages: number[] = [];
  let sinceAccepted = 0,
    serverSteps = 0,
    released = 0,
    stuck = 0,
    now = 0;
  /** The server stands still although this command should move the body. */
  let refused: string | undefined;
  /** The server keeps walking slower than predicted. Replay it until release. */
  let suspended = false;
  let losses: number[] = [];

  let near:
    | { source: DeckCollisionFrame; at: Point; frame: DeckCollisionFrame }
    | undefined;

  function clear() {
    steps = [];
    ages = [];
    refused = undefined;
    sinceAccepted = serverSteps = stuck = 0;
  }
  function walk(deck: DeckCollisionFrame, from: Point, delta: Point): Point {
    if (!delta[0] && !delta[1]) return from;
    let frame = deck;
    // A long correction can leave the cached part; test it on the whole deck.
    if (Math.hypot(...delta) < NEAR_M / 2 - BODY_RADIUS_M) {
      if (
        near?.source !== deck ||
        Math.hypot(from[0] - near.at[0], from[1] - near.at[1]) > NEAR_M / 2
      )
        near = { source: deck, at: from, frame: nearby(deck, from) };
      frame = near.frame;
    }
    const open = withoutPenetratedObstacles(frame, from, BODY_RADIUS_M);
    const start = {
      shipId: frame.shipId,
      deckId: frame.deckId,
      position: from,
    };
    // The server leaves an unsupported body where it is.
    if (!canOccupyDeck(open, start, BODY_RADIUS_M)) return from;
    return sweepDeckCircle(open, start, delta, BODY_RADIUS_M).position;
  }
  const head = (): Point => {
    const last = steps.at(-1);
    return last ? [last.x, last.y] : accepted;
  };
  const unconfirmed = () =>
    steps.reduce((sum, step) => sum + (step.moved ? step.seconds : 0), 0);

  /** Where on the unconfirmed path the accepted position lies. */
  function locate(point: Point) {
    const found: { distance: number; age: number; part: number }[] = [];
    let age = steps.reduce((sum, step) => sum + step.seconds, 0);
    let from = accepted;
    let best = -1,
      bestCost = Infinity;
    steps.forEach((step, i) => {
      const dx = step.x - from[0],
        dy = step.y - from[1],
        length = dx * dx + dy * dy;
      const part = length
        ? Math.max(
            0,
            Math.min(
              1,
              ((point[0] - from[0]) * dx + (point[1] - from[1]) * dy) / length,
            ),
          )
        : // Standing at a wall fits any moment. Take the usual age.
          Math.max(
            0,
            Math.min(1, (age - (latency ?? 0)) / Math.max(1e-9, step.seconds)),
          );
      const distance = Math.hypot(
        point[0] - from[0] - dx * part,
        point[1] - from[1] - dy * part,
      );
      const at = age - part * step.seconds;
      found.push({ distance, age: at, part });
      // A path that turns back crosses itself. Prefer the usual age there.
      const cost = distance ** 2 + (0.7 * (at - (latency ?? at))) ** 2;
      if (cost < bestCost) {
        bestCost = cost;
        best = i;
      }
      age -= step.seconds;
      from = [step.x, step.y];
    });
    if (best < 0) return;
    for (const direction of [-1, 1])
      while (found[best + direction]?.distance < found[best].distance)
        best += direction;
    return { index: best, ...found[best] };
  }
  function rewalk(frame: DeckCollisionFrame) {
    let at = accepted;
    for (const step of steps) {
      const next = walk(frame, at, [
        step.vx * step.seconds,
        step.vy * step.seconds,
      ]);
      step.moved = next[0] !== at[0] || next[1] !== at[1];
      [step.x, step.y] = at = next;
    }
  }
  /** Forget the oldest walking: it is confirmed, or the server never did it. */
  function drop(seconds: number) {
    let left = seconds;
    while (steps.length && left > 0) {
      const step = steps[0];
      if (step.seconds > left + 1e-9) {
        step.seconds -= left;
        return;
      }
      left -= step.seconds;
      steps.shift();
    }
  }
  function confirm(point: Point) {
    const match = locate(point);
    const total = steps.reduce((sum, step) => sum + step.seconds, 0);
    if (match && match.distance > RELOCATED_M) {
      clear();
      accepted = point;
      return;
    }
    const walking = !!match && steps[match.index].moved;
    accepted = point;
    if (!match) return;
    drop(total - match.age);
    if (!walking) return;
    ages.push(match.age);
    if (ages.length > 6) ages.shift();
    if (ages.length < 4) return;
    // After a stall the server repays owed walking over several steps.
    if (ages[0] - match.age > 0.05) return;
    // Late delivery only ever adds age, so the smallest recent age is the steady one.
    const age = Math.min(...ages);
    if (latency === undefined) latency = age;
    else if (age < latency) latency += (age - latency) * 0.2;
    else if (age > latency + LOST_S) {
      const lost = age - latency;
      drop(lost);
      ages = [];
      losses = losses.filter((at) => now - at < 1.5);
      losses.push(now);
      if (losses.length >= 4) suspended = true;
    } else latency += Math.min(0.0005, age - latency);
  }

  return {
    reset() {
      place = undefined;
      suspended = false;
      clear();
    },
    /** Moves the shown body. False hands this frame to the accepted replay. */
    advance(shown: Shown, input: WalkPredictionInput): boolean {
      const seconds = Math.max(0, Math.min(1, input.seconds));
      const point: Point = [input.accepted.x, input.accepted.y];
      const { frame } = input;
      let command = input.command;
      if (command && !command.dx && !command.dy) command = undefined;
      now += seconds;
      if (!command) suspended = false;
      if (place !== input.place || !Number.isFinite(point[0] + point[1])) {
        clear();
        place = input.place;
        accepted = point;
        serverStep = input.serverStep;
        suspended = false;
        return false;
      }
      if (suspended) {
        clear();
        accepted = point;
        return false;
      }

      const intent = command && `${command.dx},${command.dy},${command.sprint}`;
      if (refused !== undefined && refused !== intent) refused = undefined;
      // Walk this frame first: a slow frame can also bring its own confirmation.
      const start = head();
      let at = start;
      for (let left = seconds; left > 1e-9; left -= STEP_S) {
        const part = Math.min(left, STEP_S);
        const pace =
          command && refused === undefined
            ? Math.max(
                0,
                Math.min(
                  1,
                  (STOP_AFTER_S - unconfirmed()) /
                    (STOP_AFTER_S - SLOW_AFTER_S),
                ),
              )
            : 0;
        const norm = command
          ? Math.max(1, Math.hypot(command.dx, command.dy))
          : 1;
        const vx = command ? (command.dx / norm) * input.speedMps * pace : 0,
          vy = command ? (command.dy / norm) * input.speedMps * pace : 0;
        if (!vx && !vy && !steps.length) break;
        const next = walk(frame, at, [vx * part, vy * part]);
        const didMove = next[0] !== at[0] || next[1] !== at[1];
        const last = steps.at(-1);
        if (
          last &&
          last.vx === vx &&
          last.vy === vy &&
          last.moved === didMove &&
          last.seconds + part <= STEP_S + 1e-9
        ) {
          last.seconds += part;
          [last.x, last.y] = next;
        } else
          steps.push({
            seconds: part,
            vx,
            vy,
            x: next[0],
            y: next[1],
            moved: didMove,
          });
        at = next;
      }
      const tx = at[0] - start[0],
        ty = at[1] - start[1],
        travelled = Math.hypot(tx, ty);

      sinceAccepted += seconds;
      released = command ? 0 : released + seconds;
      const moved = point[0] !== accepted[0] || point[1] !== accepted[1];
      const stepped = input.serverStep !== serverStep;
      serverStep = input.serverStep;
      if (stepped) serverSteps++;
      if (moved) {
        refused = undefined;
        confirm(point);
        rewalk(frame);
        sinceAccepted = serverSteps = 0;
      }
      const usual = latency ?? 0.15;
      if (
        command &&
        stepped &&
        serverSteps >= 4 &&
        unconfirmed() > usual + 0.15
      ) {
        // The server is running and leaves the body where it is.
        steps = [];
        refused = intent;
      } else if (
        !command &&
        released > usual + 0.1 &&
        (serverSteps >= 3 || sinceAccepted > 1.5)
      )
        steps = [];
      if (!steps.some((step) => step.moved)) steps = [];

      // Confirmation may have moved the predicted body. The drawn one keeps its
      // own travel and eases the difference out.
      at = head();
      let ox = shown.localX + tx - at[0],
        oy = shown.localY + ty - at[1];
      const off = Math.hypot(ox, oy);
      if (off < 1e-6 || off > 8) {
        [shown.localX, shown.localY] = at;
        return true;
      }
      const extra = off > LARGE_M ? (off - LARGE_M) * 2.5 : 0;
      if (travelled > 1e-9 && seconds > 0) {
        const speed = travelled / seconds,
          ux = tx / travelled,
          uy = ty / travelled;
        const ease = (value: number, limit: number) =>
          Math.sign(value) *
          Math.max(0, Math.abs(value) - (limit * speed + extra) * seconds);
        const along = ease(ox * ux + oy * uy, ALONG),
          across = ease(oy * ux - ox * uy, ACROSS);
        ox = along * ux - across * uy;
        oy = along * uy + across * ux;
      } else {
        const left = Math.max(
          0,
          1 - ((off > 0.3 ? off * 2.5 : REST_MPS) * seconds) / off,
        );
        ox *= left;
        oy *= left;
      }
      const goal: Point = [at[0] + ox, at[1] + oy];
      const from: Point = [shown.localX, shown.localY];
      const to = walk(frame, from, [goal[0] - from[0], goal[1] - from[1]]);
      // Never draw the body through a wall, but do not leave it caught behind one.
      const caught = Math.hypot(goal[0] - to[0], goal[1] - to[1]) > 0.01;
      stuck = caught ? stuck + seconds : 0;
      [shown.localX, shown.localY] = stuck > 0.4 ? goal : to;
      return true;
    },
  };
}
