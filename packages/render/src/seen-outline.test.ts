import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { createSight } from "./in-sight";
import { createObjectOutline, restOutlines } from "./object-outline";
import { setMeshRole } from "./mesh-roles";
import { createSeePlayer } from "./see-player";
import { createSeenOutline } from "./seen-outline";

let engine: NullEngine, scene: Scene, camera: ArcRotateCamera;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  // On the +Z side, looking along -Z.
  camera = new ArcRotateCamera(
    "game",
    Math.PI / 2,
    Math.PI / 2,
    20,
    Vector3.Zero(),
  );
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});
function box(name: string, z: number, height = 4, width = 4) {
  const mesh = CreateBox(name, { width, height, depth: 0.2 }, scene);
  mesh.position.set(0, height / 2 - 2, z);
  mesh.material = new StandardMaterial(name, scene);
  return mesh;
}
const AHEAD = new Vector3(0, 0, -1);
const seen = () => createSight(scene)(camera.globalPosition, AHEAD).mesh?.name;

it("keeps the last drawn surface pickable between mesh disposal and the next picture", () => {
  const sight = createSight(scene);
  const hit = () => sight(camera.globalPosition, AHEAD).mesh;
  const panel = box("panel", 0);
  const wall = box("wall", 2);
  const unrelated = box("temporary", -2);
  scene.render();
  expect(hit()).toBe(wall);
  unrelated.dispose();
  expect(scene.getActiveMeshes().length).toBe(0);
  expect(hit()).toBe(wall);
  wall.dispose();
  expect(hit()).toBe(panel);
  panel.isVisible = false;
  expect(hit()).toBeUndefined();
  scene.render();
  panel.isVisible = true;
  expect(hit()).toBeUndefined();
});

describe("what shows at a point of the picture", () => {
  it("is the first solid thing that was drawn", () => {
    box("back", -4);
    const front = box("front", 4);
    scene.render();
    expect(seen()).toBe("front");
    front.setEnabled(false);
    scene.render();
    expect(seen()).toBe("back");
  });
  it("is what stands behind glass, a cut wall, a faded thing or a light", () => {
    box("back", -4);
    const front = box("front", 4);
    front.material!.alpha = 0.4;
    scene.render();
    expect(seen()).toBe("back");
    front.material!.alpha = 1;
    // The sky, that everything is drawn over.
    front.material!.disableDepthWrite = true;
    expect(seen()).toBe("back");
    front.material!.disableDepthWrite = false;
    front.visibility = 0.3;
    scene.render();
    expect(seen()).toBe("back");
    front.visibility = 1;
    setMeshRole(front, "effect");
    scene.render();
    expect(seen()).toBe("back");
    front.metadata = undefined;
    front.scaling.y = 0.2;
    front.position.y = -1.6;
    scene.render();
    expect(seen()).toBe("back");
  });
  it("is what stands behind a wall that is drawn from the other side only", () => {
    box("back", -4);
    const wall = CreatePlane("wall", { size: 4 }, scene);
    wall.material = new StandardMaterial("wall", scene);
    wall.position.z = 4;
    scene.render();
    const first = seen();
    wall.rotation.y = Math.PI;
    scene.render();
    expect([first, seen()].sort()).toEqual(["back", "wall"]);
    wall.material.backFaceCulling = false;
    scene.render();
    expect(seen()).toBe("wall");
  });
  it("is what shows through the circle around the player", () => {
    const player = createSeePlayer(scene),
      feet = new Vector3(0, -1, 0);
    camera.beta = 1.1;
    const front = setMeshRole(box("front", 3, 8, 12), "wall");
    front.material!.alpha = 1;
    const way = () => {
      const eye = camera.globalPosition;
      return createSight(scene)(eye, Vector3.Zero().subtract(eye).normalize())
        .mesh?.name;
    };
    box("back", -2, 8, 12);
    scene.render();
    expect(way()).toBe("front");
    for (let i = 0; i < 40; i++) {
      scene.render();
      player.update(feet, camera.globalPosition, 1 / 60, false);
    }
    expect(player.strength).toBe(1);
    expect(way()).toBe("back");
  });
});

describe("the outline of what shows", () => {
  const lists = () =>
    [...(scene.customRenderTargets[0]?.renderList ?? [])].map((m) => m.name);
  const run = () => {
    const outline = createSeenOutline(scene);
    return {
      outline,
      frames(n = 10) {
        for (let i = 0; i < n; i++) {
          scene.render();
          outline.update();
        }
      },
    };
  };
  it("allocates an outline target only when something is selected", () => {
    const { outline } = run();
    const mask = scene.textures.find((t) => t.name === "object-outline-mask")!;
    engine.onResizeObservable.notifyObservers(engine);
    expect(mask.getInternalTexture()).toBeNull();
    outline.select([[box("selected", 0)]]);
    expect(mask.getInternalTexture()).toBeTruthy();
    outline.dispose();
  });
  it("goes away with the thing behind a wall, and comes back", () => {
    const thing: Mesh[] = [box("thing", -4, 1, 1)],
      wall = box("wall", 4),
      { outline, frames } = run();
    wall.setEnabled(false);
    scene.render();
    outline.select([thing]);
    expect(lists()).toEqual(["thing"]);
    wall.setEnabled(true);
    frames();
    expect(outline.hidden(thing)).toBe(true);
    expect(lists()).toEqual([]);
    wall.setEnabled(false);
    frames();
    expect(outline.hidden(thing)).toBe(false);
    expect(lists()).toEqual(["thing"]);
    outline.dispose();
  });
  it("does not show or reject a multipart object until its first sight checks finish", () => {
    const thing = [box("body", -4), box("door", -4)];
    const wall = box("wall", 4);
    const { outline, frames } = run();
    scene.render();
    outline.select([thing], true);
    frames(4);
    expect(lists()).toEqual([]);
    expect(outline.hidden(thing)).toBe(false);
    frames(4);
    expect(lists()).toEqual([]);
    expect(outline.hidden(thing)).toBe(true);
    wall.setEnabled(false);
    frames();
    expect(lists()).toEqual(["body", "door"]);
    outline.dispose();
  });
  it("is covered where something stands in front of a part of it", () => {
    const thing = [box("thing", -4)];
    box("counter", 4, 1.4, 6);
    const { outline } = run();
    scene.render();
    outline.select([thing]);
    expect(outline.hidden(thing)).toBe(false);
    // The counter is drawn too, as what hides the line.
    expect(lists().sort()).toEqual(["counter", "thing"]);
    outline.dispose();
  });
});

it("rests while a screen of the world is read, and is there again after it", () => {
  const outline = createObjectOutline(scene),
    masks = () =>
      scene.customRenderTargets.filter(
        ({ name }) => name === "object-outline-mask",
      ).length;
  outline.select(box("desk", 0));
  scene.render();
  expect(masks()).toBe(1);
  restOutlines(scene, true);
  scene.render();
  expect([outline.active, outline.attached, masks()]).toEqual([
    false,
    false,
    0,
  ]);
  // What is chosen meanwhile waits too.
  outline.select(box("chair", 1));
  scene.render();
  expect(masks()).toBe(0);
  restOutlines(scene, false);
  scene.render();
  expect([outline.active, masks()]).toEqual([true, 1]);
  outline.dispose();
});
