import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { createMachine } from "./machines";
import { batchMachines } from "./machine-batches";
vi.mock("@sidereal/content/technology-open", () => ({ OPEN_TECHNOLOGY: 5 }));

test("two copies share the factory line but only the affected machine trips and recovers", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const root = new TransformNode("line", scene);
  const loads: string[] = [];
  const url = (path: string) => {
    loads.push(path);
    return (
      "data:model/gltf-binary;base64," +
      readFileSync(
        new URL("../../../../assets/runtime/factory/" + path, import.meta.url),
      ).toString("base64")
    );
  };
  try {
    const facilities = [
      "fabricator_lg",
      "fabricator_sm",
      "crystal",
      "composite_fabricator",
      "advanced_alloy_forge",
      "chemical_refinery",
      "fabricator_md",
      "smelter",
    ] as const;
    for (const tool of facilities) {
      const facility = tool === "crystal" ? "chemical_refinery" : tool;
      const make = (id: string) =>
        createMachine(
          scene,
          url,
          "federation",
          { id, facility, size: "md", technology: 5, turns: 0, x: 0, y: 0 },
          root,
          false,
          tool === "crystal" ? "phase-quartz-lattice" : undefined,
        );
      const [a, b] = await Promise.all([make("first"), make("second")]);
      const line = batchMachines(scene, root, [a, b]);
      const joint = (id: string, name: string) =>
        scene
          .getTransformNodeByName("machine " + id)!
          .getDescendants()
          .find((n) => n.name === "GEO-" + name) as TransformNode;
      const shown = (name: string) => joint("first", name).scaling.x;
      const hatch = joint("first", "service hatch");
      a.update(0, "off", 0, 4);
      b.update(0, "working", 0.4, 4);
      const screen = a.meshes.find(
        (m) => m.material?.name === "Status display",
      )!;
      expect(screen.scaling.x).toBe(0);
      a.update(0.1, "idle", 0, 4);
      expect(shown("dark")).toBe(1);
      for (let i = 2; i < 41; i++) a.update(i / 10, "idle", 0, 4);
      expect(shown("lit")).toBe(1);
      expect(screen.scaling.x).toBe(1);
      a.update(5, "starved", 0, 4);
      expect(shown("blocked")).toBe(0);
      a.update(6, "blocked", 0, 4);
      expect(shown("blocked")).toBe(1);
      a.update(7, "working", 0.31, 4, 0, true);
      expect(shown("overheat")).toBe(1);
      expect(joint("second", "overheat").scaling.x).toBe(0);
      a.update(8, "damaged", 0.31, 4, 0.6);
      expect(hatch.rotationQuaternion!.x).not.toBeCloseTo(0);
      a.update(9, "damaged", 0.31, 4, 1);
      expect(shown("broken")).toBe(1);
      expect(shown("service hatch")).toBe(0);
      expect(joint("second", "broken").scaling.x).toBe(0);
      expect(line.update()).toBeGreaterThan(0);
      a.update(10, "idle", 0, 4);
      expect(shown("service hatch")).toBe(1);
      expect(shown("broken")).toBe(0);
      expect(shown("blocked")).toBe(0);
      expect(shown("overheat")).toBe(0);
      line.dispose();
      a.dispose();
      b.dispose();
    }
    expect(loads).toHaveLength(facilities.length);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
