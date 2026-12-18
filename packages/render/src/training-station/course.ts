import type { Scene } from "@babylonjs/core/scene";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateDisc } from "@babylonjs/core/Meshes/Builders/discBuilder";
import { barriers, displays, dummies, EDGE, ramp, stores } from "./crew-arena";

export function course(scene: Scene, variant: "studio" | "station") {
  function matte(name: string, color: string) {
    const m = new StandardMaterial(name, scene);
    m.diffuseColor = Color3.FromHexString(color);
    m.specularColor = Color3.Black();
    return m;
  }
  const station = variant === "station";
  const floor = matte("floor", station ? "#314353" : "#3a4654");
  const seam = matte("seam", station ? "#182431" : "#303b48");
  const wall = matte("block", station ? "#495e71" : "#657281");
  const cap = matte("edge", station ? "#8299ac" : "#8290a0");
  const batches = new Map<StandardMaterial, Mesh[]>();
  function box(
    x: number,
    y: number,
    h: number,
    width: number,
    depth: number,
    height: number,
    material: StandardMaterial,
  ) {
    const mesh = CreateBox(material.name, { width, depth, height }, scene);
    mesh.position.set(x, h, -y);
    mesh.material = material;
    if (!batches.has(material)) batches.set(material, []);
    batches.get(material)!.push(mesh);
    return mesh;
  }
  const span = 2 * EDGE;
  box(0, 0, -0.1, span, span, 0.2, floor);
  for (let i = -EDGE + 1; i < EDGE; i++) {
    const width = station && i % 2 === 0 ? 0.028 : 0.012;
    box(i, 0, 0.001, width, span, 0.002, seam);
    box(0, i, 0.001, span, width, 0.002, seam);
  }
  for (const side of [-1, 1]) {
    box(side * EDGE, 0, 0.07, 0.08, span, 0.14, cap);
    box(0, side * EDGE, 0.07, span, 0.08, 0.14, cap);
  }
  for (const { x, y, width, depth, height } of barriers) {
    box(x, y, (height - 0.06) / 2, width, depth, height - 0.06, wall);
    box(x, y, height - 0.03, width, depth, 0.06, cap);
    box(x, y, -0.006, width + 0.09, depth + 0.09, 0.035, seam);
  }
  const { x, width, rise, run, landing } = ramp;
  box(x, 0, rise / 2, width, 2 * landing, rise, wall);
  for (const sign of [-1, 1]) {
    // Anchor the upper surface to the same slope used by the feet.
    const angle = -sign * Math.atan2(rise, run);
    const half = 0.05;
    box(
      x,
      sign * (landing + run / 2) + half * Math.sin(angle),
      rise / 2 - half * Math.cos(angle),
      width,
      Math.hypot(run, rise),
      half * 2,
      wall,
    ).rotation.x = angle;
  }
  if (station) {
    const stripe = matte("safety paint", "#e69436");
    const light = matte("guide light", "#18323d");
    light.emissiveColor = Color3.FromHexString("#79dbea");

    // A low sill on the camera side keeps the entire playable floor visible.
    box(0, EDGE + 0.3, 1.35, span, 0.5, 2.7, seam);
    box(0, -EDGE - 0.24, 0.16, span, 0.4, 0.32, wall);
    for (const side of [-1, 1]) {
      box(side * (EDGE + 0.28), 0, 1.35, 0.48, span, 2.7, wall);
      for (let i = -12; i <= 12; i += 3) {
        box(side * (EDGE + 0.28), i, 2.71, 0.12, 2.2, 0.04, light);
        box(i, side * (EDGE - 0.2), 0.004, 2.8, 0.07, 0.003, stripe);
      }
    }
    for (let x = -12; x <= 12; x += 3) {
      box(x, EDGE + 0.04, 1.42, 2.85, 0.12, 2.28, wall);
      box(x, EDGE - 0.04, 1.24, 2.42, 0.09, 1.5, floor);
      box(x, EDGE - 0.06, 2.28, 2.52, 0.17, 0.31, seam);
      box(x, EDGE - 0.16, 2.28, 2.13, 0.06, 0.09, light);
      box(x, EDGE, 2.65, 2.9, 0.55, 0.13, cap);
    }

    // Recessed service channels break up the metre grid. Paint stays below
    // the contact shadow and all fixtures retain their shared footprints.
    for (let x = -12; x <= 12; x += 4) {
      for (let y = -12; y <= 12; y += 2) {
        box(x, y, 0.002, 0.12, 0.32, 0.003, seam);
        box(x, y, 0.004, 0.04, 0.18, 0.002, cap);
      }
    }
    for (const { x, y } of dummies) {
      box(x, y, 0.004, 2.65, 0.25, 0.003, seam);
      box(x, y - 0.17, 0.005, 2.65, 0.03, 0.003, light);
      for (const side of [-1, 1]) {
        box(x + side * 1.36, y - 1.7, 0.004, 0.035, 3.88, 0.003, cap);
        box(x + side * 0.96, y - 3.6, 0.006, 0.85, 0.075, 0.003, stripe);
        for (let j = 0; j < 4; j++)
          box(x + side * 1.24, y - 0.5 - j, 0.004, 0.16, 0.04, 0.003, cap);
      }
    }
    for (const { x, y, width, depth } of stores) {
      box(x, y, 0.004, width + 0.3, depth + 0.32, 0.003, seam);
      box(x, y - depth / 2 - 0.13, 0.006, width, 0.05, 0.002, light);
    }
    for (const { x, y } of displays)
      box(x, y - 1.48, 0.004, 0.72, 0.06, 0.003, stripe);
    for (const { x, y, width, depth, height } of barriers) {
      box(x, y, height, width - 0.14, depth - 0.14, 0.015, seam);
      const front = y - depth / 2;
      box(x, front, 0.12, width, 0.08, 0.24, seam);
      box(x, front, height - 0.18, width - 0.08, 0.05, 0.08, stripe);
      box(x, front, height / 2, width - 0.12, 0.03, height - 0.68, floor);
      if (width > 1) {
        for (const side of [-1, 1])
          box(
            x + side * (width / 2 - 0.12),
            y,
            height + 0.01,
            0.06,
            depth,
            0.02,
            stripe,
          );
      } else {
        for (let i = 1; i < depth; i += 2)
          box(x, front + i, height + 0.01, 0.04, 0.72, 0.02, light);
      }
    }
    // Follow the physical slope with narrow bands so the incline reads from above.
    for (const side of [-1, 1]) {
      const angle = -side * Math.atan2(rise, run);
      for (let i = 0.25; i < run; i += 0.5)
        box(
          x,
          side * (landing + i),
          rise * (1 - i / run),
          width - 0.22,
          0.045,
          0.01,
          floor,
        ).rotation.x = angle;
    }
  }

  // Batch the static architecture once, independently of movable equipment.
  for (const [material, parts] of batches) {
    const mesh = parts.length === 1 ? parts[0] : Mesh.MergeMeshes(parts)!;
    mesh.name = material.name;
    mesh.isPickable = false;
    mesh.freezeWorldMatrix();
  }
  const shadow = CreateDisc("foot contact", { radius: 0.37 }, scene);
  const shade = matte("contact", "#121a24");
  shade.alpha = 0.5;
  shade.backFaceCulling = false;
  shadow.material = shade;
  return shadow;
}
