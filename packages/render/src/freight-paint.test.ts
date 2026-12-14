import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { readFileSync } from "node:fs";
import { it, expect, afterEach } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { SHIP_THEME_IDS } from "@sidereal/content/ship-prefab";
import {
  freightChannels,
  freightPaintKey,
} from "@sidereal/content/freight-paint";
import { channelFor, type Dye } from "./atlas-paint";
import {
  freightMaterial,
  finishFreight,
  freightFinishKey,
  materialAssignments,
} from "./freight-paint";
import hashes from "./freight-hashes.json";
import "./gltf2-loader";

let engine: NullEngine;
afterEach(() => engine?.dispose());

it("maps the six authored roles independently and can restore any channel or the whole model", () => {
  const names = materialAssignments(freightMaterial);
  expect(names.map(channelFor)).toEqual(freightChannels);
  expect(materialAssignments("glass")).toEqual(["glass"]);
  expect(freightPaintKey()).toBe("");
  for (const theme of SHIP_THEME_IDS) {
    const key = freightPaintKey(theme);
    const swatches = key.split("/");
    const dye = Object.fromEntries(
      freightChannels.map((k, i) => [k, swatches[i]]),
    ) as Dye;
    const finish = { dye, original: false, mapping: {} };
    expect(freightFinishKey(finish)).toBe(key);
    expect(freightFinishKey({ ...finish, original: true })).toBe("");
    expect(
      freightFinishKey({
        ...finish,
        mapping: { [names[1]]: "original", [names[3]]: "primary" },
      }).split("/"),
    ).toEqual([
      swatches[0],
      "",
      swatches[2],
      swatches[0],
      swatches[4],
      swatches[5],
      swatches[2],
    ]);
  }
});

it("retains protected and partially painted surfaces, including scuffs and contact shade", () => {
  engine = new NullEngine();
  const scene = new Scene(engine);
  const mesh = new Mesh("paint", scene);
  const material = new PBRMaterial(freightMaterial, scene);
  mesh.material = material;
  const rgb = [0.2, 0.4, 0.6, 1];
  mesh.setVerticesData("position", new Float32Array(18));
  mesh.setVerticesData(
    "color",
    Float32Array.from(Array(6).fill(rgb).flat()),
    false,
    4,
  );
  mesh.setVerticesData("uv", [0, 0, 1, 0, 1, 0.5, 2.125, 0, 3, 0, 4, 0]);
  finishFreight(mesh, "#ffffff/#000000/#ffffff///");
  const result = Array.from(mesh.getVerticesData("color")!);
  expect(result.slice(0, 4)).toEqual(Array.from(new Float32Array(rgb)));
  expect(result.slice(4, 8)).toEqual([1, 1, 1, 1]);
  expect(result[8]).toBeCloseTo(0.214, 3);
  expect(result[12]).toBeGreaterThan(0);
  expect(result[12]).toBeLessThan(0.02);
  expect(result[16]).toBeCloseTo(0.38, 1);
  expect(result[19]).toBe(1);
  expect(result.slice(20)).toEqual(result.slice(0, 4));
});

it("paints every verified design once, keeping the original silhouette and warning detail", async () => {
  engine = new NullEngine();
  const scene = new Scene(engine);
  for (const kind of Object.keys(hashes)) {
    const bytes = new Uint8Array(
      readFileSync(
        new URL(
          "../../../assets/runtime/ship-objects/freight-r001/" + kind + ".glb",
          import.meta.url,
        ),
      ),
    );
    const asset = await LoadAssetContainerAsync(bytes, scene, {
      pluginExtension: ".glb",
    });
    const meshes = asset.meshes.filter(
      (m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0,
    );
    expect(meshes).toHaveLength(1);
    const [mesh] = meshes;
    expect(mesh.material?.name).toBe(freightMaterial);
    const pos = mesh.getVertexBuffer("position");
    const factory = mesh.getVerticesData("color", false, true)!;
    const uv = mesh.getVerticesData("uv")!;
    const stride = mesh.getVertexBuffer("color")!.getSize();
    finishFreight(mesh, freightPaintKey("riftjack"));
    const after = mesh.getVerticesData("color")!;
    const changed = new Set<number>();
    let protectedCount = 0,
      protectedDelta = 0;
    for (let i = 0; i < mesh.getTotalVertices(); i++) {
      const channel = Math.floor(uv[i * 2]);
      if (channel === 0) protectedCount++;
      for (let j = i * stride; j < i * stride + 3; j++) {
        if (!Number.isFinite(after[j])) throw Error("Invalid shade in " + kind);
        if (factory[j] !== after[j]) {
          changed.add(channel);
          if (channel === 0) protectedDelta++;
        }
      }
    }
    expect(changed, kind).toEqual(new Set([1, 2, 3, 4, 5, 6, 7]));
    expect(protectedCount).toBeGreaterThan(0);
    expect(protectedDelta).toBe(0);
    expect(mesh.getVertexBuffer("position")).toBe(pos);
    expect(mesh.getVertexBuffer("uv")).toBeFalsy();
    const painted = mesh.getVertexBuffer("color");
    finishFreight(mesh, freightPaintKey("industrial"));
    expect(mesh.getVertexBuffer("color")).toBe(painted);
    asset.dispose();
  }
});
