import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { type Facility, FACILITIES } from "./industry-core";
import { MACHINE_CLIPS, MACHINE_SIZES, machineLayout } from "./factory";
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
        const path = id + "/" + theme + "-" + size + ".glb";
        const glb = readFileSync(
          new URL(
            "../../../assets/art-library/industry/r003/" + path,
            import.meta.url,
          ),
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
