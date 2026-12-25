/** Babylon right-handed orbit orientation: space north-up; cabin bow-left. */
export const cameraAlpha = (heading: number, interior: boolean, orbit = 0) =>
  interior ? Math.PI - heading + orbit : Math.PI / 2;

/** In EVA the turn is kept against the stars: 0 is north up, whatever the ship does. */
export const evaCameraAlpha = (turn: number) => Math.PI / 2 + turn;
/** The turn that carries a view through a hatch without moving it, either way. */
export const evaTurnFromDeck = (heading: number, orbit: number) =>
  angleDelta(Math.PI / 2, cameraAlpha(heading, true, orbit));
export const deckOrbitFromEva = (heading: number, turn: number) =>
  angleDelta(cameraAlpha(heading, true), evaCameraAlpha(turn));

/** First turn of the deck camera on a ship: behind it, a little to one side. */
export const SHIP_ORBIT = 0.45;
/**
 * And on a station, which has no bow: north up, as on its plan, its map boards
 * and its floor, where signs and low walls are placed for this view.
 */
export const STATION_ORBIT = -Math.PI / 2;

/** The first turn of the deck camera. A ship at a berth is seen the way its station is, so
 * nothing turns round at the gangway. */
export const firstDeckOrbit = (
  onStation: boolean,
  shipHeading: number,
  berthHeading?: number,
) =>
  onStation
    ? STATION_ORBIT
    : berthHeading === undefined
      ? SHIP_ORBIT
      : STATION_ORBIT + shipHeading - berthHeading;

export const angleDelta = (from: number, to: number) =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** In our right-handed scene a positive alpha drags foreground points right. */
export const dragOrbit = (alpha: number, dx: number) => alpha + dx * 0.007;

/** Wheel input changes a target; presentation converges without overshoot. */
export function easeCameraZoom(current: number, target: number, dt: number) {
  return current + (target - current) * -Math.expm1(-12 * Math.max(0, dt));
}

/** Preserve the ship overview at normal zoom, but frame the actor at close zoom.
 * Pass the requested zoom: the player camera motion eases the resulting weight
 * once. This never changes accepted poses, orbit, elevation, or zoom.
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
