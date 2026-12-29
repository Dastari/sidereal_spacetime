/** Temporary points in the existing effects pool until the model pass joins. */
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { FireSceneRow } from "@sidereal/sim/ship-fire";
import { Shape } from "./weapon-feel/batch";
import type { EffectKit } from "./weapon-feel/player";

const red = Color3.FromHexString("#ff2418"),
  amber = Color3.FromHexString("#ff8122"),
  water = Color3.FromHexString("#e5f6ff");
export function createFireStandin(kit: EffectKit) {
  let wait = 0;
  return (dt: number, rows: readonly FireSceneRow[]) => {
    if ((wait -= dt) > 0) return;
    wait = 0.09;
    for (const f of rows) {
      if (f.kind === "scorch" || !f.strength) continue;
      const spray = f.kind === "spray",
        burning = f.kind === "fire",
        along = spray ? Math.min(f.strength, 0.45) : burning ? 0 : 0.17;
      kit.add(
        burning ? Shape.Plume : Shape.Glow,
        burning ? amber : spray ? water : red,
        {
          x: f.x + f.dx * along,
          y: burning ? 0.16 : 1,
          z: -f.y - f.dy * along,
          size: burning ? 0.45 + f.strength : 0.28,
          vx: spray ? f.dx * f.strength * 5 : 0,
          vy: burning ? 0.8 : 0,
          vz: spray ? -f.dy * f.strength * 5 : 0,
          bright: true,
          life: 0.2,
          power: 0.8,
        },
      );
    }
  };
}
