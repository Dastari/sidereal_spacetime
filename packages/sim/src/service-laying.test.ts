import { expect, it } from "vitest";
import {
  costChange,
  layLine,
  lineEndsMeet,
  linePath,
  linesCost,
  removeLine,
  type LineNode,
  type LinePlan,
} from "./service-laying";

const node = (id: string, x: number, y: number, deckId = "deck-0") =>
  ({ id, at: [x, y], deckId, kinds: ["power"] }) satisfies LineNode;
const nodes: LineNode[] = [
  node("mount:reactor", 0, 0),
  node("mount:pump", 6, 2),
  node("mount:gun", 3, 0, "deck-1"),
  { ...node("mount:tank", 1, 5), kinds: ["fluid"] },
];
const empty: LinePlan = { routes: [], feedthroughs: [] };
const lay = (to: string, plan = empty, corners: [number, number][] = []) =>
  layLine(plan, nodes, { kind: "power", from: "mount:reactor", to, corners });

it("runs along the deck through the corners, the longer leg first", () => {
  expect(
    linePath([
      [0, 0],
      [6, 2],
    ]),
  ).toEqual([
    [0, 0],
    [6, 0],
    [6, 2],
  ]);
  expect(
    linePath([
      [0, 0],
      [0, 4],
      [6, 4],
      [6, 2],
    ]),
  ).toEqual([
    [0, 0],
    [0, 4],
    [6, 4],
    [6, 2],
  ]);
  // A corner on a straight piece is left out.
  expect(
    linePath([
      [0, 0],
      [2, 0],
      [6, 0],
    ]),
  ).toEqual([
    [0, 0],
    [6, 0],
  ]);
});
it("lays a line once, and only where it can work", () => {
  const laid = lay("mount:pump", empty, [[0, 4]]);
  if (!("plan" in laid)) throw Error(laid.refusal);
  expect(laid.plan.routes).toMatchObject([
    {
      routeId: "line-1",
      waypoints: [
        [0, 0],
        [0, 4],
        [6, 4],
        [6, 2],
      ],
    },
  ]);
  expect(lay("mount:pump", laid.plan)).toHaveProperty("refusal");
  expect(lay("mount:gun")).toHaveProperty("refusal");
  expect(lay("mount:tank")).toHaveProperty("refusal");
  expect(lay("mount:reactor")).toHaveProperty("refusal");
  expect(removeLine(laid.plan, "line-1").routes).toEqual([]);
  const cut = {
    ...laid.plan,
    routes: laid.plan.routes.map((r) => ({ ...r, severed: true })),
  };
  expect(removeLine(cut, "line-1").routes).toHaveLength(1);
});
it("knows a line that does not reach its machine", () => {
  expect(
    lineEndsMeet(
      [
        [0, 0],
        [6, 0],
      ],
      [0, 1],
      [6, 0],
    ),
  ).toBe(true);
  expect(
    lineEndsMeet(
      [
        [0, 0],
        [6, 0],
      ],
      [0, 1],
      [9, 0],
    ),
  ).toBe(false);
});
it("lines cost by the metre; the standard ones are used again and never paid out", () => {
  const line = (networkKind: "power" | "data" | "fluid", m: number) => ({
      networkKind,
      waypoints: [
        [0, 0],
        [m, 0],
      ] as [number, number][],
    }),
    standard = { routes: [line("power", 10)], feedthroughs: [] };
  // Half metres of cable for data count together before they are rounded up.
  const cost = linesCost(
    {
      routes: [line("power", 12), line("data", 3), line("fluid", 5)],
      feedthroughs: [{ networkKind: "fluid" }],
    },
    standard,
  );
  expect(cost).toEqual({ wire: 4, "alloy-sheet": 8, "pressure-seal": 1 });
  expect(linesCost({ routes: [], feedthroughs: [] }, standard)).toEqual({});
  expect(costChange({ wire: 9, "alloy-sheet": 2 }, cost)).toEqual({
    takes: { "alloy-sheet": 6, "pressure-seal": 1 },
    back: { wire: 5 },
  });
});
