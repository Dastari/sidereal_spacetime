import { expect, it } from "vitest";
import { blankShipPrefab } from "@sidereal/content/ship-prefab";
import {
  SERVICE_PIPE_CHANNELS,
  type ShipServicePipe,
} from "@sidereal/sim/ship-draft-ops";
import { orbitalServiceRoutes } from "./orbital-services";
import kit from "./orbital-kit.json";

const pieces = new Map(kit.pieces.map((p) => [p.id, p]));
const doc = blankShipPrefab("test.s.routes", "Routes");
const pipe = (
  id: string,
  waypoints: ShipServicePipe["waypoints"],
  channel: ShipServicePipe["channel"] = "power",
): ShipServicePipe => ({ id, waypoints, channel, deckIndex: 0 });
type Row = ReturnType<typeof orbitalServiceRoutes>[number];

// Measure the actual transformed Blender connectors. A matched port has one
// partner at the same elevation pointing in precisely the opposite direction.
const ports: Record<string, string> = {
  "utility.terminal": "W",
  "utility.elbow": "WN",
  "utility.straight": "WE",
  "utility.branch": "WEN",
  "utility.junction": "WENS",
};
function checkPins(rows: Row[]) {
  const pins = new Map<string, string[]>();
  for (const {
    piece,
    matrix: [a, b, z],
  } of rows) {
    expect(z[3]).toBeGreaterThan(0);
    expect(z[3] + 0.16 * z[2]).toBeLessThan(3 / 16);
    expect(a[0] * b[1] - b[0] * a[1]).toBeGreaterThan(0);
    for (const port of ports[piece]) {
      const u = port === "W" ? 0 : port === "E" ? 1 : 0.5;
      const v = port === "S" ? 0 : port === "N" ? 1 : 0.5;
      const at = [a, b, z].map((r) => r[0] * u + r[1] * v + r[3]).join();
      const direction = [a, b]
        .map((r) => Math.sign(r[0] * (u - 0.5) + r[1] * (v - 0.5)))
        .join();
      pins.set(at, [...(pins.get(at) ?? []), direction]);
    }
  }
  for (const pair of pins.values()) {
    expect(pair).toHaveLength(2);
    expect(pair[0]).toBe(
      pair[1]
        .split(",")
        .map((v) => -Number(v))
        .join(),
    );
  }
}

it("follows lattice vertices in either direction with no half-cell offset or unsaved taps", () => {
  const path = pipe("trunk", [
    [1, 1],
    [7, 1],
    [7, 3],
    [1, 3],
  ]);
  const rows = orbitalServiceRoutes(doc, [path], pieces);
  expect(
    rows
      .filter((r) => r.piece === "utility.terminal")
      .map(({ matrix: [a, b] }) => [a, b].map((r) => r[3] + (r[0] + r[1]) / 2)),
  ).toEqual([
    [1, 1],
    [1, 3],
  ]);
  expect(rows.filter((r) => r.piece === "utility.elbow")).toHaveLength(2);
  expect(rows.length).toBeLessThan(15);
  checkPins(rows);
  expect(
    orbitalServiceRoutes(
      doc,
      [{ ...path, waypoints: [...path.waypoints].reverse() }],
      pieces,
    ),
  ).toEqual(rows);
});

it("keeps the same-channel crossing, shared endpoint and overlapping route distinct", () => {
  const routes = [
    pipe("vertical", [
      [4, 1],
      [4, 3],
    ]),
    pipe("lateral", [
      [2, 2],
      [6, 2],
    ]),
    pipe(
      "return",
      [
        [6, 2],
        [4, 2],
        [4, 3],
      ],
      "coolant",
    ),
    pipe(
      "adjacent",
      [
        [1, 1],
        [2, 1],
      ],
      "fuel",
    ),
  ];
  const rows = orbitalServiceRoutes(doc, routes, pieces);
  expect(rows).toEqual(
    orbitalServiceRoutes(doc, [...routes].reverse(), pieces),
  );
  expect(rows.filter((r) => r.piece === "utility.terminal")).toHaveLength(8);
  expect(rows.some((r) => /junction|branch/.test(r.piece))).toBe(false);
  const heights = ["vertical", "lateral", "return"]
    .map((id) => rows.find((r) => r.object.includes(":" + id + ":"))!.matrix[2])
    .sort((a, b) => a[3] - b[3]);
  for (let i = 1; i < heights.length; i++)
    expect(heights[i - 1][3] + heights[i - 1][2] * 0.16).toBeLessThan(
      heights[i][3],
    );
  expect(new Set(rows.map((r) => r.object)).size).toBe(rows.length);
  checkPins(rows);
});

it("combines only a pipe's own revisited vertices into branches or junctions", () => {
  const tee = pipe("tee", [
    [1, 2],
    [5, 2],
    [5, 3],
    [3, 3],
    [3, 2],
  ]);
  const branch = orbitalServiceRoutes(doc, [tee], pieces);
  expect(branch.filter((r) => r.piece === "utility.branch")).toHaveLength(1);
  expect(branch.filter((r) => r.piece === "utility.terminal")).toHaveLength(1);
  checkPins(branch);
  const cross = orbitalServiceRoutes(
    doc,
    [pipe("cross", [...tee.waypoints, [3, 1]])],
    pieces,
  );
  expect(cross.filter((r) => r.piece === "utility.junction")).toHaveLength(1);
  expect(cross.filter((r) => r.piece === "utility.terminal")).toHaveLength(2);
  checkPins(cross);
});

it("uses the projected upper hull and keeps all five stored channels without changing the document", () => {
  const routes = SERVICE_PIPE_CHANNELS.map((channel) => ({
    ...pipe(
      channel,
      [
        [0, 2],
        [8, 2],
      ],
      channel,
    ),
    deckIndex: 2,
  }));
  const original = structuredClone([doc, routes]);
  expect(orbitalServiceRoutes(doc, routes, pieces)).toEqual([]);
  const rows = orbitalServiceRoutes(doc, routes, pieces, 2);
  for (const r of routes)
    expect(
      rows.some((row) =>
        row.object.startsWith(`service:2:${r.channel}:${r.id}:`),
      ),
    ).toBe(true);
  checkPins(rows);
  expect([doc, routes]).toEqual(original);
});

it("leaves empty, invalid or incomplete saved layers empty without automatic substitutions", () => {
  const valid = pipe("a", [
    [1, 1],
    [4, 1],
  ]);
  expect(orbitalServiceRoutes(doc, [], pieces)).toEqual([]);
  for (const end of [
    [2, 2],
    [10000, 1],
    [1, 1],
  ] as [number, number][])
    expect(
      orbitalServiceRoutes(
        doc,
        [valid, pipe("invalid", [[1, 1], end])],
        pieces,
      ),
    ).toEqual([]);
  expect(orbitalServiceRoutes(doc, [valid, valid], pieces)).toEqual([]);
  const partial = new Map(pieces);
  partial.delete("utility.straight");
  expect(orbitalServiceRoutes(doc, [valid], partial)).toEqual([]);
});
