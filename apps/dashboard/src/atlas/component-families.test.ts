import { CARGO_CONTAINER_SPECS } from "@sidereal/content/cargo-containers";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import catalogue from "@sidereal/content/ship-components.v1.json";
import { ROOM_PROPS } from "@sidereal/content/ship-furniture";
import {
  comparisons,
  families,
  footprintLabel,
  sections,
  socketArea,
  socketOutline,
  projectedSocket,
  projectedGrid,
  sizeOf,
  dimensions,
  comparisonWidth,
} from "./component-families";
import { available, geometry, loadFiles } from "./library";

const models = families.flatMap((f) => f.models);
const group = (id: string) => families.find((f) => f.id === id)!.models;

it("groups every component once with its real size and socket, including cargo doors and single-size variants", () => {
  expect(models.map((m) => m.id).sort()).toEqual(
    catalogue.components.map((c) => c.id).sort(),
  );
  expect(sections.flatMap((s) => s.families)).toHaveLength(comparisons.length);
  for (const c of catalogue.components) {
    const row = models.find((m) => m.id === c.id)!;
    expect(sizeOf(row)).toBe(c.sizeClass);
    expect(row.grid?.mount).toBe(c.mount.sockets[0]);
  }
  expect(group("ion-drive").map(sizeOf)).toEqual(["SM", "MD", "LG", "XL"]);
  expect(group("ion-drive.salvaged")).toHaveLength(4);
  expect(group("armor-plate")).toHaveLength(4);
  expect(group("console")).toHaveLength(5);
  expect(group("cargo-door").map((m) => m.id)).toEqual([
    "cargo-door.2m",
    "cargo-door.4m",
    "cargo-door.6m",
  ]);
});

it("reserves whole half-metre cells around every draft furnishing", () => {
  const furniture = comparisons
    .filter((f) => f.id.startsWith("floor."))
    .flatMap((f) => f.models);
  expect(furniture).toHaveLength(ROOM_PROPS.length);
  for (const prop of ROOM_PROPS) {
    const row = furniture.find((r) =>
      r.id.endsWith("/prop.props_" + prop.source),
    )!;
    expect(row.grid).toEqual({
      width: Math.ceil(prop.size[0] * 2) / 2,
      depth: Math.ceil(prop.size[1] * 2) / 2,
      mount: "floor",
    });
    expect(row.name).toBe(prop.name);
    expect(row.kitId).toBe("prop.props_" + prop.source);
    expect(row.path).toBeTruthy();
  }
  expect(footprintLabel({ width: 0.625, depth: 0.625, mount: "floor" })).toBe(
    "≈0.391 SCU floor · 0.625 × 0.625 m",
  );
});

it("preserves raw measurements and one scale for each sheet even when a size is missing", () => {
  expect(
    comparisonWidth({
      empty: { url: "failed" },
      first: {
        url: "small",
        measure: { size: [1, 2.75, 1], frameWidth: 3.25 },
      },
      second: { url: "large", measure: { size: [4, 8.25, 4], frameWidth: 13 } },
    }),
  ).toBe(13);
  expect(
    dimensions({ size: [0.84375, 2.75, 1.0000002], frameWidth: 3.25 }),
  ).toBe("0.844 × 2.75 × 1 m");
  expect(comparisonWidth({})).toBe(1);
});

it("reads kit components locally ahead of independent files, keeping the original catalogue and fallback untouched", async () => {
  const bytes = Uint8Array.from(
    readFileSync(
      new URL(
        "../../../../assets/source/ship-kit/orbital-r001/orbital.kit.gz",
        import.meta.url,
      ),
    ),
  );
  const fallback = {
    files: new Map([["reactor.md", new Uint8Array([1, 2, 3])]]),
  };
  const source = await loadFiles(
    [new File([bytes], "orbital.kit.gz")],
    fallback,
  );
  const signal = new AbortController().signal;
  for (const row of models) {
    const expected = row.id.startsWith("reactor.")
      ? row.id
      : (row.category === "Propulsion" ? "drive." : "module.") + row.id;
    const piece = source.kit!.pieces.get(expected)!;
    expect(piece, expected).toBeDefined();
    expect(row.kitId).toBe(expected);
    expect(available(row, source)).toBe("Loaded");
    const asset = await geometry(row, source, signal);
    expect(asset?.bytes).toBe(piece.bytes);
    expect(asset?.maps).toBe(source.kit!.maps);
  }
  expect((await geometry(group("reactor")[1], fallback, signal))?.bytes).toBe(
    fallback.files.get("reactor.md"),
  );
  expect(available(group("ion-drive")[0], fallback)).toBe("Published");
});

it("keeps socket area independent of housing size and marks the correct mounting plane", () => {
  expect(socketArea({ width: 0.5, depth: 0.5 })).toBe("¼ SCU");
  expect(socketArea({ width: 1, depth: 0.5 })).toBe("½ SCU");
  const socket = group("ion-drive")[3].grid!;
  expect(socketArea(socket)).toBe("16 SCU");
  expect(socketOutline(socket)).toEqual([
    [-2, -2, 0],
    [2, -2, 0],
    [2, 2, 0],
    [-2, 2, 0],
  ]);
  expect(socketOutline({ mount: "edge", width: 2, depth: 1 })).toEqual([
    [-1, 0, 0],
    [1, 0, 0],
    [1, 0, 1],
    [-1, 0, 1],
  ]);
  expect(socketOutline({ mount: "interior", width: 2, depth: 1 })).toEqual([
    [-1, 0, -0.5],
    [1, 0, -0.5],
    [1, 0, 0.5],
    [-1, 0, 0.5],
  ]);
  const still = {
    size: [3, 6, 3] as [number, number, number],
    frameWidth: 4,
    outline: [
      [-0.5, 0.5],
      [0.5, -0.5],
    ] as [number, number][],
  };
  expect(projectedSocket(still, 8)).toBe("37.5,37.5 62.5,62.5");
  still.outline = [
    [-1, 1],
    [1, 1],
    [1, -1],
    [-1, -1],
  ];
  expect(
    projectedGrid(still, 8, { mount: "interior", width: 2, depth: 2 }),
  ).toBe("M50,25L50,75M25,50L75,50");
  expect(
    projectedGrid(still, 8, { mount: "floor", width: 0.5, depth: 0.5 }),
  ).toBeUndefined();
});

it("compares all stackable frames against their actual SCU envelope", () => {
  const freight = comparisons.filter((group) =>
    group.id.startsWith("freight."),
  );
  const specs = Object.values(CARGO_CONTAINER_SPECS).filter((s) => s.stackable);
  expect(freight.flatMap((group) => group.models)).toHaveLength(specs.length);
  for (const spec of specs) {
    const id = spec.freightKind === "dry" ? "freight.cases" : "freight.tanks";
    const model = freight
      .find((f) => f.id === id)
      ?.models.find((r) => r.id.endsWith("/" + spec.sizeClass));
    expect(model).toMatchObject({
      name: spec.displayName,
      grid: {
        width: spec.footprintCellsX,
        depth: spec.footprintCellsY,
        height: spec.heightM,
        mount: "floor",
        fits: true,
        measured: [spec.footprintCellsX, spec.footprintCellsY, spec.heightM],
      },
    });
  }
});
