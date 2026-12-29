import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { setMeshRole } from "../mesh-roles";
import {
  dustAnchor,
  dustCellToRef,
  type DustCell,
  dustDepthLayers,
  dustLayout,
  dustMotion,
  DUST_COUNT,
} from "./dust";
import "@babylonjs/core/Meshes/thinInstanceMesh";

const names = [
  // w: how much the grains glitter
  "dustOffset0",
  // w: seconds
  "dustOffset1",
  "dustOffset2",
  "dustCamera",
  "dustForward",
  "dustStreak",
];
/** The original unlit StandardMaterial remains responsible for colour. */
class DustMotionPlugin extends MaterialPluginBase {
  values = names.map(() => [0, 0, 0, 0]);
  constructor(material: StandardMaterial) {
    super(material, "DustMotion", 200, {}, true, true);
  }
  override getAttributes(attributes: string[]) {
    attributes.push("dustGrain");
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: names.map((name) => ({ name, size: 4, type: "vec4" })),
      vertex:
        language === ShaderLanguage.GLSL
          ? names.map((name) => `uniform vec4 ${name};`).join("\n")
          : "",
    };
  }
  override bindForSubMesh(buffer: UniformBuffer) {
    names.forEach((name, i) => {
      const v = this.values[i];
      buffer.updateFloat4(name, v[0], v[1], v[2], v[3]);
    });
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    // Fade by projected depth relative to the focus plane. Positive local Z
    // points along the ship velocity, so it trails the apparent grain motion.
    if (type === "fragment") {
      const wgsl = language === ShaderLanguage.WGSL;
      const v = wgsl ? "fragmentInputs.dustFade" : "dustFade";
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: wgsl
          ? "varying dustFade: vec3f;"
          : "varying vec3 dustFade;",
        CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `color.a *= ${v}.x * mix(1.0, 1.0 - smoothstep(0.02, 1.0, ${v}.y), ${v}.z);`,
      };
    }
    if (type === "vertex" && language === ShaderLanguage.WGSL)
      return {
        CUSTOM_VERTEX_DEFINITIONS:
          "attribute dustGrain: vec4f;\nvarying dustFade: vec3f;",
        CUSTOM_VERTEX_UPDATE_WORLDPOS: `
var dustOffset: vec3f = uniforms.dustOffset2.xyz;
if (vertexInputs.dustGrain.y < 0.5) { dustOffset = uniforms.dustOffset0.xyz; }
else if (vertexInputs.dustGrain.y < 1.5) { dustOffset = uniforms.dustOffset1.xyz; }
let dustCenter = finalWorld[3].xyz + dustOffset;
let dustDepth = max(0.0, dot(dustCenter - uniforms.dustCamera.xyz, uniforms.dustForward.xyz));
vertexOutputs.dustFade = vec3f(vertexInputs.dustGrain.w * (0.18 + 0.82 * smoothstep(0.02, 1.5, dustDepth * uniforms.dustForward.w)), positionUpdated.z + 0.5, smoothstep(1.0, 4.0, uniforms.dustStreak.z));
var dustSize = vertexInputs.dustGrain.z;
if (uniforms.dustOffset0.w > 0.0) {
  let dustTurn = fract(vertexInputs.dustGrain.x * 37.7 + vertexInputs.dustGrain.w * 91.3);
  let dustGlint = pow(max(0.0, sin(6.2832 * (dustTurn + uniforms.dustOffset1.w * (0.1 + 0.16 * fract(dustTurn * 17.0))))), 14.0);
  vertexOutputs.dustFade.x *= mix(1.0, 0.45 + 2.6 * dustGlint, uniforms.dustOffset0.w);
  dustSize *= mix(1.0, 0.8 + 1.3 * dustGlint, uniforms.dustOffset0.w);
}
if (uniforms.dustCamera.w > 0.0) { dustSize = min(dustSize, dustDepth * uniforms.dustCamera.w); }
var dustVertex = positionUpdated * dustSize;
dustVertex.z *= 1.0 + (uniforms.dustStreak.z - 1.0) * vertexInputs.dustGrain.x;
let dustRotated = vec2f(uniforms.dustStreak.x * dustVertex.x + uniforms.dustStreak.y * dustVertex.z, -uniforms.dustStreak.y * dustVertex.x + uniforms.dustStreak.x * dustVertex.z);
dustVertex.x = dustRotated.x; dustVertex.z = dustRotated.y;
worldPos = finalWorld * vec4f(dustVertex, 1.0);
worldPos = vec4f(worldPos.xyz + dustOffset, worldPos.w);
`,
      };
    return type === "vertex"
      ? {
          CUSTOM_VERTEX_DEFINITIONS:
            "attribute vec4 dustGrain;\nvarying vec3 dustFade;",
          CUSTOM_VERTEX_UPDATE_WORLDPOS: `
vec3 dustOffset = dustGrain.y < 0.5 ? dustOffset0.xyz : (dustGrain.y < 1.5 ? dustOffset1.xyz : dustOffset2.xyz);
vec3 dustCenter = finalWorld[3].xyz + dustOffset;
float dustDepth = max(0.0, dot(dustCenter - dustCamera.xyz, dustForward.xyz));
dustFade = vec3(dustGrain.w * (0.18 + 0.82 * smoothstep(0.02, 1.5, dustDepth * dustForward.w)), positionUpdated.z + 0.5, smoothstep(1.0, 4.0, dustStreak.z));
float dustSize = dustGrain.z;
if (dustOffset0.w > 0.0) {
  float dustTurn = fract(dustGrain.x * 37.7 + dustGrain.w * 91.3);
  float dustGlint = pow(max(0.0, sin(6.2832 * (dustTurn + dustOffset1.w * (0.1 + 0.16 * fract(dustTurn * 17.0))))), 14.0);
  dustFade.x *= mix(1.0, 0.45 + 2.6 * dustGlint, dustOffset0.w);
  dustSize *= mix(1.0, 0.8 + 1.3 * dustGlint, dustOffset0.w);
}
if (dustCamera.w > 0.0) dustSize = min(dustSize, dustDepth * dustCamera.w);
vec3 dustVertex = positionUpdated * dustSize;
dustVertex.z *= 1.0 + (dustStreak.z - 1.0) * dustGrain.x;
dustVertex.xz = vec2(dustStreak.x * dustVertex.x + dustStreak.y * dustVertex.z, -dustStreak.y * dustVertex.x + dustStreak.x * dustVertex.z);
worldPos = finalWorld * vec4(dustVertex, 1.0);
worldPos.xyz += dustOffset;
`,
        }
      : null;
  }
}
export interface DustFieldOptions {
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  reducedMotion: boolean;
  dustParallax?: boolean;
  deckDust?: boolean;
  aspect?: number;
  viewHalfExtent?: number;
  /** In fog the flecks take the colour that belongs to it: how much, 0 to 1. */
  fog?: {
    readonly share: number;
    readonly color: readonly [number, number, number];
    /** Grains of ice flash up one after the other as they turn, 0 to 1. The time stands still for calm motion. */
    readonly glitter?: number;
    readonly ageS?: number;
  };
}
function dustView(
  camera: Vector3,
  target: Vector3,
  options: DustFieldOptions,
  aspect: number,
  fov: number,
) {
  const depthLayers =
    options.dustParallax || options.deckDust
      ? dustDepthLayers(camera, target, fov, aspect, options.deckDust)
      : [];
  const layers = depthLayers.length
    ? depthLayers
    : [
        {
          height: null,
          center: { x: target.x, z: target.z },
          halfX: (options.viewHalfExtent ?? 55) * aspect,
          halfZ: options.viewHalfExtent ?? 55,
          thickness: 0,
          sizeScale: 1,
          depthDistance: 0,
        },
      ];
  const layouts = layers.map((layer) =>
    dustLayout(
      layer.halfZ,
      layer.halfX / Math.max(1, layer.halfZ),
      Math.floor(DUST_COUNT / layers.length),
    ),
  );
  return {
    layers,
    layouts,
    depthLayers,
    aspect,
    fov,
    camera: camera.clone(),
    target: target.clone(),
    parallax: options.dustParallax,
    deckDust: options.deckDust,
    half: options.viewHalfExtent,
  };
}
/** Rebuild seeded cells only when the world cell or quantized layout changes.
 * Fractional origin motion and streak response remain live in shader uniforms. */
export function createDustField(scene: Scene, root: TransformNode) {
  const mesh = CreateBox("volumetric-dust", { size: 1 }, scene);
  setMeshRole(mesh, "environment");
  mesh.parent = root;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.doNotSyncBoundingInfo = true;
  const material = new StandardMaterial("dust-grains", scene);
  material.disableLighting = true;
  material.transparencyMode = StandardMaterial.MATERIAL_ALPHABLEND;
  mesh.material = material;
  const plugin = new DustMotionPlugin(material);
  const matrices = new Float32Array(DUST_COUNT * 16),
    grains = new Float32Array(DUST_COUNT * 4);
  let view: ReturnType<typeof dustView> | undefined;
  const anchors: {
    x: number;
    y: number;
    centerX: number;
    centerZ: number;
    cellX: number;
    cellY: number;
    start: number;
    spacing: number;
    columns: number;
    rows: number;
    height: number | null;
    thickness: number;
    scale: number;
  }[] = [];
  const forward = Vector3.Zero();
  let rebuilds = 0;
  let snapshotRevision = 0;
  const previousUniforms: number[] = [];
  return {
    mesh,
    get rebuilds() {
      return rebuilds;
    },
    // Read-only copy for numerical regression comparisons against the CPU path.
    snapshot: () => ({
      matrices: matrices.slice(),
      grains: grains.slice(),
      uniforms: plugin.values.map((v) => [...v]),
    }),
    update(camera: Vector3, target: Vector3, options: DustFieldOptions) {
      const aspect =
        options.aspect ??
        (scene.activeCamera
          ? scene.getEngine().getAspectRatio(scene.activeCamera)
          : 1);
      const fov = scene.activeCamera?.fov ?? 0.5;
      if (
        !view ||
        view.aspect !== aspect ||
        view.fov !== fov ||
        view.parallax !== options.dustParallax ||
        view.deckDust !== options.deckDust ||
        view.half !== options.viewHalfExtent ||
        !view.camera.equals(camera) ||
        !view.target.equals(target)
      ) {
        view = dustView(camera, target, options, aspect, fov);
      }
      const { layers, layouts, depthLayers } = view;
      if (depthLayers.length && scene.activeCamera)
        scene.activeCamera.maxZ = Math.max(
          scene.activeCamera.maxZ,
          depthLayers[2].depthDistance * 1.7,
        );
      // Layers are contiguous in all three buffers. If the layout changes,
      // subsequent layers can move even when their own cells haven't changed.
      let count = 0,
        first = DUST_COUNT,
        end = 0;
      for (let layerIndex = 0; layerIndex < layers.length; layerIndex++) {
        const layer = layers[layerIndex],
          layout = layouts[layerIndex];
        const anchorX = options.x + layer.center.x,
          anchorY = options.y - layer.center.z,
          cellX = dustAnchor(anchorX, layout.spacing, layout.columns),
          cellY = dustAnchor(anchorY, layout.spacing, layout.rows);
        const old = anchors[layerIndex];
        if (
          old &&
          old.start === count &&
          old.cellX === cellX &&
          old.cellY === cellY &&
          old.spacing === layout.spacing &&
          old.columns === layout.columns &&
          old.rows === layout.rows &&
          old.height === layer.height &&
          old.thickness === layer.thickness &&
          old.scale === layer.sizeScale
        ) {
          count += layout.count;
          continue;
        }
        first = Math.min(first, count);
        const anchor = {
          x: anchorX,
          y: anchorY,
          centerX: layer.center.x,
          centerZ: layer.center.z,
          cellX,
          cellY,
          start: count,
          spacing: layout.spacing,
          columns: layout.columns,
          rows: layout.rows,
          height: layer.height,
          thickness: layer.thickness,
          scale: layer.sizeScale,
        };
        anchors[layerIndex] = anchor;
        const scratchCell: DustCell = {
          x: 0,
          y: 0,
          height: 0,
          size: 0,
          opacity: 0,
          lengthVariation: 0,
        };
        for (let i = 0; i < layout.count; i++) {
          const cell = dustCellToRef(
            i,
            anchor.x,
            anchor.y,
            layout.spacing,
            layout.columns,
            layout.rows,
            layerIndex,
            scratchCell,
          );
          const m = count * 16,
            g = count * 4;
          matrices[m] =
            matrices[m + 5] =
            matrices[m + 10] =
            matrices[m + 15] =
              1;
          matrices[m + 12] = cell.x + layer.center.x;
          matrices[m + 13] =
            layer.height === null
              ? cell.height
              : layer.height + ((cell.height + 33) / 42) * layer.thickness;
          matrices[m + 14] = -cell.y + layer.center.z;
          grains[g] = cell.lengthVariation;
          grains[g + 1] = layerIndex;
          grains[g + 2] = cell.size * layer.sizeScale;
          grains[g + 3] = cell.opacity;
          count++;
        }
        end = count;
      }
      anchors.length = layers.length;
      const rebuild = end > first;
      if (rebuild) {
        // Recycle all three GPU buffers as cruise crosses cell boundaries.
        // Seed previousWorld as well, so a reseeded point never trails from
        // an unrelated cell during temporal antialiasing.
        if (!rebuilds) {
          mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
          mesh.thinInstanceSetBuffer("previousMatrix", matrices, 16, false);
          mesh.thinInstanceSetBuffer("dustGrain", grains, 4, false);
        }
        mesh.thinInstanceCount = count;
        if (rebuilds) {
          // Numeric arguments are instance counts and offsets. Babylon
          // only supports full updates for the previous matrix buffer.
          mesh.thinInstancePartialBufferUpdate("matrix", end - first, first);
          mesh.thinInstanceBufferUpdated("previousMatrix");
          mesh.thinInstancePartialBufferUpdate("dustGrain", end - first, first);
        }
        rebuilds++;
        mesh.metadata.depthLayers = layers.map((layer, i) => ({
          height: layer.height,
          distance: layer.depthDistance,
          instances: layouts[i].count,
          spacing: layouts[i].spacing,
        }));
      }
      layers.forEach((layer, i) => {
        const a = anchors[i],
          v = plugin.values[i];
        v[0] = a.x - (options.x + layer.center.x) + layer.center.x - a.centerX;
        v[2] = -a.y + (options.y - layer.center.z) + layer.center.z - a.centerZ;
      });
      const glitter = (options.fog?.glitter ?? 0) * (options.fog?.share ?? 0);
      plugin.values[0][3] = glitter;
      // Back at zero before the numbers grow too large to turn smoothly.
      plugin.values[1][3] = glitter ? (options.fog?.ageS ?? 0) % 3600 : 0;
      const motion = dustMotion(
        options.vx ?? 0,
        options.vy ?? 0,
        options.reducedMotion,
      );
      material.emissiveColor.set(
        0.36 * motion.intensity,
        0.57 * motion.intensity,
        0.82 * motion.intensity,
      );
      if (options.fog) {
        const { share, color } = options.fog,
          c = material.emissiveColor;
        c.set(
          c.r + (color[0] * motion.intensity - c.r) * share,
          c.g + (color[1] * motion.intensity - c.g) * share,
          c.b + (color[2] * motion.intensity - c.b) * share,
        );
      }
      target.subtractToRef(camera, forward).normalize();
      const c = plugin.values[3],
        f = plugin.values[4],
        s = plugin.values[5];
      c[0] = camera.x;
      c[1] = camera.y;
      c[2] = camera.z;
      c[3] = depthLayers.length
        ? (6 * Math.tan((scene.activeCamera?.fov ?? 0.5) / 2)) /
          Math.max(1, scene.getEngine().getRenderHeight())
        : 0;
      f[0] = forward.x;
      f[1] = forward.y;
      f[2] = forward.z;
      f[3] = 1 / Math.max(1, Vector3.Distance(camera, target));
      s[0] = Math.cos(motion.heading);
      s[1] = Math.sin(motion.heading);
      s[2] = motion.streakRatio;
      Object.assign(mesh.metadata, {
        worldAnchoredDust: true,
        instances: mesh.thinInstanceCount,
        streakRatio: motion.streakRatio,
        warpBlend: motion.warpBlend,
        speed: motion.speed,
        streakLength: motion.length,
      });
      let uniformChanged = rebuild,
        cursor = 0;
      for (const uniform of plugin.values)
        for (const value of uniform) {
          if (previousUniforms[cursor] !== value) uniformChanged = true;
          previousUniforms[cursor++] = value;
        }
      if (uniformChanged) snapshotRevision++;
      mesh.metadata.snapshotRevision = snapshotRevision;
    },
  };
}
