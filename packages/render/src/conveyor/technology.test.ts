import { Vector3 } from "@babylonjs/core/Maths/math.vector";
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

test("Keystone's upgraded frame line stays within the original batch count", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const root = new TransformNode("frame", scene);
  const url = (path: string) =>
    "data:model/gltf-binary;base64," +
    readFileSync(
      new URL("../../../../assets/runtime/factory/" + path, import.meta.url),
    ).toString("base64");
  try {
    const counts = [];
    for (const technology of [1, 2, 3, 4, 5] as const) {
      const tools = [
        "smelter",
        "smelter",
        "smelter",
        "advanced_alloy_forge",
      ] as const;
      const machines = await Promise.all(
        tools.map((facility, i) =>
          createMachine(
            scene,
            url,
            "federation",
            {
              id: String(i),
              facility,
              technology,
              size: "md",
              turns: 0,
              x: i * 8,
              y: 0,
            },
            root,
          ),
        ),
      );
      const line = batchMachines(scene, root, machines);
      for (let tick = 1; tick <= 40; tick++)
        for (const machine of machines)
          machine.update(tick / 10, "working", 0.4, 4);
      counts.push(line.update());
      if (technology === 5) {
        // Compare the actual skinned vertices against independent source poses.
        // A hidden part collapses to the line origin and contributes zero.
        machines[0]!.update(5, "damaged", 0.4, 4, 1);
        machines[1]!.gate("solid_in", 1);
        line.update();
        const total = (meshes: typeof line.meshes) => {
          const point = new Vector3();
          let sum = 0;
          for (const mesh of meshes) {
            if (!mesh.isEnabled()) continue;
            const world = mesh.computeWorldMatrix(true);
            if (Math.abs(world.determinant()) < 1e-9) continue;
            mesh.skeleton?.prepare(true);
            const xyz = mesh.getPositionData(true)!;
            for (let i = 0; i < xyz.length; i += 3) {
              Vector3.TransformCoordinatesFromFloatsToRef(
                xyz[i]!,
                xyz[i + 1]!,
                xyz[i + 2]!,
                world,
                point,
              );
              sum += point.length();
            }
          }
          return sum;
        };
        expect(total(line.meshes)).toBeCloseTo(
          total(machines.flatMap((m) => m.meshes)),
          1,
        );
      }

      line.dispose();
      for (const machine of machines) machine.dispose();
    }

    // So many draws took a line of the first level before its joints were shared too.
    expect(Math.max(...counts)).toBeLessThanOrEqual(22);
    expect(counts[0]).toBeLessThanOrEqual(17);
    expect(scene.skeletons).toHaveLength(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
