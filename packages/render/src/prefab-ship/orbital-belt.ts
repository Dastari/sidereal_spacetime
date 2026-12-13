import type { AuthoredTemplatePlan } from "@sidereal/sim/authored-template-plan";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";

// Broad pairs of quieter armour panels between rib, vent and service stations.
// Both sides use the fore-aft coordinate so moving a hatch never reshuffles a ship.
const side = [
  "rib",
  "porcelain",
  "porcelain",
  "signal",
  "navy",
  "cassette",
  "keel",
  "exchanger",
  "exchanger",
  "rib",
  "navy",
  "signal",
  "porcelain",
  "navy",
  "navy",
  "keel",
  "signal",
  "cassette",
  "porcelain",
];
const scrap = [
  "breaker",
  "navy",
  "rib",
  "bypass",
  "bypass",
  "exchanger",
  "breaker",
  "porcelain",
  "signal",
  "breaker",
  "navy",
];
const machinery = [
  "keel",
  "exchanger",
  "rib",
  "navy",
  "exchanger",
  "signal",
  "cassette",
  "keel",
];
const upper = [
  "light",
  "dark",
  "dark",
  "dark",
  "access",
  "dark",
  "dark",
  "light",
  "dark",
  "dark",
];
export function applyOrbitalBelt(
  doc: ShipPrefabDocumentV1,
  plan: AuthoredTemplatePlan,
  pieces: ReadonlyMap<string, unknown>,
  level = 0,
) {
  for (const row of plan.instances) {
    if (!row.piece.startsWith("hull.straight.") || row.verticalProfile)
      continue;
    const [a, b] = row.matrix;
    const x = a[3] + a[0] * 0.5,
      y = b[3] + b[0] * 0.5;
    const foreAft = Math.abs(a[0]) >= Math.abs(b[0]);
    const nearMachinery = doc.rooms.some((r) => {
      if (r.type !== "engineering" && r.type !== "workshop") return false;
      const [l, t, u, v] = r.rect;
      return x >= l - 0.1 && x <= u + 0.1 && y >= t - 0.1 && y <= v + 0.1;
    });
    const salvage =
      doc.theme === "riftjack" &&
      pieces.has("belt.breaker") &&
      pieces.has("belt.bypass");
    const rhythm = level
      ? upper
      : salvage
        ? scrap
        : nearMachinery
          ? machinery
          : side;
    const position =
      Math.floor(foreAft ? x : y) + level * 3 + (salvage && b[1] < 0 ? 4 : 0);
    const piece =
      (level ? "upper." : "belt.") +
      rhythm[((position % rhythm.length) + rhythm.length) % rhythm.length];
    if (pieces.has(piece)) row.piece = piece;
  }

  // Combine matching square-ended adjacent panels into two-metre bays.
  // A hatch, miter, direction change or independent volume always ends the run.
  type Row = AuthoredTemplatePlan["instances"][number];
  const waiting = new Map<string, Row>();
  const removed = new Set<Row>();
  for (const r of plan.instances) {
    if (
      !/^(upper\.(dark|light)|belt\.(navy|porcelain|exchanger))$/.test(
        r.piece,
      ) ||
      r.clipPlanes?.length !== 2
    )
      continue;
    const [a, b, c] = r.matrix;
    const direction = a[0];
    if (Math.abs(direction) !== 1 || b[0] !== 0 || r.verticalProfile) continue;
    if (
      !r.clipPlanes.every(
        (p, i) =>
          p[0] === (i === 0 ? direction : -direction) &&
          p[1] === 0 &&
          p[2] === 0 &&
          p[3] === -p[0] * (a[3] + i * direction),
      )
    )
      continue;
    const key = (x: number) =>
      JSON.stringify([r.region, r.view, r.piece, direction, x, b, c]);
    const previous = waiting.get(key(a[3]));
    if (previous) {
      previous.matrix[0][0] *= 2;
      previous.clipPlanes![1] = r.clipPlanes[1];
      waiting.delete(key(a[3]));
      removed.add(r);
    } else waiting.set(key(a[3] + direction), r);
  }
  if (removed.size)
    plan.instances = plan.instances.filter((r) => !removed.has(r));
}
