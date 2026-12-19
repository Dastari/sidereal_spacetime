import { expect, test, vi } from "vitest";
import {
  dragSamples,
  furnishingPlanePoint,
  wallDragPose,
} from "./furnishing-drag";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { furnishingWallSurfaces } from "@sidereal/sim/furnishing-wall-placement";
import { WAYFARER_GAMEPLAY_OBJECTS } from "@sidereal/content/wayfarer-authored-gameplay";
test("deck ray projection rejects behind-camera and parallel rays", () => {
  expect(
    furnishingPlanePoint({ origin: [5, 6, 10], direction: [1, -1, -2] }, 2),
  ).toEqual([9, 2]);
  expect(
    furnishingPlanePoint({ origin: [5, 6, 1], direction: [1, -1, -2] }, 2),
  ).toBeUndefined();
  expect(
    furnishingPlanePoint({ origin: [5, 6, 1], direction: [1, -1, 0] }, 2),
  ).toBeUndefined();
});
test("wall dragging uses the camera-facing physical wall, including opposite wall transfer", () => {
  const doc = PREFAB_SHIPS.find((p) => p.id === "fed.m.wayfarer")!;
  const id = "Lounge_poster_goodcrew",
    source = WAYFARER_GAMEPLAY_OBJECTS.find((o) => o.object === id)!;
  const z = (source.min[2] + source.max[2]) / 2;
  for (const wall of furnishingWallSurfaces(doc).filter(
    (w) => w.id === "hull:far" || w.id === "hull:near",
  )) {
    const x = -6,
      y = (wall.a[1] + wall.b[1]) / 2;
    const pose = wallDragPose(
      doc,
      id,
      {
        origin: [x + wall.normal[0] * 2, y + wall.normal[1] * 2, z],
        direction: [-wall.normal[0], -wall.normal[1], 0],
      },
      false,
    );
    expect(pose).toBeDefined();
    expect(pose!.dy).not.toBe(0);
  }
});
import { observeCrateDrag, crateTurn } from "./furnishing-drag";
test("a held primary gesture starts once after the click threshold, with Q/E opposing quarter turns", () => {
  const win = new EventTarget(),
    canvas = new EventTarget(),
    start = vi.fn();
  vi.stubGlobal("window", win);
  try {
    const dispose = observeCrateDrag(
      canvas as HTMLCanvasElement,
      () => true,
      start,
    );
    function emit(type: string, x: number) {
      const event = Object.assign(new Event(type), {
        pointerId: 3,
        buttons: 1,
        button: 0,
        clientX: x,
        clientY: 3,
        isPrimary: true,
      });
      (type === "pointerdown" ? canvas : win).dispatchEvent(event);
      return event;
    }
    emit("pointerdown", 1);
    emit("pointermove", 3);
    emit("pointerup", 3);
    emit("pointermove", 25);
    expect(start).not.toHaveBeenCalled();
    const press = emit("pointerdown", 4),
      drag = emit("pointermove", 10);
    emit("pointermove", 21);
    expect(start).toHaveBeenCalledExactlyOnceWith(press, drag);
    expect(["KeyQ", "KeyE", "KeyW"].map(crateTurn)).toEqual([-1, 1, 0]);
    dispose();
  } finally {
    vi.unstubAllGlobals();
  }
});

import { crateDropPreview } from "./furnishing-drag";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabWalkFrame } from "@sidereal/sim/prefab-construction";
import { crateDragPlanner } from "@sidereal/sim/ship-furnishings";
test("Bastion drag preview distinguishes clear neighbours, overlaps, doorways and reach", () => {
  const d = PREFAB_SHIPS.find((p) => p.id === "fed.l.bastion")!,
    c = defaultPrefabComponentCatalog(),
    id = "cargo:0";
  const validate = crateDropPreview(d, c, {}, prefabWalkFrame(d, c), id);
  const plan = crateDragPlanner(d, c, {});
  const issue = (
    dx: number,
    dy: number,
    actor?: { localX: number; localY: number },
  ) =>
    validate(
      plan({ sourceObjectId: id, dx, dy, action: "move", yaw: 0, snap: true })[
        id
      ],
      actor,
    );
  const actor = { localX: 5, localY: -5.15 };
  expect(issue(0, 0.5, actor)).toBe("");
  expect(issue(0.5, 1.25)).toBe("");
  expect(issue(0.25, 1.0)).toMatch(/overlaps/);
  expect(issue(0, 1.25, actor)).toBe("");
  expect(issue(2.25, -0.75)).toMatch(/door/);
  expect(issue(2.25, -3.5, actor)).toMatch(/reach/);
  expect(issue(2.25, -3.5, { localX: 7, localY: -4 })).toBe("");
});

test("rapid drag motion checks only the latest sample per frame and flushes on release", () => {
  let next: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => {
    next = fn;
    return 0;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    next = undefined;
  });
  try {
    const apply = vi.fn(),
      drag = dragSamples(apply);
    for (let i = 0; i < 100; i++) drag.move(i, i + 1);
    expect(apply).not.toHaveBeenCalled();
    next?.(16);
    expect(apply.mock.calls).toEqual([[99, 100]]);
    drag.move(110, 120);
    drag.flush();
    expect(apply.mock.calls).toEqual([
      [99, 100],
      [110, 120],
    ]);
    expect(next).toBeUndefined();
    drag.move(0, 0);
    drag.cancel();
    drag.flush();
    expect(apply).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
