/** Bloom of station lamps, as soft as the bloom of a ship's. */
import type { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SHIP_GLOW_PROFILE } from "../ship-glow-profile";

/**
 * Rooms and hulls hold their lamps and their plates in one mesh. The plates are
 * black in the bloom's picture, so walls hide the lamps behind them.
 */
export function setStationGlow(layer: GlowLayer, mesh: Mesh) {
  // The layer is shared with tools and instruments, which shine brighter.
  layer.setEffectIntensity(mesh, SHIP_GLOW_PROFILE.intensity / layer.intensity);
}
