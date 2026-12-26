import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AreaStrike, AreaView } from "../environment/area-view";
import type { ShipStrikeNow } from "../environment/area-strike";

interface StormView {
  readonly ambience: Pick<AreaView["ambience"], "effects" | "storm">;
  readonly strike?: Pick<
    AreaStrike,
    "age" | "brightness" | "near" | "deep" | "x" | "y" | "height" | "seed"
  >;
  readonly shipStrike?: Pick<ShipStrikeNow, "inS" | "at" | "seed">;
}

/** One swell per strike, regardless of how often the bolt flickers or how long the fog glows. */
function pulse(age: number) {
  if (age <= 0 || age >= 0.85) return 0;
  const fall = Math.max(0, (age - 0.09) / 0.76);
  return Math.min(1, age / 0.06) * (1 - fall * fall * (3 - 2 * fall));
}

export function stormInterference(
  area: StormView | undefined,
  origin: { x: number; y: number },
) {
  const base = area?.ambience.effects.find(
    (e) => e.name === "interference",
  )?.strength;
  if (!area || !base) return;
  const { strike, shipStrike: hit, ambience } = area,
    sky = strike
      ? pulse(strike.age) *
        strike.brightness *
        (strike.near ? 1 : strike.deep ? 0.3 : 0.52)
      : 0,
    ship = hit ? pulse(-hit.inS) : 0,
    // At the edge the fog and the field's own interference both thin out.
    strength = Math.max(sky, ship) * Math.min(1, base / 0.12);
  return {
    base,
    color: ambience.storm.color,
    strength,
    // Aimed strikes are already relative to the camera origin. Sky positions are in world metres.
    at:
      ship > sky
        ? hit?.at
        : sky && strike
          ? new Vector3(strike.x - origin.x, strike.height, origin.y - strike.y)
          : undefined,
    seed: ship > sky ? hit?.seed : strike?.seed,
  };
}
