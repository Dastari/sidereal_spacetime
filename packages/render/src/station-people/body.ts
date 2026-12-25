/**
 * Somebody on a station whose body moves (#877). It is drawn like the still one
 * it stands in for: the same points in the same paint, joined to one or two
 * skinned meshes and the face, so that waking somebody up adds no draws.
 */
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { VoxelCrewAction } from "@sidereal/content/crew-voxel-bundle";
import { createCrewTalk } from "../crew/crew-talk";
import type { createVoxelCrewVisual } from "../crew/voxel-crew";
import type { VoxelCrewMotion } from "../crew/voxel-crew-clips";
import type { VoxelCrewUse } from "../crew/crew-use";
import { dress, type Finishes, painted } from "../station-shops/bake";
import { AT_COUNTER_M, createHands, jobHands } from "./hands";
import type { Act } from "./mind";

/** The crew body looks to -Z, a customer stands at +Z. */
const HOME = Math.PI;
/** Height of the eyes that one looks at, metres. */
const EYES = 1.28;

export interface Fitted {
  crew: Awaited<ReturnType<typeof createVoxelCrewVisual>>;
  body: readonly Mesh[];
  leave(): void;
}
export interface Post {
  counter?: { topM: number; gapM: number };
  /** What they sit on, all day. */
  seat?: VoxelCrewUse;
}

export function livingBody(
  scene: Scene,
  stage: TransformNode,
  { crew, body, leave }: Fitted,
  finishes: Finishes,
) {
  const drawn: Mesh[] = [];
  const groups = { lit: [] as VertexData[], glow: [] as VertexData[] };
  for (const mesh of body) {
    if (mesh.material instanceof PBRMaterial && mesh.material.albedoTexture) {
      // The same finish as the picture on the still face.
      mesh.material.metallic = 0;
      mesh.material.roughness = 0.8;
      mesh.material.backFaceCulling = false;
      drawn.push(mesh);
      continue;
    }
    const data = VertexData.ExtractFromMesh(mesh, true, true);
    if (!data.positions || !data.indices || !data.matricesIndices) continue;
    // Every part of a body is bound to the same rig in the same pose, so the
    // points can stay where they are.
    const { kind, part } = painted(mesh, data, Matrix.Identity());
    part.matricesIndices = data.matricesIndices;
    part.matricesWeights = data.matricesWeights;
    groups[kind].push(part);
    mesh.layerMask = 0;
  }
  for (const kind of ["lit", "glow"] as const) {
    const [first, ...rest] = groups[kind];
    if (!first) continue;
    const mesh = new Mesh(`station-person:${kind}`, scene);
    (rest.length ? first.merge(rest, true) : first).applyToMesh(mesh);
    mesh.material = finishes[kind];
    mesh.skeleton = crew.skeleton ?? null;
    mesh.parent = crew.model;
    // A raised arm must not leave the picture before the rest of the body.
    mesh.alwaysSelectAsActiveMesh = true;
    drawn.push(mesh);
  }
  for (const mesh of drawn) {
    mesh.layerMask = 0x0fffffff;
    dress(mesh);
  }

  const props = new Map<"wipe" | "tablet", Mesh>();
  /** What a hand holds at a job, made when it is first needed. */
  function prop(job: "wipe" | "tablet") {
    let mesh = props.get(job);
    if (!mesh) {
      const color = (r: number, g: number, b: number) =>
        Array.from({ length: 6 }, () => new Color4(r, g, b, 1));
      const box = (size: Point, at: Point, paint: Color4[]) => {
        const part = MeshBuilder.CreateBox(
          `station-person:${job}`,
          {
            width: size[0],
            height: size[1],
            depth: size[2],
            faceColors: paint,
          },
          scene,
        );
        part.position.set(...at);
        part.bakeCurrentTransformIntoVertices();
        return part;
      };
      const parts =
        job === "wipe"
          ? [
              box(
                [0.016, 0.17, 0.2],
                [-0.04, 0.0, -0.03],
                color(0.06, 0.42, 0.48),
              ),
            ]
          : [
              box(
                [0.016, 0.2, 0.27],
                [0.045, 0.02, -0.06],
                color(0.05, 0.06, 0.08),
              ),
              box(
                [0.004, 0.17, 0.235],
                [0.055, 0.02, -0.06],
                color(0.1, 0.42, 0.5),
              ),
            ];
      mesh = parts.length > 1 ? Mesh.MergeMeshes(parts, true)! : parts[0]!;
      mesh.name = `station-person:${job}`;
      mesh.material = finishes.lit;
      mesh.parent = crew.joints.get(job === "wipe" ? "prop.R" : "prop.L")!;
      mesh.setEnabled(false);
      dress(mesh);
      props.set(job, mesh);
    }
    return mesh;
  }

  const hands = createHands(crew.root, {
    R: crew.joints.get("prop.R")!,
    L: crew.joints.get("prop.L")!,
  });
  crew.setJobGuide(hands.guide);
  const talk = createCrewTalk(crew.face);
  const look = new Vector3(),
    motion: VoxelCrewMotion = { moving: false, seated: false, attentive: true };
  crew.root.rotation.y = HOME;
  let gestures = 0,
    settling = 2;

  return {
    node: stage,
    crew,
    talk,
    meshes: drawn as readonly Mesh[],
    /** Above the head, in the world. */
    crown: (to: Vector3) =>
      to
        .copyFrom(crew.joints.get("head")!.getAbsolutePosition())
        .addInPlaceFromFloats(0, 0.62, 0),
    chin: (to: Vector3) =>
      to.copyFrom(crew.joints.get("head")!.getAbsolutePosition()),
    /** `on`: where on the floor, for a body whose node stays at the station's origin. */
    step(
      dt: number,
      act: Readonly<Act>,
      post: Post,
      on?: { x: number; y: number; facing: number; walks: boolean },
    ) {
      const { root } = crew,
        cos = Math.cos(on?.facing ?? 0),
        sin = Math.sin(on?.facing ?? 0),
        rightOf = (p: { ahead: number; right: number }) =>
          (on?.x ?? 0) - sin * p.ahead + cos * p.right,
        aheadOf = (p: { ahead: number; right: number }) =>
          (on?.y ?? 0) + cos * p.ahead + sin * p.right;
      root.position.set(-rightOf(act), 0, aheadOf(act));
      root.rotation.y = HOME + (on?.facing ?? 0) + act.yaw;
      motion.moving = !!on?.walks;
      if (act.look) {
        Vector3.TransformCoordinatesFromFloatsToRef(
          -rightOf(act.look),
          act.look.up ?? EYES,
          aheadOf(act.look),
          stage.computeWorldMatrix(true),
          look,
        );
        motion.lookPoint = look;
      } else motion.lookPoint = undefined;
      hands.step(
        dt,
        jobHands(
          act.job,
          act.jobS,
          post.counter && {
            topM: post.counter.topM,
            aheadM: Math.max(
              AT_COUNTER_M - 0.03,
              post.counter.gapM - act.ahead,
            ),
          },
          post.seat?.kind === "bench" ? post.seat : undefined,
        ),
        act.gesture?.hands,
      );
      for (const job of ["wipe", "tablet"] as const) {
        const held =
          act.job === job && hands.part(job === "wipe" ? "R" : "L") > 0.55;
        if (held || props.has(job)) prop(job).setEnabled(held);
      }
      if (act.gesture && act.gesture.count !== gestures) {
        gestures = act.gesture.count;
        crew.play(act.gesture.clip as VoxelCrewAction);
      }
      crew.face.setLook(act.eyes);
      talk.setMood(act.mood);
      talk.step(dt);
      motion.nod = talk.nod;
      motion.use = post.seat;
      // The legs still know which way it stood in the fitting room, and would
      // bring the whole body round from there. Without motion they forget it.
      motion.reducedMotion = settling > 0;
      if (settling) settling--;
      crew.update(motion);
    },
    dispose() {
      if (scene.isDisposed) return;
      for (const mesh of drawn) if (!body.includes(mesh)) mesh.dispose();
      for (const mesh of props.values()) mesh.dispose();
      leave();
      stage.dispose();
    },
  };
}
type Point = readonly [number, number, number];
export type LivingBody = ReturnType<typeof livingBody>;
