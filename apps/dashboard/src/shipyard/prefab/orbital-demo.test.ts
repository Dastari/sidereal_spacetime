import { it, expect } from "vitest";
import {
  readShipPrefab,
  validateShipPrefab,
  prefabStats,
  volumeGeometry,
  canopySegments,
} from "@sidereal/content/ship-prefab";
import { placedTileSize } from "@sidereal/content/construction-grammar";
import { bowGlass } from "@sidereal/content/bow-profiles";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import { compileAuthoredTemplatePlan } from "@sidereal/sim/authored-template-plan";
import { orbitalDemo } from "./orbital-demo";
import { projectDeck } from "./deck-draft";

const catalog = defaultPrefabComponentCatalog();
const draft = orbitalDemo();

it("builds a fresh local document without registering or publishing it", () => {
  expect(readShipPrefab(draft)).toEqual(draft);
  expect(prefabById(draft.id)).toBeUndefined();
  expect(draft.authoredGameplay).toBeUndefined();
  expect(orbitalDemo().volumes[0].tiles).not.toBe(draft.volumes[0].tiles);
  expect(
    validateShipPrefab(draft, catalog).some((i) => i.code === "decks.launch"),
  ).toBe(true);
  for (const key of ["volumes", "rooms", "edges", "mounts"] as const)
    expect(new Set(draft[key].map((r) => r.id)).size).toBe(draft[key].length);
});

it.each([0, 1])(
  "builds deck %i with connected rooms and a clear common landing",
  (deck) => {
    const slice = projectDeck(draft, deck);
    const issues = validateShipPrefab(slice, catalog);
    // Upper structure has no independent propulsion.
    expect(issues.map((i) => i.code)).toEqual(deck ? ["flight.no-thrust"] : []);
    const plan = compileAuthoredTemplatePlan(slice, { catalog });
    const interior = plan.interiors[0];
    expect(plan.instances.length).toBeGreaterThan(0);
    expect(interior.sockets.length).toBeGreaterThan(0);
    const landing = slice.rooms.find((r) => r.id.endsWith("-landing"))!;
    expect(landing.rect).toEqual([13, 3, 17, 7]);
    expect(interior.sockets.some((s) => s.room === landing.id)).toBe(false);
    expect(
      interior.floors.filter((f) => f.room === landing.id && !f.partial),
    ).toHaveLength(16);
    expect(
      interior.partitions.some(
        (w) =>
          [13, 17].includes(w.a[0]) &&
          w.a[0] === w.b[0] &&
          w.a[1] >= 4 &&
          w.a[1] < 6,
      ),
    ).toBe(false);
  },
);

it("keeps the superstructure behind the single glass prow and clear of both drives and cooling bank", () => {
  const main = projectDeck(draft, 0),
    ops = projectDeck(draft, 1);
  expect(prefabStats(main, catalog)).toMatchObject({ lengthM: 31, beamM: 10 });
  expect(
    main.mounts.filter((m) => m.component === "ion-drive.lg").map((m) => m.at),
  ).toEqual([
    [0, 2.5],
    [0, 7.5],
  ]);
  expect(ops.mounts).toEqual([]);
  const [x0, y0, x1, y1] = volumeGeometry(ops.volumes[0]).bounds;
  expect([x0, y0, x1, y1]).toEqual([3, 1, 28, 9]);
  expect(
    main.mounts
      .filter((m) => m.attach === "top")
      .every((m) => m.at[0] + 2 < x0),
  ).toBe(true);
  const glass = main.volumes[0].tiles.filter(bowGlass);
  expect(glass.length).toBeGreaterThan(0);
  expect(glass.every((t) => t.x > x1)).toBe(true);
  expect(ops.volumes[0].tiles.some((t) => t.bow)).toBe(false);
});

it("wraps the bridge glass around both shoulders and stops at the first pitch", () => {
  const main = projectDeck(draft, 0).volumes[0];
  const ops = projectDeck(draft, 1);
  const deck = ops.volumes[0];
  const { outline, bounds } = volumeGeometry(deck);
  const panes = canopySegments(ops, outline!.outer);
  expect(panes[0][0]).toEqual([23, 1]);
  expect(panes.at(-1)![1]).toEqual([23, 9]);
  expect(panes.filter(([a, b]) => a[0] === 28 && b[0] === 28)).toHaveLength(2);
  expect(bounds[2]).toBe(
    Math.min(...main.tiles.filter((t) => t.bow).map((t) => t.x)),
  );
  const supports = new Set(
    main.tiles
      .filter((t) => !t.bow && t.shape === "square")
      .map((t) => t.x + "," + t.y),
  );
  for (const t of deck.tiles) {
    const [w, h] = placedTileSize(t);
    for (let x = t.x; x < t.x + w; x++)
      for (let y = t.y; y < t.y + h; y++)
        expect(supports.has(x + "," + y)).toBe(true);
  }
});
