import { describe, expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { buildStructure } from "./build";
import { withCockpit, type CockpitKind } from "./cockpit";
import { structureOfShip } from "./from-ship";
import { layerErrors } from "./layers";

const KINDS: CockpitKind[] = [
    "canopy",
    "dome",
    "strip",
    "side",
    "bridge",
    "bubble",
  ],
  SHIPS = ["fed.s.petrel-fleet", "fed.m.heron-fleet", "fed.l.bastion"],
  input = (id: string, cockpit?: CockpitKind, cut?: number) => ({
    ...structureOfShip(
      prefabById(id)!,
      defaultPrefabComponentCatalog(),
      0,
      cut,
    ),
    cockpit,
    belly: 22,
  });

describe("cockpits", () => {
  it.each(KINDS)("%s stands on a small, a medium and a large hull", (kind) => {
    for (const id of SHIPS)
      for (const cut of [undefined, 32]) {
        const { layers } = buildStructure(input(id, kind, cut));
        expect(layerErrors(layers), `${id} ${cut}`).toEqual([]);
        // What stands on the roof goes with it.
        const roof = kind === "bridge" || kind === "bubble";
        expect(
          layers.some(({ part }) => part === "nose.pane"),
          `${id} ${cut}`,
        ).toBe(!roof || cut === undefined);
      }
  });
  it("leaves the hull line, the doors and the mounts where they are", () => {
    for (const id of SHIPS)
      for (const kind of KINDS.slice(0, 4)) {
        const plain = input(id, kind),
          next = withCockpit(plain),
          hull = next.volumes.find((v) => v.rooms)!,
          area = (points: readonly (readonly [number, number])[]) =>
            points.reduce((sum, [x, y], i) => {
              const [u, v] = points[(i + 1) % points.length]!;
              return sum + (x * v - u * y) / 2;
            }, 0);
        expect(area(hull.outline)).toBeCloseTo(
          area(plain.volumes.find((v) => v.rooms)!.outline),
          6,
        );
        expect(next.mounts).toEqual(plain.mounts);
        // The roof ends behind the glass.
        expect(area(hull.nose!.roof)).toBeLessThan(area(hull.outline));
      }
  });
  it("lets a person stand behind the glass", () => {
    for (const id of SHIPS)
      for (const kind of KINDS.slice(0, 4)) {
        const { runs } = withCockpit(input(id, kind)).volumes.find(
          (v) => v.rooms,
        )!.nose!;
        for (const { profile } of runs)
          profile.forEach(([a, z], k) => {
            const [b, y] = profile[k + 1] ?? [a, z];
            if (z <= 28 && y > 28)
              expect(a + ((b - a) * (28 - z)) / (y - z)).toBeLessThanOrEqual(8);
          });
      }
  });
  it("gives a side with planned glass a bay window of its own", () => {
    const plain = input("fed.m.heron-fleet"),
      hull = plain.volumes.find((v) => v.rooms)!,
      n = hull.outline.length,
      // A long side that looks to port, without mounts.
      side = hull.outline.findIndex((a, i) => {
        const b = hull.outline[(i + 1) % n]!;
        return b[0] < a[0] - 8 && Math.abs(b[1] - a[1]) < 0.01;
      }),
      next = withCockpit({
        ...plain,
        mounts: [],
        cockpit: "canopy",
        volumes: plain.volumes.map((v) =>
          v === hull ? { ...v, glass: [side] } : v,
        ),
      }),
      { nose, outline } = next.volumes.find((v) => v.rooms)!;
    expect(nose!.runs.map(({ bay }) => bay)).toEqual([false, true]);
    expect(nose!.runs[1]!.panes.map((i) => outline[i])).toEqual([
      hull.outline[side],
    ]);
    expect(layerErrors(buildStructure(next).layers)).toEqual([]);
  });
  it("changes nothing without the wish for one", () => {
    const plain = input("fed.m.heron-fleet");
    expect(withCockpit(plain)).toBe(plain);
  });
});
