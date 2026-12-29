/** The rock that a station was built into, and the loose stones that drift along with it. Both are made in
 * a worker of their own from the plan (`mining/look/works.ts`), first with wide triangles, which stay for
 * the view from afar. */
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPlan } from "@sidereal/content/station-plan";
import type { PackedRock } from "../mining/look/job";
import { rockMaterial, rockMesh } from "../mining/look/material";
import { createRockBuilder } from "../mining/look/rock-builder";
import { worksPlan } from "../mining/look/works";
import { fadeableMaterial } from "./fade";
import type { StationDrift } from "./scenery";

/** Width of a triangle from near and from afar, metres. */
const NEAR_STEP_M = 1.35,
  FAR_STEP_M = 2.9;

export function createStationRock(
  scene: Scene,
  parent: TransformNode,
  plan: StationPlan,
  drift: StationDrift | undefined,
  resources: { dispose(): void }[],
) {
  const works = worksPlan(plan);
  if (!works) return;
  const builder = createRockBuilder(undefined, { allowSync: false });
  const material = rockMaterial(scene);
  fadeableMaterial(material);
  // Where a sharp edge folds the skin over one would look through it into the dark. Every corner knows
  // where the open side is, so both sides of a face have the same light.
  material.backFaceCulling = false;
  let near: Mesh | undefined,
    far: Mesh | undefined,
    away = false,
    hidden = false,
    failed = false,
    gaveUp = false,
    news = false;
  const show = () => {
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
  // Own the in-flight jobs even if posting one throws, or the station
  // disappears before its shell iterator returns.
  resources.push({
    dispose() {
      builder.dispose();
      near?.dispose();
      far?.dispose();
      material.dispose();
    },
  });
  builder.build(
    { kind: "works", works, step: FAR_STEP_M, drift: [] },
    () => 0,
    ([body]) => {
      far = take(body, parent);
      if (!builder.unavailable) failed ||= !far;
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
      if (!builder.unavailable) failed ||= !near;
      if (near) near.name = "station-exterior:rock";
      loose.forEach((rock, i) => take(rock, drift!.groups[i]!.node));
      show();
      builder.dispose();
    },
  );
  return {
    /** True once after some of it has come. */
    show(next: { far: boolean; hidden: boolean }) {
      builder.checkStalls();
      const changed = news || next.far !== away || next.hidden !== hidden;
      ({ far: away, hidden } = next);
      news = false;
      if (changed) show();
      return changed;
    },
    /** 0 to 1: its lamps hang on the power of the station. */
    lamps: (light: number) => material.setLamps(light),
    /** Drops a persistently failing rock without tearing down the station shell. */
    giveUp() {
      gaveUp = true;
      failed = false;
      builder.dispose();
      near?.dispose();
      near = undefined;
      far?.dispose();
      far = undefined;
    },
    get ready() {
      if (gaveUp) return true;
      builder.checkStalls();
      return !!near || builder.unavailable;
    },
    get visible() {
      return !!far || !!near;
    },
    get failed() {
      return !gaveUp && failed;
    },
  };
}
export type StationRockView = ReturnType<typeof createStationRock>;
