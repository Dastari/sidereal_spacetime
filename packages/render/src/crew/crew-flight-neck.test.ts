import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import {
  CREW_STUDY,
  crewStudyPartFile,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import "@babylonjs/loaders/glTF";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { headAndPack, headInPack } from "./crew-flight-neck";
import { loadFlightlinePart } from "./crew-flightline";
import { createVoxelCrewVisual } from "./voxel-crew";
import { drawNothing } from "./crew-test-support";

const bytes = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        `../../../../assets/runtime/${url.slice("/assets/".length)}`,
        import.meta.url,
      ),
    ),
  );
const engine = new NullEngine();
engine.getDeltaTime = () => 16;
const scene = new Scene(engine);
scene.useRightHandedSystem = true;
scene.useConstantAnimationDeltaTime = true;
scene.activeCamera = new FreeCamera("view", new Vector3(0, 1, -4), scene);
drawNothing(scene);
let crew: Awaited<ReturnType<typeof createVoxelCrewVisual>>;
beforeAll(async () => {
  vi.stubGlobal("fetch", async (url: string) => new Response(bytes(url)));
  crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("deck", scene),
    bytes(crewStudyUrl(CREW_STUDY.body.file)),
    {
      faceAtlas: false,
      studyAnimation: bytes(crewStudyUrl(CREW_STUDY.animation.file)),
    },
  );
}, 30_000);
afterAll(() => {
  vi.unstubAllGlobals();
  crew.dispose();
  scene.dispose();
  engine.dispose();
});

const drift = {
  phase: "free",
  forward: 0,
  strafe: 0,
  turn: 0,
  walking: false,
  cycling: false,
} as const;
const FLIGHT = [
  drift,
  { ...drift, forward: 1 },
  { ...drift, strafe: 1 },
  { ...drift, turn: 1 },
];
function fly(eva: (typeof FLIGHT)[number] | undefined, frames: number) {
  for (let i = 0; i < frames; i++) {
    crew.update({ moving: false, seated: false, eva });
    scene.render();
  }
  for (const node of crew.root.getChildTransformNodes(false))
    node.computeWorldMatrix(true);
}
/** Where the head has gone from the rest pose, seen from the chest. */
function pose() {
  const carried = (name: string) =>
    crew
      .skeleton!.bones.find((bone) => bone.name === name)!
      .getAbsoluteInverseBindMatrix()
      .multiply(crew.joints.get(name)!.computeWorldMatrix(true));
  return carried("head").multiply(Matrix.Invert(carried("chest")));
}
/** Degrees the head is tilted back. */
const tilt = () => {
  const to = Vector3.TransformNormal(new Vector3(0, 0, -1), pose());
  return (Math.atan2(to.y, -to.z) * 180) / Math.PI;
};
async function wear(...ids: string[]) {
  const off: (() => void)[] = [];
  for (const id of ids) {
    const { file } = crewStudyPartFile(id, false, "full", "stand")!;
    off.push(crew.attachPart((await loadFlightlinePart(scene, file))!));
  }
  return () => off.forEach((remove) => remove());
}

const ids = (slot: string) =>
  Object.entries(CREW_STUDY.parts)
    .filter(([id, part]) => part.slot === slot && !/common|rare/.test(id))
    .map(([id]) => id);
/** Each helmet with the pack of its own set, and with the jetpack. */
const pairs = ids("helmet").flatMap((helmet) => {
  const own = helmet.replace("helmet", "back");
  return [...(CREW_STUDY.parts[own] ? [own] : []), "back.eva_jetpack"].map(
    (pack) => [helmet, pack] as const,
  );
});

it("keeps every helmet out of the pack in free flight", async () => {
  expect(pairs.length).toBeGreaterThan(100);
  const faults: string[] = [];
  for (const [i, [helmet, pack]] of pairs.entries()) {
    const off = await wear(helmet, pack);
    const depth = headInPack(headAndPack(crew.root.getChildMeshes()));
    // Some gear touches already while standing.
    const allowed = Math.max(0, depth(Matrix.Identity())) + 1;
    fly(FLIGHT[i % FLIGHT.length], 25);
    const deep = depth(pose());
    if (deep > allowed || tilt() < -5)
      faults.push(`${helmet} with ${pack}: ${deep.toFixed(1)}`);
    off();
  }
  expect(faults).toEqual([]);
}, 120_000);

it("measures again for other gear, and leaves a bare back alone", async () => {
  // Measured from the first frames, while the body is still on its way down.
  fly(undefined, 60);
  let off = await wear("armor.helmet.t3", "armor.back.t3");
  fly(drift, 60);
  expect(tilt()).toBeLessThan(40);
  off();
  off = await wear("armor.helmet.t3");
  fly(drift, 5);
  expect(tilt()).toBeGreaterThan(60);
  off();
  // Back on its feet the head is where the clips put it.
  off = await wear("armor.helmet.t3", "armor.back.t3");
  fly(drift, 5);
  fly(undefined, 60);
  const worn = tilt();
  off();
  fly(undefined, 1);
  expect(tilt()).toBeCloseTo(worn, 0);
}, 30_000);
