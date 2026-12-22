import { angleDelta } from "./camera";

export type PlayerView = "deck" | "flight" | "eva";

/** Settles 90% in about a third of a second, with no jolt on the first frame. */
const VIEW_RATE = 12;
/** Wheel input shares the view transition's zoom, so it answers a little faster. */
const ZOOM_RATE = 16;
/** Accepted poses can trail the view change that caused them by a few updates. */
const HANDOFF_S = 0.6;
/** Per-frame travel above this is a correction at the hatch, not movement. */
const STEP_M = 0.35;
const STEP_SPEED_MPS = 20;
/** Beyond this the body was moved elsewhere. Cut instead of sweeping the ship. */
const TELEPORT_M = 12;
/** Asset uploads often stall the very frame that starts a transition. Resume
 * from the last drawn view instead of skipping the hidden part of the motion. */
const MAX_STEP_S = 0.05;

/** Critically damped motion, solved exactly so the path does not depend on the
 * frame rate. It never passes its target, and answers a reversal at once. */
export function createCameraSpring(rate: number) {
  let value = 0,
    velocity = 0;
  return {
    get value() {
      return value;
    },
    reset(next: number) {
      value = next;
      velocity = 0;
    },
    /** Move the origin of the motion without changing its speed. */
    shift(by: number) {
      value += by;
    },
    step(target: number, dt: number) {
      const t = Math.max(0, dt);
      const from = value - target;
      // Drop speed left over from a cancelled transition, and limit approach
      // speed to what can still stop at a target that moved closer.
      if (velocity * from >= 0) velocity = 0;
      else if (Math.abs(velocity) > rate * Math.abs(from))
        velocity = -rate * from;
      const slope = velocity + rate * from,
        decay = Math.exp(-rate * t);
      value = target + (from + slope * t) * decay;
      velocity = (velocity - rate * slope * t) * decay;
      return value;
    },
  };
}

/** Choose the camera from accepted state, never from an authority grant.
 * Rows and graphics for a deck can arrive after the body or the previous deck
 * has gone. Hold the current view through that gap instead of flying out to
 * the ship and back. The first usable view is a cut, not a fly-in. */
export function createPlayerViewSelector() {
  let view: PlayerView | undefined;
  let settled = false;
  return (input: {
    eva: boolean;
    /** The deck view is requested and its vessel is drawn. */
    deck: boolean;
    /** A deck is expected but cannot be drawn yet. */
    awaiting: boolean;
    vesselPresented: boolean;
  }) => {
    const next: PlayerView = input.eva
      ? "eva"
      : input.deck
        ? "deck"
        : input.awaiting && view
          ? view
          : "flight";
    const cut = !settled && next !== view;
    view = next;
    settled ||=
      input.eva || input.deck || (input.vesselPresented && !input.awaiting);
    return { view: next, cut };
  };
}

export type PlayerCameraInput = {
  view: PlayerView;
  /** Drawn body in the ship's frame: metres, z up. */
  actor: { x: number; y: number; z: number };
  /** Point framed by the ship overview, in the ship's frame. */
  centre: { x: number; y: number };
  /** 1 follows the body, 0 frames the ship centre. */
  actorWeight: number;
  /** Height of the framed point above the body's feet. */
  lift: number;
  halfExtent: number;
  alpha: number;
  beta: number;
  dt: number;
  /** Accepted poses may still be catching up with a change of view. */
  awaiting?: boolean;
  cut?: boolean;
  reducedMotion?: boolean;
};

/** One motion for every player view. Framing is eased in the ship's frame, so
 * walking and ship turns stay locked while only a change of view is smoothed.
 * The returned target is ship-local; the caller applies the drawn heading. */
export function createPlayerCameraMotion() {
  const alpha = createCameraSpring(VIEW_RATE),
    beta = createCameraSpring(VIEW_RATE),
    weight = createCameraSpring(VIEW_RATE),
    // Includes the body's elevation: floating, deck and stair supports differ.
    height = createCameraSpring(VIEW_RATE),
    // Equal steps in log space look equally fast at suit scale and ship scale.
    zoom = createCameraSpring(ZOOM_RATE),
    /** Hatch corrections still to be eased out of the framed point. */
    residual = {
      x: createCameraSpring(VIEW_RATE),
      y: createCameraSpring(VIEW_RATE),
    };
  let last:
    | {
        view: PlayerView;
        alpha: number;
        actor: PlayerCameraInput["actor"];
        centre: PlayerCameraInput["centre"];
        /** Drawn target relative to the body. */
        offset: { x: number; y: number };
      }
    | undefined;
  let sinceChange = 0;
  let rebased = false;
  return {
    /** The next frame shows its view directly: first spawn or a real relocation. */
    reset() {
      last = undefined;
    },
    /** The reference ship changed. The body has not moved in the world, so keep
     * the drawn framing around it. `turn` is the old heading minus the new one. */
    rebase(turn: number) {
      if (!last) return;
      const { x, y } = last.offset;
      const c = Math.cos(turn),
        s = Math.sin(turn);
      last.offset = { x: x * c - y * s, y: x * s + y * c };
      rebased = true;
    },
    frame(input: PlayerCameraInput) {
      const { actor, centre } = input;
      const dt = Math.min(MAX_STEP_S, Math.max(0, input.dt));
      const changed = last?.view !== input.view;
      sinceChange = changed || input.awaiting ? 0 : sinceChange + dt;
      const moved =
        last && !rebased
          ? Math.hypot(actor.x - last.actor.x, actor.y - last.actor.y)
          : 0;
      const handoff = sinceChange < HANDOFF_S;
      const cut =
        !last ||
        input.cut ||
        input.reducedMotion ||
        (handoff && moved > TELEPORT_M);
      // Pick the short way round once per change of view, then follow the
      // target continuously. A turning ship must not flip the direction.
      const from = cut || changed ? alpha.value : last!.alpha;
      const alphaTarget = from + angleDelta(from, input.alpha);
      if (cut) {
        alpha.reset(input.alpha);
        beta.reset(input.beta);
        weight.reset(input.actorWeight);
        height.reset(actor.z + input.lift);
        zoom.reset(Math.log(input.halfExtent));
        residual.x.reset(0);
        residual.y.reset(0);
      } else {
        alpha.step(alphaTarget, dt);
        beta.step(input.beta, dt);
        weight.step(input.actorWeight, dt);
        height.step(actor.z + input.lift, dt);
        zoom.step(Math.log(input.halfExtent), dt);
      }
      const w = weight.value;
      const x = centre.x * (1 - w) + actor.x * w,
        y = centre.y * (1 - w) + actor.y * w;
      if (!cut && last) {
        if (rebased) {
          residual.x.reset(actor.x + last.offset.x - x);
          residual.y.reset(actor.y + last.offset.y - y);
        } else {
          // A newly installed deck may report a different overview centre.
          residual.x.shift((last.centre.x - centre.x) * (1 - w));
          residual.y.shift((last.centre.y - centre.y) * (1 - w));
          if (
            handoff &&
            moved > Math.max(STEP_M, STEP_SPEED_MPS * Math.max(0, input.dt))
          ) {
            residual.x.shift((last.actor.x - actor.x) * w);
            residual.y.shift((last.actor.y - actor.y) * w);
          }
        }
        residual.x.step(0, dt);
        residual.y.step(0, dt);
      }
      rebased = false;
      const target = {
        x: x + residual.x.value,
        y: y + residual.y.value,
        z: height.value,
      };
      last = {
        view: input.view,
        alpha: cut ? input.alpha : alphaTarget,
        actor: { ...actor },
        centre: { ...centre },
        offset: { x: target.x - actor.x, y: target.y - actor.y },
      };
      return {
        alpha: alpha.value,
        beta: beta.value,
        halfExtent: Math.exp(zoom.value),
        target,
      };
    },
  };
}

type OriginPose = {
  x: number;
  y: number;
  heading: number;
  localX: number;
  localY: number;
  vx?: number;
  vy?: number;
};

/** Whether the body stayed in place when its reference ship changed. Moving
 * ships advance between accepted rows, so allow half a second of travel. A deck
 * without an accepted flight pose is drawn at the origin; that is not a move. */
export function sameWorldPlace(before: OriginPose, after: OriginPose) {
  if ((!before.x && !before.y) || (!after.x && !after.y)) return true;
  const at = (p: OriginPose) => {
    const c = Math.cos(p.heading),
      s = Math.sin(p.heading);
    return [
      p.x + p.localX * c - p.localY * s,
      p.y + p.localX * s + p.localY * c,
    ];
  };
  const [ax, ay] = at(before),
    [bx, by] = at(after);
  const speed = Math.max(
    Math.hypot(before.vx ?? 0, before.vy ?? 0),
    Math.hypot(after.vx ?? 0, after.vy ?? 0),
  );
  return Math.hypot(bx - ax, by - ay) <= TELEPORT_M + speed * 0.5;
}
