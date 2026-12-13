import { placedTileSize } from "@sidereal/content/construction-grammar";
import type { ShipPrefabDocumentV1 as Doc } from "@sidereal/content/ship-prefab";
import type {
  AuthoredTemplateInstance,
  AuthoredTemplatePlan,
} from "@sidereal/sim/authored-template-plan";

const key = (x: number, y: number) => `${x},${y}`;
const inward = [
  [0, 1],
  [0, -1],
  [1, 0],
  [-1, 0],
] as const;

/** Fair the exposed one-cell border around an inset upper deck. Both
 * projections share author coordinates. The roof plan has already removed
 * skylights, reserved hardpoints and split any partially covered cells. */
export function applyOrbitalShoulders(
  doc: Doc,
  plan: AuthoredTemplatePlan,
  pieces: ReadonlyMap<string, unknown>,
  above?: Doc,
) {
  if (!above || !pieces.has("dorsal.ramp") || doc.authoredGameplay) return;
  const occupied = new Set<string>();
  for (const volume of above.volumes) {
    // Conservatively reserve the bounding cells of slopes and curved corners.
    for (const t of volume.tiles) {
      const [width, depth] = placedTileSize(t);
      for (let x = t.x; x < t.x + width; x++)
        for (let y = t.y; y < t.y + depth; y++) occupied.add(key(x, y));
    }
  }
  if (!occupied.size) return;

  const roofs = new Map(
    plan.instances
      .filter(
        (row) =>
          row.role === "roof" &&
          row.piece.startsWith("roof.square.") &&
          !row.verticalProfile,
      )
      .map((row) => [row.object, row]),
  );
  const replaced = new Set<AuthoredTemplateInstance>();
  const additions: AuthoredTemplateInstance[] = [];
  for (const volume of doc.volumes) {
    if (volume.kind !== "hull" || volume.height !== "deck") continue;
    const candidates = new Map<string, AuthoredTemplateInstance>();
    volume.tiles.forEach((t, index) => {
      if (t.shape !== "square" || t.bow) return;
      const cell = key(t.x, t.y);
      if (occupied.has(cell)) return;
      const row = roofs.get(`${volume.id}:tile${index}:${cell}:roof`);
      if (row) candidates.set(cell, row);
    });
    const cells = volume.tiles
      .filter((t) => candidates.has(key(t.x, t.y)))
      .sort((a, b) => a.y - b.y || a.x - b.x);
    for (const [dx, dy] of inward) {
      const eligible = (x: number, y: number) =>
        candidates.has(key(x, y)) && occupied.has(key(x + dx, y + dy));
      for (const t of cells) {
        if (!eligible(t.x, t.y)) continue;
        // Group into long bays. Rotate the existing ramp so the high end
        // points inward and the sealed underside replaces the roof exactly.
        let span = 1;
        while (
          span < 3 &&
          eligible(t.x + span * Math.abs(dy), t.y + span * Math.abs(dx))
        )
          span++;
        const row = candidates.get(key(t.x, t.y))!;
        for (let i = 0; i < span; i++) {
          const cell = key(t.x + i * Math.abs(dy), t.y + i * Math.abs(dx));
          replaced.add(candidates.get(cell)!);
          candidates.delete(cell);
        }
        additions.push({
          object: `${volume.id}:shoulder:${key(t.x, t.y)}`,
          piece: "dorsal.ramp",
          region: volume.id + ":shoulder",
          role: "roof",
          view: row.view,
          matrix: [
            [dx, -dy * span, 0, t.x + Math.max(-dx, dy * span)],
            [dy, dx * span, 0, t.y + Math.max(-dy, -dx * span)],
            [0, 0, 1, row.matrix[2][3]],
            [0, 0, 0, 1],
          ],
        });
      }
    }
  }
  if (additions.length)
    plan.instances = plan.instances
      .filter((row) => !replaced.has(row))
      .concat(additions);
}
