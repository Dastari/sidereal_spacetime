import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { type Facility, FACILITIES } from "./industry-core";
import {
  MACHINE_CLIPS,
  MACHINE_SIZES,
  machineLayout,
  machineModelPath,
} from "./factory";
import { SHIP_THEME_IDS } from "./ship-prefab";
type Glb = {
  nodes: {
    name: string;
    mesh?: number;
    translation?: number[];
    children?: number[];
  }[];
  meshes: { primitives: { indices: number }[] }[];
  accessors: { count: number; max: number[] }[];
  animations: {
    name: string;
    channels: { target: { node: number }; sampler: number }[];
    samplers: { input: number }[];
  }[];
};

test("every machine export preserves markers, physical scale progression and five working clips", () => {
  for (const id of Object.keys(FACILITIES) as Facility[]) {
    for (const theme of SHIP_THEME_IDS) {
      let previous = 0;
      for (const size of MACHINE_SIZES) {
        const path = machineModelPath(id, theme, size);
        const glb = readFileSync(
          new URL("../../../assets/art-library/" + path, import.meta.url),
        );
        expect(glb.toString("utf8", 0, 4), path).toBe("glTF");
        const doc: Glb = JSON.parse(
          glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)),
        );
        const { ports } = machineLayout(id, size);
        const markers = doc.nodes.filter((n) => n.mesh === undefined);
        expect(markers.map((n) => n.name).sort(), path).toEqual(
          ports.map((p) => p.name).sort(),
        );
        for (const p of ports) {
          const node = markers.find((n) => n.name === p.name)!;
          const [x, y, z] = p.position;
          expect(
            doc.nodes.some((n) =>
              n.children?.includes(doc.nodes.indexOf(node)),
            ),
            path,
          ).toBe(false);
          for (const [i, v] of [x, z, -y].entries())
            expect(node.translation?.[i] ?? 0, path + " " + p.name).toBeCloseTo(
              v,
              5,
            );
        }
        expect(doc.animations.map((a) => a.name).sort(), path).toEqual(
          [...MACHINE_CLIPS].sort(),
        );
        for (const clip of doc.animations) {
          expect(clip.channels.length, path).toBeGreaterThan(0);
          for (const c of clip.channels) {
            if (doc.nodes[c.target.node].mesh === undefined)
              throw Error(path + " moves a connector");
            const time = doc.accessors[clip.samplers[c.sampler].input];
            if (time.count < 2 || !(time.max[0] > 0))
              throw Error(path + " empty " + clip.name);
          }
        }
        let indices = 0;
        for (const node of doc.nodes) {
          if (node.mesh !== undefined)
            for (const p of doc.meshes[node.mesh].primitives)
              indices += doc.accessors[p.indices].count;
        }
        expect(indices, path).toBeGreaterThan(previous);
        previous = indices;
      }
    }
  }
}, 20000);

test("a small machine has one belt each way beside its hand stacks, and no pipes", () => {
  for (const id of Object.keys(FACILITIES) as Facility[]) {
    const { ports } = machineLayout(id, "sm");
    const names = ports
      .filter((p) => ["solid", "fluid", "manual"].includes(p.kind))
      .map((p) => p.name);
    expect(names.sort(), id).toEqual([
      "manual_in",
      "manual_out",
      ...(id === "extractor" ? [] : ["solid_in"]),
      "solid_out",
    ]);
    // Belts meet every size at the same height.
    for (const p of ports.filter((p) => p.kind === "solid"))
      expect(p.position[2]).toBe(0.56);
  }
});

test("a pipe inlet per lane stays clear of belts, taps and the pipe outlet", () => {
  for (const id of Object.keys(FACILITIES) as Facility[])
    for (const size of MACHINE_SIZES) {
      const { ports, lanes, widthM, depthM } = machineLayout(id, size);
      const inlets = ports.filter((p) => p.name.startsWith("fluid_in"));
      const dry = ["extractor", "smelter", "recycler", "fabricator_lg"];
      const label = id + " " + size;
      expect(inlets.length, label).toBe(
        size === "sm" || dry.includes(id) ? 0 : lanes,
      );
      for (const inlet of inlets) {
        expect(inlet.normal).toEqual([-1, 0, 0]);
        expect(inlet.position[0]).toBe(-widthM / 2);
        // The whole flange lies on the machine.
        expect(Math.abs(inlet.position[1]) + 0.155).toBeLessThan(depthM / 2);
        for (const other of ports) {
          if (other === inlet) continue;
          const gap = Math.hypot(
            ...inlet.position.map((v, i) => v - other.position[i]),
          );
          // Belt rails reach 0.46 m from the middle, a pipe flange 0.155 m.
          expect(gap, label + " " + other.name).toBeGreaterThan(0.62);
        }
      }
    }
});
