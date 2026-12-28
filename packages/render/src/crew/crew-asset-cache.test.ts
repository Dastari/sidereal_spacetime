import { afterEach, describe, expect, it, vi } from "vitest";
import { Scene } from "@babylonjs/core/scene";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import {
  sharedCrewContainer,
  instantiateSharedCrewBody,
} from "./crew-asset-cache";

const engines: NullEngine[] = [];
function scene() {
  const engine = new NullEngine();
  engines.push(engine);
  return new Scene(engine);
}
afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
  vi.restoreAllMocks();
});
describe("shared crew source", () => {
  it("a failed load may be retried by the next caller", async () => {
    const load = vi
      .spyOn(SceneLoader, "LoadAssetContainerAsync")
      .mockRejectedValue(new Error("parse failed"));
    const s = scene();
    await expect(sharedCrewContainer(s, "body.glb")).rejects.toThrow();
    await expect(sharedCrewContainer(s, "body.glb")).rejects.toThrow();
    expect(load).toHaveBeenCalledTimes(2);
  });
  it("independent actor clones survive another actor's cancellation and own separate materials", async () => {
    const s = scene();
    const source = new AssetContainer(s);
    const mesh = MeshBuilder.CreateBox("body", {}, s);
    mesh.material = new StandardMaterial("body-material", s);
    source.meshes.push(mesh);
    source.rootNodes.push(mesh);
    source.materials.push(mesh.material);
    source.removeAllFromScene();
    vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockResolvedValue(source);
    const first = await instantiateSharedCrewBody(s, "body.glb");
    const second = await instantiateSharedCrewBody(s, "body.glb");
    expect(first.meshes[0]).not.toBe(second.meshes[0]);
    expect(first.materials[0]).not.toBe(second.materials[0]);
    first.dispose();
    expect(second.meshes[0].isDisposed()).toBe(false);
    expect(source.meshes[0].isDisposed()).toBe(false);
    second.dispose();
  });
});

it("keeps one body download for the entry and world engines, with separate scene resources", async () => {
  const { CREW_STUDY, crewStudyUrl } =
    await import("@sidereal/content/crew-study");
  const url = crewStudyUrl(CREW_STUDY.body.file);
  const download = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
  vi.stubGlobal("window", {});
  vi.stubGlobal("fetch", download);
  try {
    const a = scene(),
      b = scene();
    const parse = vi
      .spyOn(SceneLoader, "LoadAssetContainerAsync")
      .mockResolvedValueOnce(new AssetContainer(a))
      .mockResolvedValueOnce(new AssetContainer(b));
    const [entry, game] = await Promise.all([
      sharedCrewContainer(a, url),
      sharedCrewContainer(b, url),
    ]);
    expect(entry).not.toBe(game);
    expect(download).toHaveBeenCalledTimes(1);
    expect(parse.mock.calls[0][1]).toBe(parse.mock.calls[1][1]);
  } finally {
    vi.unstubAllGlobals();
  }
});
