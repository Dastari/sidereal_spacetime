import { formationLights } from "./formation-lights";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import {
  projectedPaint,
  type BakedHull,
  type HullSurface,
  type PaintBatch,
} from "./distant-hull";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { moldedLightRig } from "../molded-plastic";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3, Matrix } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Constants } from "@babylonjs/core/Engines/constants";

/** Preserve the native silhouette and painted surfaces in formation view.
 * Only static opaque paint is baked. Retain glass, lamps, masks and overlays
 * as individual sources. Never sample a private deck or an instance pose. */
export function compactExterior(meshes: readonly Mesh[]) {
  const batches: Mesh[] = [];
  let vertices = 0,
    indices = 0;
  for (const mesh of meshes) {
    const m = mesh.material;
    if (
      !(m instanceof PBRMaterial) ||
      m.alpha < 1 ||
      m.needAlphaBlendingForMesh(mesh) ||
      m.needAlphaTesting() ||
      m.emissiveTexture ||
      m.emissiveColor.r + m.emissiveColor.g + m.emissiveColor.b > 0.001 ||
      mesh.hasVertexAlpha ||
      mesh.subMeshes.length !== 1 ||
      !mesh.getTotalIndices() ||
      !mesh.isVerticesDataPresent("normal") ||
      !mesh.isVerticesDataPresent("position")
    )
      continue;
    batches.push(mesh);
    vertices += mesh.getTotalVertices();
    indices += mesh.getTotalIndices();
  }
  if (batches.length < 8 || vertices > 580000) return;
  const positions = new Float32Array(vertices * 3),
    normals = new Float32Array(vertices * 3),
    colors = new Float32Array(vertices * 4),
    triangles = new Uint32Array(indices);
  let base = 0,
    offset = 0;
  const v = Vector3.Zero(),
    normal = Matrix.Identity();
  for (const mesh of batches) {
    const mat = mesh.material as PBRMaterial;
    const tint = mat.albedoColor,
      pos = mesh.getVerticesData("position"),
      n = mesh.getVerticesData("normal"),
      paint = mesh.getVerticesData("color"),
      idx = mesh.getIndices();
    if (
      !pos ||
      !n ||
      !idx ||
      (paint && paint.length !== mesh.getTotalVertices() * 4)
    )
      return;
    const world = mesh.computeWorldMatrix(true);
    world.toNormalMatrix(normal);
    for (let i = 0; i < mesh.getTotalVertices(); i++) {
      const j = 3 * i,
        k = 4 * i,
        p = 3 * (base + i),
        c = 4 * (base + i);
      Vector3.TransformCoordinatesFromFloatsToRef(
        pos[j],
        pos[j + 1],
        pos[j + 2],
        world,
        v,
      );
      v.toArray(positions, p);
      Vector3.TransformNormalFromFloatsToRef(
        n[j],
        n[j + 1],
        n[j + 2],
        normal,
        v,
      );
      v.normalize().toArray(normals, p);
      colors[c] = tint.r * (paint?.[k] ?? 1);
      colors[c + 1] = tint.g * (paint?.[k + 1] ?? 1);
      colors[c + 2] = tint.b * (paint?.[k + 2] ?? 1);
      colors[c + 3] = 1;
    }
    const ccw =
      (mesh.sideOrientation ===
        Constants.MATERIAL_CounterClockWiseSideOrientation) !==
      world.determinant() < 0;
    for (let i = 0; i < idx.length; i += 3) {
      triangles[offset++] = base + idx[i];
      triangles[offset++] = base + idx[i + (ccw ? 1 : 2)];
      triangles[offset++] = base + idx[i + (ccw ? 2 : 1)];
    }
    base += mesh.getTotalVertices();
  }
  const scene = batches[0].getScene();
  const mesh = new Mesh(batches[0].name + ":formation", scene);
  const data = new VertexData();
  data.positions = positions;
  data.normals = normals;
  data.colors = colors;
  data.indices = triangles;
  data.applyToMesh(mesh);
  mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
  mesh.isVisible = false;
  mesh.isPickable = false;
  mesh.hasVertexAlpha = false;
  mesh.metadata = { role: "remote" };
  const finish = new PBRMaterial("formation-paint", scene);
  finish.albedoColor = Color3.White();
  finish.metallic = 0.24;
  finish.roughness = 0.62;
  mesh.material = finish;
  return {
    mesh,
    replaced: new Set(batches),
    surface: { positions, colors, indices: triangles },
  };
}

// Only one exterior bake in flight. Avoid copying every hull in a newly
// discovered fleet at once. Cancellation releases the job and its worker.
const pending = new Set<() => void>();
let baking = false;
export function scheduleBake(
  surface: HullSurface | PaintBatch[],
  receive: (data?: BakedHull) => void,
) {
  if (typeof Worker === "undefined") return;
  const count = Array.isArray(surface)
    ? surface.reduce((n, p) => n + p.indices.length, 0)
    : surface.indices.length;
  if (count < 60000) return;
  let worker: Worker | undefined;
  const finish = () => {
    if (!pending.delete(start)) return;
    if (worker) {
      worker.terminate();
      worker = undefined;
      baking = false;
      queueMicrotask(pump);
    }
  };
  function pump() {
    if (!baking) pending.values().next().value?.();
  }
  function start() {
    try {
      worker = new Worker(
        new URL("./distant-hull-worker.ts", import.meta.url),
        { type: "module" },
      );
      baking = true;
      worker.onmessage = ({ data }: MessageEvent<BakedHull | undefined>) => {
        if (!worker) return;
        finish();
        receive(data);
      };
      worker.onerror = worker.onmessageerror = () => {
        if (!worker) return;
        finish();
        receive();
      };
      // Structured clone leaves the original geometry usable while the worker runs.
      worker.postMessage(surface);
    } catch {
      finish();
      receive();
      queueMicrotask(pump);
    }
  }
  pending.add(start);
  queueMicrotask(pump);
  return finish;
}

export function reliefMesh(root: TransformNode, data: BakedHull) {
  const scene = root.getScene(),
    mesh = new Mesh(root.name + ":relief", scene);
  mesh.parent = root;
  const vd = new VertexData();
  vd.positions = data.positions;
  vd.normals = data.normals;
  vd.indices = data.indices;
  vd.uvs = data.uvs;
  vd.applyToMesh(mesh);
  mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
  mesh.isVisible = false;
  mesh.isPickable = false;
  mesh.hasVertexAlpha = false;
  mesh.metadata = { role: "remote" };
  const finish = new PBRMaterial("formation-relief", scene);
  finish.metallic = 0.24;
  finish.roughness = 0.62;
  finish.directIntensity = 0.6;
  finish.allowShaderHotSwapping = false;
  const texture = RawTexture.CreateRGBATexture(
    data.pixels,
    data.width,
    data.height,
    scene,
    true,
    false,
  );
  texture.gammaSpace = true;
  texture.wrapU = texture.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
  finish.albedoTexture = texture;
  mesh.material = finish;
  return { mesh, texture };
}

function paintProxy(mesh: Mesh, texture: RawTexture, data: BakedHull) {
  const paint = mesh.material;
  const p = mesh.getVerticesData("position"),
    n = mesh.getVerticesData("normal");
  if (!(paint instanceof PBRMaterial) || !p || !n || mesh.isDisposed())
    return false;
  const world = mesh.computeWorldMatrix(true);
  const point = Vector3.Zero(),
    normal = Vector3.Zero();
  const uv = new Float32Array((2 * p.length) / 3);
  for (let i = 0; i < p.length; i += 3) {
    Vector3.TransformCoordinatesFromFloatsToRef(
      p[i],
      p[i + 1],
      p[i + 2],
      world,
      point,
    );
    Vector3.TransformNormalFromFloatsToRef(
      n[i],
      n[i + 1],
      n[i + 2],
      world,
      normal,
    );
    projectedPaint(data, point.asArray(), normal.asArray(), uv, (2 * i) / 3);
  }
  paint.unfreeze();
  mesh.setVerticesData("uv", uv);
  mesh.removeVerticesData("color");
  paint.albedoTexture = texture;
  return true;
}

/** All consumers of one exterior share one merged source. Door nodes live
 * directly under full and stay independent of this distance switch. */
export function formationBank<T extends { mesh: Mesh }>(
  root: TransformNode,
  read: () => T[] | undefined,
  part: (mesh: Mesh) => T,
  instantiate: (parts: T[], parent: TransformNode, id: string) => void,
  proxy?: Mesh,
) {
  const scene = root.getScene(),
    sources: Mesh[] = [];
  let formation: T[] | undefined;
  let relief: T | undefined;
  let lamps: Mesh | undefined;
  let painted = false;
  let cancel: (() => void) | undefined;
  let inFlight = false;
  const compactParts = (parts: T[]) => {
    if (formation) return formation;
    const result = compactExterior(parts.map((p) => p.mesh));
    if (!result) return (formation = parts);
    result.mesh.parent = root;
    inFlight = true;
    cancel = scheduleBake(result.surface, (data) => {
      inFlight = false;
      if (!data || root.isDisposed() || scene.isDisposed) return;
      const { mesh, texture } = reliefMesh(root, data);
      if (proxy) painted = paintProxy(proxy, texture, data);
      sources.push(mesh);
      relief = part(mesh);
      moldedLightRig(scene).include([mesh]);
    });
    if (!cancel) inFlight = false;
    sources.push(result.mesh);
    const remaining = parts.filter((p) => !result.replaced.has(p.mesh));
    const lights = formationLights(remaining.map((p) => p.mesh));
    lamps = lights?.mesh;
    if (lamps) sources.push(lamps);
    formation = [
      part(result.mesh),
      ...(lamps ? [part(lamps)] : []),
      ...remaining.filter((p) => !lights?.replaced.has(p.mesh)),
    ];
    moldedLightRig(scene).include(sources);
    return formation;
  };
  return {
    sources,
    prepareProxy() {
      if (!proxy || typeof Worker === "undefined") return false;
      const parts = read();
      if (!parts) return false;
      compactParts(parts);
      return inFlight || painted;
    },
    instance(full: TransformNode, shipId: string) {
      let close: TransformNode | undefined, distant: TransformNode | undefined;
      let compact = false;
      let detail: TransformNode | undefined, reduced: TransformNode | undefined;
      let simplified = false;
      return {
        prepareFull(px = Infinity) {
          const parts = read();
          if (!parts || full.isDisposed()) return;
          const next = px < (compact ? 230 : 195);
          const simplify = next && !!relief && px < (simplified ? 176 : 152);
          if (
            next === compact &&
            (next ? distant : close) &&
            simplify === simplified
          )
            return;
          compact = next;
          if (next && !distant) {
            distant = new TransformNode(full.name + ":formation", scene);
            distant.parent = full;
            const merged = compactParts(parts);
            if (cancel) {
              // Keep transparent surfaces, lamps and effects identical at both sizes.
              instantiate(merged.slice(1), distant, shipId);
              detail = new TransformNode(full.name + ":paint", scene);
              detail.parent = distant;
              instantiate([merged[0]], detail, shipId);
            } else instantiate(merged, distant, shipId);
          }
          if (!next && !close) {
            close = new TransformNode(full.name + ":close", scene);
            close.parent = full;
            instantiate(parts, close, shipId);
          }
          if (simplify && relief && distant && !reduced) {
            reduced = new TransformNode(full.name + ":relief", scene);
            reduced.parent = distant;
            instantiate([relief], reduced, shipId);
          }
          simplified = simplify;
          reduced?.setEnabled(simplify);
          detail?.setEnabled(!simplify);
          distant?.setEnabled(next);
          close?.setEnabled(!next);
        },
        releaseFull() {
          close?.dispose();
          distant?.dispose();
          close = distant = detail = reduced = undefined;
          simplified = false;
          compact = false;
        },
      };
    },
    dispose() {
      cancel?.();
      relief = undefined;
      inFlight = painted = false;
      for (const source of sources) source.dispose(false, source !== lamps);
      sources.length = 0;
      formation = undefined;
    },
  };
}
