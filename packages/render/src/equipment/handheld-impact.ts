import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Constants } from "@babylonjs/core/Engines/constants";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { ManagedLocalLight } from "../local-light-budget";
import { setMeshRole } from "../mesh-roles";

// One deck-local batch for fading, irregular scorch prints. Events contain
// planar endpoints, not a receiver mesh or surface normal. Do not pick the
// scene again or attach persistent damage to a moving body.
const MARKS = 24;
const SIDES = 12;
const VERTICES = 1 + 3 * SIDES;
const LIFE = 1.8;

function createMarks(scene: Scene, parent: TransformNode) {
  const mesh = setMeshRole(new Mesh("crew impact marks", scene), "effect");
  mesh.parent = parent;
  mesh.isPickable = false;
  mesh.hasVertexAlpha = true;
  mesh.alwaysSelectAsActiveMesh = true;
  const material = new StandardMaterial("crew impact enamel", scene);
  material.disableLighting = true;
  material.emissiveColor = Color3.White();
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  mesh.material = material;
  const positions = new Float32Array(MARKS * VERTICES * 3);
  const colors = new Float32Array(MARKS * VERTICES * 4);
  const indices: number[] = [];
  for (let base = 0; base < MARKS * VERTICES; base += VERTICES) {
    for (let i = 0; i < SIDES; i++) {
      const a = base + 1 + i,
        b = base + 1 + ((i + 1) % SIDES);
      indices.push(base, a, b);
      for (const r of [0, SIDES])
        indices.push(
          a + r,
          a + r + SIDES,
          b + r,
          b + r,
          a + r + SIDES,
          b + r + SIDES,
        );
    }
  }
  mesh.setVerticesData(VertexBuffer.PositionKind, positions, true);
  mesh.setVerticesData(VertexBuffer.ColorKind, colors, true);
  mesh.setIndices(indices);
  mesh.setEnabled(false);
  const ages = new Float32Array(MARKS).fill(Infinity);
  let cursor = 0,
    dirty = false;
  return {
    add(at: Vector3, deck: number, tint: Color3, size: number) {
      const index = cursor++ % MARKS;
      ages[index] = 0;
      const base = index * VERTICES;
      const y = deck + 0.012;
      positions.set([at.x, y, at.z], base * 3);
      colors.set([0.014, 0.01, 0.02, 1], base * 4);
      const radii = [0.48, 0.7, 1];
      for (let i = 0; i < SIDES; i++) {
        const angle = (2 * Math.PI * i) / SIDES + index;
        const radius = size * (1 + 0.15 * Math.cos(5 * angle));
        radii.forEach((r, ring) => {
          const vertex = base + 1 + ring * SIDES + i;
          positions.set(
            [
              at.x + r * radius * Math.cos(angle),
              y,
              at.z + r * radius * Math.sin(angle),
            ],
            vertex * 3,
          );
          colors.set(
            ring === 1 ? [tint.r, tint.g, tint.b, 1] : [0.025, 0.016, 0.032, 0],
            vertex * 4,
          );
        });
      }
      dirty = true;
    },
    tick(dt: number) {
      if (!dirty && !mesh.isEnabled(false)) return;
      let active = false;
      for (let i = 0; i < MARKS; i++) {
        const age = ages[i];
        if (age >= LIFE) continue;
        const alpha = Math.max(0, 1 - (age + dt) / LIFE);
        const heat = alpha * Math.max(0, 1 - age / 0.48);
        const base = i * VERTICES;
        for (let v = 0; v <= 2 * SIDES; v++)
          colors[(base + v) * 4 + 3] = v <= SIDES ? alpha * 0.87 : heat;
        ages[i] += dt;
        active ||= alpha > 0;
      }
      if (dirty) mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
      dirty = false;
      mesh.updateVerticesData(VertexBuffer.ColorKind, colors);
      mesh.setEnabled(active);
    },
    dispose() {
      mesh.dispose();
      material.dispose();
    },
  };
}

// The flash is a depth-tested radiance sprite. Toggling a real point light
// dirties the receiver shaders on every shot, even with a small inclusion list.
function createFlash(scene: Scene, parent: TransformNode, slot: string) {
  const id = `crew-glint:${parent.uniqueId}:${slot}`;
  const quad = setMeshRole(CreatePlane(id, { size: 2 }, scene), "effect");
  quad.parent = parent;
  quad.isPickable = false;
  quad.setEnabled(false);
  const mat = new ShaderMaterial(
    id,
    scene,
    {
      vertexSource: `precision highp float;
 attribute vec3 position;
 uniform mat4 worldView;
 uniform mat4 projection;
 uniform float radius;
 varying vec2 uvFlash;
 void main(){
   uvFlash=position.xy;
   vec4 center=worldView*vec4(0.,0.,0.,1.);
   gl_Position=projection*(center+vec4(position.xy*radius,0.,0.));
 }`,
      fragmentSource: `precision highp float;
 varying vec2 uvFlash;
 uniform vec3 tint;
 uniform float power;
 void main(){
   float r=dot(uvFlash,uvFlash);
   gl_FragColor=vec4(power*(tint*exp(-5.8*r)+vec3(0.64)*exp(-42.*r)),1.);
 }`,
    },
    {
      attributes: ["position"],
      uniforms: ["worldView", "projection", "radius", "tint", "power"],
      needAlphaBlending: true,
    },
  );
  mat.alphaMode = Constants.ALPHA_ADD;
  mat.disableDepthWrite = true;
  mat.backFaceCulling = false;
  quad.material = mat;
  let follow: (() => Vector3 | undefined) | undefined;
  let age = Infinity,
    peak = 0,
    lifetime = 0,
    range = 0;
  const apply: ManagedLocalLight["apply"] = ({ enabled }) => {
    if (!quad.isDisposed())
      quad.setEnabled(enabled && age < lifetime && parent.isEnabled());
  };
  return {
    play(
      at: Vector3,
      tint: Color3,
      strength: number,
      duration: number,
      position?: () => Vector3 | undefined,
    ) {
      follow = position;
      quad.position.copyFrom(at);
      range = Math.min(2.4, 1.25 + strength * 0.35);
      peak = Math.min(1.8, strength * 0.55);
      mat.setColor3("tint", tint);
      mat.setFloat("radius", range * 0.38);
      mat.setFloat("power", peak);
      lifetime = duration;
      age = 0;
    },
    tick(dt: number) {
      if (age >= lifetime) return;
      age += dt;
      if (follow) {
        const point = follow();
        if (point) quad.position.copyFrom(point);
        else age = lifetime;
      }
      if (age >= lifetime) {
        follow = undefined;
        quad.setEnabled(false);
      } else mat.setFloat("power", peak * (1 - age / lifetime) ** 2);
    },
    source(allowed: boolean): ManagedLocalLight | undefined {
      if (age >= lifetime || quad.isDisposed()) return;
      return {
        id,
        position: Vector3.TransformCoordinates(
          quad.position,
          parent.computeWorldMatrix(),
        ),
        range,
        eligible: allowed && parent.isEnabled(),
        requiresShadow: false,
        shadowEligible: false,
        apply,
      };
    },
    dispose() {
      quad.dispose();
      mat.dispose();
    },
  };
}

export function createHandheldFeedback(scene: Scene, parent: TransformNode) {
  let marks: ReturnType<typeof createMarks> | undefined;
  const start = createFlash(scene, parent, "launch");
  const end = createFlash(scene, parent, "impact");
  return {
    launch(
      at: Vector3,
      tint: Color3,
      intensity: number,
      position?: () => Vector3 | undefined,
    ) {
      start.play(at, tint, intensity, 0.135, position);
    },
    impact(at: Vector3, deck: number, tint: Color3, size: number) {
      marks ??= createMarks(scene, parent);
      marks.add(at, deck, tint, size);
      end.play(at, tint, size * 8, 0.18);
    },
    tick(dt: number) {
      start.tick(dt);
      end.tick(dt);
      marks?.tick(dt);
    },
    getLocalLightSources(allowed = true) {
      const sources: ManagedLocalLight[] = [];
      const a = start.source(allowed),
        b = end.source(allowed);
      if (a) sources.push(a);
      if (b) sources.push(b);
      return sources;
    },
    dispose() {
      start.dispose();
      end.dispose();
      marks?.dispose();
    },
  };
}
