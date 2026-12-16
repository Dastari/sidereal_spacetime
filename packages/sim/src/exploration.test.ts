import { test, expect } from "vitest";
import {
  addExploredCells,
  decodeExplorationChunk,
  explorationCell,
  explorationChunkKey,
  explorationPatches,
  exploredAt,
  overviewPatches,
  EXPLORATION_OVERVIEW_CELL_M,
  type ExplorationPatch,
} from "./exploration";
function indexOf(patches: ExplorationPatch[]) {
  return new Map(
    patches.map((p) => [
      explorationChunkKey(p.chunkX, p.chunkY),
      decodeExplorationChunk(addExploredCells(undefined, p.indices)!),
    ]),
  );
}
test("compact Bevy deltas in native bytes, promote dense runs and ignore revisits", () => {
  const sparse = addExploredCells(undefined, [4095, 0, 3, 3])!;
  expect([...sparse.payload]).toEqual([0, 3, 252, 31]);
  expect(sparse.exploredCount).toBe(3);
  expect(addExploredCells(sparse, [0, 3])).toBeUndefined();
  const full = addExploredCells(
    sparse,
    Array.from({ length: 4096 }, (_, i) => i),
  )!;
  expect(full.encoding).toBe("bitset");
  expect(full.payload).toHaveLength(512);
  expect(full.exploredCount).toBe(4096);
  expect(decodeExplorationChunk(full).every((b) => b === 255)).toBe(true);
  expect(decodeExplorationChunk(sparse)[0]).toBe(9);
});
test("invalid chunk formats and indices fail closed", () => {
  for (const data of [[128], [128, 32], [0, 0], [255, 31, 1]])
    expect(() =>
      decodeExplorationChunk({
        encoding: "sparse",
        payload: Uint8Array.from(data),
        exploredCount: 2,
      }),
    ).toThrow();
  expect(() => addExploredCells(undefined, [-1])).toThrow();
  expect(() => explorationPatches({ x: Infinity, y: 0 })).toThrow();
});
test("signed tile and detail boundaries, four chunk corners, and overview", () => {
  expect(explorationCell(-0.01, -100)).toEqual({ x: -1, y: -1 });
  const patches = explorationPatches({ x: 0, y: 0 });
  expect(patches).toHaveLength(4);
  const index = indexOf(patches);
  expect(exploredAt(index, -1, -1)).toBe(true);
  expect(exploredAt(index, 399, 0)).toBe(true);
  expect(exploredAt(index, -399, 399)).toBe(false);
  const coarse = indexOf(overviewPatches(patches));
  expect(exploredAt(coarse, -51000, 0, EXPLORATION_OVERVIEW_CELL_M)).toBe(true);
  expect(exploredAt(coarse, -52000, 0, EXPLORATION_OVERVIEW_CELL_M)).toBe(
    false,
  );
});
test("sweep high-speed travel but do not paint the gap across discontinuities", () => {
  const index = indexOf(
    explorationPatches({ x: 8100, y: -1000 }, { x: 6000, y: -1000 }),
  );
  for (let x = 6000; x <= 8100; x += 100)
    expect(exploredAt(index, x, -1000)).toBe(true);
  const jump = indexOf(explorationPatches({ x: 1e6, y: 0 }, { x: 0, y: 0 }));
  expect(exploredAt(jump, 1e6, 0)).toBe(true);
  expect(exploredAt(jump, 5e5, 0)).toBe(false);
});
