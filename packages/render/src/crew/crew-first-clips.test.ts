import { readFileSync } from "node:fs";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import {
  CREW_FIRST_ANIMS_URL,
  CREW_STUDY,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createVoxelCrewVisual } from "./voxel-crew";
import type { VoxelCrewMotion } from "./voxel-crew-clips";

const read = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL("../../../../assets/runtime" + url.slice(7), import.meta.url),
    ),
  );
const whole = crewStudyUrl(CREW_STUDY.animation.file);
const parse = (scene: Scene, url: string) =>
  SceneLoader.LoadAssetContainerAsync("", read(url), scene, undefined, ".glb");
/** The whole file arrives when the test says so. */
let arrive: () => Promise<void>;
vi.mock("./crew-study-assets", () => ({
  loadFirstStudyAnimations: (scene: Scene) =>
    parse(scene, CREW_FIRST_ANIMS_URL),
  loadStudyGaits: async () => undefined,
  loadAllStudyAnimations: (scene: Scene) =>
    new Promise<AssetContainer>((resolve) => {
      arrive = async () => resolve(await parse(scene, whole));
    }),
}));

let engine: NullEngine, scene: Scene;
const body = (studyAnimation?: Uint8Array) =>
  createVoxelCrewVisual(
    scene,
    new TransformNode("ship", scene),
    read(crewStudyUrl(CREW_STUDY.body.file)),
    { faceAtlas: false, studyAnimation },
  );
type Body = Awaited<ReturnType<typeof body>>;
const joints = (crew: Body) =>
  [...crew.joints.values()].map((j) =>
    j.computeWorldMatrix(true).getTranslation().clone(),
  );
const apart = (a: Vector3[], b: Vector3[]) =>
  Math.max(...a.map((p, i) => Vector3.Distance(p, b[i])));
const step = (
  crews: Body[],
  m: Partial<VoxelCrewMotion>,
  seconds: number,
  each?: () => void,
) => {
  for (let i = 0; i < seconds * 60; i++) {
    for (const crew of crews)
      crew.update({ moving: false, seated: false, ...m });
    scene.render();
    each?.();
  }
};

beforeEach(() => {
  engine = new NullEngine();
  engine.getDeltaTime = () => 1000 / 60;
  // Work that is spread over pictures by the clock is done at once, for both bodies in the same picture.
  vi.spyOn(performance, "now").mockReturnValue(0);
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.useConstantAnimationDeltaTime = true;
  scene.activeCamera = new FreeCamera("c", new Vector3(0, 1, -4), scene);
});
afterEach(() => {
  vi.restoreAllMocks();
  scene.dispose();
  engine.dispose();
});

const aimPoint = new Vector3(0.6, 1.1, -5);
const eva = {
  phase: "free" as const,
  forward: 0,
  strafe: 0,
  turn: 0,
  walking: false,
  cycling: false,
};
it("stands, walks and sits before the other clips are here, as it does with them", async () => {
  const crews = [await body(), await body(read(whole))];
  const [early, late] = crews;
  for (const cls of [null, "rifle", "pistol"]) {
    for (const crew of crews) crew.setArmedClass(cls);
    for (const motion of [
      {},
      { moving: true, speed: 1 },
      { seated: true },
      { crouching: true },
      { eva },
    ])
      step(crews, motion, 0.5, () =>
        expect(apart(joints(early), joints(late))).toBeLessThan(1e-4),
      );
  }
}, 60000);

it.each<
  [string, string | null, Partial<VoxelCrewMotion>, Partial<VoxelCrewMotion>]
>([
  ["aims", "rifle", { combat: true, aimPoint }, {}],
  ["climbs", null, { climbing: true }, {}],
  ["carries", null, { carrying: true }, {}],
  ["flies", null, { eva: { ...eva, forward: 1 } }, { eva }],
  ["is down", null, { downed: true }, {}],
])(
  "goes over to the right clip when the others arrive: %s",
  async (_, cls, motion, from) => {
    const crews = [await body(), await body(read(whole))];
    const [early, late] = crews;
    for (const crew of crews) crew.setArmedClass(cls);
    step(crews, motion, 0.5);
    expect(apart(joints(early), joints(late))).toBeGreaterThan(0.02);
    // A gesture that is not here yet is left out, and breaks nothing.
    early.play("wave");
    expect(early.acting).toBeUndefined();
    /** The longest way of a joint in one frame. */
    const fastest = (crew: Body) => {
      let last = joints(crew),
        most = 0;
      step(crews, motion, 2, () => {
        const now = joints(crew);
        most = Math.max(most, apart(now, last));
        last = now;
      });
      return most;
    };
    await arrive();
    await Promise.resolve();
    const arriving = fastest(early);
    expect(early.layers).toEqual(late.layers);
    expect(early.activeClips).toEqual(late.activeClips);
    if (!motion.climbing && !motion.eva)
      expect(apart(joints(early), joints(late))).toBeLessThan(0.05);
    // It blends as a body with all clips does when it starts the same thing.
    step(crews, from, 1.5);
    expect(arriving).toBeLessThan(fastest(late) * 1.15);
  },
  60000,
);
