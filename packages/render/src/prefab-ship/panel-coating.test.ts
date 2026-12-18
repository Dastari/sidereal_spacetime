import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import {
  PanelCoating,
  panelRole,
  panelVertices,
  weatherField,
} from "./panel-coating";

it("uses only authored structural ranges, even when furniture shares a PBR batch", () => {
  const roles = panelVertices(
    6,
    [2, 3, 5, 0, 1, 4],
    [
      { piece: "station.wall", indexStart: 0, indexCount: 3 },
      { piece: "station.shop", indexStart: 3, indexCount: 3 },
    ],
    "primary",
  );
  expect([...roles]).toEqual([0, 0, 2, 2, 0, 2]);
  expect(panelRole("wall.straight.1", "primary")).toBe(2);
  expect(panelRole("floor.square.plate", "deck")).toBe(1);
  expect(panelRole("station.floor", "deck")).toBe(1);
  expect(panelRole("station.wall", "emit_b")).toBe(0);
  expect(panelRole("station.wall", "glass_canopy")).toBe(0);
  expect(panelRole("prop.props_lounge.sofa", "primary")).toBe(0);
});

it("deposits repeatable noise without modifying the RGB panel data", () => {
  const field = () => {
    const bytes = new Uint8Array(128 * 128 * 4).fill(65);
    weatherField(bytes, 128);
    return bytes;
  };
  const result = field();
  expect(result.every((v, i) => i % 4 === 3 || v === 65)).toBe(true);
  expect(new Set(result.filter((_, i) => i % 4 === 3)).size).toBeGreaterThan(
    100,
  );
  expect(result).toEqual(field());
});

it("updates surface wear on the bound coating without replacing its sampler or geometry", () => {
  const engine = new NullEngine();
  try {
    const material = new PBRMaterial("primary", new Scene(engine));
    const finish = { floor: 3, wall: 4, wear: 0 };
    const map = {} as RawTexture;
    const plugin = new PanelCoating(material, finish, map);
    const buffer = { updateFloat4: vi.fn(), setTexture: vi.fn() };
    for (const wear of [0, 0.46, 1]) {
      finish.wear = wear;
      plugin.bindForSubMesh(buffer as unknown as UniformBuffer);
      expect(buffer.updateFloat4).toHaveBeenLastCalledWith(
        "panelFinish",
        3,
        12,
        wear,
        0,
      );
      expect(buffer.setTexture).toHaveBeenLastCalledWith("panelMask", map);
    }
    for (const lang of [ShaderLanguage.GLSL, ShaderLanguage.WGSL]) {
      expect(
        plugin.getCustomCode("fragment", lang)
          ?.CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS,
      ).toContain("plateResponse");
      expect(
        plugin.getCustomCode("vertex", lang)?.CUSTOM_VERTEX_MAIN_END,
      ).toContain("positionUpdated");
    }
  } finally {
    engine.dispose();
  }
});
