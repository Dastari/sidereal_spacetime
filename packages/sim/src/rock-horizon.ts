import { SPACE_DISCOVERY_RADIUS_METERS as EYE } from "./spatial-cells";
import type { AmbienceFog } from "@sidereal/content/ambience";

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (v: number) => v * v * (3 - 2 * v);

/** Only a silhouette. At 40 m radius it can be seen beyond both corners
 * of the wide helm camera. Even light mist at either end shortens the
 * view, down to the old eye distance before the middle of a cloud. */
export function rockSightM(radius: number, density = 0) {
  const size = clamp((radius - 10) / 30);
  return (
    EYE +
    size *
      size *
      (2200 + Math.min(radius, 200)) *
      (1 - smooth(clamp(density / 0.15)))
  );
}

export type RockFog = Pick<AmbienceFog, "density" | "clearM" | "reachM">;
export function rockShare(distance: number, radius: number, fog?: RockFog) {
  const reach = rockSightM(radius, fog?.density);
  // Allow for 16 m between updates of the observer's rock vicinity.
  const start = Math.max(EYE * 0.45, reach - Math.max(220, reach * 0.22));
  const natural = smooth(clamp((reach - 18 - distance) / (reach - 18 - start)));
  if (!fog || !fog.density) return natural;
  // The near surface, not the centre, comes out of the cloud first.
  const depth = Math.max(0, distance - radius);
  const inCloud = smooth(
    clamp((fog.reachM - depth) / Math.max(1, fog.reachM - fog.clearM)),
  );
  return natural * (1 - clamp(fog.density) * (1 - inCloud));
}
