import {
  buildShadersAhead,
  framePassed,
  renderRootReady,
} from "../mesh-readiness";
import { enqueueWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import {
  appearFades,
  canAppear,
  sharedByModels,
  takeTurns,
} from "../appear-fade";
import { stationIdle } from "../render-quality";
import { shaderBudget } from "../shader-budget";
import { finishSteps, stepUntil } from "../steps";
import {
  remoteJointMotion,
  splitRemoteJoints,
  type RemoteJoints,
} from "./remote-joints";
import { formationLights, formationLightsSample } from "./formation-lights";
import { withTriangles } from "./borrowed-corners";
import type { ExhaustJet } from "./exhaust";
import { createNameBoard, isNameMark, type NameBoard } from "./name-boards";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import {
  projectedPaint,
  type BakedHull,
  type HullSurface,
  type PaintBatch,
} from "./distant-hull";
import type { Solid } from "./far-shape";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PATTERN_ATTRIBUTE, PatternPaint, patternOn } from "../surface-pattern";
import {
  applySurfaceFinish,
  MOLDED_FINISH_KEY,
  moldedImageProcessing,
  moldedLightRig,
} from "../molded-plastic";
import { finishRow, hasShipFinishes, ShipFinishes } from "./ship-finishes";
import { finishAlpha } from "./ship-palette";
import type { ShipHood } from "../structure/ship";
import { ShipSkin } from "../structure/skin";
import { PLAIN_AT } from "../structure/skin-map";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import { Constants } from "@babylonjs/core/Engines/constants";

interface PartRange {
  object: string;
  indexStart: number;
  indexCount: number;
}
/** Which triangles of a merged mesh belong to which part of the ship. */
const mergedRanges = new WeakMap<Mesh, readonly PartRange[]>();
const rangesOf = (mesh: Mesh): readonly PartRange[] =>
  mergedRanges.get(mesh) ?? mesh.metadata?.authoredStudy?.placementRanges ?? [];
/** The triangles that stay when these mounts are gone: the same list when nothing goes, none when all does. */
function trianglesLeft(
  all: ArrayLike<number>,
  ranges: readonly PartRange[],
  missing: ReadonlySet<string>,
) {
  const cut = ranges.filter(
    ({ object }) =>
      /^(?:mount|propulsion|core):/.test(object) &&
      missing.has(object.slice(object.indexOf(":") + 1)),
  );
  if (!cut.length || !all.length) return all;
  // A merged hull also has plates that belong to no part.
  if (cut.reduce((n, { indexCount }) => n + indexCount, 0) >= all.length)
    return;
  const indices = Uint32Array.from(all);
  for (const { indexStart, indexCount } of cut)
    indices.fill(indices[indexStart]!, indexStart, indexStart + indexCount);
  return indices;
}

const skinOn = (mesh: Mesh) =>
  mesh.isVerticesDataPresent("shipSkin")
    ? ((mesh.material as PBRMaterial).pluginManager?.getPlugin("ShipSkin") as
        ShipSkin | null | undefined)
    : undefined;

/** Preserve the native silhouette and painted surfaces in formation view.
 * Only static opaque paint is baked. Retain glass, lamps, masks and overlays
 * as individual sources. Never sample a private deck or an instance pose. */
export function compactExterior(meshes: readonly Mesh[], joint = false) {
  const steps = compactExteriorSteps(meshes, joint);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** So many corners between two pauses. */
const CORNERS = 4096;
/** The same in small steps, for a ship that is being flown. `within`: the frame it is made for, when it is
 * not that of the world. The ship may move between two steps. */
export function* compactExteriorSteps(
  meshes: readonly Mesh[],
  joint = false,
  within?: TransformNode,
) {
  const batches: Mesh[] = [];
  let vertices = 0,
    indices = 0;
  for (const mesh of meshes) {
    const m = mesh.material;
    if (
      (!joint && mesh.metadata?.orbitalJoint) ||
      !(m instanceof PBRMaterial) ||
      m.alpha < 1 ||
      m.needAlphaBlendingForMesh(mesh) ||
      m.needAlphaTesting() ||
      m.emissiveTexture ||
      (!joint &&
        m.emissiveColor.r + m.emissiveColor.g + m.emissiveColor.b > 0.001) ||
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
  if (
    (joint
      ? !batches.length || batches.length !== meshes.length
      : batches.length < (within ? 2 : 8)) ||
    vertices > 580000
  )
    return;
  const luminous =
    joint &&
    batches.some(
      (m) => !(m.material as PBRMaterial).emissiveColor.equalsToFloats(0, 0, 0),
    );
  const caps = batches[0].getScene().getEngine().getCaps();
  if (luminous && (!caps.textureFloat || batches.length > caps.maxTextureSize))
    return;
  const emission = luminous ? new Float32Array(batches.length * 4) : undefined;
  const uvs = luminous ? new Float32Array(vertices * 2) : undefined;
  let slot = 0;
  const positions = new Float32Array(vertices * 3),
    normals = new Float32Array(vertices * 3),
    colors = new Float32Array(vertices * 4),
    triangles = new Uint32Array(indices);
  let paintwork: HullSurface["paintwork"];
  // The panel lines, slots and bolts of the hull. Everything else is plain there.
  const skin = joint ? undefined : batches.map(skinOn).find(Boolean),
    skins = skin && new Float32Array(vertices * 2),
    /** Each part keeps its own finish, named in the fourth channel of its colour. */
    finished = !!skin || !!within;
  let base = 0,
    offset = 0;
  /** Which triangles belong to which part of the ship. */
  const ranges: PartRange[] = [];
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
    if (uvs && emission) {
      mat.emissiveColor
        .scale(mat.emissiveIntensity)
        .toArray(emission, slot * 4);
      emission[slot * 4 + 3] = 1;
      for (let i = base; i < base + mesh.getTotalVertices(); i++) {
        uvs[2 * i] = (slot + 0.5) / batches.length;
        uvs[2 * i + 1] = 0.5;
      }
      slot++;
    }
    yield;
    const world = within
      ? mesh
          .computeWorldMatrix(true)
          .multiply(Matrix.Invert(within.computeWorldMatrix(true)))
      : mesh.computeWorldMatrix(true);
    world.toNormalMatrix(normal);
    const band = patternOn(mesh, mat);
    if (band) {
      // One ship has one pattern. Its squares stay readable in every form.
      paintwork ??= {
        pattern: band.pattern,
        marks: new Float32Array(vertices * 3),
      };
      paintwork.marks.set(band.marks, base * 3);
    }
    const drawn = skinOn(mesh) && mesh.getVerticesData("shipSkin");
    // A new hull brings the finish of each surface along too, as seen close up.
    const solid = hasShipFinishes(mat),
      row = finishAlpha(finishRow(mat.metadata?.[MOLDED_FINISH_KEY]));
    if (drawn) skins?.set(drawn, base * 2);
    else
      for (let i = base; i < base + mesh.getTotalVertices(); i++)
        skins?.set(PLAIN_AT, i * 2);
    for (let i = 0; i < mesh.getTotalVertices(); i++) {
      if (i % CORNERS === CORNERS - 1) yield;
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
      colors[c + 3] = finished ? (solid ? (paint?.[k + 3] ?? 1) : row) : 1;
    }
    for (const range of rangesOf(mesh))
      ranges.push({ ...range, indexStart: offset + range.indexStart });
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
  yield;
  const scene = batches[0].getScene();
  const mesh = new Mesh(batches[0].name + ":formation", scene);
  mesh.isVisible = false;
  let whole = false;
  try {
    // One buffer for each pause: a large ship sends 20 MB to the card.
    mesh.setVerticesData("position", positions);
    yield;
    mesh.setVerticesData("normal", normals);
    yield;
    mesh.setVerticesData("color", colors);
    yield;
    if (uvs) mesh.setVerticesData("uv", uvs);
    if (paintwork)
      mesh.setVerticesData(PATTERN_ATTRIBUTE, paintwork.marks, false, 3);
    if (skins) mesh.setVerticesData("shipSkin", skins, false, 2);
    yield;
    mesh.setIndices(triangles, positions.length / 3);
    yield;
    whole = true;
  } finally {
    // Whoever made it stopped halfway.
    if (!whole) mesh.dispose();
  }
  mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
  mesh.isPickable = false;
  mesh.hasVertexAlpha = false;
  mesh.metadata = joint
    ? { ...batches[0].metadata, role: "remote" }
    : { role: "remote" };
  const finish = new PBRMaterial("formation-paint", scene);
  finish.albedoColor = Color3.White();
  if (paintwork) new PatternPaint(finish, paintwork.pattern);
  // Match the public hull's key-light share across both paint and joint swaps.
  const {
    directIntensity,
    metallicF0Factor,
    maxSimultaneousLights,
    twoSidedLighting,
    backFaceCulling,
  } = batches[0].material as PBRMaterial;
  finish.directIntensity = directIntensity;
  if (within) {
    finish.maxSimultaneousLights = maxSimultaneousLights;
    finish.twoSidedLighting = twoSidedLighting;
    finish.backFaceCulling = backFaceCulling;
  }
  finish.metallicF0Factor = metallicF0Factor;
  finish.allowShaderHotSwapping = false;
  finish.metallic = 0.24;
  finish.roughness = 0.62;
  if (finished) {
    applySurfaceFinish(finish, "plastic-light", { clearCoat: false });
    new ShipFinishes(finish);
    skin?.putOn(finish);
  }
  if (emission) {
    const texture = RawTexture.CreateRGBATexture(
      emission,
      batches.length,
      1,
      scene,
      false,
      false,
      Constants.TEXTURE_NEAREST_SAMPLINGMODE,
      Constants.TEXTURETYPE_FLOAT,
    );
    texture.gammaSpace = false;
    finish.emissiveColor.set(1, 1, 1);
    finish.emissiveTexture = texture;
  }
  // The close model's grading: without it dark blue paint turns grey.
  finish.imageProcessingConfiguration = moldedImageProcessing(scene);
  // Every machine has a paint of its own, but most of them are the same in all that they do.
  if (joint && !paintwork && !emission)
    finish.metadata = {
      ...finish.metadata,
      sameAs: [
        ...["machine", finished, directIntensity, metallicF0Factor],
        ...[finish.maxSimultaneousLights, finish.twoSidedLighting],
        finish.backFaceCulling,
      ].join("|"),
    };
  mesh.material = finish;
  return {
    mesh,
    replaced: new Set(batches),
    surface: { positions, colors, indices: triangles, paintwork },
    ranges,
  };
}

// Only one exterior bake in flight. Avoid copying every hull in a newly
// discovered fleet at once. Cancellation releases the job and its worker.
const pending = new Set<() => void>();
let baking = false;
export function scheduleBake(
  surface: HullSurface | PaintBatch[],
  receive: (data?: BakedHull) => void,
  /** It is a new hull, in layers. */
  layered = false,
) {
  if (typeof Worker === "undefined") return;
  const count = Array.isArray(surface)
    ? surface.reduce((n, p) => n + p.indices.length, 0)
    : surface.indices.length;
  // Small ships of the old kind are light enough as they are. The far version of a new
  // hull has another shape and paint than the ship itself, so every one gets a better one.
  if (count < (layered ? 6000 : 60000)) return;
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

/** So bright that a point of two or three pixels still has its colour. */
const ENGINE_LIGHT = 5;
/** No point is smaller than this share of the length of its ship. */
const LEAST_POINT = 1 / 55;
/** One point of light at the mouth of each main engine: on the simple version of a ship
 * the engines themselves are only blocks. It is part of that mesh, so it costs no draw. */
export interface EnginePoints {
  jets: readonly Pick<
    ExhaustJet,
    "id" | "radius" | "nozzleX" | "nozzleY" | "height" | "exhaustX" | "exhaustY"
  >[];
  colour: Color3;
}
/** A slim diamond that stands out of its nozzle, so it shows from above as well. */
function withPoints(
  hull: Record<"positions" | "normals" | "uvs" | "indices", ArrayLike<number>>,
  jets: EnginePoints["jets"],
) {
  const positions = Array.from(hull.positions),
    normals = Array.from(hull.normals),
    uvs = Array.from(hull.uvs),
    indices = Array.from(hull.indices),
    /** Which half of the small strip of light a corner reads: dark, or lit. */
    lit = new Array<number>((2 * positions.length) / 3).fill(0.25),
    /** Along the ship, metres. */
    ends = positions.reduce(
      ([lo, hi], v, i) =>
        i % 3 === 2 ? [Math.min(lo, v), Math.max(hi, v)] : [lo, hi],
      [Infinity, -Infinity],
    ) as [number, number];
  for (const { radius, nozzleX, nozzleY, height, ...jet } of jets) {
    const r = Math.max(1.2 * radius, (ends[1] - ends[0]) * LEAST_POINT),
      [x, z] = [jet.exhaustX, -jet.exhaustY],
      first = positions.length / 3,
      put = (along: number, side: number, up: number) => {
        positions.push(
          nozzleX + along * x - side * z,
          height + up,
          -nozzleY + along * z + side * x,
        );
        normals.push(0, 1, 0);
        uvs.push(0, 0);
        lit.push(0.75, 0.75);
      };
    put(-0.5 * r, 0, 0);
    put(0.2 * r, r, 0);
    put(0.2 * r, 0, r);
    put(0.2 * r, -r, 0);
    put(0.2 * r, 0, -r);
    put(1.6 * r, 0, 0);
    for (let k = 0; k < 4; k++) {
      const [a, b] = [first + 1 + k, first + 1 + ((k + 1) % 4)];
      indices.push(first, a, b, first + 5, b, a);
    }
  }
  return { positions, normals, uvs, indices, lit };
}
/** `like`: the paint of the ship close by. A new hull is plastic all over; without it the
 * white of its armour turns grey as soon as the simple version is drawn. */
export function reliefMesh(
  root: TransformNode,
  data: Omit<BakedHull, "lo" | "scale" | "far">,
  like?: PBRMaterial,
  engines?: EnginePoints,
) {
  const made = engines?.jets.length
    ? withPoints(data, engines.jets)
    : undefined;
  const scene = root.getScene(),
    mesh = new Mesh(root.name + ":relief", scene);
  mesh.parent = root;
  const vd = new VertexData();
  const { positions, normals, indices, uvs } = made ?? data;
  Object.assign(vd, { positions, normals, indices, uvs });
  if (made) vd.uvs2 = made.lit;
  vd.applyToMesh(mesh);
  mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
  mesh.isVisible = false;
  mesh.isPickable = false;
  mesh.hasVertexAlpha = false;
  mesh.metadata = { role: "remote" };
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
  const painted = (name: string) => {
    const finish = new PBRMaterial(name, scene);
    finish.metallic = 0.24;
    finish.roughness = 0.62;
    finish.directIntensity = 0.6;
    finish.allowShaderHotSwapping = false;
    if (like) {
      finish.imageProcessingConfiguration = moldedImageProcessing(scene);
      finish.metallicF0Factor = like.metallicF0Factor;
    }
    if (like?.pluginManager?.getPlugin("ShipSkin")) {
      applySurfaceFinish(finish, "plastic-light", { clearCoat: false });
      // Matt: its roofs are all exactly level, and gloss would turn them into one mirror of
      // the sky. Without its mark a change of the finish does not make it shine again.
      finish.roughness = 0.8;
      finish.specularIntensity = 0.4;
      finish.metadata = null;
      finish.directIntensity = like.directIntensity;
    }
    finish.albedoTexture = texture;
    return finish;
  };
  const finish = painted("formation-relief");
  if (engines && made) {
    // The same paint without the points, for a ship that runs dark.
    const unlit = painted("formation-relief-unlit");
    mesh.metadata = { role: "remote", unlit };
    mesh.onDisposeObservable.addOnce(() => unlit.dispose(false, false));
    const light = RawTexture.CreateRGBATexture(
      new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]),
      2,
      1,
      scene,
      false,
      false,
      Constants.TEXTURE_NEAREST_SAMPLINGMODE,
    );
    light.coordinatesIndex = 1;
    finish.emissiveTexture = light;
    finish.emissiveColor.copyFrom(engines.colour);
    finish.emissiveIntensity = ENGINE_LIGHT;
  }
  mesh.material = finish;
  return mesh;
}

/** A triangle in the paint of `reliefMesh` and one in that of the lamps, drawn as copies like all of them: the
 * first ship far away would stop the picture for their shaders as it comes into view (#1904). */
export function farShipSamples(scene: Scene) {
  const root = new TransformNode("far-ship-sample", scene),
    like = new PBRMaterial("far-ship-sample", scene);
  new ShipSkin(like);
  const mesh = reliefMesh(
    root,
    {
      ...{ positions: new Float32Array(9), normals: new Float32Array(9) },
      ...{ uvs: new Float32Array(6), indices: new Uint32Array([0, 1, 2]) },
      ...{ pixels: new Uint8Array(4), width: 1, height: 1 },
    },
    like,
    {
      colour: Color3.White(),
      jets: [
        {
          ...{ id: "sample", radius: 1, height: 0 },
          ...{ nozzleX: 0, nozzleY: 0, exhaustX: 0, exhaustY: -1 },
        },
      ],
    },
  );
  like.dispose(false, false);
  const proxy = new Mesh("far-ship-sample:proxy", scene);
  proxy.setVerticesData("position", new Float32Array(9));
  proxy.setVerticesData("normal", new Float32Array(9));
  proxy.setVerticesData("color", new Float32Array(12));
  proxy.setIndices(new Uint32Array([0, 1, 2]));
  proxy.hasVertexAlpha = false;
  proxy.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
  const proxyPaint = new PBRMaterial("far-ship-sample-proxy", scene);
  proxyPaint.metallic = 0.24;
  proxyPaint.roughness = 0.62;
  proxyPaint.directIntensity = 0.6;
  proxy.material = proxyPaint;
  canAppear(root).setEnabled(false);
  const lamps = formationLightsSample(scene),
    meshes = lamps ? [mesh, lamps, proxy] : [mesh, proxy];
  for (const one of meshes) {
    one.parent = root;
    one.receiveShadows = true;
    one.createInstance("far-ship-sample").parent = root;
  }
  moldedLightRig(scene).include(meshes);
  return {
    meshes,
    dispose() {
      mesh.dispose(false, true);
      proxy.dispose(false, true);
      lamps?.dispose();
      root.dispose();
    },
  };
}

/** What stands on the hull but is no part of its merged paint: guns, dishes, hoods and glass. */
const alsoThere = (
  meshes: readonly Mesh[],
  missing: ReadonlySet<string> = new Set(),
): Solid[] =>
  meshes.flatMap((mesh) => {
    const positions = mesh.getVerticesData("position"),
      indices = trianglesLeft(mesh.getIndices() ?? [], rangesOf(mesh), missing);
    return positions && indices
      ? [
          {
            positions,
            indices,
            at: Float32Array.from(mesh.computeWorldMatrix(true).m),
          },
        ]
      : [];
  });

/** The crudest version of a ship wears the same paint, finish and engine lights, and has its shape: until the
 * ship is worked out it is a plan of plain blocks. */
function paintProxy(
  mesh: Mesh,
  { material, metadata }: Mesh,
  data: BakedHull,
  engines?: EnginePoints,
) {
  const blocks = {
    p: mesh.getVerticesData("position"),
    n: mesh.getVerticesData("normal"),
    indices: mesh.getIndices(),
  };
  if (!blocks.p || !blocks.n || !blocks.indices || mesh.isDisposed())
    return false;
  const { far } = data,
    world = mesh.computeWorldMatrix(true),
    back = Matrix.Invert(world),
    at = Vector3.Zero();
  /** To the frame of the ship and back. */
  const moved = (from: ArrayLike<number>, matrix: Matrix, point: boolean) => {
    const to = new Float32Array(from.length);
    for (let i = 0; i < from.length; i += 3) {
      Vector3[
        point
          ? "TransformCoordinatesFromFloatsToRef"
          : "TransformNormalFromFloatsToRef"
      ](from[i]!, from[i + 1]!, from[i + 2]!, matrix, at);
      at.toArray(to, i);
    }
    return to;
  };
  const positions = far?.positions ?? moved(blocks.p, world, true),
    normals = far?.normals ?? moved(blocks.n, world, false),
    indices = far?.indices ?? blocks.indices,
    uvs = new Float32Array((2 * positions.length) / 3);
  for (let i = 0; i < positions.length; i += 3)
    projectedPaint(
      data,
      [...positions.subarray(i, i + 3)],
      [...normals.subarray(i, i + 3)],
      uvs,
      (2 * i) / 3,
    );
  const hull = { positions, normals, uvs, indices },
    made = engines?.jets.length ? withPoints(hull, engines.jets) : undefined,
    vd = new VertexData();
  vd.positions = moved(made?.positions ?? positions, back, true);
  vd.normals = moved(made?.normals ?? normals, back, false);
  vd.uvs = made?.uvs ?? uvs;
  if (made) vd.uvs2 = made.lit;
  vd.indices = made?.indices ?? indices;
  mesh.removeVerticesData("color");
  vd.applyToMesh(mesh);
  mesh.material = material;
  mesh.metadata = { ...mesh.metadata, unlit: metadata?.unlit };
  return true;
}

const hingeOf = (mesh: Mesh) =>
  (mesh.parent?.metadata as { shipHood?: ShipHood } | undefined)?.shipHood;
/** The hood of a fighter (#434) on one of many ships: it opens there with that ship's hatch, so it is
 * never a part of the shared hull. */
function hoodOn<T extends { mesh: Mesh }>(
  parts: readonly T[],
  full: TransformNode,
  id: string,
  instantiate: (parts: T[], parent: TransformNode, id: string) => void,
) {
  const scene = full.getScene(),
    source = parts[0]!.mesh.parent as TransformNode,
    hood = hingeOf(parts[0]!.mesh)!,
    // The parts are placed in the frame of the whole ship, the hinge in that of its hull.
    frame = (source.parent as TransformNode).computeWorldMatrix(true),
    node = (name: string, parent: TransformNode, matrix?: Matrix) => {
      const made = new TransformNode(`${full.name}:${name}`, scene);
      made.parent = parent;
      if (matrix) {
        made.rotationQuaternion = new Quaternion();
        matrix.decompose(made.scaling, made.rotationQuaternion, made.position);
      }
      return made;
    },
    root = node("hood", full, frame),
    hinge = node("hood-hinge", root);
  sharedByModels(root);
  instantiate([...parts], node("hood-parts", hinge, Matrix.Invert(frame)), id);
  let shown = 0;
  return {
    root,
    door: hood.door,
    pose(open: number) {
      if (open === shown) return;
      hood.pose((shown = open), hinge);
    },
  };
}

/** Fixed mounts share paint batches. Cut their index ranges only on the damaged
 * contact. Other ships keep the original geometry, as does this one after refit. */
export function remainingExterior<T extends { mesh: Mesh }>(
  parts: T[],
  missing: ReadonlySet<string>,
  parent: TransformNode,
): T[] {
  if (!missing.size) return parts;
  return parts.flatMap((part) => {
    const all = part.mesh.getIndices() ?? [],
      indices = trianglesLeft(all, rangesOf(part.mesh), missing);
    if (!indices) return [];
    if (indices === all) return [part];
    const mesh = withTriangles(
      part.mesh,
      part.mesh.name + ":damaged",
      indices as Uint32Array,
    );
    // The same light as before, and so the shader that is there already.
    moldedLightRig(mesh.getScene()).include([mesh]);
    parent.onDisposeObservable.addOnce(() => mesh.dispose());
    return [{ ...part, mesh }];
  });
}

/** So many frames at most for the shaders of a hull that has lost a part. */
const MOST_WAIT = 240;

// The distant paint is optional. Finish one design at a time, behind the
// rooms and without competing with a change of view or a new shader.
const distantBuilds = new WeakMap<Scene, Set<Generator<void, void>>>();
export function stepDistantHull(scene: Scene, busy: boolean) {
  const queue = distantBuilds.get(scene);
  if (
    !queue?.size ||
    busy ||
    !stationIdle(scene) ||
    shaderBudget(scene).due("background")
  )
    return;
  const work = queue.values().next().value!;
  if (stepUntil(work, performance.now() + 3)) queue.delete(work);
}

/** All consumers of one exterior share one merged source. Door nodes live
 * directly under full and stay independent of this distance switch. */
export function formationBank<T extends { mesh: Mesh }>(
  root: TransformNode,
  read: () => T[] | undefined,
  part: (mesh: Mesh) => T,
  instantiate: (parts: T[], parent: TransformNode, id: string) => void,
  proxy?: Mesh,
  engines?: EnginePoints,
) {
  const scene = root.getScene(),
    sources: Mesh[] = [];
  let formation: T[] | undefined;
  let relief: T | undefined;
  /** Above this size, pixels, the merged ship is drawn; twice, for coming and going. */
  let simple: readonly [below: number, until: number] = [152, 176];
  let lamps: Mesh | undefined;
  /** The lamps of ships that lost some of them, which wear the same colours. */
  let lampCopies: Set<Mesh> | undefined;
  let painted = false;
  /** The small shapes of one ship that lost parts. `drop` ends them, also before they are there. */
  let without:
    | ((
        missing: ReadonlySet<string>,
        receive: (relief: T, plain: T) => void,
      ) => { drop(): void })
    | undefined;
  let cancel: (() => void) | undefined;
  let split: RemoteJoints<T> | undefined;
  let hoods: T[] = [];
  /** Near by a ship shows its single parts instead of the merged hull. Their shaders are built while it comes
   * nearer, one in a picture. */
  let ahead = false;
  const partsAhead = (all: readonly T[]) => {
    if (ahead) return;
    ahead = true;
    void buildShadersAhead(
      all.map(({ mesh }) => mesh),
      () => framePassed(scene),
      () => !root.isDisposed(),
      true,
      false,
      "combat",
      (mesh) => {
        if (!root.isDisposed() && scene.getEngine().isWebGPU)
          enqueueWebGPUPipelinePrewarm(scene, mesh, "ship-bank");
      },
    );
  };
  // One build per design. Near contacts may need the joints before the
  // merged hull, so keep a checkpoint between the two.
  function* assemble(all: T[]) {
    hoods = all.filter(({ mesh }) => hingeOf(mesh));
    const body = hoods.length ? all.filter((p) => !hoods.includes(p)) : all;
    split = yield* splitRemoteJoints(body, function* (meshes) {
      const joint = (yield* compactExteriorSteps(meshes, true))?.mesh;
      if (!joint) return;
      joint.parent = root;
      joint.receiveShadows = true;
      sources.push(joint);
      moldedLightRig(scene).include([joint]);
      if (scene.getEngine().isWebGPU)
        enqueueWebGPUPipelinePrewarm(scene, joint, "ship-bank");
      return joint;
    });
    yield;
    const parts = split.stationary;
    const result = yield* compactExteriorSteps(parts.map((p) => p.mesh));
    if (!result) {
      formation = parts;
      return;
    }
    result.mesh.parent = root;
    // The blocks of the simple version bury the lights of the engines and have no panel
    // lines. A new hull has few triangles, so it can keep its own shape for longer.
    const layered = !!skinOn(result.mesh);
    if (layered) simple = [96, 112];
    const others = all
        .map((p) => p.mesh)
        .filter((m) => !result.replaced.has(m)),
      budget = proxy ? proxy.getTotalIndices() / 3 : 0;
    if (proxy)
      without = (missing, receive) => {
        const made: Mesh[] = [],
          lit = engines && {
            ...engines,
            jets: engines.jets.filter(
              ({ id }) => !missing.has(id.replace(/^mount-|#.*$/g, "")),
            ),
          },
          indices = trianglesLeft(
            result.surface.indices,
            result.ranges,
            missing,
          ) as Uint32Array | undefined,
          stop =
            indices &&
            scheduleBake(
              {
                ...{ ...result.surface, indices, always: layered },
                far: { also: alsoThere(others, missing), budget },
              },
              (data) => {
                if (!data?.far || root.isDisposed() || scene.isDisposed) return;
                const mesh = reliefMesh(
                    root,
                    data,
                    result.mesh.material as PBRMaterial,
                    lit,
                  ),
                  plain = proxy.clone(proxy.name + ":damaged", null, true);
                made.push(mesh, plain);
                plain.parent = proxy.parent;
                plain.makeGeometryUnique();
                paintProxy(plain, mesh, data, lit);
                moldedLightRig(scene).include(made);
                if (scene.getEngine().isWebGPU)
                  enqueueWebGPUPipelinePrewarm(scene, made, "ship-bank");
                receive(part(mesh), part(plain));
              },
              layered,
            );
        return {
          drop() {
            stop?.();
            const [mesh, plain] = made.splice(0);
            // They share their paint.
            plain?.dispose(false, false);
            mesh?.dispose(false, true);
          },
        };
      };
    cancel = scheduleBake(
      {
        ...result.surface,
        always: layered,
        far: proxy && { also: alsoThere(others), budget },
      },
      (data) => {
        if (!data || root.isDisposed() || scene.isDisposed) return;
        const mesh = reliefMesh(
          root,
          data,
          result.mesh.material as PBRMaterial,
          engines,
        );
        if (proxy) painted = paintProxy(proxy, mesh, data, engines);
        sources.push(mesh);
        relief = part(mesh);
        moldedLightRig(scene).include([mesh]);
        if (scene.getEngine().isWebGPU)
          enqueueWebGPUPipelinePrewarm(scene, mesh, "ship-bank");
      },
      layered,
    );
    sources.push(result.mesh);
    mergedRanges.set(result.mesh, result.ranges);
    const remaining = parts.filter((p) => !result.replaced.has(p.mesh));
    const lights = formationLights(remaining.map((p) => p.mesh));
    lamps = lights?.mesh;
    if (lights) {
      sources.push(lights.mesh);
      lampCopies = lights.copies;
      // One after the other, in the order in which they were merged.
      let first = 0;
      mergedRanges.set(
        lights.mesh,
        [...lights.replaced].flatMap((mesh) => {
          const at = first;
          first += mesh.getTotalIndices();
          return rangesOf(mesh).map((range) => ({
            ...range,
            indexStart: at + range.indexStart,
          }));
        }),
      );
    }
    formation = [
      part(result.mesh),
      ...(lamps ? [part(lamps)] : []),
      ...remaining.filter((p) => !lights?.replaced.has(p.mesh)),
    ];
    moldedLightRig(scene).include(sources);
    if (scene.getEngine().isWebGPU)
      enqueueWebGPUPipelinePrewarm(scene, sources, "ship-bank");
  }
  let building: Generator<void, void> | undefined;
  return {
    sources,
    hasShell: () => !!relief && painted,
    prepareProxy() {
      if (!proxy || typeof Worker === "undefined") return false;
      const parts = read();
      if (!parts) return false;
      if (!formation) {
        let queue = distantBuilds.get(scene);
        if (!queue) distantBuilds.set(scene, (queue = new Set()));
        queue.add((building ??= assemble(parts)));
      }
      // A scheduled bake is not an available replacement. Keep the loaded
      // formation geometry until both the relief and proxy paint exist.
      return painted;
    },
    instance(full: TransformNode, shipId: string, coarse?: TransformNode) {
      const motion = remoteJointMotion(full, shipId, instantiate);
      let name: string | undefined, board: NameBoard | undefined;
      const place = (parts: T[], parent: TransformNode) =>
        instantiate(
          name === undefined ? parts : parts.filter((p) => !isNameMark(p.mesh)),
          parent,
          shipId,
        );
      const dropBoard = () => {
        board?.dispose();
        board = undefined;
      };
      full.onDisposeObservable.addOnce(dropBoard);
      let shell: TransformNode | undefined;
      let shellVisible = false;
      const original = coarse?.getChildren().slice();
      let close: TransformNode | undefined, distant: TransformNode | undefined;
      let compact = false;
      let detail: TransformNode | undefined, reduced: TransformNode | undefined;
      let simplified = false;
      let hood: ReturnType<typeof hoodOn<T>> | undefined;
      /** With the hull, at whatever size that is drawn. */
      const raiseHood = (parent: TransformNode) => {
        if (!hoods.length) return;
        hood ??= hoodOn(hoods, full, shipId, instantiate);
        if (hood.root.parent !== parent) hood.root.parent = parent;
      };
      let missing = new Set<string>();
      /** The small shapes of this ship alone, once it has lost something. */
      interface Own {
        drop(): void;
        shell?: TransformNode;
        plain?: TransformNode;
      }
      let own: Own | undefined, making: Own | undefined;
      /** Seconds until they are made: a salvo often takes more than one. Nothing when they need not be. */
      let wait: number | undefined;
      const plainNode = () => own?.plain ?? (original?.[0] as TransformNode);
      const endMaking = () => {
        making?.drop();
        making = undefined;
      };
      const endOwn = () => {
        own?.shell?.dispose();
        own?.plain?.dispose();
        own?.drop();
        own = undefined;
      };
      const makeOwn = () => {
        if (!coarse || !without) return;
        const next: Own = (making = without(missing, (fine, plain) => {
          const node = (name: string, of: T) => {
            const made = new TransformNode(full.name + name, scene);
            made.parent = coarse;
            made.setEnabled(false);
            instantiate([of], made, shipId);
            return made;
          };
          next.shell = node(":shell-damaged", fine);
          next.plain = node(":plain-damaged", plain);
          const before = shellVisible ? (own?.shell ?? shell) : plainNode();
          // What is thrown away now cannot fade out.
          takeTurns(
            own ? undefined : before,
            shellVisible ? next.shell : next.plain,
          );
          endOwn();
          own = next;
          making = undefined;
        }));
      };
      full.onDisposeObservable.addOnce(() => {
        endMaking();
        endOwn();
      });
      /** The hull as it was before a part was lost. It stays in the picture until the new one can be drawn. */
      let before: TransformNode[] = [],
        waited = 0;
      const dropBefore = () => {
        for (const node of before) node.dispose();
        before = [];
      };
      const releaseFull = () => {
        dropBefore();
        hood?.root.dispose();
        hood = undefined;
        if (shellVisible) motion.releaseDetail();
        else motion.dispose();
        close?.dispose();
        distant?.dispose();
        close = distant = detail = reduced = undefined;
        simplified = false;
        compact = false;
        dropBoard();
      };
      return {
        activeMounts: motion.activeMounts,
        lostMounts(ids: readonly string[]) {
          if (ids.length === missing.size && ids.every((id) => missing.has(id)))
            return false;
          missing = new Set(ids);
          motion.lost(ids);
          endMaking();
          wait = missing.size ? 0.7 : undefined;
          if (!missing.size && own) {
            endOwn();
            shell?.setEnabled(false);
            plainNode()?.setEnabled(true);
            shellVisible = false;
          }
          const shown = [close, distant].filter((node) => !!node);
          // A second loss before the hull of the first one was ever drawn: the old one stays.
          if (before.length) for (const node of shown) node.dispose();
          else before = shown;
          waited = 0;
          close = distant = detail = reduced = undefined;
          compact = simplified = false;
          return true;
        },
        releaseFull,
        /** The hood of a fighter near enough to see it. */
        hood: () => hood,
        /** The ship's own name, or undefined for the design's on the shared marks. */
        setName(next: string | undefined) {
          if (next === name) return;
          // With or without the shared marks: the next frame places the parts again.
          if ((next === undefined) !== (name === undefined)) releaseFull();
          name = next;
          if (next !== undefined) board?.write(next);
        },
        updateMotion(
          dt: number,
          px: number,
          level: "full" | "proxy" | "hidden",
          dead = false,
          offscreen = false,
        ) {
          motion.stop(dead);
          // Preserve the baked silhouette below the access/door tier as well.
          // Past the readable range the single painted instance takes over.
          const visible = level === "proxy" && !!coarse && !!relief && px > 0;
          // In time before it is so small.
          if (
            wait !== undefined &&
            painted &&
            without &&
            (level !== "full" || px < 260) &&
            (wait -= dt) <= 0
          ) {
            wait = undefined;
            makeOwn();
          }
          // On its way out it stays as it is.
          const goes = coarse && appearFades(scene)?.leaving(coarse);
          if (visible !== shellVisible && !goes) {
            shellVisible = visible;
            if (visible && !shell && !own && coarse && relief) {
              shell = new TransformNode(full.name + ":shell", scene);
              shell.parent = coarse;
              instantiate([relief], shell, shipId);
            }
            // A coarse hull is one mesh.
            const plain = plainNode(),
              fine = own?.shell ?? shell;
            if (visible) takeTurns(plain, fine);
            else takeTurns(fine, plain);
          }
          if (visible && split && coarse) {
            motion.show(split, coarse, false);
            raiseHood(coarse);
          } else if (level !== "full") motion.hide();
          if ((visible || level === "full") && !offscreen) {
            const radius =
              split?.shared?.getBoundingInfo().boundingSphere.radius ?? 1;
            const scale = px > 0 ? px / Math.max(1, radius) : Infinity;
            const reach = scale < 12 ? 0.25 / scale : 0;
            motion.update(dt, true, reach);
          }
        },
        prepareFull(px = Infinity) {
          const all = read();
          if (!all || full.isDisposed()) return;
          const work = (building ??= assemble(all));
          // If a ship arrives close, finish only what this view needs.
          while (!split) if (work.next().done) return;
          const bank = split;
          const parts = bank.stationary;
          const next = px < (compact ? 230 : 195);
          motion.show(bank, full, !next);
          raiseHood(full);
          // The simple shape is that of the whole ship. One that lost a part has its own, further away.
          const simplify =
            next &&
            !missing.size &&
            !!relief &&
            px < simple[simplified ? 1 : 0];
          const now = next ? distant : close;
          if (
            before.length &&
            now &&
            (++waited > MOST_WAIT || renderRootReady(now))
          )
            dropBefore();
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
            distantBuilds.get(scene)?.delete(work);
            finishSteps(work);
            const merged = formation!;
            partsAhead(all);
            if (missing.size) {
              const left = remainingExterior(merged, missing, distant);
              for (const { mesh } of left) {
                if (mesh === lamps || mesh.material !== lamps?.material)
                  continue;
                lampCopies?.add(mesh);
                mesh.onDisposeObservable.addOnce(() =>
                  lampCopies?.delete(mesh),
                );
              }
              place(left, distant);
            } else if (cancel) {
              // Keep transparent surfaces, lamps and effects identical at both sizes.
              place(merged.slice(1), distant);
              detail = new TransformNode(full.name + ":paint", scene);
              detail.parent = distant;
              instantiate([merged[0]], detail, shipId);
            } else place(merged, distant);
          }
          if (!next && !close) {
            close = new TransformNode(full.name + ":close", scene);
            close.parent = full;
            place(remainingExterior(parts, missing, close), close);
          }
          if (name !== undefined)
            board ??= createNameBoard(
              full,
              parts.map((p) => p.mesh).filter(isNameMark),
              name,
            );
          if (simplify && relief && distant && !reduced) {
            reduced = new TransformNode(full.name + ":relief", scene);
            reduced.parent = distant;
            instantiate([relief], reduced, shipId);
          }
          simplified = simplify;
          if (simplify) takeTurns(detail, reduced);
          else takeTurns(reduced, detail);
          if (next) takeTurns(close, distant);
          else takeTurns(distant, close);
        },
      };
    },
    dispose() {
      if (building) {
        distantBuilds.get(scene)?.delete(building);
        building.return();
      }
      cancel?.();
      relief = undefined;
      painted = false;
      for (const source of sources) source.dispose(false, source !== lamps);
      sources.length = 0;
      formation = undefined;
    },
  };
}
