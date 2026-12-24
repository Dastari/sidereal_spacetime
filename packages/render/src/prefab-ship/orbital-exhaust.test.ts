import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { readWayfarerAuthoredStudy } from "@sidereal/content/wayfarer-authored-study";
import { dressShip } from "@sidereal/sim/ship-dresser";
import { expect, it, vi } from "vitest";
import type { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { playback } from "../orbital-motion";
import { authoredTemplatePropulsion } from "./authored-template-propulsion";
import { orbitalExhaust, orbitalNozzles } from "./orbital-exhaust";

const load = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(
        `../../../../assets/runtime/ship-study/wayfarer-authored-r001/${name}.json`,
        import.meta.url,
      ),
      "utf8",
    ),
  );
const study = readWayfarerAuthoredStudy(
  load("manifest"),
  load("layout"),
  load("descriptor"),
);
const catalog = defaultPrefabComponentCatalog();
const doc = prefabById("fed.m.crest")!;
const plan = authoredTemplatePropulsion(
  dressShip(doc, { catalog }),
  new Map(study.pieces.map((p) => [p.id, p])),
  catalog,
);

it("uses each main pod's fitted aft face and diameter, skipping RCS and missing mounts", () => {
  const nozzles = orbitalNozzles(doc, catalog, plan, "flight");
  expect(nozzles).toHaveLength(3);
  for (const n of nozzles) {
    const center = n.id === "mount-main-c";
    expect(n.center.z).toBeCloseTo(center ? 16.625 : 17.75);
    expect(n.center.y).toBeCloseTo(1.5);
    expect(Math.abs(n.center.x)).toBeCloseTo(center ? 0 : 3.5);
    expect(n.outward.z).toBeCloseTo(1);
    expect(n.radius).toBeCloseTo(center ? 1 : 1.5);
  }
  expect(orbitalNozzles({ ...doc, mounts: [] }, catalog, plan, "deck")).toEqual(
    [],
  );
  const flightOnly = {
    ...plan,
    instances: plan.instances.map((p) => ({ ...p, view: "flight" as const })),
  };
  expect(orbitalNozzles(doc, catalog, flightOnly, "deck")).toEqual([]);
});

it("shares one non-pickable effect per view, tracks machinery power and releases with its bank", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const parent = new TransformNode("bank", scene),
      controls = playback();
    const mesh = orbitalExhaust(parent, doc, catalog, plan, "deck", controls)!;
    expect(parent.getChildMeshes()).toEqual([mesh]);
    expect(mesh.metadata.role).toBe("effect");
    expect(mesh.getTotalIndices()).toBe(3 * 6);
    expect(mesh.getBoundingInfo().boundingBox.maximum.z).toBeGreaterThan(19);
    expect(mesh.isPickable).toBe(false);
    expect(mesh.isVisible).toBe(true);
    controls.state = "off";
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(mesh.isVisible).toBe(false);
    controls.state = "overload";
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(mesh.isVisible).toBe(true);
    const material = mesh.material!;
    parent.dispose();
    expect(mesh.isDisposed()).toBe(true);
    expect(scene.materials).not.toContain(material);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("holds the preview pulse when paused and resumes from the same phase after supply recovers", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const parent = new TransformNode("bank", scene),
      controls = playback();
    const mesh = orbitalExhaust(
      parent,
      doc,
      catalog,
      plan,
      "flight",
      controls,
    )!;
    const phase = vi.spyOn(mesh.material as ShaderMaterial, "setFloat");
    const tint = vi.spyOn(mesh.material as ShaderMaterial, "setColor3");
    vi.spyOn(engine, "getDeltaTime").mockReturnValue(50);
    const tick = () => {
      phase.mockClear();
      scene.onBeforeRenderObservable.notifyObservers(scene);
    };
    tick();
    expect(phase).toHaveBeenCalledWith("ionPhase", expect.closeTo(0.55));
    expect(tint.mock.lastCall![1].b).toBe(1);
    controls.paused = true;
    controls.supply = 0.38;
    tick();
    expect(phase).toHaveBeenCalledWith("ionPhase", expect.closeTo(0.55));
    expect(phase).toHaveBeenCalledWith("supply", 0.38);
    controls.paused = false;
    controls.supply = 0;
    tick();
    expect(mesh.isVisible).toBe(false);
    expect(phase).not.toHaveBeenCalled();
    controls.state = "overload";
    controls.supply = 1;
    tick();
    expect(mesh.isVisible).toBe(true);
    expect(phase).toHaveBeenCalledWith("ionPhase", expect.closeTo(1.5));
    expect(phase).toHaveBeenCalledWith("overload", 1);
    const warming = tint.mock.lastCall![1].r;
    expect(warming).toBeGreaterThan(0.045);
    expect(warming).toBeLessThan(0.3);
    controls.thrust = 0;
    tick();
    expect(mesh.isVisible).toBe(false);
    controls.thrust = 0.25;
    controls.state = "running";
    tick();
    expect(phase).toHaveBeenCalledWith("supply", 0.25);
    expect(phase).toHaveBeenCalledWith("thrust", 0.25);
    expect(phase).toHaveBeenCalledWith(
      "ionPhase",
      expect.closeTo(1.5 + 0.05 * (4 + 7 * 0.25)),
    );
    expect(tint.mock.lastCall![1].r).toBeLessThan(warming);
    controls.state = "overload";
    for (let i = 0; i < 8; i++) tick();
    expect(tint.mock.lastCall![1].r).toBe(1);
    expect(tint.mock.lastCall![1].b).toBeLessThan(0.05);
    parent.dispose();
    tick();
    expect(phase).not.toHaveBeenCalled();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("splits only achieved main thrust over the exact authored outlets", async () => {
  const { manifest } = await import("./orbital-kit");
  const { mountExhaust } = await import("./orbital-exhaust");
  const models = new Map(
    manifest.pieces.map((p) => [p.id, { ...p, bytes: new Uint8Array() }]),
  );
  const mounted = authoredTemplatePropulsion(
    dressShip(doc, { catalog }),
    new Map(),
    catalog,
    models,
  );
  const nozzles = orbitalNozzles(doc, catalog, mounted, "flight");
  expect(nozzles).toHaveLength(7);
  for (const nozzle of nozzles) {
    expect(nozzle.center.z).toBeCloseTo(
      nozzle.id === "mount-main-c" ? 16.625 : 17.75,
    );
    expect(nozzle.outward.z).toBeCloseTo(1);
  }
  const map = mountExhaust(doc, catalog, mounted)!;
  const triple = nozzles.filter((n) => n.id !== "mount-main-c")[0];
  const jet = {
    id: triple.id,
    kind: "main" as const,
    nozzleX: 0,
    nozzleY: 0,
    height: 0,
    exhaustX: 0,
    exhaustY: -1,
    radius: 1,
    throttle: 0.42,
  };
  expect(map([])).toEqual([]);
  const jets = map([jet]);
  expect(jets).toHaveLength(3);
  expect(new Set(jets.map((j) => j.id)).size).toBe(3);
  expect(jets.every((j) => j.throttle === jet.throttle)).toBe(true);
  expect(jets.map((j) => [j.nozzleX, j.height, -j.nozzleY])).toEqual(
    nozzles.filter((n) => n.id === jet.id).map((n) => n.center.asArray()),
  );
  // Reverse jets keep their place inside the drive, and come back into it from behind.
  const end = Math.min(...jets.map((j) => j.nozzleY));
  const reverse = (nozzleY: number) =>
    map([
      {
        ...jet,
        id: jet.id + "#reverser",
        kind: "reverser",
        nozzleY,
        exhaustY: 1,
      },
    ])[0].nozzleY;
  expect(reverse(end + 0.5)).toBe(end + 0.5);
  expect(reverse(end - 1)).toBeCloseTo(
    end + 1.3 * Math.min(...jets.map((j) => j.radius)),
  );
});
