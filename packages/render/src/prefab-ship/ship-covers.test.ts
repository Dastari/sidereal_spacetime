import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { coverKindOf, SHIP_COVERS } from "@sidereal/content/ship-covers";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { afterEach, expect, it, vi } from "vitest";
import { fleetAsset } from "./fleet-test-assets";
import manifest from "./part-covers.json";
import { createShipCovers, placeShipCovers } from "./ship-covers";

const runtime = fileURLToPath(
  new URL("../../../../assets/runtime/", import.meta.url),
);
const ALL = SHIP_COVERS.map((c) => c.kind).join(",");
const catalog = defaultPrefabComponentCatalog();
const wren = PREFAB_SHIPS.find((d) => d.id === "fed.s.wren")!;
const engines: NullEngine[] = [];
let fetched: string[] = [];
function setup(broken?: { on: boolean }) {
  fetched = [];
  vi.stubGlobal("fetch", async (url: string) => {
    fetched.push(url);
    if (url.startsWith("/assets/ship-components/fleet/"))
      return fleetAsset(url);
    if (broken?.on) return new Response(null, { status: 503 });
    return new Response(
      new Uint8Array(readFileSync(runtime + url.slice("/assets/".length))),
    );
  });
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  return { scene, root: new TransformNode("ship", scene) };
}
afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
  vi.unstubAllGlobals();
});

it("has a model for every part that a cover is for", () => {
  expect(manifest.pieces.map((p) => p.part).sort()).toEqual(
    SHIP_COVERS.flatMap((c) => c.parts).sort(),
  );
});

it("puts one cover over each part, where the part is, on every ship", async () => {
  setup();
  for (const doc of PREFAB_SHIPS) {
    const plan = await placeShipCovers(doc, catalog, ALL);
    const expected = doc.mounts.filter((m) => coverKindOf(m.component));
    expect(
      plan.instances.map((r) => r.object.split(":")[1]).sort(),
      doc.id,
    ).toEqual(expected.map((m) => m.id).sort());
    for (const row of plan.instances)
      expect(row.piece.replace(/^(drive|module)\./, ""), doc.id).toBe(
        expected.find((m) => m.id === row.object.split(":")[1])!.component,
      );
  }
});

it("comes and goes with the list, in the colours of the ship, in both views", async () => {
  const { scene, root } = setup();
  const seen: number[] = [];
  const covers = createShipCovers(scene, root, wren, catalog, {
    view: "deck",
    onMeshes: (meshes) => seen.push(meshes.length),
  });
  expect(covers.set("")).toBe(false);
  expect(fetched).toEqual([]);
  expect(covers.set("engines")).toBe(false);
  await vi.waitFor(() => expect(covers.set("engines")).toBe(true));
  // Said once.
  expect(covers.set("engines")).toBe(false);
  expect(fetched.some((url) => url.includes("/covers-r001/rcs."))).toBe(false);
  const shown = () => covers.meshes().filter((m) => m.isEnabled());
  expect(seen).toEqual([covers.meshes().length]);
  const deck = shown();
  expect(deck.length).toBeGreaterThan(0);
  covers.setView("flight");
  expect(shown().length).toBeGreaterThan(0);
  expect(shown().some((m) => deck.includes(m))).toBe(false);
  covers.setEnabled(false);
  expect(shown()).toEqual([]);
  covers.setEnabled(true);
  for (const mesh of covers.meshes()) {
    expect(mesh.isPickable).toBe(false);
    const material = mesh.material as PBRMaterial;
    expect(material.emissiveColor.toLuminance()).toBe(0);
    if (material.name === "metal")
      expect(material.albedoColor.asArray()).toEqual([
        ...SHIP_THEMES[wren.theme].slots.metal.colour,
      ]);
  }
  expect(covers.set("")).toBe(true);
  expect(covers.meshes()).toEqual([]);
  expect(scene.meshes).toEqual([]);

  // Taken off before the models have come: nothing appears.
  covers.set("engines");
  covers.set("");
  await new Promise((done) => setTimeout(done, 300));
  expect(scene.meshes).toEqual([]);
  covers.dispose();
});

it("a ship without a cover model stays as it is, and says so", async () => {
  const { scene, root } = setup({ on: true });
  const errors: unknown[] = [];
  // Another part than above: loaded models are shared by all ships.
  const doc = PREFAB_SHIPS.find((d) =>
    d.mounts.some((m) => m.component === "sensor-dish.lg"),
  )!;
  vi.resetModules();
  const fresh = await import("./ship-covers");
  const covers = fresh.createShipCovers(scene, root, doc, catalog, {
    onError: (error) => errors.push(error),
  });
  covers.set("dishes");
  await vi.waitFor(() => expect(errors).toHaveLength(1));
  expect(covers.set("dishes")).toBe(false);
  expect(scene.meshes).toEqual([]);
  covers.dispose();
});
