import { expect, it } from "vitest";
import { plan, switches } from "./prefab-render-harness/babylon-bench/plan";
import { fixture } from "./prefab-render-harness/babylon-bench/fixtures";

it("pairs identical views and changes only requested switches before startup", () => {
  const runs = plan(
    new URLSearchParams(
      "scene=all&backend=both&quality=LOW&aa=fxaa&graph=1&chunks=1&structureWorker=1",
    ),
  );
  expect(runs).toHaveLength(16);
  for (let i = 0; i < runs.length; i += 2) {
    const old = runs[i]!,
      next = runs[i + 1]!;
    expect(old.get("quality")).toBe("low");
    expect(old.get("aa")).toBe("fxaa");
    expect(switches.every((key) => old.get(key) === "0")).toBe(true);
    expect(Object.fromEntries(next)).toEqual({
      ...Object.fromEntries(old),
      graph: "1",
      chunks: "1",
      structureWorker: "1",
    });
  }
  expect(() => plan(new URLSearchParams("backend=unknown"))).toThrow();
});

it("keeps the crowd distinct, the station 3 km away and the walk repeatable", () => {
  const { state } = fixture("B", 40);
  const people = [state, ...state.crewmates!];
  expect(people).toHaveLength(40);
  for (const [i, a] of people.entries())
    for (const b of people.slice(i + 1))
      expect(
        Math.hypot(a.localX - b.localX, a.localY - b.localY),
      ).toBeGreaterThanOrEqual(1);
  expect(fixture("C").state.stations![0]?.y).toBe(3000);
  const { walk } = fixture("D");
  expect(walk!(0)).toBeCloseTo(walk!(10));
  expect(walk!(2.5) - walk!(7.5)).toBe(6);
});

it("compares only the structure worker on the authored deck link", () => {
  const [inline, worker] = plan(
    new URLSearchParams(
      "scene=D&backend=webgpu&quality=high&authored=1&structureWorker=1",
    ),
  );
  expect(inline!.get("authored")).toBe("1");
  expect(inline!.get("structureWorker")).toBe("0");
  expect(worker!.get("chunks")).toBe("0");
  expect(Object.fromEntries(worker!)).toEqual({
    ...Object.fromEntries(inline!),
    structureWorker: "1",
  });
});
