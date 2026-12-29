import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { expect, test, vi } from "vitest";
import paints from "../station-kit/paints.json";
import {
  STATION_PAINT_SET_ROW,
  STATION_PALETTE_COLUMNS,
  STATION_SLOTS,
} from "./geometry";
import { createStationMaterials } from "./materials";
import {
  buildStationPaintTables,
  STATION_TABLE_BLOCK_BYTES,
} from "./paint-tables";

test("a failing screen dims twice on weak mains without repainting the walls", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const sets = [
    { ...paints.factions.federation, picture: true },
    { ...paints.factions.federation, steady: true },
  ];
  const { solid, sag } = createStationMaterials(scene, KEYSTONE_PLAN, sets),
    source = buildStationPaintTables(KEYSTONE_PLAN, sets),
    paint = vi.spyOn(solid.albedoTexture as RawTexture, "update"),
    lamps = vi.spyOn(solid.emissiveTexture as RawTexture, "update");
  const row = STATION_PALETTE_COLUMNS * 4,
    screen =
      STATION_TABLE_BLOCK_BYTES +
      STATION_PAINT_SET_ROW * row +
      STATION_SLOTS.indexOf("emit_a") * 4;
  sag(new Map(), 0.57, 1, 0.4);
  const colors = paint.mock.lastCall![0] as Uint8Array,
    powered = Math.floor(source.emissive[screen]! * 0.57 ** (1 / 1.6));
  expect(powered).toBeGreaterThan(0);
  expect(colors[0]).toBe(
    Math.floor(source.albedo[0]! * (1 - 0.35 * 0.6) ** (1 / 2.2)),
  );
  expect((lamps.mock.lastCall![0] as Uint8Array)[screen]).toBe(powered);
  sag(new Map(), 0.57, 0.36, 0.4);
  sag(new Map(), 0.57, 0.36, 0.4);
  expect(paint).toHaveBeenCalledTimes(1);
  expect(lamps).toHaveBeenCalledTimes(2);
  const light = lamps.mock.lastCall![0] as Uint8Array;
  expect(light[screen]).toBe(Math.floor(powered * 0.36 ** (1 / 1.6)));
  expect(light[screen + row]).toBe(source.emissive[screen + row]);
  expect(colors[screen + 3]).toBe(source.albedo[screen + 3]);
  sag(new Map(), 1);
  expect(
    (paint.mock.lastCall![0] as Uint8Array).every(
      (v, i) => v === source.albedo[i],
    ),
  ).toBe(true);
  expect(
    (lamps.mock.lastCall![0] as Uint8Array).every(
      (v, i) => v === source.emissive[i],
    ),
  ).toBe(true);
  engine.dispose();
});

test("station solid, clear and shade materials opt into static-material resting", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const { solid, clear, shade } = createStationMaterials(scene, KEYSTONE_PLAN);
  for (const material of [solid, clear, shade]) {
    expect(
      (material.metadata as Record<string, unknown> | undefined)?.rests,
      material.name,
    ).toBe(true);
  }
  engine.dispose();
});
