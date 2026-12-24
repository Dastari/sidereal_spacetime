import { shownMarkings } from "@sidereal/content/display-names";
import { it, expect } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  compileAuthoredTemplatePlan,
  retainedAuthoredTemplateKitPlacement,
} from "@sidereal/sim/authored-template-plan";
import { dressShip } from "@sidereal/sim/ship-dresser";
import { applyOrbitalBelt } from "./orbital-belt";
import {
  orbitalPrints,
  printVertices,
  printAtlas,
  type Transfer,
} from "./orbital-print";
import { applyOrbitalPortals } from "./orbital-portals";
import kit from "./orbital-kit.json";

const pieces = new Map(kit.pieces.map((p) => [p.id, p]));
const options = { catalog: defaultPrefabComponentCatalog() };
const doc = prefabById("fed.m.crest")!;
const dressed = dressShip(doc, options);
const plan = () => compileAuthoredTemplatePlan(doc, options);

it("closes cabin linings behind wings without bridging a cargo hatch or filling flight bands", () => {
  const p = plan();
  const openings = structuredClone(p.interiors[0].doors);
  applyOrbitalBelt(doc, p, pieces);
  const heights = (x: number, view: "flight" | "deck") =>
    p.instances
      .filter((r) => {
        const [a, b] = r.matrix;
        return (
          r.view === view &&
          r.piece.startsWith("belt.") &&
          b[3] === 0 &&
          a[3] < x &&
          a[3] + a[0] > x
        );
      })
      .map((r) => [r.matrix[2][3], r.matrix[2][3] + r.matrix[2][2]]);
  for (let x = 4.5; x < 12; x++) {
    expect(heights(x, "deck")).toEqual([[0, 2]]);
    const flight = heights(x, "flight");
    expect(flight[0][1]).toBe(0.625);
    expect(flight[1][0]).toBe(1.75);
  }
  expect(heights(14.5, "deck")).toEqual([]);
  expect(p.interiors[0].doors).toEqual(openings);
});

it("keeps outer doors and their exact coordinates and replaces matching inner frames only", () => {
  const p = plan();
  const legacy = structuredClone(p.excludedLegacyInstances);
  applyOrbitalPortals(p, dressed, new Map());
  expect(p.excludedLegacyInstances).toEqual(legacy);
  applyOrbitalPortals(p, dressed, pieces);
  const frames = p.instances.filter((r) => r.piece.startsWith("access."));
  const doors = p.interiors[0].doors.filter((d) => !d.exterior);
  expect(frames).toHaveLength(doors.length);
  for (const door of doors) {
    const row = frames.find((f) => f.object === "portal:" + door.id)!;
    expect(row.piece).toBe(
      ["door.airlock", "door.blast"].includes(door.type)
        ? "access.seal"
        : "access.passage",
    );
    for (const [i, pt] of [door.a, door.b].entries()) {
      expect(
        row.matrix.slice(0, 2).map((r) => r[3] + r[0] * 2 * i + r[1] * 0.1875),
      ).toEqual(pt);
    }
  }
  const replaced = p.excludedLegacyInstances.slice(legacy.length);
  expect(replaced).toHaveLength(doors.length);
  expect(
    replaced.every((r) => !retainedAuthoredTemplateKitPlacement(p, r)),
  ).toBe(true);
  expect(p.excludedLegacyInstances.slice(0, legacy.length)).toEqual(legacy);
});

it("selects supported room signs and themed panels once, allowing opt-out per room", () => {
  const p = plan();
  applyOrbitalBelt(doc, p, pieces);
  const flight = orbitalPrints(doc, p, "flight", () => 1);
  expect(flight.every((d) => !d.room)).toBe(true);
  const deck = orbitalPrints(doc, p, "deck", () => 1, [], dressed.components);
  expect(
    deck.some((d) => d.art === "badge" && d.text === shownMarkings(doc).name),
  ).toBe(true);
  const withCrewPoster = orbitalPrints(
    doc,
    p,
    "deck",
    () => 1,
    [
      {
        object: "wall:lounge:15.5,6:1",
        region: "lounge",
        piece: "prop.props_lounge.poster_goodcrew",
      },
    ],
    dressed.components,
  );
  expect(
    withCrewPoster.some((d) => d.room === "lounge" && d.art === "orbit"),
  ).toBe(true);
  expect(
    withCrewPoster.filter((d) => d.art === "poster").map((d) => d.type),
  ).toEqual(["medbay"]);
  const names = deck.filter((d) => d.art === "room");
  expect(new Set(names.map((p) => p.room)).size).toBe(names.length);
  expect(names.find((d) => d.type === "engineering")!.x).toBeLessThan(2);
  expect(names.map((d) => d.text)).toContain("WORKSHOP");
  expect(
    deck
      .filter((d) => d.art === "poster")
      .map((d) => d.type)
      .sort(),
  ).toEqual(["lounge", "medbay"]);
  expect(
    orbitalPrints(doc, p, "deck", (id) => (id === "med" ? null : 1)).some(
      (d) => d.room === "med",
    ),
  ).toBe(false);
  expect(orbitalPrints(doc, p, "deck", () => null).some((d) => d.room)).toBe(
    false,
  );
  for (const d of deck) {
    // Quad winding follows its face even under the mirrored prefab frame.
    const v = printVertices(d, [12, 5]);
    expect((v[3] - v[0]) * d.nx - (v[5] - v[2]) * d.ny).toBeCloseTo(-d.width);
    expect(v[7] - v[1]).toBeCloseTo(d.height);
  }
});

it("moves a room sign onto the clear span beside a work light", () => {
  const p = plan();
  applyOrbitalBelt(doc, p, pieces);
  const light = p.instances.find(
    (r) =>
      r.view === "deck" &&
      r.piece === "belt.cassette" &&
      r.matrix[0][3] === 5 &&
      r.matrix[1][3] === 0,
  )!;
  const sign = () =>
    orbitalPrints(doc, p, "deck", () => 1, [], dressed.components).find(
      (r) => r.art === "room" && r.type === "medbay",
    )!;
  for (const piece of ["belt.signal", "belt.rib", "belt.cassette"]) {
    light.piece = piece;
    const header = sign();
    expect(header.x - header.width / 2).toBeGreaterThan(6);
    expect(header.x + header.width / 2).toBeLessThan(9);
  }
  light.piece = "belt.navy";
  expect(sign().x).toBe(6.5);
});

it("keeps panels off an interrupted wall, even if the remaining cells share a room", () => {
  const p = plan();
  applyOrbitalBelt(doc, p, pieces);
  p.instances = p.instances.filter(
    (r) =>
      r.piece.startsWith("belt.") &&
      [5, 7].includes(r.matrix[0][3]) &&
      r.matrix[1][3] === 0 &&
      r.matrix[0][0] === 1,
  );
  expect(p.instances.length).toBeGreaterThan(1);
  expect(
    orbitalPrints(doc, p, "deck", () => 1).some((r) => r.art === "room"),
  ).toBe(false);
});

it("uses both sides of supported C bezels, skips room opt-outs and respects occupied faces", () => {
  const p = plan();
  const marks = orbitalPrints(doc, p, "deck", () => 1);
  const screens = marks.filter((m) => m.width === 0.625 && !m.text);
  expect(screens.length).toBeGreaterThan(3);
  const [screen] = screens;
  const x = Math.round((screen.x - screen.nx * 0.13) * 2) / 2,
    y = Math.round((screen.y - screen.ny * 0.13) * 2) / 2;
  const turn =
    screen.nx === 1 ? 0 : screen.ny === 1 ? 1 : screen.nx === -1 ? 2 : 3;
  const object = `wall:${screen.room}:${x},${y}:${turn}`;
  const onFace = (piece: string) =>
    orbitalPrints(doc, p, "deck", () => 1, [{ object, piece }]).filter(
      (m) => m.x === screen.x && m.y === screen.y && m.z === screen.z,
    );
  expect(onFace("prop.props_walls.walls_qa_duct")).toEqual([]);
  expect(onFace("prop.props_walls.walls_qb_glyph").map((m) => m.art)).toEqual([
    "adapter",
  ]);
  expect(
    orbitalPrints(doc, p, "deck", (id) => (id === screen.room ? null : 1)).some(
      (m) => m.room === screen.room,
    ),
  ).toBe(false);
  p.instances = p.instances.filter((r) => r.piece !== "wall.straight.c");
  expect(
    orbitalPrints(doc, p, "deck", () => 1).some((m) => m.width === 0.625),
  ).toBe(false);
});

it("keeps the decal cap and never places half a console or adds instruments to flight", () => {
  const p = plan();
  const rows = Array.from({ length: 60 }, (_, i) => ({
    object: "bank" + i,
    piece: "prop.props_bridge.wall_console",
    region: "bridge",
    matrix: [
      [1, 0, 0, 21],
      [0, 1, 0, 5],
      [0, 0, 1, 0.1875],
      [0, 0, 0, 1],
    ],
  }));
  const deck = orbitalPrints(doc, p, "deck", () => 1, rows);
  expect(deck.length).toBeLessThanOrEqual(64);
  expect(deck.filter((r) => r.slope).length).toBeGreaterThan(1);
  expect(deck.filter((r) => r.slope).length % 2).toBe(0);
  expect(orbitalPrints(doc, p, "flight", () => 1, rows)).toEqual(
    orbitalPrints(doc, p, "flight"),
  );
  expect(
    orbitalPrints(doc, p, "deck", () => null, rows).some((r) => r.slope),
  ).toBe(false);
});

it("packs small instruments into unused sign space at full room-label resolution", () => {
  const art: Transfer["art"][] = [
    "scanner",
    "comms",
    "course",
    "pulse",
    "chart",
    "capacitor",
  ];
  const sign = orbitalPrints(doc, plan(), "deck", () => 1).find(
    (r) => r.art === "room",
  )!;
  const signs = Array.from({ length: 12 }, (_, i) => ({
    ...sign,
    text: String(i),
  }));
  const displays = art.flatMap((art) =>
    [1, 2].map((width) => ({
      ...sign,
      art,
      type: undefined,
      width,
      height: 1,
      text: "",
    })),
  );
  const strips = [true, false].map((light) => ({
    ...sign,
    light,
    art: "registry" as const,
  }));
  const rows = [...displays, ...strips, ...signs, ...displays];
  const { slots, cells, width, height } = printAtlas(rows);
  expect(slots).toHaveLength(26);
  expect(cells[0]).toBe(cells.at(-displays.length));
  expect([width, height]).toEqual([1024, 512]);
  expect(cells[0].w).toBe(64);
  expect(cells[1].w).toBe(128);
  expect(cells[displays.length].h).toBe(64);
  expect(cells[displays.length + 2].h).toBe(128);
  const used = new Set<string>();
  for (const { x, y, w, h } of slots) {
    expect(x + w).toBeLessThanOrEqual(width);
    expect(y + h).toBeLessThanOrEqual(height);
    for (let i = x; i < x + w; i += 64)
      for (let j = y; j < y + h; j += 64) {
        const key = i + "," + j;
        expect(used.has(key)).toBe(false);
        used.add(key);
      }
  }
});

it("fits short C glass without extending the room header or poster", () => {
  const p = plan();
  p.instances = p.instances.filter(
    (r) => r.piece === "wall.straight.c" && r.matrix[2][2] < 1.5,
  );
  const prints = orbitalPrints(doc, p, "deck", () => 1);
  expect(prints.length).toBeGreaterThan(0);
  expect(
    prints.every((m) => !m.text && m.height < 0.59 && m.width === 0.625),
  ).toBe(true);
  const face = prints.find((m) => m.room === "med" && m.x === 4.13)!;
  expect(face.art).toBe("pulse");
  expect(face.width / face.height).toBeGreaterThan(1.3);
  expect(face.z + face.height / 2).toBeLessThan(1.1 + 0.1875);
});

it("fits the shortened cabin bezel without crossing the hull shoe and retains its logical mounting key", () => {
  const p = plan();
  const onWall = (objects: { object: string; piece: string }[]) =>
    orbitalPrints(doc, p, "deck", () => 1, objects).filter(
      (r) => r.room === "q1" && r.x === 7.87 && r.y > 9,
    );
  const marks = onWall([]);
  expect(marks).toHaveLength(1);
  expect(marks[0].y).toBe(9.3125);
  expect(marks[0].width).toBe(0.625 * 0.625);
  expect(
    onWall([
      { object: "wall:q1:8,9.5:2", piece: "prop.props_quarters.poster_planet" },
    ]),
  ).toEqual([]);
});
