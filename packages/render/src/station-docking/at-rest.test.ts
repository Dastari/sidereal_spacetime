import "@babylonjs/loaders/glTF";
import { existsSync, readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { STATION_PLANS } from "@sidereal/content/station-plan";
import { shipBerths } from "@sidereal/sim/station-docking";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hasPackedLight, lightOf } from "../compact-geometry";
import { fleetAsset } from "../prefab-ship/fleet-test-assets";
import { sourceOf } from "../station/joined";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import { createStationDockingView, type StationDockingState } from "./index";

const runtime = (path: string) =>
  new URL(`../../../../assets/runtime/${path}`, import.meta.url);
const kit = createStationKit(
  ["structure", "docks"].flatMap((group) => {
    const file = readFileSync(runtime(`station/kit-r001/${group}.glb`));
    return readStationKitFile(
      file.buffer.slice(
        file.byteOffset,
        file.byteOffset + file.byteLength,
      ) as ArrayBuffer,
    );
  }),
);
let clock = 0;
beforeEach(() => {
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  // Without a graphics card no texture is ever ready.
  vi.spyOn(Mesh.prototype, "isReady").mockReturnValue(true);
  vi.stubGlobal("fetch", async (url: string) => {
    const file = runtime(url.replace(/^\/assets\//, ""));
    return existsSync(file)
      ? new Response(readFileSync(file))
      : fleetAsset(url);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const drawn = (scene: Scene) =>
  scene.meshes.filter(
    (m) => m.isEnabled() && m.isVisible && m.layerMask && m.getTotalIndices(),
  );
const draws = (meshes: readonly AbstractMesh[]) =>
  new Set(meshes.map(sourceOf)).size;
/** How much there is of each paint and its light in every cube of a metre. */
function spots(meshes: readonly AbstractMesh[]) {
  const out = new Map<string, number>(),
    at = new Vector3();
  for (const mesh of meshes) {
    if (mesh.material?.needAlphaBlendingForMesh(mesh)) continue;
    const source = sourceOf(mesh);
    if (source.hasThinInstances) continue;
    const points = source.getVerticesData("position")!,
      paint =
        source.getVerticesData("uv2") ?? source.getVerticesData("uv") ?? [],
      light = lightOf(source),
      packed = hasPackedLight(source),
      place: Matrix = mesh.computeWorldMatrix(true);
    for (const p of source.getIndices()!) {
      Vector3.TransformCoordinatesFromFloatsToRef(
        points[p * 3]!,
        points[p * 3 + 1]!,
        points[p * 3 + 2]!,
        place,
        at,
      );
      const key = [
        ...at.asArray().map(Math.round),
        Math.round((paint[p * 2] ?? 0) * 512),
        mesh.material!.uniqueId,
        // A material reads its light in one form only.
        packed,
      ].join();
      out.set(key, (out.get(key) ?? 0) + 1 + (light?.[p * 4] ?? 0));
    }
  }
  return out;
}
function expectSame(is: Map<string, number>, was: Map<string, number>) {
  let off = 0,
    all = 0;
  for (const key of new Set([...was.keys(), ...is.keys()])) {
    off += Math.abs((was.get(key) ?? 0) - (is.get(key) ?? 0));
    all += was.get(key) ?? 0;
  }
  expect(all).toBeGreaterThan(5000);
  // Only corners that lie on the edge of a cube may fall to the other side.
  expect(off / all).toBeLessThan(0.02);
}

it.each(STATION_PLANS.map((plan) => [`${plan.id}@${plan.revision}`, plan]))(
  "draws the quiet docks and guns of %s with a few draws, in the same places",
  async (_, plan) => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      camera = new FreeCamera("camera", new Vector3(0, 600, 0), scene);
    camera.setTarget(Vector3.Zero());
    camera.maxZ = 5000;
    const view = createStationDockingView(scene, () => Promise.resolve(kit)),
      origin = { x: 0, y: 0 };
    let now: StationDockingState = {
      revision: "quiet",
      stationId: "k",
      plan,
      factionId: "federation",
      pose: { x: 30, y: -20, heading: 0.4 },
      traffic: { taken: new Set(), closed: new Set() },
      ships: [],
      inside: false,
    };
    const run = async (seconds: number) => {
      for (const end = clock + seconds * 1000; clock < end; clock += 100) {
        view.update(now, origin, clock / 1000);
        scene.render();
        await new Promise((done) => setTimeout(done));
      }
    };
    await run(0.8);
    await vi.waitUntil(
      () => scene.getMeshByName("dock-crane.rope") || !plan.cargoBays?.length,
      20_000,
    );
    await run(0.2);
    const before = drawn(scene),
      was = spots(before);
    expect(before.some((m) => m.name.endsWith(":joined"))).toBe(false);
    await run(8);
    const after = drawn(scene);
    // Lights, floating lamps, glass, the crane's lamp and one for each of docks, crane and guns.
    // One more for the gates when they open for the ship and the docks do not (#2558).
    expect(draws(after)).toBeLessThanOrEqual(Math.min(8, draws(before) - 2));
    expectSame(spots(after), was);

    // A ship docks: the arms and the walkway go out and are drawn wherever they are.
    const berth = shipBerths(plan).find(({ kind }) => kind === "collar");
    if (berth) {
      now = {
        ...now,
        revision: "clamping",
        ships: [
          { berthId: berth.id, phase: "clamping", collarM: 6, shiftM: 0 },
        ],
      };
      await run(1);
      const names = drawn(scene).map((m) => m.name);
      expect(names.some((n) => n.startsWith(`collar-${berth.id}-arm-0`))).toBe(
        true,
      );
    }
    view.dispose();
    engine.dispose();
  },
  60_000,
);
