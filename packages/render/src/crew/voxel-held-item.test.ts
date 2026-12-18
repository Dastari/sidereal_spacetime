import { createVoxelHeldItem as createOperatorHeldItem } from "./operator-held-item";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { crewItem } from "@sidereal/content/crew-items";

// The item GLBs and armed clips are served assets; stand-ins record the calls.
const loaded: string[] = [];
const disposed: string[] = [];
const played: string[] = [];
vi.mock("../equipment/voxel-items", async (original) => {
  const actual = await original<typeof import("../equipment/voxel-items")>();
  return {
    ...actual,
    createVoxelItemVisual: async (
      scene: Scene,
      parent: TransformNode,
      id: string,
    ) => {
      loaded.push(id);
      const root = new TransformNode("item:" + id, scene);
      root.parent = parent;
      const supportTarget = new TransformNode("support:" + id, scene);
      supportTarget.parent = root;
      return {
        item: crewItem(id),
        root,
        supportTarget,
        play: (action: string) => played.push(`${id}:${action}`),
        getMuzzleWorld: () => undefined,
        dispose: () => {
          disposed.push(id);
          root.dispose();
        },
      };
    },
  };
});
vi.mock("@babylonjs/core/Loading/sceneLoader", () => ({
  SceneLoader: {
    LoadAssetContainerAsync: async () => ({ dispose: () => undefined }),
  },
}));
import { createVoxelHeldItem, holsterTransform } from "./voxel-held-item";

import { equipVoxelCrewItem } from "./voxel-crew-kit";

const engines: NullEngine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
  loaded.length = disposed.length = played.length = 0;
});

function fakeCrew(scene: Scene) {
  const socket = (name: string) => new TransformNode(name, scene);
  const socketNodes: Record<string, TransformNode> = {};
  for (const name of [
    "socket.hand.R",
    "socket.hand.L",
    "socket.hip.R",
    "socket.hip.L",
    "socket.back",
    "socket.belt",
  ])
    socketNodes[name] = socket(name);
  const clips: string[] = [];
  let armed: string | null = null;
  let supportTarget: TransformNode | null = null;
  return {
    socketNodes,
    clips,
    activeClips: [] as string[],
    get supportTarget() {
      return supportTarget;
    },
    setSupportTarget(target: TransformNode | null) {
      supportTarget = target;
    },
    get armed() {
      return armed;
    },
    addClips: () => [],
    setArmedClass(cls: string | null) {
      armed = cls;
      this.activeClips = cls ? [`${cls}.idle_armed`] : [];
    },
    play: (clip: string) => clips.push(clip),
  };
}

describe("held r001 item attachments", () => {
  it("an out-of-order preview load cannot override the selected pose", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const scene = new Scene(engine);
    const crew = fakeCrew(scene);
    const current = await equipVoxelCrewItem(scene, crew as never, "rifle");
    const stale = await equipVoxelCrewItem(
      scene,
      crew as never,
      "pistol",
      () => false,
    );
    stale.dispose();
    scene.onBeforeAnimationsObservable.notifyObservers(scene);
    expect(crew.armed).toBe("rifle");
    expect(crew.supportTarget).toBe(current.supportTarget);
    current.dispose();
  });

  it("dashboard equipment previews use the same ready/aim grip and release reload/seated poses", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const scene = new Scene(engine);
    const crew = fakeCrew(scene);
    const visual = await equipVoxelCrewItem(scene, crew as never, "rifle");
    expect(crew.supportTarget).toBe(visual.supportTarget);
    for (const clips of [
      ["rifle.aim:upper"],
      ["rifle.run_armed:upper", "run:lower"],
    ]) {
      crew.activeClips = clips;
      scene.onBeforeAnimationsObservable.notifyObservers(scene);
      expect(crew.supportTarget).toBe(visual.supportTarget);
    }
    for (const clips of [["rifle.reload:upper"], ["sit_idle"]]) {
      crew.activeClips = clips;
      scene.onBeforeAnimationsObservable.notifyObservers(scene);
      expect(crew.supportTarget).toBeNull();
    }
    visual.dispose();
    expect(crew.supportTarget).toBeNull();
    crew.activeClips = ["rifle.aim:upper"];
    scene.onBeforeAnimationsObservable.notifyObservers(scene);
    expect(crew.supportTarget).toBeNull();
  });

  it("converts the authored back-holster offset and rotation from Blender to glTF", () => {
    const result = holsterTransform(crewItem("rifle").holster!);
    expect(result.position.asArray()).toEqual([0, -0.04, 0.08]);
    const [x, y, z, w] = result.rotation.asArray();
    expect(x).toBeCloseTo(0.683012, 5);
    expect(y).toBeCloseTo(0.183017, 5);
    expect(z).toBeCloseTo(0.183017, 5);
    expect(w).toBeCloseTo(0.683012, 5);
  });

  it("pins a held two-handed item's support grip and releases it for reload, holster and disposal", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const scene = new Scene(engine);
    const crew = fakeCrew(scene);
    const held = createVoxelHeldItem(scene, crew as never);
    held.set("rifle");
    await vi.waitFor(() => expect(held.phase).toBe("held"));
    expect(crew.supportTarget).toBe(held.visual!.supportTarget);
    crew.activeClips = ["sit_idle"];
    scene.onBeforeAnimationsObservable.notifyObservers(scene);
    expect(crew.supportTarget).toBeNull();
    crew.activeClips = ["rifle.reload:upper"];
    scene.onBeforeAnimationsObservable.notifyObservers(scene);
    expect(crew.supportTarget).toBeNull();
    crew.activeClips = ["rifle.walk_armed:upper", "walk:lower"];
    scene.onBeforeAnimationsObservable.notifyObservers(scene);
    expect(crew.supportTarget).toBe(held.visual!.supportTarget);
    held.set(null);
    expect(crew.supportTarget).toBeNull();
    held.dispose();
    expect(crew.supportTarget).toBeNull();
    scene.dispose();
  });

  it("replaces models directly and discards superseded loads without queued gestures", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const scene = new Scene(engine);
    const crew = fakeCrew(scene);
    const held = createVoxelHeldItem(scene, crew as never);
    held.set("pistol");
    await vi.waitFor(() => expect(held.phase).toBe("held"));
    expect(held.visual!.root.parent).toBe(crew.socketNodes["socket.hand.R"]);
    held.set("rifle");
    expect(disposed).toEqual(["pistol"]);
    expect(held.phase).toBeNull();
    held.set("compact-carbine");
    held.set("compact-carbine");
    await vi.waitFor(() => expect(held.itemId).toBe("compact-carbine"));
    expect(loaded).toEqual(["pistol", "rifle", "compact-carbine"]);
    expect(disposed).toEqual(["pistol", "rifle"]);
    expect(held.phase).toBe("held");
    expect(held.visual!.root.parent).toBe(crew.socketNodes["socket.hand.R"]);
    expect(crew.clips).toEqual([]);
    held.set(null);
    expect(held.phase).toBeNull();
    expect(crew.armed).toBeNull();
    held.dispose();
    scene.dispose();
  });

  it("reloads with the class clip and the item's reload part clip", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const scene = new Scene(engine);
    const crew = fakeCrew(scene);
    const held = createVoxelHeldItem(scene, crew as never);
    held.set("shotgun");
    await vi.waitFor(() => expect(held.phase).toBe("held"));
    expect(held.reload()).toBe(true);
    expect(crew.clips).toEqual(["shotgun.reload"]);
    expect(played).toEqual(["shotgun:reload"]);
    held.playItem("fire");
    expect(played).toContain("shotgun:fire");
    held.dispose();
    scene.dispose();
  });
});

it("qualified stow keeps the same item visible and guards every ordinary held writer until release", async () => {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine),
    crew = fakeCrew(scene);
  const held = createOperatorHeldItem(scene, crew as never, {
    instant: () => true,
  });
  held.set("pistol");
  await held.whenComplete();
  const visual = held.visual!,
    ordinaryParent = visual.root.parent;
  const ordinary = visual.root.computeWorldMatrix(true).clone();
  const dock = new TransformNode("station-rack", scene);
  const stow = Matrix.Compose(
    Vector3.One(),
    Quaternion.RotationAxis(Vector3.Up(), 0.4),
    new Vector3(-0.5, 0.9, 0.3),
  );
  const scope = held.claimOperatorStow(
    Symbol("current-generation"),
    "pistol",
    dock,
    stow,
  );
  const loadCount = loaded.length,
    clipCount = crew.clips.length;
  held.set("rifle");
  held.set(null);
  held.reload();
  held.playItem("fire");
  scene.onBeforeAnimationsObservable.notifyObservers(scene);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(held.visual).toBe(visual);
  expect(held.itemId).toBe("pistol");
  expect(held.phase).toBe("held");
  expect(visual.root.parent).toBe(dock);
  expect(visual.root.isEnabled()).toBe(true);
  expect(Array.from(visual.root.computeWorldMatrix(true).m)).toEqual(
    Array.from(stow.m),
  );
  expect(loaded).toHaveLength(loadCount);
  expect(crew.clips).toHaveLength(clipCount);
  expect(played).toEqual([]);
  expect(held.muzzle()).toBeUndefined();
  expect(crew.supportTarget).toBeNull();
  expect(() =>
    held.claimOperatorStow(Symbol(), "pistol", dock, stow),
  ).toThrow();
  scope.release();
  scope.release();
  expect(visual.root.parent).toBe(ordinaryParent);
  expect(Array.from(visual.root.computeWorldMatrix(true).m)).toEqual(
    Array.from(ordinary.m),
  );
  held.set("rifle");
  await held.whenComplete();
  expect(held.itemId).toBe("rifle");
  held.dispose();
  held.dispose();
  expect(disposed.filter((id) => id === "pistol")).toHaveLength(1);
  expect(disposed.filter((id) => id === "rifle")).toHaveLength(1);
});
