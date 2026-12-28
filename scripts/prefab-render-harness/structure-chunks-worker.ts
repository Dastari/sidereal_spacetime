import { PREFAB_SHIPS, SHIP_PLANS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  buildStructure,
  outsideOfStructure,
} from "@sidereal/sim/structure/build";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import {
  TEXELS,
  layerBounds,
  layerHolds,
} from "@sidereal/sim/structure/layers";
import {
  chunkIndex,
  EDGE,
  packChunks,
  type ChunkPart,
} from "./structure-chunks";

// Largest by occupied hull tiles. Only catalogue geometry and synthetic
// damage fixtures enter this worker. Never connected to a game session.
const hull = (doc: (typeof PREFAB_SHIPS)[number]) =>
  doc.volumes.filter((v) => v.kind === "hull").flatMap((v) => v.tiles);
const ship = [...PREFAB_SHIPS, ...SHIP_PLANS].sort(
  (a, b) => hull(b).length - hull(a).length,
)[0]!;
const catalog = defaultPrefabComponentCatalog();

async function run(deck: boolean) {
  const input = structureOfShip(ship, catalog, 0, deck ? 32 : undefined);
  const { layers } = buildStructure(deck ? input : outsideOfStructure(input));
  const index = chunkIndex(layers);
  // An occupied point near the middle of a plate, away from a chunk edge.
  const point = layers
    .flatMap((layer) => {
      if (layer.role !== (deck ? "floor" : "roof")) return [];
      const { low, high } = layerBounds(layer);
      const p = low.map((v, k) => Math.floor((v + high[k]) / 2)) as [
        number,
        number,
        number,
      ];
      return p
        .slice(0, 2)
        .every(
          (n) => Math.abs(n % EDGE) > 6 && Math.abs(n % EDGE) < EDGE - 6,
        ) && layerHolds(layer, p[0] + 0.5, p[1] + 0.5, p[2] + 0.5)
        ? [p]
        : [];
    })
    .find((p) => index.snapshot([p]).dirty.size === 1);
  if (!point) throw Error("No test plate");
  const intact = index.snapshot([]);
  const measure = (ids: Iterable<string>, build: typeof intact.build) => {
    const ranges = [...ids].flatMap(build);
    const result = packChunks(ranges);
    return {
      ranges: ranges.length,
      draws: result.length,
      bytes: result.reduce(
        (n, p) =>
          n + p.vertices.byteLength + p.indices.byteLength + p.spans.byteLength,
        0,
      ),
      triangles: result.reduce((n, p) => n + p.indices.length / 3, 0),
    };
  };
  const before = measure(index.all, intact.build);
  const samples = [];
  for (let trial = 0; trial < 3; trial++) {
    const start = performance.now();
    const full = index.snapshot([point]);
    const after = measure(index.all, full.build);
    const middle = performance.now();
    const change = index.snapshot([point]);
    // Cooperative 4 ms worker budget. Never publish half a revision.
    const parts: ChunkPart[] = [];
    let since = middle,
      yields = 0;
    for (const id of change.dirty) {
      const work = change.steps(id);
      let r = work.next();
      while (!r.done) {
        if (performance.now() - since >= 4) {
          await new Promise((done) => setTimeout(done, 0));
          since = performance.now();
          yields++;
        }
        r = work.next();
      }
      parts.push(...r.value);
    }
    const end = performance.now();
    samples.push({ fullMs: middle - start, changedMs: end - middle, yields });
    if (trial === 2) {
      const transfers = parts.flatMap((p) => [
        p.vertices.buffer,
        p.indices.buffer,
        p.spans.buffer,
      ]);
      postMessage(
        {
          ship: ship.id,
          tiles: hull(ship).length,
          deck,
          point,
          edgeM: EDGE / TEXELS,
          dirty: change.dirty.size,
          before,
          after,
          samples,
          parts,
        },
        { transfer: transfers },
      );
    }
  }
}
self.onmessage = ({ data }: MessageEvent<boolean>) =>
  run(data).catch((error) => postMessage({ error: String(error) }));
