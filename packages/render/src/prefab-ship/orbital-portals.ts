import type { AuthoredTemplatePlan } from "@sidereal/sim/authored-template-plan";
import type { DressedShip } from "@sidereal/sim/ship-dresser";
import { G, TEXEL } from "@sidereal/content/construction-grammar";

// Match the six-texel socket by position and orientation. Replace only its
// static frame. The existing animated leaves, access and sensor remain intact.
export function applyOrbitalPortals(
  plan: AuthoredTemplatePlan,
  dressed: DressedShip,
  pieces: ReadonlyMap<string, unknown>,
) {
  const deck = plan.interiors[0];
  if (!deck) return;
  const key = (x: number, y: number, angle: number, piece: string) =>
    [x, y, angle, piece].join();
  const legacy = new Map(
    dressed.kit
      .filter(
        (r) =>
          r.view === "deck" && r.piece.startsWith("int.door.") && !r.mirror,
      )
      .map((r) => [key(r.x, r.y, r.rotDeg, r.piece), r]),
  );
  for (const { a, b, exterior, type, id } of deck.doors) {
    if (exterior) continue;
    const u = (b[0] - a[0]) / 2,
      v = (b[1] - a[1]) / 2;
    if (u * v !== 0 || Math.abs(u) + Math.abs(v) !== 1) continue;
    const x = a[0] + v * 3 * TEXEL,
      y = a[1] - u * 3 * TEXEL;
    const slot = legacy.get(
      key(
        x,
        y,
        ((Math.atan2(v, u) * 180) / Math.PI + 360) % 360,
        "int." + type + ".cut",
      ),
    );
    const piece =
      type === "door.airlock" || type === "door.blast"
        ? "access.seal"
        : "access.passage";
    if (!slot || !pieces.has(piece) || slot.z !== G.deck.floorTopTexels * TEXEL)
      continue;
    plan.instances.push({
      object: "portal:" + id,
      piece,
      view: "deck",
      role: "wall",
      region: "interior:" + deck.deck,
      matrix: [
        [u, -v, 0, x],
        [v, u, 0, y],
        [0, 0, 1, slot.z],
        [0, 0, 0, 1],
      ],
    });
    plan.excludedLegacyInstances.push(slot);
  }
}
