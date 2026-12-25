import {
  canOccupyDeck,
  sweepDeckCircle,
  walkDeckCircle,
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
  /** Number of walking commands the server has answered so far. */
  answers: number;
  /** The server has answered the release. It pays the last walking time before
   * that answer, so the accepted position is where the body stays. */
  settled: boolean;
  command?: WalkCommand;
  /** Speed the server would use for this command on this deck. */
  speedMps: number;
  frame: DeckCollisionFrame;
  /** Real time since the last frame. A slow frame costs no walking time up to the server's lease. */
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
/** The server walks a silent client no further than this (`WALK_FRESH_MICROS`), and a frame
 * that takes longer sends nothing in between (#477). */
const LEASE_S = 0.3;
/** A dead connection slows the body after this much unconfirmed walking and
 * then stops it. Ordinary gaps, up to 800 ms plus the round trip, stay below. */
const SLOW_AFTER_S = 1.15;
const STOP_AFTER_S = 1.45;
/** Accepted positions this far from the predicted path did not come from walking. */
const RELOCATED_M = 1.5;
/** A step tests the walls within this distance of the body and not the whole ship. */
const NEAR_M = 6;
/** While moving, a correction adds or takes this much: 4% of the walking speed. */
const ALONG_MPS = 0.19;
const ACROSS_MPS = 0.38;
/** Below the pace where the legs move, so a correction at rest of a few centimetres
 * is an unseen drift. A larger one takes a step, or the feet would slide. */
const REST_MPS = 0.25;
const SETTLE_M = 0.06;
const SETTLE_MPS = 2;
const LARGE_M = 0.6;
/** Paused walking is repaid by the server within about a second. Only when every
 * accepted position of this long is late has walking time really been lost. */
const LOST_AFTER_S = 1.6;
const LOST_S = 0.06;
/** An answer arrives this much ahead of the position that belongs to it at most:
 * the page hands positions over with its next update. */
const DELIVERY_S = 0.15;
/** Answered walking commands without any movement, after which the server is
 * known to hold the body. */
const REFUSED_ANSWERS = 3;
/** With positions arriving normally, growing this much later within a second means
 * that the server walks slower than predicted. */
const SLOWER_S = 0.5;
/** More of it above LARGE_M, still without stopping a walk. Beyond FAR_M it hurries. */
const LARGE_MPS = 1.2;
const FAR_M = 3;

/** The part of a deck that one walking step around `at` can touch. */
export function nearby(
  frame: DeckCollisionFrame,
  at: Point,
): DeckCollisionFrame {
  // Called for every wall of the deck at every step, so it makes no lists.
  const touches = (points: readonly (readonly [number, number])[], pad = 0) => {
    for (let axis = 0; axis < 2; axis++) {
      let least = Infinity,
        most = -Infinity;
      for (const point of points) {
        least = Math.min(least, point[axis]!);
        most = Math.max(most, point[axis]!);
      }
      if (!(
        least - pad <= at[axis]! + NEAR_M && most + pad >= at[axis]! - NEAR_M
      ))
        return false;
    }
    return true;
  };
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
  let answers = 0;
  let steps: Step[] = [];
  /** Usual age of an accepted position. */
  let latency: number | undefined;
  let ages: { at: number; age: number }[] = [];
  /** Start of the present unbroken series of accepted positions. */
  let since = 0;
  let sinceAccepted = 0,
    unanswered = 0,
    settledFor = 0,
    released = 0,
    stuck = 0,
    now = 0;
  /** The server stands still although this command should move the body. */
  let refused: string | undefined;
  /** The server keeps walking slower than predicted. Replay it until release. */
  let suspended = false;
  let walked: { intent: string; speed: number } | undefined;
  /** Direction of the last predicted travel. */
  let travel: Point = [0, 0];
  let settling = false,
    steppingBack = false;

  let near:
    | { source: DeckCollisionFrame; at: Point; frame: DeckCollisionFrame }
    | undefined;

  function clear() {
    steps = [];
    ages = [];
    refused = undefined;
    settling = steppingBack = false;
    sinceAccepted = unanswered = settledFor = stuck = 0;
  }
  /** `sweep` moves the drawn body; the default walks, slower on a stair. */
  function walk(
    deck: DeckCollisionFrame,
    from: Point,
    delta: Point,
    sweep = walkDeckCircle,
  ): Point {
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
    return sweep(open, start, delta, BODY_RADIUS_M).position;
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
    const total = steps.reduce((sum, step) => sum + step.seconds, 0);
    let age = total;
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
      // A path that turns back crosses itself. The server walks it in order, so
      // prefer the crossing it reaches first.
      const cost = distance ** 2 + (0.2 * (total - at)) ** 2;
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
    const last = ages.at(-1);
    // A pause starts a new series: afterwards the server repays owed walking.
    if (!last || now - last.at > 0.2) {
      ages = [];
      since = now;
    }
    ages = ages.filter(({ at }) => now - at <= 1.25);
    ages.push({ at: now, age: match.age });
    // Late delivery only ever adds age, so the smallest recent age is the steady one.
    const youngest = (from: number, to: number) =>
      Math.min(
        ...ages
          .filter(({ at }) => now - at <= from && now - at >= to)
          .map((sample) => sample.age),
      );
    if (youngest(0.25, 0) - youngest(1.25, 1) > SLOWER_S) {
      suspended = true;
      return;
    }
    const age = youngest(1, 0);
    if (latency === undefined) {
      if (ages.length >= 4) latency = age;
    } else if (age < latency) latency += (age - latency) * 0.2;
    else if (age <= latency + LOST_S)
      latency += Math.min(0.0005, age - latency);
    else if (now - since > LOST_AFTER_S) {
      drop(age - latency);
      ages = [];
    }
  }

  return {
    reset() {
      place = undefined;
      suspended = false;
      clear();
    },
    /** The body takes a short step back onto the server's position. It should keep
     * facing the way it walked. */
    steppingBack: () => steppingBack,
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
        answers = input.answers;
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
      if (intent && intent === walked?.intent && walked.speed) {
        // Gravity or boots changed under a held key: the server has been walking the
        // unconfirmed part at the new speed already.
        const change = input.speedMps / walked.speed;
        if (change !== 1) {
          for (const step of steps) {
            step.vx *= change;
            step.vy *= change;
          }
          rewalk(frame);
        }
      }
      walked = intent ? { intent, speed: input.speedMps } : undefined;
      // Walk this frame first: a slow frame can also bring its own confirmation.
      const start = head();
      let at = start;
      for (let left = Math.min(seconds, LEASE_S); left > 1e-9; left -= STEP_S) {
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
      settledFor = !command && input.settled ? settledFor + seconds : 0;
      // Movement may still be on its way to the page after these answers.
      if (!command || input.answers - answers < REFUSED_ANSWERS) unanswered = 0;
      else unanswered += seconds;
      if (moved) {
        refused = undefined;
        confirm(point);
        rewalk(frame);
        sinceAccepted = unanswered = 0;
        answers = input.answers;
      }
      const usual = latency ?? 0.15;
      if (command && unanswered > DELIVERY_S && unconfirmed() > usual + 0.15) {
        // The server answers and leaves the body where it is.
        steps = [];
        refused = intent;
      } else if (
        !command &&
        (settledFor > DELIVERY_S ||
          (released > usual + 0.1 && sinceAccepted > 1.5))
      )
        steps = [];
      if (!steps.some((step) => step.moved)) {
        // Nothing to confirm: answers count from the next predicted movement on.
        steps = [];
        answers = input.answers;
        unanswered = 0;
      }

      // Confirmation may have moved the predicted body. The drawn one keeps its
      // own travel and eases the difference out.
      at = head();
      let ox = shown.localX + tx - at[0],
        oy = shown.localY + ty - at[1];
      const off = Math.hypot(ox, oy);
      steppingBack = false;
      if (travelled > 1e-9) {
        settling = false;
        travel = [tx, ty];
      }
      if (off < 1e-6) settling = false;
      if (off < 1e-6 || off > 8) {
        [shown.localX, shown.localY] = at;
        return true;
      }
      if (travelled > 1e-9 && seconds > 0) {
        const large = off > LARGE_M ? (off - LARGE_M) * 2.5 : 0,
          extra = off > FAR_M ? large : Math.min(large, LARGE_MPS),
          ux = tx / travelled,
          uy = ty / travelled;
        const ease = (value: number, limit: number) =>
          Math.sign(value) *
          Math.max(0, Math.abs(value) - (limit + extra) * seconds);
        const along = ease(ox * ux + oy * uy, ALONG_MPS),
          across = ease(oy * ux - ox * uy, ACROSS_MPS);
        ox = along * ux - across * uy;
        oy = along * uy + across * ux;
      } else {
        settling ||= off > SETTLE_M;
        steppingBack = settling && ox * travel[0] + oy * travel[1] > 0;
        const pace = settling ? Math.max(SETTLE_MPS, off * 2.5) : REST_MPS;
        const left = Math.max(0, 1 - (pace * seconds) / off);
        ox *= left;
        oy *= left;
      }
      const goal: Point = [at[0] + ox, at[1] + oy];
      const from: Point = [shown.localX, shown.localY];
      const to = walk(
        frame,
        from,
        [goal[0] - from[0], goal[1] - from[1]],
        sweepDeckCircle,
      );
      // Never draw the body through a wall, but do not leave it caught behind one.
      const caught = Math.hypot(goal[0] - to[0], goal[1] - to[1]) > 0.01;
      stuck = caught ? stuck + seconds : 0;
      [shown.localX, shown.localY] = stuck > 0.4 ? goal : to;
      return true;
    },
  };
}
