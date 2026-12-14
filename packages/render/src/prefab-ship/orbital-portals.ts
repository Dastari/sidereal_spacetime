import type { AuthoredTemplatePlan } from "@sidereal/sim/authored-template-plan";
import type { DressedShip } from "@sidereal/sim/ship-dresser";
import { G, TEXEL } from "@sidereal/content/construction-grammar";

export const orbitalPortalPiece = (type: string) =>
  type === "door.airlock" || type === "door.blast"
    ? "access.seal"
    : "access.passage";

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
  const joints = new Map(
    plan.instances
      .filter((r) => r.role === "post" && r.region === "interior:" + deck.deck)
      .map((r) => [r.object, r]),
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
    const piece = orbitalPortalPiece(type);
    if (!slot || !pieces.has(piece) || slot.z !== G.deck.floorTopTexels * TEXEL)
      continue;
    // A branching wall has a centred post. The jamb owns the half
    // inside the opening. Resize the post to keep its other face flush
    // with the adjacent wall and keep the authored end caps closed.
    for (const [endpoint, sign] of [
      [a, 1],
      [b, -1],
    ] as const) {
      const joint = joints.get(`deck${deck.deck}:joint:${endpoint.join()}`);
      if (!joint) continue;
      const axis = u ? 0 : 1;
      const row = joint.matrix[axis];
      if (row[3] !== endpoint[axis]) continue;
      row[3] -=
        (sign * (u || v) * row[axis] * G.deck.partitionTexels * TEXEL) / 4;
      row[axis] *= 0.5;
    }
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

// The pinned export places both the dark insert and its ceramic surround
// at 1.562 m. Recess the top of the surround, leaving the sill, moving
// leaves and overall socket bounds untouched. Never mutate cached vertices.
export function portalCrown(positions: number[]) {
  return positions.map((n, i) =>
    i % 3 === 1 && Math.abs(n - 1.562) < 1e-5 ? n - 0.004 : n,
  );
}
