/** Babylon right-handed orbit orientation: space north-up; cabin bow-left. */
export const cameraAlpha = (heading: number, interior: boolean, orbit = 0) =>
  interior ? Math.PI - heading + orbit : Math.PI / 2;

export const angleDelta = (from: number, to: number) =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** In our right-handed scene a positive alpha drags foreground points right. */
export const dragOrbit = (alpha: number, dx: number) => alpha + dx * 0.007;

/** Wheel input changes a target; presentation converges without overshoot. */
export function easeCameraZoom(current: number, target: number, dt: number) {
  return current + (target - current) * -Math.expm1(-12 * Math.max(0, dt));
}

/** Missing EVA/entry projections must not briefly select the ship's flight
 * camera. Hold the actor view until the accepted deck is ready, or truly leave
 * that entry path. This is presentation state, never an EVA authority grant. */
export function createEvaCameraHandoff() {
  let actorView = false;
  return (eva: boolean, awaitingInterior: boolean) => {
    actorView = eva || (actorView && awaitingInterior);
    return actorView;
  };
}

/** Ease framing, not walking: the displayed actor remains the moving anchor.
 * One final zoom target avoids an exit detour through the old ship-flight zoom. */
export function createPlayerCameraFrame() {
  let offset: [number, number, number] | undefined;
  let halfExtent = 0;
  return {
    reset() {
      offset = undefined;
    },
    frame(input: {
      actor: readonly [number, number, number];
      target: readonly [number, number, number];
      halfExtent: number;
      dt: number;
      reducedMotion?: boolean;
    }) {
      const next = input.target.map((v, i) => v - input.actor[i]) as [
        number,
        number,
        number,
      ];
      if (!offset || input.reducedMotion) {
        offset = next;
        halfExtent = input.halfExtent;
      } else {
        const amount = -Math.expm1(-6 * Math.max(0, input.dt));
        for (let i = 0; i < 3; i++) offset[i] += (next[i] - offset[i]) * amount;
        halfExtent = easeCameraZoom(halfExtent, input.halfExtent, input.dt);
      }
      return {
        target: input.actor.map((v, i) => v + offset![i]) as [
          number,
          number,
          number,
        ],
        halfExtent,
      };
    },
  };
}

/** Preserve the ship overview at normal zoom, but frame the actor at close zoom.
 * The player frame eases this offset once. This never changes accepted poses,
 * orbit, elevation, or zoom. Use displayed (already eased) zoom, not wheel intent.
 */
export function deckCameraActorWeight(
  displayedHalfExtentM: number,
  overviewHalfExtentM = 12,
  centreOverview = false,
  aspect = 1,
) {
  const overview = Math.max(3, overviewHalfExtentM);
  const t = Math.max(
    0,
    Math.min(1, (displayedHalfExtentM - 2) / (overview - 2)),
  );
  // Smoothstep gives zero slope at both ends without another stateful camera lag.
  // Portrait screens crop the sides of an overview. Fade the hull offset
  // out as horizontal room shrinks. Preserve the landscape overview.
  const room = Math.min(1, Math.max(0, (aspect - 0.5) * 2));
  const offset = (centreOverview ? 0.82 : 0.4) * room * room * (3 - 2 * room);
  return 1 - offset * t * t * (3 - 2 * t);
}

/** Convert screen intent into the authoritative deck frame using the displayed camera.
 * During a camera transition this remains correct; orbit never rotates the actor/ship. */
export function screenToDeck(
  horizontal: number,
  vertical: number,
  alpha: number,
  heading: number,
) {
  const a = alpha + heading;
  const scale = 1 / Math.max(1, Math.hypot(horizontal, vertical));
  return {
    dx: (horizontal * Math.sin(a) - vertical * Math.cos(a)) * scale,
    dy: (horizontal * Math.cos(a) + vertical * Math.sin(a)) * scale,
  };
}

/** Isometric elevation 35.264 degrees above deck; RPG orbit changes azimuth only. */
export const RPG_BETA = Math.acos(1 / Math.sqrt(3));

/** Local observer preferences are separate from the player's deck/flight cameras. */
export function createObservationCamera() {
  let alpha = 0.45,
    beta = RPG_BETA,
    ratio = 5,
    displayedRatio = 5;
  return {
    reset() {
      alpha = 0.45;
      beta = RPG_BETA;
      ratio = displayedRatio = 5;
    },
    drag(dx: number, dy: number) {
      alpha = dragOrbit(alpha, dx);
      beta = Math.max(0.12, Math.min(Math.PI - 0.12, beta - dy * 0.005));
    },
    wheel(delta: number) {
      ratio = Math.max(
        1.6,
        Math.min(
          24,
          ratio * Math.exp(Math.max(-300, Math.min(300, delta)) * 0.002),
        ),
      );
    },
    frame(radius: number, dt: number, reducedMotion = false) {
      displayedRatio = reducedMotion
        ? ratio
        : easeCameraZoom(displayedRatio, ratio, dt);
      return { alpha, beta, radius: Math.max(8, radius * displayedRatio) };
    },
  };
}

/** The client may start the renderer before the vessel finishes streaming.
 * Frame the actual deck at installation, preserving a player's relative zoom
 * across revisions and leaving the EVA handoff to the existing camera. */
export function orbitalDeckFrame(
  halfExtent: number,
  aspect: number,
  previousOverview = 12,
  previousZoom = previousOverview,
) {
  const overview = Math.max(
    6.5,
    Math.min(12, halfExtent * Math.max(0.95, 1.8 / Math.max(0.5, aspect))),
  );
  const zoom = Math.max(
    2,
    Math.min(18, overview * (previousZoom / previousOverview)),
  );
  return { overview, zoom };
}

/** EVA starts closer than the ship minimum. Keep that range during the airlock handoff. */
export function flightWheelZoom(
  current: number,
  delta: number,
  closeView: boolean,
) {
  const factor = Math.exp(Math.max(-300, Math.min(300, delta)) * 0.002);
  return Math.max(closeView ? 2 : 18, Math.min(650, current * factor));
}
