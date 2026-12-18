import { G, TEXEL } from "@sidereal/content/construction-grammar";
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
// A wing hides a strip of outer plating between two exposed bands. The deck
// camera also sees the opposite side of that panel. Refit a single closed
// module on solid cabin boundaries, leaving flight bands and all openings alone.
export function lineCabins(plan: AuthoredTemplatePlan) {
  for (const deck of plan.interiors) lineDeck(plan, deck);
}
function lineDeck(
  plan: AuthoredTemplatePlan,
  deck: AuthoredTemplatePlan["interiors"][number],
) {
  const solid = new Set(
    deck.exteriorWalls
      .filter((w) => w.type === "wall.full")
      .map((w) => [w.a[0] + w.b[0], w.a[1] + w.b[1]].join()),
  );
  type Row = AuthoredTemplatePlan["instances"][number];
  const lower = new Map<string, Row>();
  // A tall pod can extend beyond the cutaway. Its upper band then
  // exists only in flight. Use that band's base as the pod roof height
  // so the lining meets its underside even at a low camera angle.
  const cut = (G.deck.shellCutTexels + deck.deck * G.deck.pitchTexels) * TEXEL;
  const podTop = new Map<string, number>();
  const removed = new Set<Row>();
  for (const row of plan.instances) {
    if (
      row.view === "both" ||
      (row.view === "flight" && row.matrix[2][3] < cut) ||
      row.region !== deck.volume ||
      row.verticalProfile ||
      !(row.piece.startsWith("belt.") || row.piece.startsWith("hull.straight."))
    )
      continue;
    const [a, b, c] = row.matrix;
    if (
      // At a corner the mitre extends the module past its one-metre
      // wall socket. Resolve its centre back onto that socket's grid.
      (a[0] !== 0 && b[0] !== 0) ||
      !solid.has(
        [Math.round(2 * a[3] + a[0]), Math.round(2 * b[3] + b[0])].join(),
      )
    )
      continue;
    const key = JSON.stringify([a, b, row.piece, row.clipPlanes]);
    if (row.view === "flight") {
      podTop.set(key, c[3]);
      continue;
    }
    const first = lower.get(key);
    // exposedBands yields the bands in ascending height order.
    if (!first) lower.set(key, row);
    else {
      first.matrix[2][2] = c[3] + c[2] - first.matrix[2][3];
      removed.add(row);
    }
  }
  for (const [key, top] of podTop) {
    const band = lower.get(key)?.matrix[2];
    if (band) band[2] = top - band[3];
  }
  if (removed.size)
    plan.instances = plan.instances.filter((row) => !removed.has(row));
}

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
    // A third mitre clips the equipment face where a shallow wing returns
    // into another volume. Keep the shared rail but omit cut-off latches.
    if (
      (piece === "belt.cassette" || piece === "belt.breaker") &&
      row.matrix[2][2] < 1.5 &&
      (row.clipPlanes?.length ?? 0) > 2 &&
      pieces.has("belt.navy")
    )
      row.piece = "belt.navy";
    else if (pieces.has(piece)) row.piece = piece;
  }

  if (!doc.authoredGameplay) {
    lineCabins(plan);
    if (!level && pieces.has("dorsal.sump")) fitUndertrays(doc, plan);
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

// Underfloor bays are children of the lowest shell, clear of all intermediate
// deck joins. Only use whole uncut squares with the same exposed side. Base
// rows already resolve overlapping volumes and slope/arc boundary fragments.
function fitUndertrays(doc: ShipPrefabDocumentV1, plan: AuthoredTemplatePlan) {
  const bases = new Map(
    plan.instances
      .filter(
        (r) =>
          r.role === "hull" &&
          r.piece === "floor.square.plate" &&
          r.object.endsWith(":base") &&
          r.clipPlanes?.length === 4,
      )
      .map((r) => [r.object, r.matrix[2][3]]),
  );
  for (const volume of doc.volumes) {
    if (
      volume.deck !== 0 ||
      (volume.height !== "deck" && volume.height !== "wing")
    )
      continue;
    const byRow = new Map<number, number[]>();
    const bottom = new Map<string, number>();
    volume.tiles.forEach(({ x, y, shape, bow }, i) => {
      if (bow || shape !== "square") return;
      const z = bases.get(`${volume.id}:tile${i}:${x},${y}:base`);
      if (z === undefined) return;
      bottom.set([x, y].join(), z);
      const row = byRow.get(y) ?? [];
      row.push(x);
      byRow.set(y, row);
    });
    for (const [y, row] of byRow) {
      const side = (x: number) =>
        bottom.has([x, y - 1].join())
          ? bottom.has([x, y + 1].join())
            ? 0
            : 1
          : -1;
      row.sort((a, b) => a - b);
      for (let i = 0; i < row.length;) {
        const x = row[i],
          sign = side(x);
        i++;
        if (!sign) continue;
        let w = 1;
        while (w < 3 && row[i] === x + w && side(row[i]) === sign) {
          i++;
          w++;
        }
        if (w === 1) continue;
        const z = bottom.get([x, y].join())!;
        plan.instances.push({
          object: `${volume.id}:sump:${x},${y}`,
          piece: "dorsal.sump",
          view: "both",
          role: "hull",
          region: volume.id + ":sump",
          matrix: [
            [-sign * w, 0, 0, sign > 0 ? x + w : x],
            [0, sign, 0, sign > 0 ? y : y + 1],
            [0, 0, -1, z - 0.063],
            [0, 0, 0, 1],
          ],
        });
      }
    }
  }
}
