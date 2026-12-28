import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { canAppear, createAppearFades } from "../appear-fade";
import { definesThatMatter } from "../shader-defines";
import { createViewCalm, HOLD_MS } from "../view-calm";
import { createPlanetShadows } from "./planet-shadows";

test("a crossing between light variants defers the next link and resumes one per frame", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 0;
  const links: number[] = [];
  const shadows = createPlanetShadows(scene, () => frame === 2 || frame === 3);
  try {
    shadows.setPrimaryLight(new DirectionalLight("sun", Vector3.Down(), scene));
    const hull = CreateBox("visible hull", {}, scene);
    const dirty = vi.spyOn(hull, "_markSubMeshesAsLightDirty");
    const mesh = CreateBox("coast", {}, scene);
    mesh.metadata = { planetShadow: { cast: false } };
    const material = new PBRMaterial("beach", scene);
    mesh.material = material;
    vi.spyOn(material, "forceCompilationAsync").mockImplementation(async () => {
      links.push(frame);
    });
    await shadows.prepare(mesh, async () => {
      frame++;
      if (frame === 1)
        expect(
          scene.textures.some((t) => t.name.includes("planet-preparation-key")),
        ).toBe(false);
    });
    expect(links).toEqual([1, 4, 5]);
    expect(dirty).not.toHaveBeenCalled();
  } finally {
    shadows.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("prepares the very shader that the planet is drawn with, fade included", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  createAppearFades(scene);
  const shadows = createPlanetShadows(scene);
  try {
    shadows.setPrimaryLight(new DirectionalLight("sun", Vector3.Down(), scene));
    const root = canAppear(new TransformNode("planet", scene)),
      mesh = CreateBox("ground", {}, scene),
      material = new PBRMaterial("ground", scene);
    mesh.parent = root;
    mesh.metadata = { role: "planet", planetShadow: { cast: false } };
    mesh.material = material;
    const shader = (of: AbstractMesh) => {
      material.isReadyForSubMesh(of, of.subMeshes[0]!);
      return definesThatMatter(of.subMeshes[0]!.effect!.defines);
    };
    const made: string[] = [];
    vi.spyOn(material, "forceCompilationAsync").mockImplementation(
      async (of) => void made.push(shader(of)),
    );
    await shadows.prepare(mesh, async () => {});
    expect(shader(mesh)).toMatch(/\bAPPEARS\b/);
    expect(made[0]).toBe(shader(mesh));
  } finally {
    shadows.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("WebGL checks for fresh volleys between planet links, then resumes after quiet", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const calm = createViewCalm(scene),
    shadows = createPlanetShadows(scene);
  let time = 0;
  const now = vi.spyOn(performance, "now").mockImplementation(() => time);
  try {
    shadows.setPrimaryLight(new DirectionalLight("sun", Vector3.Down(), scene));
    const mesh = CreateBox("planet", {}, scene);
    mesh.metadata = { planetShadow: { cast: false } };
    const material = new PBRMaterial("ground", scene);
    mesh.material = material;
    const links: number[] = [];
    vi.spyOn(material, "forceCompilationAsync").mockImplementation(async () => {
      links.push(time);
    });
    await shadows.prepare(mesh, async () => {
      time += 1000;
      calm(time, ["helm"], time === 2000 || time === 4000);
      if (time > 15000) throw Error("Planet never resumed");
    });
    expect(links).toEqual([1000, 4000 + HOLD_MS, 5000 + HOLD_MS]);
  } finally {
    now.mockRestore();
    shadows.dispose();
    scene.dispose();
    engine.dispose();
  }
});
