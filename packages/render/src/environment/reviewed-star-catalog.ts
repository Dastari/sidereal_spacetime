import { starKind } from "@sidereal/content/stars";

/** Framing uses what is seen of a star, with its light; the radius of the body stays untouched. */
export function celestialObservationRadius(
  body: { appearance: string; radius: number },
  aspect = 1,
) {
  return (
    body.radius *
    (starKind(body.appearance) ? 2.1 / Math.min(1, Math.max(0.1, aspect)) : 1)
  );
}
