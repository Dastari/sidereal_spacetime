import * as library from "./glb-library";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { shipLogicModel } from "@sidereal/sim/ship-logic-model";
import { hasHood, plainHullButton } from "@sidereal/sim/structure/from-ship";
import {
  createExteriorPanelLibrary,
  createLogicPanels,
  panelMatrix,
} from "./logic-panels";

test("the housing behind a loaded button shares its winding and still faces out", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const doc = prefabById("fed.s.wren")!,
    catalog = defaultPrefabComponentCatalog(),
    root = new TransformNode("ship", scene),
    primitive = library.extractGlbPrimitive(CreateBox("body", {}, scene))!,
    load = vi.spyOn(library, "loadGlbGeometry").mockResolvedValue({
      url: "button.glb",
      primitives: [primitive],
      triangles: primitive.triangles,
      bounds: primitive.bounds,
    });
  try {
    const panels = createLogicPanels(scene, root, doc, catalog);
    await vi.waitFor(() => expect(panels.meshes()).toHaveLength(2));
    const [body, housing] = panels.meshes();
    expect(housing!.sideOrientation).toBe(body!.sideOrientation);
    const standIn = createLogicPanels(scene, root, doc, catalog, doc.theme, {
      url: null,
    })
      .meshes()
      .at(-1)!;
    expect(housing!.getVerticesData("position")).toEqual(
      standIn.getVerticesData("position"),
    );
    expect(housing!.getVerticesData("normal")).toEqual(
      standIn.getVerticesData("normal"),
    );
    const original = standIn.getIndices()!,
      now = housing!.getIndices()!;
    expect(now).toHaveLength(original.length);
    for (let i = 0; i < original.length; i += 3)
      expect([now[i], now[i + 1], now[i + 2]]).toEqual([
        original[i],
        original[i + 2],
        original[i + 1],
      ]);
  } finally {
    load.mockRestore();
    engine.dispose();
  }
});

test("fleet panels share exterior geometry but isolate state, transforms and removal", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const a = new TransformNode("a", scene),
      b = new TransformNode("b", scene);
    const doc = prefabById("fed.s.wren")!,
      catalog = defaultPrefabComponentCatalog();
    const panels = shipLogicModel(doc, catalog)!.panels;
    const exterior = panels.filter((p) => p.side === "exterior");
    expect(exterior).toHaveLength(1);
    expect(panels.length).toBeGreaterThan(exterior.length);
    const library = createExteriorPanelLibrary(scene, null);
    const first = library.attach(a, doc, catalog);
    const second = library.attach(b, doc, catalog);
    const id = exterior[0].deviceId;
    first.update(new Map([[id, { light: "red" }]]));
    second.update(new Map([[id, { light: "green" }]]));
    const light = (root: TransformNode) =>
      root
        .getChildMeshes()
        .filter((m) => m.isEnabled() && m.name.startsWith("logic-light"))
        .map((m) => m.name.split(":").pop());
    expect(light(a)).toEqual(["red"]);
    expect(light(b)).toEqual(["green"]);
    const source = (root: TransformNode) =>
      (root.getChildMeshes()[0] as InstancedMesh).sourceMesh;
    const mesh = source(a);
    expect(mesh.isVisible).toBe(false);
    expect(source(b)).toBe(mesh);
    expect(a.getChildMeshes()[0].alwaysSelectAsActiveMesh).toBe(false);
    b.position.x = 30;
    expect(b.getChildMeshes()[0].computeWorldMatrix(true).m[12]).toBeCloseTo(
      30 + panelMatrix(exterior[0])[12],
    );
    first.dispose();
    expect(a.getChildMeshes()).toHaveLength(0);
    expect(mesh.isDisposed()).toBe(false);
    second.update(undefined);
    expect(light(b)).toEqual(["off"]);
    second.dispose();
    library.dispose();
    expect(mesh.isDisposed()).toBe(true);
  } finally {
    engine.dispose();
  }
});

test("lamps that no button shows have copies too, so that their shader is built ahead", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      panels = createLogicPanels(
        scene,
        new TransformNode("ship", scene),
        prefabById("fed.s.wren")!,
        defaultPrefabComponentCatalog(),
        undefined,
        { url: null },
      ),
      hidden = panels.meshes().filter((mesh) => !mesh.isEnabled());
    expect(hidden.length).toBeGreaterThan(0);
    expect(hidden.every((mesh) => mesh.hasThinInstances)).toBe(true);
  } finally {
    engine.dispose();
  }
});

test("Bastion hall switch clears the amber lamp without moving the airlock controls", () => {
  const doc = prefabById("fed.l.bastion")!;
  const { panels } = shipLogicModel(doc, defaultPrefabComponentCatalog())!;
  const hall = panels.find((p) => p.deviceId === "btn-hall")!;
  const shell = panels.find((p) => p.deviceId === "btn-lock-out")!;
  // GLB panel half-height and underside of the lamp surround above the deck.
  expect(panelMatrix(hall)[13] + 0.18).toBeLessThan(0.1875 + 1.16);
  expect(panelMatrix(shell)[13]).toBeCloseTo(0.1875 + 1.25);
  expect(panelMatrix(hall).slice(12, 15)).toEqual([
    hall.surface[0],
    0.1875 + 0.95,
    -hall.surface[1],
  ]);
});

test("the button of a fighter ends below the edge that its hood lifts from", () => {
  const fighter = prefabById("fed.xs.fighter-plan")!,
    [button] = shipLogicModel(
      fighter,
      defaultPrefabComponentCatalog(),
    )!.panels.filter(({ side }) => side === "exterior");
  expect(hasHood(fighter)).toBe(true);
  // Its plate is 0.36 m high; the edge of the tub is 17 texels over the deck.
  expect(
    panelMatrix(button, 0, plainHullButton(fighter).height)[13] + 0.18,
  ).toBeLessThan(17 / 16);
});
