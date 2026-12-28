/** The rock that a station was built into, and the loose stones that drift along with it. Both are made in
 * a worker of their own from the plan (`mining/look/works.ts`), first with wide triangles, which stay for
 * the view from afar. */
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPlan, StationRock } from "@sidereal/content/station-plan";
import type { PackedRock } from "../mining/look/job";
import { rockMaterial, rockMesh } from "../mining/look/material";
import { createRockBuilder } from "../mining/look/rock-builder";
import { worksPlan } from "../mining/look/works";
import { setMeshRole } from "../mesh-roles";
import { fadeableMaterial } from "./fade";
import type { StationDrift } from "./scenery";

/** Width of a triangle from near and from afar, metres. */
const NEAR_STEP_M = 1.35,
  FAR_STEP_M = 2.9;
/** Under the floor of the hangars, which lie three decks below the ships. */
const HEART_M = -16.6;

/** The rock is a skin. Where it is cut open round a ship on its way down one would look through it at the
 * stars, so dark stone lies under it: its masses, flat, as [x, height, -y]. */
export function heartOfRock({ masses }: StationRock) {
  const positions: number[] = [],
    indices: number[] = [];
  for (const { outline } of masses) {
    const first = positions.length / 3;
    outline.forEach(([x, y], i) => {
      positions.push(x, HEART_M, -y);
      if (i > 1) indices.push(first, first + i - 1, first + i);
    });
  }
  return { positions, indices };
}

export function createStationRock(
  scene: Scene,
  parent: TransformNode,
  plan: StationPlan,
  drift: StationDrift | undefined,
) {
  const works = worksPlan(plan);
  if (!works) return;
  const material = rockMaterial(scene),
    builder = createRockBuilder();
  fadeableMaterial(material);
  // Where a sharp edge folds the skin over one would look through it into the dark. Every corner knows
  // where the open side is, so both sides of a face have the same light.
  material.backFaceCulling = false;
  let near: Mesh | undefined,
    far: Mesh | undefined,
    heart: Mesh | undefined,
    away = false,
    hidden = false,
    cut = false,
    news = false;
  const show = () => {
    if (cut && !hidden && !heart) {
      const dark = new StandardMaterial("rock-heart", scene);
      dark.disableLighting = true;
      dark.backFaceCulling = false;
      dark.emissiveColor = new Color3(0.012, 0.012, 0.015);
      heart = setMeshRole(
        new Mesh("station-exterior:rock:heart", scene),
        "environment",
      );
      Object.assign(new VertexData(), heartOfRock(plan.rock!)).applyToMesh(
        heart,
      );
      heart.material = dark;
      heart.isPickable = false;
      heart.parent = parent;
    }
    heart?.setEnabled(cut && !hidden);
    near?.setEnabled(!hidden && !away);
    far?.setEnabled(!hidden && (away || !near));
  };
  const take = (rock: PackedRock | undefined, owner: TransformNode) => {
    if (!rock) return;
    const mesh = rockMesh(rock, material);
    mesh.parent = owner;
    news = true;
    return mesh;
  };
  builder.build(
    { kind: "works", works, step: FAR_STEP_M, drift: [] },
    () => 0,
    ([body]) => {
      far = take(body, parent);
      if (far) far.name = "station-exterior:rock:far";
      show();
    },
  );
  builder.build(
    {
      ...{ kind: "works", works, step: NEAR_STEP_M },
      drift: (drift?.groups ?? []).map(({ middle, stones }) => ({
        middle,
        stones,
      })),
    },
    () => 1,
    ([body, ...loose]) => {
      near = take(body, parent);
      if (near) near.name = "station-exterior:rock";
      loose.forEach((rock, i) => take(rock, drift!.groups[i]!.node));
      show();
      builder.dispose();
    },
  );
  return {
    /** True once after some of it has come. */
    show(next: {
      far: boolean;
      hidden: boolean;
      /** A ship goes down or up, and what lies above it is cut open. */
      cut: boolean;
    }) {
      const changed =
        news || next.far !== away || next.hidden !== hidden || next.cut !== cut;
      ({ far: away, hidden, cut } = next);
      news = false;
      if (changed) show();
      return changed;
    },
    /** 0 to 1: its lamps hang on the power of the station. */
    lamps: (light: number) => material.setLamps(light),
    get ready() {
      return !!near;
    },
    dispose() {
      builder.dispose();
      near?.dispose();
      far?.dispose();
      heart?.dispose(false, true);
      material.dispose();
    },
  };
}
export type StationRockView = ReturnType<typeof createStationRock>;
