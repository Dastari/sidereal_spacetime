import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import {
  machineModelPath,
  machineTechnologyIcon,
  machineLayout,
  MACHINE_CLIPS,
  MACHINE_SIZES,
  FACTORY_THEMES,
} from "./factory";

const gate = vi.hoisted(() => ({ OPEN_TECHNOLOGY: 1 }));
vi.mock("./technology-open", () => gate);

type MachineFile = {
  nodes: { name: string; mesh?: number; translation: number[] }[];
  animations: {
    name: string;
    channels: { target: { node: number }; sampler: number }[];
    samplers: { input: number }[];
  }[];
  meshes: { primitives: { indices: number }[] }[];
  accessors: { count: number; max: number[] }[];
};
function load(path: string) {
  const file = readFileSync(
    new URL("../../../assets/" + path, import.meta.url),
  );
  const doc = JSON.parse(
    file.toString("utf8", 20, 20 + file.readUInt32LE(12)),
  ) as MachineFile;
  const triangles = doc.nodes
    .flatMap((n) =>
      n.mesh === undefined ? [] : doc.meshes[n.mesh]!.primitives,
    )
    .reduce((sum, p) => sum + doc.accessors[p.indices]!.count / 3, 0);
  return { doc, triangles };
}
test("locked and unsupported machines use the existing file, even in previews", () => {
  gate.OPEN_TECHNOLOGY = 1;
  for (const theme of FACTORY_THEMES) {
    expect(machineModelPath("smelter", theme, "md", 5, true)).toBe(
      machineModelPath("smelter", theme, "md"),
    );
    expect(machineTechnologyIcon("fabricator_md", "md", 2)).toBeUndefined();
  }
  gate.OPEN_TECHNOLOGY = 5;
  expect(machineModelPath("extractor", "federation", "xl", 3)).toBe(
    machineModelPath("extractor", "federation", "xl"),
  );
});
test("every technology mesh and its far copy keep the factory sockets, working clips and fault joints", () => {
  gate.OPEN_TECHNOLOGY = 5;
  const tools = {
    fabricator_lg: "portal carriage",
    fabricator_sm: "cross slide",
    crystal: "seed index",
    composite_fabricator: "tow spools",
    advanced_alloy_forge: "ram",
    chemical_refinery: "condenser",
    smelter: "furnace collar",
    fabricator_md: "weld arm 1",
  } as const;
  for (const tool of Object.keys(tools) as (keyof typeof tools)[])
    for (const size of MACHINE_SIZES) {
      const id = tool === "crystal" ? "chemical_refinery" : tool;
      const target = tool === "crystal" ? "phase-quartz-lattice" : undefined;
      const layout = machineLayout(id, size);
      const expected = layout.ports.map((p) => p.name).sort();
      const first = machineModelPath(id, "federation", size);
      const budget = load("art-library/" + first).triangles;
      for (const t of [2, 3, 4, 5] as const) {
        let previous = budget + 1;
        for (const far of [false, true]) {
          const path = machineModelPath(id, "federation", size, t, far, target);
          for (const theme of FACTORY_THEMES)
            expect(machineModelPath(id, theme, size, t, far, target)).toBe(
              path,
            );
          const { doc, triangles } = load("runtime/factory/" + path);
          expect(triangles, path).toBeLessThan(previous);
          previous = triangles;
          expect(
            doc.nodes
              .filter((n) => n.mesh === undefined)
              .map((n) => n.name)
              .sort(),
            path,
          ).toEqual(expected);
          for (const {
            name,
            position: [x, y, z],
          } of layout.ports) {
            const pos = doc.nodes.find((n) => n.name === name)!.translation;
            [x, z, -y].forEach((v, i) =>
              expect(pos[i], path).toBeCloseTo(v, 5),
            );
          }
          expect(doc.animations.map((a) => a.name).sort(), path).toEqual(
            [...MACHINE_CLIPS].sort(),
          );
          for (const clip of doc.animations) {
            const targets = new Set(
              clip.channels.map((c) => {
                const target = doc.nodes[c.target.node]!;
                const times = doc.accessors[clip.samplers[c.sampler]!.input]!;
                if (
                  target.mesh === undefined ||
                  times.count < 2 ||
                  !times.max[0]
                )
                  throw Error(path + " invalid " + clip.name);
                return target.name;
              }),
            );
            if (tool === "fabricator_lg" || tool === "fabricator_sm") {
              const follower =
                tool === "fabricator_lg"
                  ? "tool dial 0"
                  : t === 5
                    ? "spindle 1"
                    : "spindle";
              const channels = clip.channels.filter(
                (c) => doc.nodes[c.target.node]!.name === "GEO-" + follower,
              );
              expect(channels, path).toHaveLength(2);
            }
            for (const joint of [
              "service hatch",
              "overheat",
              "blocked",
              "broken",
              tools[tool],
            ])
              expect(targets.has("GEO-" + joint), path + " " + joint).toBe(
                true,
              );
          }
        }
        const icon = machineTechnologyIcon(id, size, t, target)!;
        expect(
          readFileSync(
            new URL(
              "../../../assets/runtime/" + icon.slice("/assets/".length),
              import.meta.url,
            ),
          ).toString("ascii", 1, 4),
        ).toBe("PNG");
      }
    }
});
