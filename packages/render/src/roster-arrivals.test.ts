import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { ENTRY_BEAM_MS } from "./entry-beam";
import { createRosterArrivals, arrivalVolume } from "./roster-arrivals";

it("contains the same landing inside the walking capsule or above the upper or lower mattress", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const root = new TransformNode("person", scene);
    root.position.set(3, 8, 4);
    root.rotation.y = 1.25;
    for (const height of [undefined, 0.45, 1.48]) {
      const subject = {
        root,
        seated: !!height,
        seatContact: height
          ? {
              lift: 0,
              lean: 0,
              footSupport: 0,
              use: {
                kind: "bed" as const,
                height,
                edge: 0.4,
                side: 1 as const,
              },
            }
          : undefined,
      };
      const volume = arrivalVolume(subject);
      const arrivals = createRosterArrivals();
      arrivals.own();
      for (let ms = 0; ms < ENTRY_BEAM_MS; ms += 25) {
        arrivals.draw(
          ms,
          () => subject,
          () => {
            const col = scene.meshes[0],
              bottom = 8 + (height ?? 0);
            expect(arrivals.ownDeckY).toBe(8);
            expect(col.rotation.y).toBeCloseTo(root.rotation.y);
            expect(col.position.y - col.scaling.y * 3).toBeCloseTo(bottom);
            expect(col.position.y + col.scaling.y * 3).toBeCloseTo(
              bottom + volume.height,
            );
            expect(col.scaling.x * 0.58).toBeLessThan(0.3);
            expect(
              root.position.y + (height ?? 0) * root.scaling.y,
            ).toBeGreaterThanOrEqual(bottom - 1e-6);
            expect(
              root.position.y +
                ((height ?? 0) + volume.height) * root.scaling.y,
            ).toBeLessThanOrEqual(bottom + volume.height + 1e-6);
          },
        );
        expect(root.position.asArray()).toEqual([3, 8, 4]);
        expect(root.scaling.asArray()).toEqual([1, 1, 1]);
      }
      arrivals.draw(
        ENTRY_BEAM_MS,
        () => subject,
        () => {},
      );
      expect(scene.meshes).toHaveLength(0);
    }
  } finally {
    engine.dispose();
  }
});
it("draws once for simultaneous arrivals and stops at sight loss without replay on room handover", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const a = new TransformNode("actor", scene),
      b = new TransformNode("visitor", scene);
    const arrivals = createRosterArrivals(),
      draw = vi.fn();
    const rows = [
      { id: "a1", targetId: "a" },
      { id: "b1", targetId: "b" },
    ];
    const resolve = (id: string) => ({ root: id ? b : a });
    arrivals.own();
    arrivals.sync(rows, "a", 0);
    arrivals.draw(0, resolve, draw);
    expect(scene.meshes).toHaveLength(2);
    expect(draw).toHaveBeenCalledOnce();
    expect(() =>
      arrivals.draw(100, resolve, () => {
        throw Error("lost");
      }),
    ).toThrow("lost");
    expect(arrivals.ownDeckY).toBeUndefined();
    expect(a.scaling.x).toBe(1);
    expect(b.scaling.x).toBe(1);
    arrivals.sync([], "a", 200);
    expect(scene.meshes).toHaveLength(1);
    arrivals.sync(rows, "a", 201);
    arrivals.draw(201, resolve, draw);
    expect(scene.meshes).toHaveLength(1);
    arrivals.dispose();
    expect(scene.meshes).toHaveLength(0);
  } finally {
    engine.dispose();
  }
});

it("waits for a visible remote mesh, stops on a pose change and expires missing meshes", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const root = new TransformNode("newcomer", scene);
    const arrivals = createRosterArrivals();
    arrivals.sync(
      [
        { id: "fresh", targetId: "visitor" },
        { id: "late", targetId: "slow" },
      ],
      "self",
      0,
    );
    arrivals.draw(
      0,
      () => undefined,
      () => {},
    );
    expect(scene.meshes).toHaveLength(0);
    arrivals.draw(
      50,
      (id) => (id === "visitor" ? { root } : undefined),
      () => {},
    );
    expect(scene.meshes).toHaveLength(1);
    arrivals.draw(
      70,
      (id) => (id === "visitor" ? { root, crouched: true } : undefined),
      () => {},
    );
    expect(scene.meshes).toHaveLength(0);
    arrivals.draw(
      2000,
      () => undefined,
      () => {},
    );
    expect(arrivals.active).toBe(false);
  } finally {
    engine.dispose();
  }
});

it("joins a landing in progress without pulling a newly visible body up again", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const root = new TransformNode("visitor", scene),
      arrivals = createRosterArrivals();
    arrivals.sync([{ id: "a1", targetId: "a", ageMs: 1200 }], "other", 500);
    arrivals.draw(
      550,
      () => ({ root }),
      () => {
        expect(root.scaling.y).toBe(1);
        expect(root.position.y).toBe(0);
        expect(scene.meshes).toHaveLength(1);
      },
    );
    arrivals.draw(
      1050,
      () => ({ root }),
      () => {},
    );
    expect(scene.meshes).toHaveLength(0);
    arrivals.sync([{ id: "b1", targetId: "b", ageMs: 2000 }], "other", 1100);
    expect(arrivals.active).toBe(false);
  } finally {
    engine.dispose();
  }
});

it("gives the descending column time to appear before the body lands", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      root = new TransformNode("person", scene);
    const arrivals = createRosterArrivals();
    arrivals.own();
    const heightAt = (fraction: number) => {
      let height = 0;
      arrivals.draw(
        9000 + fraction * ENTRY_BEAM_MS,
        () => ({ root }),
        () => {
          expect(scene.getMeshByName("entry-transit")).toBeTruthy();
          height = root.scaling.y;
        },
      );
      return height;
    };
    expect(heightAt(0)).toBeLessThan(0.001);
    expect(heightAt(0.25)).toBeLessThan(0.001);
    expect(heightAt(0.35)).toBeGreaterThan(0.1);
    expect(heightAt(0.35)).toBeLessThan(0.9);
    expect(heightAt(0.75)).toBe(1);
    arrivals.dispose();
  } finally {
    engine.dispose();
  }
});

it("only draws the local foot ring once the pilot reaches the deck, even on a slow first frame", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const arrivals = createRosterArrivals(),
      root = new TransformNode("pilot", scene);
    root.position.y = 12.625;
    const marker = { isVisible: true };
    const draw = (ms: number, render: () => void) =>
      arrivals.draw(ms, () => ({ root, marker }), render);
    arrivals.own();
    draw(8000, () => {
      expect(root.scaling.y).toBeLessThan(0.01);
      expect(marker.isVisible).toBe(false);
    });
    expect(marker.isVisible).toBe(true);
    expect(() =>
      draw(8400, () => {
        throw Error("draw failed");
      }),
    ).toThrow("draw failed");
    expect(marker.isVisible).toBe(true);
    draw(9200, () => {
      expect(root.position.y).toBe(12.625);
      expect(marker.isVisible).toBe(true);
    });
    marker.isVisible = false;
    draw(9800, () => expect(marker.isVisible).toBe(false));
    expect(arrivals.active).toBe(false);
    expect(marker.isVisible).toBe(false);
  } finally {
    engine.dispose();
  }
});

it("keeps the prepared landing dark until entry and uses its column exactly once", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const arrivals = createRosterArrivals();
  try {
    const root = new TransformNode("person", scene);
    const { column } = arrivals.prepareOwn({ root });
    expect(arrivals.prepareOwn({ root }).column).toBe(column);
    expect(column.isEnabled()).toBe(false);
    expect(arrivals.active).toBe(false);
    arrivals.own();
    const now = ENTRY_BEAM_MS * 3;
    arrivals.draw(
      now,
      () => ({ root }),
      () => {
        expect(column.isEnabled()).toBe(true);
        expect(scene.meshes).toHaveLength(1);
        expect(root.scaling.y).toBeLessThan(1);
      },
    );
    expect(root.scaling.y).toBe(1);
    arrivals.draw(
      now + ENTRY_BEAM_MS,
      () => ({ root }),
      () => {},
    );
    expect(column.isDisposed()).toBe(true);
    const seated = arrivals.prepareOwn({ root, seated: true });
    expect(seated.fixed).toBe(true);
    arrivals.clear();
    expect(seated.column.isDisposed()).toBe(true);
  } finally {
    arrivals.dispose();
    scene.dispose();
    engine.dispose();
  }
});
