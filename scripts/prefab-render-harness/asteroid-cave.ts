/** The first giant asteroid as a proposal for review: its plan, and how the upper part comes off. */
import type { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateDisc } from "@babylonjs/core/Meshes/Builders/discBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import {
  buildCave,
  type CavePlan,
} from "../../packages/render/src/mining/look/cave";
import {
  rockMaterial,
  rockMesh,
} from "../../packages/render/src/mining/look/material";
import { fadeableMaterial } from "../../packages/render/src/station/fade";
import { setMeshRole } from "../../packages/render/src/mesh-roles";

/** 480 m across. The way in is wide enough for the largest ship of the game to turn in. */
export const FIRST_CAVE: CavePlan = {
  ...{ seed: 41, stone: "none", cut: 6 },
  body: [
    { x: -60, y: 20, r: 165, tall: 0.62 },
    { x: 95, y: 35, r: 150, tall: 0.6 },
    { x: 175, y: -55, r: 95, tall: 0.6 },
    { x: -150, y: -60, r: 105, tall: 0.62 },
    { x: 10, y: 110, r: 110, tall: 0.55 },
  ],
  hollows: [
    {
      at: [
        { x: -20, y: -190, r: 42, up: 34, down: 24 },
        { x: -28, y: -120, r: 28, up: 24, down: 18 },
        { x: -70, y: -70, r: 26, up: 22, down: 18 },
        { x: -78, y: -15, r: 28, up: 24, down: 18 },
        { x: -30, y: 25, r: 30, up: 26, down: 20 },
        { x: 30, y: 45, r: 58, up: 44, down: 24 },
        { x: 88, y: 40, r: 62, up: 46, down: 24 },
      ],
    },
    {
      at: [
        { x: -78, y: -15, r: 20, up: 18, down: 15 },
        { x: -125, y: 12, r: 17, up: 16, down: 14 },
        { x: -150, y: 40, r: 34, up: 26, down: 17 },
      ],
    },
    {
      at: [
        { x: 110, y: 20, r: 20, up: 18, down: 15 },
        { x: 150, y: -25, r: 15, up: 14, down: 13 },
        { x: 172, y: -58, r: 30, up: 22, down: 16 },
      ],
    },
  ],
  dents: [
    { x: -120, y: 90, h: 88, r: 46 },
    { x: 60, y: 120, h: 70, r: 34 },
    { x: 150, y: 10, h: 82, r: 40 },
    { x: -50, y: 40, h: 112, r: 30 },
    { x: -190, y: -70, h: 50, r: 36 },
    { x: 20, y: 0, h: 100, r: 52 },
  ],
  seams: [
    { mineral: "crystal", x: -160, y: 55, r: 48 },
    { mineral: "ice", x: 185, y: -75, r: 44 },
    { mineral: "titanium", x: 130, y: 80, r: 55 },
    { mineral: "copper", x: -95, y: -50, r: 40 },
  ],
};
export interface CaveView {
  /** 1: whole, as for everybody outside; 0: the upper part is off, as for those within. */
  roof: number;
  /** Share of the sunlight that is left in the dark. */
  dark?: number;
  lamps?: {
    x: number;
    y: number;
    h: number;
    colour: [number, number, number];
    strength: number;
    reach: number;
    /** A cone to that place; without it, light all around. */
    to?: { x: number; y: number };
    angle?: number;
  }[];
}
export function createCave(scene: Scene) {
  const t0 = performance.now(),
    cave = buildCave(FIRST_CAVE),
    ms = Math.round(performance.now() - t0),
    material = rockMaterial(scene),
    lid = rockMaterial(scene);
  fadeableMaterial(lid);
  const inside = rockMesh(cave.inside, material),
    cut = rockMesh(cave.cut, material),
    lower = rockMesh(cave.lower, lid),
    upper = rockMesh(cave.upper, lid),
    /** Under everything, so that no star is seen through the rock. */
    night = setMeshRole(
      CreateDisc("cave-night", { radius: 1400, tessellation: 24 }, scene),
      "environment",
    ),
    black = new StandardMaterial("cave-night", scene),
    meshes = [inside, cut, lower, upper, night],
    lights: (PointLight | SpotLight)[] = [];
  black.disableLighting = true;
  black.emissiveColor = Color3.Black();
  black.backFaceCulling = false;
  fadeableMaterial(black);
  night.material = black;
  night.rotation.x = Math.PI / 2;
  let bright: [{ intensity: number }, number][] | undefined;
  return {
    cost: {
      ms,
      ...{
        outside: (cave.lower.indices.length + cave.upper.indices.length) / 3,
      },
      ...{ inside: cave.inside.indices.length / 3 },
      cut: cave.cut.indices.length / 3,
    },
    show(view: CaveView | undefined, ship: { x: number; y: number }) {
      for (const light of lights.splice(0)) light.dispose();
      bright ??= scene.lights.map((light) => [light, light.intensity]);
      const within = !!view && view.roof < 1;
      for (const [light, full] of bright)
        light.intensity = full * (within ? (view.dark ?? 1) : 1);
      for (const mesh of meshes) {
        mesh.setEnabled(!!view);
        mesh.position.set(-ship.x, 0, ship.y);
      }
      if (!view) return;
      night.position.set(0, -70, 0);
      for (const mesh of [lower, upper] as Mesh[]) {
        mesh.visibility = view.roof;
        mesh.setEnabled(view.roof > 0);
      }
      night.visibility = 1 - view.roof;
      for (const mesh of [cut, night]) mesh.setEnabled(view.roof < 1);
      for (const lamp of view.lamps ?? []) {
        const at = new Vector3(lamp.x - ship.x, lamp.h, ship.y - lamp.y),
          light = lamp.to
            ? new SpotLight(
                "cave-lamp",
                at,
                new Vector3(
                  lamp.to.x - lamp.x,
                  -lamp.h - 4,
                  lamp.y - lamp.to.y,
                ).normalize(),
                lamp.angle ?? 1.1,
                1.5,
                scene,
              )
            : new PointLight("cave-lamp", at, scene);
        light.falloffType = 2;
        light.range = lamp.reach;
        light.intensity = lamp.strength;
        light.diffuse = Color3.FromArray(lamp.colour);
        light.specular = light.diffuse;
        lights.push(light);
      }
    },
  };
}
