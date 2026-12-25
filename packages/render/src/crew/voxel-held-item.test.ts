import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CREW_ITEMS, crewItem } from "@sidereal/content/crew-items";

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
      const body = new Mesh("body:" + id, scene);
      body.parent = root;
      body.metadata = { role: "equipment" };
      const supportTarget = new TransformNode("support:" + id, scene);
      supportTarget.parent = root;
      return {
        item: crewItem(id),
        root,
        supportTarget,
        setSightDeployed: () => undefined,
        setPalette: () => undefined,
        partClip: () => undefined,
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
import {
  createVoxelHeldItem,
  holsterTransform,
  studyItemPalette,
} from "./voxel-held-item";

import { equipVoxelCrewItem } from "./voxel-crew-kit";
import { opensForPlayer } from "../see-player";

const engines: NullEngine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
  loaded.length = disposed.length = played.length = 0;
});

function fakeCrew(scene: Scene) {
  const root = new TransformNode("crew-root", scene);
  const joints = new Map<string, TransformNode>([
    ["prop.R", new TransformNode("prop.R", scene)],
    ["prop.L", new TransformNode("prop.L", scene)],
    ["chest", new TransformNode("chest", scene)],
    ["pelvis", new TransformNode("pelvis", scene)],
  ]);
  const clips: string[] = [];
  let armed: string | null = null;
  let supportTarget: TransformNode | null = null;
  return {
    root,
    joints,
    socketNodes: {} as Record<string, TransformNode>,
    appearance: {},
    raisedSight: false,
    seated: false,
    upright: true,
    ducked: 0,
    clips,
    activeClips: [] as string[],
    get supportTarget() {
      return supportTarget;
    },
    setSupportTarget(target: TransformNode | null) {
      supportTarget = target;
    },
    setGripGuide: () => undefined,
    setFreeHandGuide: () => undefined,
    setSlungRoom: () => undefined,
    get armed() {
      return armed;
    },
    setArmedClass(cls: string | null) {
      armed = cls;
      this.activeClips = cls ? [`${cls}.idle_armed`] : [];
    },
    play: (clip: string) => clips.push(clip),
  };
}

describe("held item attachments", () => {
  it("shows an item in the same colours in every hand", () => {
    const vivid = {
      suit: "#ff0000",
      trim: "#00ff00",
      insignia: "#0000ff",
      accent: "#ffff00",
      light: "#ff00ff",
      visor: "#00ffff",
    };
    for (const item of CREW_ITEMS)
      expect(studyItemPalette(vivid, item), item.id).toEqual(
        studyItemPalette({}, item),
      );
  });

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

  it("equipment previews bind the support target and release it on disposal", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const scene = new Scene(engine);
    const crew = fakeCrew(scene);
    const visual = await equipVoxelCrewItem(scene, crew as never, "rifle");
    expect(crew.supportTarget).toBe(visual.supportTarget);
    scene.onBeforeAnimationsObservable.notifyObservers(scene);
    expect(crew.supportTarget).toBe(visual.supportTarget);
    visual.dispose();
    expect(crew.supportTarget).toBeNull();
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

  it("stays whole when the circle opens a wall in front of the person", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const scene = new Scene(engine);
    const held = createVoxelHeldItem(scene, fakeCrew(scene) as never);
    held.set("rifle");
    await vi.waitFor(() => expect(held.phase).toBe("held"));
    const parts = held.visual!.root.getChildMeshes();
    expect(parts).toHaveLength(1);
    expect(parts.some(opensForPlayer)).toBe(false);
    held.dispose();
  });

  it("pins a held item's support grip while held and releases it on clear and disposal", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const scene = new Scene(engine);
    const crew = fakeCrew(scene);
    const held = createVoxelHeldItem(scene, crew as never);
    held.set("rifle");
    await vi.waitFor(() => expect(held.phase).toBe("held"));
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
    expect(held.visual!.root.parent).toBe(crew.joints.get("prop.R"));
    held.set("rifle");
    expect(disposed).toEqual(["pistol"]);
    expect(held.phase).toBeNull();
    held.set("compact-carbine");
    held.set("compact-carbine");
    await vi.waitFor(() => expect(held.itemId).toBe("compact-carbine"));
    expect(loaded).toEqual(["pistol", "rifle", "compact-carbine"]);
    expect(disposed).toEqual(["pistol", "rifle"]);
    expect(held.phase).toBe("held");
    expect(held.visual!.root.parent).toBe(crew.joints.get("prop.R"));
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
