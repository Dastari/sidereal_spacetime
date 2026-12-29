/** The hull as a body outside meets it. The armour that a ship is drawn with stands up to 0.9 m
 * over the walls of its plan: what stops a body is taken from the same layers as the picture. */
import {
  prefabOrigin,
  placeMount,
  volumeGeometry,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { drawnSizeM } from "@sidereal/content/ship-part-sizes";
import { shipWearsStructure } from "@sidereal/content/ship-structure-paint";
import {
  hullEdgeDistance,
  prefabEvaModel,
  type EvaHullPart,
  type EvaShipModel,
  type P2,
} from "../eva";
import {
  mountBox,
  planRectToShip,
  prefabComponentDefinition,
} from "../prefab-deck-objects";
import { outsideLayers } from "./button";
import { layerBounds, layerHolds, TEXELS, type StructureLayer } from "./layers";

/** Side of a cell, texels. */
const CELL = 2,
  /** Texels over the plan where a floating body is: from its feet to its head. */
  LOW = 10,
  SLICES = 14,
  /** Inner corners are this round, cells: a body glides over the edge of a plate, and does not
   * creep into a slot that is narrower than twice this. */
  CLOSE = 8,
  /** Farther than any plate stands out, cells. */
  MARGIN = 18,
  /** The line may miss a cell by this much, cells. */
  ROUGH = 1;

interface Grid {
  x0: number;
  y0: number;
  wide: number;
  high: number;
}
/** Bits for the heights at which something solid stands in a cell; the last layer wins. */
function stamp(cells: Uint16Array, grid: Grid, layer: StructureLayer) {
  const { low, high } = layerBounds(layer);
  if (high[2]! <= LOW || low[2]! >= LOW + SLICES * CELL) return;
  const first = (v: number, o: number) =>
      Math.max(0, Math.ceil(v / CELL - o - 0.5)),
    last = (v: number, o: number, n: number) =>
      Math.min(n - 1, Math.floor(v / CELL - o - 0.5)),
    k0 = Math.max(0, Math.floor((low[2]! - LOW) / CELL)),
    k1 = Math.min(SLICES - 1, Math.ceil((high[2]! - LOW) / CELL));
  for (
    let j = first(low[1]!, grid.y0);
    j <= last(high[1]!, grid.y0, grid.high);
    j++
  )
    for (
      let i = first(low[0]!, grid.x0);
      i <= last(high[0]!, grid.x0, grid.wide);
      i++
    ) {
      let bits = 0;
      for (let k = k0; k <= k1; k++)
        if (
          layerHolds(
            layer,
            (grid.x0 + i + 0.5) * CELL,
            (grid.y0 + j + 0.5) * CELL,
            LOW + (k + 0.5) * CELL,
          )
        )
          bits |= 1 << k;
      if (!bits) continue;
      const at = j * grid.wide + i;
      if (layer.role === "void") cells[at]! &= ~bits;
      else cells[at]! |= bits;
    }
}
/** Cells inside an outline, row by row. */
function fill(solid: Uint8Array, grid: Grid, loops: readonly P2[][]) {
  for (let j = 0; j < grid.high; j++) {
    const y = grid.y0 + j + 0.5,
      cuts: number[] = [];
    for (const loop of loops)
      loop.forEach(([ax, ay], n) => {
        const [bx, by] = loop[(n + 1) % loop.length]!;
        if (ay > y !== by > y)
          cuts.push(((bx - ax) * (y - ay)) / (by - ay) + ax);
      });
    cuts.sort((a, b) => a - b);
    for (let n = 0; n + 1 < cuts.length; n += 2)
      for (
        let i = Math.max(0, Math.ceil(cuts[n]! - grid.x0 - 0.5));
        i <= Math.min(grid.wide - 1, Math.floor(cuts[n + 1]! - grid.x0 - 0.5));
        i++
      )
        solid[j * grid.wide + i] = 1;
  }
}
const ROUND = (() => {
  const out: P2[] = [];
  for (let y = -CLOSE; y <= CLOSE; y++)
    for (let x = -CLOSE; x <= CLOSE; x++)
      if (Math.hypot(x, y) <= CLOSE + 0.3) out.push([x, y]);
  return out;
})();
/** Every cell that has one of `kind` near it becomes of that kind. */
function* spread(solid: Uint8Array, { wide, high }: Grid, kind: 0 | 1) {
  const out = solid.slice();
  for (let j = 0; j < high; j++) {
    if (j % 16 === 15) yield;
    for (let i = 0; i < wide; i++) {
      const at = j * wide + i;
      if (
        solid[at] !== kind ||
        (solid[at - 1] === kind &&
          solid[at + 1] === kind &&
          solid[at - wide] === kind &&
          solid[at + wide] === kind)
      )
        continue;
      for (const [x, y] of ROUND)
        if (i + x >= 0 && i + x < wide && j + y >= 0 && j + y < high)
          out[at + y * wide + x] = kind;
    }
  }
  return out;
}
/** Every line round the solid cells, with the solid on its left. */
function around(solid: Uint8Array, { wide, high }: Grid) {
  const is = (i: number, j: number) =>
      i >= 0 && j >= 0 && i < wide && j < high && !!solid[j * wide + i],
    next = new Map<number, number[]>(),
    n = wide + 1,
    side = (ax: number, ay: number, bx: number, by: number) => {
      const from = ay * n + ax;
      (next.get(from) ?? next.set(from, []).get(from)!).push(by * n + bx);
    };
  for (let j = 0; j < high; j++)
    for (let i = 0; i < wide; i++) {
      if (!is(i, j)) continue;
      if (!is(i, j - 1)) side(i, j, i + 1, j);
      if (!is(i + 1, j)) side(i + 1, j, i + 1, j + 1);
      if (!is(i, j + 1)) side(i + 1, j + 1, i, j + 1);
      if (!is(i - 1, j)) side(i, j + 1, i, j);
    }
  const loops: P2[][] = [];
  for (const [start, ways] of next)
    while (ways.length) {
      const loop: P2[] = [];
      let at = start;
      do {
        loop.push([at % n, Math.floor(at / n)]);
        at = next.get(at)!.pop()!;
      } while (at !== start);
      loops.push(loop);
    }
  return loops;
}
/** The same line with fewer corners. */
function plain(loop: P2[]): P2[] {
  const keep = new Uint8Array(loop.length),
    work: [number, number][] = [];
  let far = 0,
    most = 0;
  loop.forEach((p, i) => {
    const d = Math.hypot(p[0] - loop[0]![0], p[1] - loop[0]![1]);
    if (d > most) [far, most] = [i, d];
  });
  keep[0] = keep[far] = 1;
  work.push([0, far], [far, loop.length]);
  while (work.length) {
    const [a, b] = work.pop()!,
      p = loop[a]!,
      q = loop[b % loop.length]!,
      dx = q[0] - p[0],
      dy = q[1] - p[1],
      length = Math.hypot(dx, dy) || 1;
    let worst = ROUGH,
      mid = -1;
    for (let i = a + 1; i < b; i++) {
      const d =
        Math.abs(dx * (loop[i]![1] - p[1]) - dy * (loop[i]![0] - p[0])) /
        length;
      if (d > worst) [worst, mid] = [d, i];
    }
    if (mid < 0) continue;
    keep[mid] = 1;
    work.push([a, mid], [mid, b]);
  }
  return loop.filter((_, i) => keep[i]);
}
const area = (loop: P2[]) =>
  loop.reduce((sum, [ax, ay], i) => {
    const [bx, by] = loop[(i + 1) % loop.length]!;
    return sum + ax * by - bx * ay;
  }, 0) / 2;

/** The hull layers stop at the sockets. Project fitted components with the same
 * frame and catalogue envelope as the deck objects, including a refit's swaps. */
function fittings(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): EvaHullPart[] {
  const geometry = doc.volumes.map(volumeGeometry);
  return doc.mounts.flatMap((mount) => {
    if (mount.attach !== "face") return [];
    const spec = catalog.get(mount.component);
    const placement = placeMount(mount, spec, geometry, doc);
    const { min, max } = mountBox(
      placement,
      prefabComponentDefinition(mount.component, catalog.revision),
    );
    if (max[2] * TEXELS <= LOW || min[2] * TEXELS >= LOW + SLICES * CELL)
      return [];
    // A small engine can be much shorter than its installation envelope.
    // The nozzle is at the measured end of the model, aft of its socket.
    if (mount.normal === "aft" && spec?.category === "propulsion") {
      const size = drawnSizeM(mount.component);
      if (size) min[0] = placement.anchor[0] - size[0];
    }
    const outer = planRectToShip(doc, [min[0], min[1], max[0], max[1]]);
    return [{ id: mount.id, outline: { outer, holes: [] }, roofM: max[2] }];
  });
}

function* skinOf(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  hull: readonly EvaHullPart[],
): Generator<undefined, EvaHullPart[], undefined> {
  const [ox, oy] = prefabOrigin(doc),
    toCell = ([x, y]: P2): P2 => [
      ((y + ox) * TEXELS) / CELL,
      ((oy - x) * TEXELS) / CELL,
    ],
    toShip = ([x, y]: P2): P2 => [
      oy - ((y + grid.y0) * CELL) / TEXELS,
      ((x + grid.x0) * CELL) / TEXELS - ox,
    ],
    parts = hull.map(({ outline }) =>
      [outline.outer, ...outline.holes].map((loop) => loop.map(toCell)),
    ),
    all = parts.flat(2),
    low = [0, 1].map(
      (k) => Math.floor(Math.min(...all.map((p) => p[k]!))) - MARGIN,
    ),
    size = [0, 1].map(
      (k) => Math.ceil(Math.max(...all.map((p) => p[k]!))) + MARGIN - low[k]!,
    ),
    grid: Grid = { x0: low[0]!, y0: low[1]!, wide: size[0]!, high: size[1]! },
    cells = new Uint16Array(grid.wide * grid.high);
  const layers = outsideLayers(doc, catalog);
  yield;
  for (const layer of layers) {
    stamp(cells, grid, layer);
    yield;
  }
  let solid = Uint8Array.from(cells, (bits) => (bits ? 1 : 0));
  yield;
  for (const loops of parts) fill(solid, grid, loops);
  solid = yield* spread(solid, grid, 1);
  solid = yield* spread(solid, grid, 0);
  const roofM = Math.max(0, ...hull.map((part) => part.roofM));
  yield;
  const lines = around(solid, grid);
  yield;
  // What is hollow inside is no place for a body, and a speck beside the hull is no wall.
  return lines
    .filter((loop) => area(loop) > 8)
    .map((loop, i) => ({
      id: `skin-${i}`,
      outline: { outer: plain(loop).map(toShip), holes: [] },
      roofM,
    }));
}

const known = new WeakMap<ShipPrefabDocumentV1, EvaShipModel>(),
  begun = new WeakMap<
    ShipPrefabDocumentV1,
    Generator<undefined, EvaShipModel, undefined>
  >();
/** The ship for a body outside: its doors, and its hull with all that stands out from it. */
export function evaBodyModel(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): EvaShipModel {
  return known.get(doc) ?? workOn(doc, catalog, () => false)!;
}
/** The same, worked out a little with each call, so that no picture waits for it. Undefined until it is there.
 * `enough` says when it has been a while: the server has no clock for this. */
export function evaBodyModelAhead(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  enough: () => boolean,
): EvaShipModel | undefined {
  return known.get(doc) ?? workOn(doc, catalog, enough);
}
function workOn(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  enough: () => boolean,
) {
  const work = begun.get(doc) ?? modelOf(doc, catalog);
  begun.set(doc, work);
  for (;;) {
    const step = work.next();
    if (step.done) {
      begun.delete(doc);
      known.set(doc, step.value);
      return step.value;
    }
    if (enough()) return undefined;
  }
}
function* modelOf(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): Generator<undefined, EvaShipModel, undefined> {
  let model = prefabEvaModel(doc, catalog);
  yield;
  const parts = [...model.hull, ...fittings(doc, catalog)];
  if (shipWearsStructure(doc.id) || parts.length !== model.hull.length) {
    // Trace a single skin so an internal seam cannot push a suit through a pod.
    const hull = shipWearsStructure(doc.id)
      ? yield* skinOf(doc, catalog, parts)
      : parts;
    model = {
      ...model,
      hull,
      radiusM: Math.max(
        model.radiusM,
        ...hull.flatMap(({ outline }) =>
          outline.outer.map(([x, y]) => Math.hypot(x, y)),
        ),
      ),
    };
  }
  return model;
}

/** Texels over the plan where hands lie against a hull: before the shoulders. */
const HANDS = 26,
  /** How far behind the line there may be the plate they reach for, texels. */
  BEHIND = 12;
const atHands = new WeakMap<ShipPrefabDocumentV1, StructureLayer[]>();
interface AtHands {
  point: P2;
  distance: number;
}
/** Whoever holds on hardly moves, and is asked for in every picture. */
const lately = new WeakMap<
  ShipPrefabDocumentV1,
  Map<string, AtHands | undefined>
>();
/** Where somebody outside finds the hull with their hands, and how far that is from them: the
 * plate before them, or the line that stops their body where there is no plate at this height. */
export function hullAtHands(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  from: readonly [number, number],
): AtHands | undefined {
  const all = lately.get(doc) ?? new Map<string, AtHands | undefined>(),
    key = `${from[0].toFixed(3)},${from[1].toFixed(3)}`;
  lately.set(doc, all);
  if (!all.has(key)) {
    if (all.size > 64) all.clear();
    all.set(key, findAtHands(doc, catalog, from));
  }
  return all.get(key);
}
function findAtHands(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  from: readonly [number, number],
): AtHands | undefined {
  const edge = hullEdgeDistance(evaBodyModel(doc, catalog), from);
  if (!edge || edge.distance < 1e-3 || !shipWearsStructure(doc.id)) return edge;
  let layers = atHands.get(doc);
  if (!layers)
    atHands.set(
      doc,
      (layers = outsideLayers(doc, catalog)
        .filter((layer) => {
          const { low, high } = layerBounds(layer);
          return low[2]! < HANDS && high[2]! > HANDS;
        })
        // The last layer wins.
        .reverse()),
    );
  const [ox, oy] = prefabOrigin(doc),
    [px, py] = edge.point,
    nx = (px - from[0]) / edge.distance,
    ny = (py - from[1]) / edge.distance;
  for (let d = -2; d <= BEHIND; d += 0.5) {
    const x = px + (nx * d) / TEXELS,
      y = py + (ny * d) / TEXELS,
      top = layers.find((layer) =>
        layerHolds(layer, (ox + y) * TEXELS, (oy - x) * TEXELS, HANDS),
      );
    if (top && top.role !== "void")
      return { point: [x, y], distance: edge.distance + d / TEXELS };
  }
  return edge;
}
