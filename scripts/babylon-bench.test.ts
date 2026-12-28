import { expect, it } from "vitest";
import { plan, switches } from "./prefab-render-harness/babylon-bench/plan";
import { fixture } from "./prefab-render-harness/babylon-bench/fixtures";

it("pairs identical views and changes only requested switches before startup", () => {
  const runs = plan(
    new URLSearchParams(
      "scene=all&backend=both&quality=LOW&aa=fxaa&graph=1&chunks=1&gaitTracks=1&crewBounds=1",
    ),
  );
  expect(runs).toHaveLength(16);
  for (let i = 0; i < runs.length; i += 2) {
    const old = runs[i]!,
      next = runs[i + 1]!;
    expect(old.get("quality")).toBe("low");
    expect(old.get("aa")).toBe("fxaa");
    for (const key of switches)
      expect(old.get(key)).toBe(key === "wgsl" ? null : "0");
    expect(Object.fromEntries(next)).toEqual({
      ...Object.fromEntries(old),
      graph: "1",
      chunks: "1",
      gaitTracks: "1",
      crewBounds: "1",
    });
  }
  expect(() => plan(new URLSearchParams("backend=unknown"))).toThrow();
});

it("compares native WGSL with translation only on request", () => {
  const languages = (query: string) =>
    plan(new URLSearchParams(query)).map((arm) => arm.get("wgsl"));
  expect(languages("backend=webgpu")).toEqual([null, null]);
  expect(languages("backend=webgpu&wgsl=1")).toEqual(["0", "1"]);
  expect(languages("backend=webgpu&wgsl=0")).toEqual(["0", "0"]);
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
