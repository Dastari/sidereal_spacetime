import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";

const loadContainerMock = vi.hoisted(() => vi.fn());
vi.mock("@babylonjs/core/Loading/sceneLoader", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@babylonjs/core/Loading/sceneLoader")
    >();
  return {
    ...actual,
    LoadAssetContainerAsync: loadContainerMock,
  };
});

import {
  loadGlbGeometry,
  loadJsonOnce,
  loadPreverifiedOwnedGlbGeometry,
} from "./glb-library";

const FAKE_GLB_BYTES = new Uint8Array([
  0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00, 0x0c, 0x00, 0x00, 0x00,
]);

function fakeContainer(scene: Scene) {
  const mesh = CreateBox("glb-box", {}, scene);
  return {
    meshes: [mesh],
    dispose: vi.fn(() => mesh.dispose()),
  };
}

describe("glb-library promise cache eviction", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    loadContainerMock.mockReset();
  });

  it("evicts rejected manifest fetches and retries cleanly while caching 200 and 404 results", async () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    try {
      const fetchMock = vi
        .fn()
        // 1st attempt: transient network error -> must evict
        .mockRejectedValueOnce(new Error("network offline"))
        // 2nd attempt: transient 503 -> must evict
        .mockResolvedValueOnce({ ok: false, status: 503 })
        // 3rd attempt: corrupted JSON parse error -> must evict
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.reject(new SyntaxError("truncated json")),
        })
        // 4th attempt: succeeds and stays cached
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ version: 42 }),
        });
      vi.stubGlobal("fetch", fetchMock);

      expect(await loadJsonOnce(scene, "/assets/kit/manifest.json")).toBeNull();
      expect(await loadJsonOnce(scene, "/assets/kit/manifest.json")).toBeNull();
      expect(await loadJsonOnce(scene, "/assets/kit/manifest.json")).toBeNull();
      expect(
        await loadJsonOnce<{ version: number }>(
          scene,
          "/assets/kit/manifest.json",
        ),
      ).toEqual({ version: 42 });
      // Cached on 5th call (no additional fetch).
      expect(
        await loadJsonOnce<{ version: number }>(
          scene,
          "/assets/kit/manifest.json",
        ),
      ).toEqual({ version: 42 });
      expect(fetchMock).toHaveBeenCalledTimes(4);

      // Definitive 404 stays cached without re-fetching.
      fetchMock.mockResolvedValueOnce({ ok: false, status: 404 });
      expect(await loadJsonOnce(scene, "/assets/kit/missing.json")).toBeNull();
      expect(await loadJsonOnce(scene, "/assets/kit/missing.json")).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(5);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("evicts failed GLB fetch and decode promises so subsequent retries recover", async () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    try {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const fetchMock = vi
        .fn()
        // 1st attempt: network error -> evicts both file and geometry caches
        .mockRejectedValueOnce(new Error("connection reset"))
        // 2nd attempt: transient 503 -> evicts both file and geometry caches
        .mockResolvedValueOnce({ ok: false, status: 503 })
        // 3rd attempt: valid GLB bytes (used for decode failure + subsequent retry)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          arrayBuffer: () => Promise.resolve(FAKE_GLB_BYTES.buffer.slice(0)),
        });
      vi.stubGlobal("fetch", fetchMock);

      loadContainerMock
        // 3rd attempt: transient decode error -> evicts geometry cache
        .mockRejectedValueOnce(new Error("transient gltf decode error"))
        // 4th attempt: decodes cleanly
        .mockImplementationOnce(async () => fakeContainer(scene) as never);

      expect(await loadGlbGeometry(scene, "/assets/ship/part.glb")).toBeNull();
      expect(await loadGlbGeometry(scene, "/assets/ship/part.glb")).toBeNull();
      expect(await loadGlbGeometry(scene, "/assets/ship/part.glb")).toBeNull();

      const recovered = await loadGlbGeometry(scene, "/assets/ship/part.glb");
      expect(recovered).not.toBeNull();
      expect(recovered!.triangles).toBeGreaterThan(0);

      // Cached after recovery (no extra fetch or decode).
      const cached = await loadGlbGeometry(scene, "/assets/ship/part.glb");
      expect(cached).toBe(recovered);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(loadContainerMock).toHaveBeenCalledTimes(2);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("evicts rejected preverified owned GLB decode promises for clean retry", async () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    try {
      const sha = "a".repeat(64);
      loadContainerMock
        .mockRejectedValueOnce(new Error("decode interrupted"))
        .mockImplementationOnce(async () => fakeContainer(scene) as never);

      await expect(
        loadPreverifiedOwnedGlbGeometry(
          scene,
          "/assets/ship/verified.glb",
          FAKE_GLB_BYTES,
          sha,
        ),
      ).rejects.toThrow("decode interrupted");

      const recovered = await loadPreverifiedOwnedGlbGeometry(
        scene,
        "/assets/ship/verified.glb",
        FAKE_GLB_BYTES,
        sha,
      );
      expect(recovered.triangles).toBeGreaterThan(0);
      expect(loadContainerMock).toHaveBeenCalledTimes(2);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
