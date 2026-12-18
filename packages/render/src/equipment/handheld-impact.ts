import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { ManagedLocalLight } from "../local-light-budget";
import { setMeshRole } from "../mesh-roles";
import { registerLocalPbrLight } from "../pbr-light-budget";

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

// Range attenuates a point light in the shader, but does not keep Babylon
// from changing the shader layout on every visible and hidden mesh. Limit
// each flash to nearby visible geometry. A merged deck can span a whole
// vessel, so use distance to the box, not to its centre.
const MAX_FLASH_RECEIVERS = 12;
function flashReceivers(scene: Scene, position: Vector3, range: number) {
  const nearby: { mesh: AbstractMesh; distance: number }[] = [];
  const closest = Vector3.Zero();
  for (const mesh of scene.meshes) {
    if (
      !mesh.isEnabled() ||
      !mesh.isVisible ||
      mesh.visibility <= 0 ||
      !mesh.getTotalVertices() ||
      mesh.metadata?.role === "effect" ||
      mesh.metadata?.role === "proxy" ||
      mesh.metadata?.role === "environment" ||
      mesh.metadata?.role === "planet"
    )
      continue;
    const box = mesh.getBoundingInfo().boundingBox;
    Vector3.ClampToRef(position, box.minimumWorld, box.maximumWorld, closest);
    const distance = Vector3.DistanceSquared(position, closest);
    if (distance <= range * range) nearby.push({ mesh, distance });
  }
  nearby.sort((a, b) => a.distance - b.distance);
  return nearby.slice(0, MAX_FLASH_RECEIVERS).map(({ mesh }) => mesh);
}

function createFlash(scene: Scene, parent: TransformNode, slot: string) {
  const id = `crew-fx:${parent.uniqueId}:${slot}`;
  const light = new PointLight(id, Vector3.Zero(), scene);
  light.parent = parent;
  light.shadowEnabled = false;
  light.setEnabled(false);
  registerLocalPbrLight(light, id);
  let follow: (() => Vector3 | undefined) | undefined;
  let age = Infinity,
    peak = 0,
    lifetime = 0;
  let refresh = true;
  const apply: ManagedLocalLight["apply"] = ({ enabled }) => {
    if (light.isDisposed()) return;
    const next =
      enabled &&
      age < lifetime &&
      parent.isEnabled() &&
      light.includedOnlyMeshes.length > 0;
    if (next !== light.isEnabled(false)) light.setEnabled(next);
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
      refresh = true;
      light.position.copyFrom(at);
      light.diffuse.copyFrom(tint);
      light.specular.copyFrom(tint);
      light.range = Math.min(2.4, 1.25 + strength * 0.35);
      light.intensity = peak = strength;
      lifetime = duration;
      age = 0;
    },
    tick(dt: number) {
      if (age >= lifetime) return;
      age += dt;
      light.intensity = peak * Math.max(0, 1 - age / lifetime) ** 2;
      if (follow) {
        const point = follow();
        if (point) light.position.copyFrom(point);
        else age = lifetime;
      }
      if (age >= lifetime) {
        follow = undefined;
        light.setEnabled(false);
      }
    },
    source(allowed: boolean): ManagedLocalLight | undefined {
      if (age >= lifetime || light.isDisposed()) return;
      const position = Vector3.TransformCoordinates(
        light.position,
        parent.computeWorldMatrix(true),
      );
      // Resolve once per burst, after all simultaneous pellet contacts.
      if (refresh && allowed && parent.isEnabled()) {
        refresh = false;
        const receivers = flashReceivers(scene, position, light.range);
        const old = light.includedOnlyMeshes;
        if (!receivers.length) {
          // In Babylon an empty inclusion list means every mesh.
          if (light.isEnabled(false)) light.setEnabled(false);
          if (old.length) light.includedOnlyMeshes = [];
        } else if (
          receivers.length !== old.length ||
          receivers.some((mesh) => !old.includes(mesh))
        ) {
          light.includedOnlyMeshes = receivers;
        }
      }
      return {
        id,
        position,
        range: light.range,
        eligible:
          allowed && parent.isEnabled() && light.includedOnlyMeshes.length > 0,
        requiresShadow: false,
        shadowEligible: false,
        apply,
      };
    },
    dispose: () => light.dispose(),
  };
}

/** Allocate both disabled lights during scene setup. Babylon adding even
 * one new light during a shot resynchronises the entire scene. Only the
 * mark geometry and material wait for the first visible contact. */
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
