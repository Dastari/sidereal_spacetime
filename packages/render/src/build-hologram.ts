import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "./native-shaders";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { Matrix, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "./mesh-roles";

/** `planned`: part of the design, fainter than the piece in the hand. `paused`: the work stops under fire. `fits`: a crate held over a place where it can stand. `blocked`: a place that is not allowed. */
export type HologramState =
  | "building"
  | "planned"
  | "waiting"
  | "paused"
  | "fits"
  | "blocked"
  | "finished";

/** `line` is the light of edges, `body` the see-through surface: darker, so that it also shows on white. */
const LOOKS: Record<
  HologramState,
  { index: number; line: Color3; body: Color3; strength: number }
> = {
  building: look(0, [0.7, 0.9, 1], [0.05, 0.29, 0.72]),
  planned: look(0, [0.7, 0.9, 1], [0.05, 0.29, 0.72], 0.55),
  waiting: look(1, [1, 0.83, 0.4], [0.78, 0.38, 0.01]),
  paused: look(2, [0.62, 0.74, 0.86], [0.1, 0.19, 0.31]),
  fits: look(0, [0.6, 1, 0.72], [0.03, 0.5, 0.16]),
  blocked: look(3, [1, 0.56, 0.5], [0.72, 0.05, 0.05]),
  finished: look(4, [0.86, 0.97, 1], [0.3, 0.72, 1]),
};
function look(index: number, line: number[], body: number[], strength = 1) {
  return {
    index,
    strength,
    line: Color3.FromArray(line),
    body: Color3.FromArray(body),
  };
}
const FLASH_SECONDS = 0.7;

const projection = {
  vertexSource: `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec4 color;
uniform mat4 worldView;
uniform mat4 projection;
varying vec3 vPlace;
varying vec3 vAxis;
varying vec3 vNormal;
varying vec3 vEye;
varying vec4 vDetail;
void main() {
  vec4 view = worldView * vec4(position, 1.);
  gl_Position = projection * view;
  vPlace = position;
  vAxis = normal;
  vNormal = mat3(worldView) * normal;
  vEye = -view.xyz;
  vDetail = color;
}`,
  // work: cutting height, state, time, flash. finish: lowest point, height, strength, fine lines.
  fragmentSource: `
precision highp float;
varying vec3 vPlace;
varying vec3 vAxis;
varying vec3 vNormal;
varying vec3 vEye;
varying vec4 vDetail;
uniform vec4 work;
uniform vec4 finish;
uniform vec3 line;
uniform vec3 body;
float hash(vec3 p) {
  p = fract(p * .1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
void main() {
  vec3 axis = abs(vAxis), n = normalize(vNormal);
  float state = work.y, time = work.z, above = vPlace.y - work.x;
  float flat_ = step(.7, axis.y);
  // Along the surface: height on walls, length on roofs, so that both carry lines.
  float run = mix(vPlace.y, vPlace.x, flat_);
  vec3 pixel = fwidth(vDetail.xyz);
  float step_ = fwidth(run);
  vec3 near = 1. - smoothstep(pixel * .45, pixel * 1.25, vDetail.xyz);
  float drawn = max(near.x, max(near.y, near.z));
  // From further away there are fewer lines to see, so the body gets denser.
  float far = smoothstep(.006, .02, fwidth(vPlace.x) + fwidth(vPlace.y) + fwidth(vPlace.z));
  drawn *= 1. - .6 * smoothstep(.02, .08, max(pixel.x, max(pixel.y, pixel.z)));
  float rim = pow(1. - clamp(abs(dot(n, normalize(vEye))), 0., 1.), 2.5);
  float key = max(0., dot(n, vec3(-.52, .65, .54)));

  if (state > 3.5) {
    // Done: light runs up the finished piece once and is gone.
    float at = (vPlace.y - finish.x) / finish.y, left = 1. - work.w;
    float wave = exp(-pow((at - work.w * 1.5) * 4., 2.));
    float coat = left * left * (.35 + .4 * rim + .6 * drawn) + wave * .7 * left;
    gl_FragColor = vec4(mix(body, line, clamp(coat + wave, 0., 1.)), clamp(coat, 0., .92));
    return;
  }

  // The projection turns into metal in blocks of the hull's own small grid.
  vec3 cell = floor(vPlace * 16. + .001);
  float reach = .04 + .24 * hash(cell);
  float busy = 1. - step(.5, state);
  float glow = 0.;
  if (above < 0.) {
    glow = 1. + above / .38;
    bool ember = state > 1.5 && state < 2.5;
    if (glow <= 0. || (busy < .5 && !ember)) discard;
    glow *= glow;
    if (ember) {
      // The weld was left open and cools.
      gl_FragColor = vec4(mix(vec3(.8, .16, .02), vec3(1., .72, .3), glow), glow * .9);
      return;
    }
    // Hot from the weld, cooling downwards.
    vec3 heat = mix(vec3(.1, .55, 1.), vec3(.95, 1., 1.), smoothstep(.2, .7, glow));
    gl_FragColor = vec4(heat, glow * .92);
    return;
  }
  // Fine lines, sixteen to the metre and four times as many from close by.
  float scan = pow(.5 + .5 * cos(100.53 * run - time * 1.5), 3.) * (1. - smoothstep(.014, .03, step_));
  scan += (.5 + .5 * cos(402.12 * run)) * .5 * (1. - smoothstep(.003, .007, step_));
  scan *= finish.w;
  float wide = pow(.5 + .5 * cos(2.1 * (vPlace.y + .35 * vPlace.x) - time * .8), 14.);
  float shown = finish.z, stripe = 0.;
  if (state > 2.5) {
    // Not allowed: broad light stripes, seen on a red ship too.
    stripe = smoothstep(.46, .54, abs(fract((vPlace.x + vPlace.y + vPlace.z) * 1.6) - .5) * 2.);
    shown = .7 + .6 * stripe;
  } else if (state > 1.5) {
    // Under fire: the picture falls apart into slices and stands still.
    float slice = hash(vec3(floor(run * 5.), 3., floor(time * 1.5)));
    shown = mix(.22, 1.1, step(.45, slice));
    wide = 0.;
  } else if (state > .5) {
    // Waiting: dashed edges that breathe.
    drawn *= .25 + .75 * step(.42, fract((vPlace.x + vPlace.y + vPlace.z) * 4.));
    shown = .84 + .16 * cos(time * 1.4);
  }
  float light = .2 * scan + .85 * drawn + .55 * rim + .22 * wide + .16 * vDetail.w + .3 * stripe;
  vec3 shade = body * (.55 + .5 * vDetail.w + .4 * key) + line * light * (1. - .3 * far);
  float alpha = .36 + .34 * far + .12 * scan + .5 * drawn + .28 * rim + .1 * wide;
  // Blocks just above the cut are already half matter.
  float solid = busy * (1. - smoothstep(reach * .6, reach, above));
  float ahead = busy * exp(-above * 7.) * .35;
  shade = mix(shade + line * ahead, vec3(.82, .97, 1.), solid * .85);
  gl_FragColor = vec4(shade, clamp(alpha * shown + ahead + solid, 0., .96));
}`,
};

const bits = {
  vertexSource: `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec4 color;
attribute vec2 uv;
uniform mat4 worldView;
uniform mat4 projection;
uniform vec4 work;
varying vec4 vLight;
void main() {
  float above = position.y - work.x, spark = step(.6, color.w);
  float t = fract(color.x + work.z * mix(.55, 1.1 + color.y, spark));
  vec3 at = position;
  float size;
  if (spark > .5) {
    // Hot bits leave the weld and fall.
    at += normal * (.05 + .5 * t) + (color.xyz - .5) * .7 * t + vec3(0., .5 * t - 1.1 * t * t, 0.);
    size = step(abs(above), .12) * (.045 + .05 * color.y) * (1. - .7 * t);
    vLight = vec4(1., .93 - .3 * t, .78 - .5 * t, 1. - t * t);
  } else {
    // Small blocks fly in and settle where the piece grows next.
    float far = (1. - t) * (1. - t);
    at += normal * .55 * far + vec3(color.y - .5, .5, color.z - .5) * .5 * far;
    size = step(-.02, above) * step(above, .3) * (.05 + .1 * color.y) * smoothstep(0., .3, t);
    vLight = vec4(mix(vec3(.3, .75, 1.), vec3(.9, 1., 1.), t), .35 + .6 * t);
  }
  vec4 view = worldView * vec4(at, 1.);
  view.xy += uv * size;
  // Unused bits go behind the eye instead of through the rasterizer.
  gl_Position = size > 0. ? projection * view : vec4(0., 0., -2., 1.);
}`,
  fragmentSource: `
precision highp float;
varying vec4 vLight;
void main() { gl_FragColor = vLight; }`,
};

/** One surface for every projection of a real object in the game. */
export function hologramMaterial(name: string, scene: Scene) {
  const material = new ShaderMaterial(
    name,
    scene,
    useNativeShaders(scene) ? projectionWGSL : projection,
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position", "normal", "color"],
      uniforms: ["worldView", "projection", "work", "finish", "line", "body"],
      needAlphaBlending: true,
    },
  );
  // Only the nearest surface shows: seen through itself, a machine is a tangle.
  material.needDepthPrePass = true;
  material.backFaceCulling = false;
  material.zOffset = -1;
  material.zOffsetUnits = -4;
  setHologram(material, "building");
  return material;
}

export function setHologram(
  material: ShaderMaterial,
  state: HologramState,
  at: {
    cut?: number;
    time?: number;
    flash?: number;
    bottom?: number;
    height?: number;
    plain?: boolean;
  } = {},
) {
  const { index, line, body, strength } = LOOKS[state];
  material.setColor3("line", line).setColor3("body", body);
  material.setVector4(
    "work",
    new Vector4(at.cut ?? -1e4, index, at.time ?? 0, at.flash ?? 0),
  );
  material.setVector4(
    "finish",
    new Vector4(
      at.bottom ?? 0,
      Math.max(0.01, at.height ?? 1),
      strength,
      at.plain ? 0 : 1,
    ),
  );
}
/** The colours of the projection, for whatever lies beside it (a footprint on the floor). */
export const hologramColour = (state: HologramState) => LOOKS[state].line;

function brightness(material: Material | null) {
  return material instanceof PBRMaterial
    ? Math.sqrt(
        Math.min(
          1,
          material.albedoColor.toLuminance() +
            material.emissiveColor.toLuminance(),
        ),
      )
    : 0.7;
}

/** All parts as one shape, with the distance to its real edges in the vertex colours (and the brightness
 * of the paint in alpha). An edge is where the surface turns, ends or changes colour. */
export function hologramData(
  parts: readonly { mesh: AbstractMesh; to: Matrix }[],
) {
  const places: number[] = [],
    normals: number[] = [],
    shades: number[] = [];
  const p = new Vector3();
  for (const { mesh, to } of parts) {
    const xyz = mesh.getVerticesData("position"),
      n = mesh.getVerticesData("normal"),
      paint = mesh.getVerticesData("color"),
      all = mesh.getIndices();
    if (!xyz || !n || !all) continue;
    // Only what is drawn: a far version can lie behind the near one in the same lists.
    const indices = mesh.subMeshes.flatMap(({ indexStart, indexCount }) =>
      Array.from(all.slice(indexStart, indexStart + indexCount)),
    );
    const stride = paint ? paint.length / (xyz.length / 3) : 0,
      base = brightness(mesh.material),
      turned = Matrix.Transpose(Matrix.Invert(to));
    for (const i of indices) {
      Vector3.TransformCoordinatesFromFloatsToRef(
        xyz[i * 3]!,
        xyz[i * 3 + 1]!,
        xyz[i * 3 + 2]!,
        to,
        p,
      );
      places.push(p.x, p.y, p.z);
      Vector3.TransformNormalFromFloatsToRef(
        n[i * 3]!,
        n[i * 3 + 1]!,
        n[i * 3 + 2]!,
        turned,
        p,
      );
      p.normalize();
      normals.push(p.x, p.y, p.z);
      shades.push(
        paint
          ? base *
              Math.sqrt(
                Math.min(
                  1,
                  0.3 * paint[i * stride]! +
                    0.59 * paint[i * stride + 1]! +
                    0.11 * paint[i * stride + 2]!,
                ),
              )
          : base,
      );
    }
  }
  const count = places.length / 3,
    ids = new Map<string, number>(),
    corner = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(places[i * 3]! * 500)},${Math.round(places[i * 3 + 1]! * 500)},${Math.round(places[i * 3 + 2]! * 500)}`;
    let id = ids.get(key);
    if (id === undefined) ids.set(key, (id = ids.size));
    corner[i] = id;
  }
  // Per triangle: its own direction and size.
  const faces = new Float32Array(count),
    area = new Float32Array(count / 3),
    a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    cross = new Vector3();
  const sides = new Map<number, { face: number; edge: boolean }>();
  const side = (t: number, k: number) => {
    const u = corner[t * 3 + ((k + 1) % 3)]!,
      v = corner[t * 3 + ((k + 2) % 3)]!;
    return Math.min(u, v) * ids.size + Math.max(u, v);
  };
  for (let t = 0; t < count / 3; t++) {
    Vector3.FromArrayToRef(places, t * 9, a);
    Vector3.FromArrayToRef(places, t * 9 + 3, b);
    Vector3.FromArrayToRef(places, t * 9 + 6, c);
    Vector3.CrossToRef(b.subtractInPlace(a), c.subtractInPlace(a), cross);
    area[t] = cross.length() / 2;
    cross.normalize();
    cross.toArray(faces, t * 3);
    if (area[t]! < 1e-9) continue;
    for (let k = 0; k < 3; k++) {
      const key = side(t, k),
        other = sides.get(key);
      if (!other) {
        sides.set(key, { face: t, edge: true });
        continue;
      }
      const o = other.face * 3,
        turn = Math.abs(
          faces[o]! * cross.x +
            faces[o + 1]! * cross.y +
            faces[o + 2]! * cross.z,
        );
      other.edge = turn < 0.9 || Math.abs(shades[o]! - shades[t * 3]!) > 0.08;
    }
  }
  const colors = new Float32Array(count * 4);
  for (let t = 0; t < count / 3; t++)
    for (let k = 0; k < 3; k++) {
      const u = t * 3 + ((k + 1) % 3),
        v = t * 3 + ((k + 2) % 3),
        length = Math.hypot(
          places[u * 3]! - places[v * 3]!,
          places[u * 3 + 1]! - places[v * 3 + 1]!,
          places[u * 3 + 2]! - places[v * 3 + 2]!,
        ),
        away = (2 * area[t]!) / Math.max(1e-6, length),
        edge = sides.get(side(t, k))?.edge;
      for (let j = 0; j < 3; j++)
        colors[(t * 3 + j) * 4 + k] = edge ? (j === k ? away : 0) : 99;
      colors[(t * 3 + k) * 4 + 3] = shades[t * 3 + k]!;
    }
  const data = new VertexData();
  data.positions = new Float32Array(places);
  data.normals = new Float32Array(normals);
  data.colors = colors;
  data.indices = Uint32Array.from({ length: count }, (_, i) => i);
  return { data, area };
}

/** Anchors for the flying bits, spread evenly over the surface. */
function bitsData(shape: VertexData, area: Float32Array, count: number) {
  // The same places every time: no two pieces need different ones, and pictures can be compared.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const sums = new Float32Array(area.length);
  let total = 0;
  for (let i = 0; i < area.length; i++) sums[i] = total += area[i]!;
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    uvs: number[] = [],
    indices: number[] = [];
  const from = shape.positions!,
    n = shape.normals!;
  for (let i = 0; i < count; i++) {
    const want = random() * total;
    let low = 0,
      high = sums.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (sums[mid]! < want) low = mid + 1;
      else high = mid;
    }
    let u = random(),
      v = random();
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    const at = [0, 1, 2].map(
      (k) =>
        from[low * 9 + k]! * (1 - u - v) +
        from[low * 9 + 3 + k]! * u +
        from[low * 9 + 6 + k]! * v,
    );
    const seeds = [random(), random(), random(), random()];
    for (const [x, y] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      positions.push(at[0]!, at[1]!, at[2]!);
      normals.push(n[low * 9]!, n[low * 9 + 1]!, n[low * 9 + 2]!);
      colors.push(...seeds);
      uvs.push(x! / 2, y! / 2);
    }
    indices.push(...[0, 1, 2, 0, 2, 3].map((k) => i * 4 + k));
  }
  const data = new VertexData();
  Object.assign(data, { positions, normals, colors, uvs, indices });
  return data;
}

/** Shows a real piece while it is built, repaired or placed: a projection above the cutting height, the
 * piece itself below it. Heights are metres in `parent`'s own space. The caller keeps the meshes. */
export function createBuildHologram(
  parent: TransformNode,
  options: {
    /** For low quality: no flying bits and no fine lines. */
    plain?: boolean;
    /** false: only the projection, for a piece that is still being placed. */
    reveal?: boolean;
  } = {},
) {
  const scene = parent.getScene(),
    reveal = options.reveal !== false;
  const ghost = setMeshRole(new Mesh("build-hologram", scene), "effect");
  const light = (ghost.material = hologramMaterial("build-hologram", scene));
  ghost.alphaIndex = 1;
  let dust: Mesh | undefined, dustLight: ShaderMaterial | undefined;
  const real: { mesh: AbstractMesh; material: Material | null }[] = [],
    cutting = new Map<Material, Material>();
  const plane = new Plane(0, 1, 0, 0),
    point = new Vector3(),
    up = new Vector3();
  let bottom = 0,
    top = 0,
    done: number | undefined;
  ghost.parent = parent;
  ghost.isPickable = false;
  ghost.setEnabled(false);

  function undress() {
    for (const { mesh, material } of real) {
      if (mesh.isDisposed()) continue;
      if (reveal) mesh.material = material;
      else mesh.isVisible = true;
    }
    real.length = 0;
    for (const copy of cutting.values()) copy.dispose();
    cutting.clear();
  }

  return {
    get bottom() {
      return bottom;
    },
    get top() {
      return top;
    },
    /** Once per piece, after its models have loaded and stand in place. */
    dress(meshes: readonly AbstractMesh[]) {
      undress();
      const home = Matrix.Invert(parent.computeWorldMatrix(true)),
        parts: { mesh: AbstractMesh; to: Matrix }[] = [];
      for (const mesh of meshes) {
        if (
          !mesh.isEnabled() ||
          !mesh.isVisible ||
          !mesh.getTotalVertices() ||
          mesh.metadata?.role === "effect"
        )
          continue;
        const world = mesh.computeWorldMatrix(true);
        if (mesh instanceof Mesh && mesh.hasThinInstances)
          for (const each of mesh.thinInstanceGetWorldMatrices())
            parts.push({ mesh, to: each.multiply(world).multiply(home) });
        else parts.push({ mesh, to: world.multiply(home) });
        real.push({ mesh, material: mesh.material });
      }
      const { data, area } = hologramData(parts);
      bottom = Infinity;
      top = -Infinity;
      for (let i = 1; i < data.positions!.length; i += 3) {
        bottom = Math.min(bottom, data.positions![i]!);
        top = Math.max(top, data.positions![i]!);
      }
      if (top < bottom) {
        bottom = top = 0;
        return;
      }
      data.applyToMesh(ghost);
      if (!options.plain) {
        if (!dust) {
          dust = setMeshRole(new Mesh("build-bits", scene), "effect");
          dust.parent = parent;
          dust.isPickable = false;
          dust.alphaIndex = 2;
          dustLight = new ShaderMaterial(
            "build-bits",
            scene,
            useNativeShaders(scene) ? bitsWGSL : bits,
            {
              shaderLanguage: useNativeShaders(scene)
                ? ShaderLanguage.WGSL
                : ShaderLanguage.GLSL,
              attributes: ["position", "normal", "color", "uv"],
              uniforms: ["worldView", "projection", "work"],
              needAlphaBlending: true,
            },
          );
          dustLight.backFaceCulling = false;
          dustLight.disableDepthWrite = true;
          dustLight.alphaMode = Constants.ALPHA_COMBINE;
          dust.material = dustLight;
          dust.setEnabled(false);
        }
        // About the same number in the air for a low piece and a tall one.
        bitsData(
          data,
          area,
          Math.min(4000, Math.ceil(900 * Math.max(1, top - bottom))),
        ).applyToMesh(dust);
      }
      for (const { mesh, material } of real) {
        if (!reveal) {
          mesh.isVisible = false;
          continue;
        }
        if (!material) continue;
        let copy = cutting.get(material);
        if (!copy) {
          copy = material.clone(`${material.name}:building`) ?? undefined;
          if (!copy) continue;
          copy.clipPlane = plane;
          // The cut looks into the piece.
          copy.backFaceCulling = false;
          cutting.set(material, copy);
        }
        mesh.material = copy;
      }
    },
    /** Every frame. False once the flash of a finished piece is over: then dispose. */
    update(at: {
      state: HologramState;
      /** 0 to 1; sets the cutting height unless `cut` gives it in metres. */
      progress: number;
      cut?: number;
      /** Seconds. */
      time: number;
      reducedMotion?: boolean;
    }) {
      const height = top - bottom,
        finished = at.state === "finished";
      if (!finished) done = undefined;
      else done ??= at.time;
      const flash = finished
          ? Math.max(0, (at.time - done!) / FLASH_SECONDS)
          : 0,
        still = Boolean(at.reducedMotion || options.plain),
        shown = height > 0 && flash < 1;
      const progress = Math.max(0, Math.min(1, at.progress)),
        cut = finished
          ? top + 1
          : (at.cut ??
            // At the very start nothing of the piece is there, at the end all of it.
            (progress > 0 ? bottom + progress * (height + 0.02) : bottom - 1));
      ghost.setEnabled(shown);
      setHologram(light, at.state, {
        cut,
        // Kept small: a phone's half-precision numbers lose fine steps.
        time: still ? 0 : at.time % 1000,
        flash: at.reducedMotion ? flash * 0.5 : flash,
        bottom,
        height,
        plain: options.plain,
      });
      if (dust && dustLight) {
        dust.setEnabled(
          shown && !still && at.state === "building" && cut >= bottom,
        );
        dustLight.setVector4("work", new Vector4(cut, 0, at.time % 1000, 0));
      }
      if (reveal) {
        const world = parent.computeWorldMatrix(true);
        Vector3.TransformCoordinatesToRef(point.set(0, cut, 0), world, point);
        Vector3.TransformNormalToRef(up.set(0, 1, 0), world, up);
        up.normalize();
        plane.normal.copyFrom(up);
        plane.d = -Vector3.Dot(point, up);
      }
      return shown;
    },
    /** The meshes get their own materials back. */
    dispose() {
      undress();
      ghost.dispose();
      light.dispose();
      dust?.dispose();
      dustLight?.dispose();
    },
  };
}
export type BuildHologram = ReturnType<typeof createBuildHologram>;

const bitsWGSL = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute normal: vec3f;
attribute color: vec4f;
attribute uv: vec2f;
uniform worldView: mat4x4f;
uniform projection: mat4x4f;
uniform work: vec4f;
varying vLight: vec4f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let above = vertexInputs.position.y - uniforms.work.x;
  let spark = step(.6, vertexInputs.color.w);
  let t = fract(vertexInputs.color.x + uniforms.work.z * mix(.55, 1.1 + vertexInputs.color.y, spark));
  var at: vec3f = vertexInputs.position;
  var size: f32;
  if (spark > .5) {
    at += vertexInputs.normal * (.05 + .5 * t) + (vertexInputs.color.xyz - .5) * .7 * t + vec3f(0., .5 * t - 1.1 * t * t, 0.);
    size = step(abs(above), .12) * (.045 + .05 * vertexInputs.color.y) * (1. - .7 * t);
    vertexOutputs.vLight = vec4f(1., .93 - .3 * t, .78 - .5 * t, 1. - t * t);
  } else {
    let far = (1. - t) * (1. - t);
    at += vertexInputs.normal * .55 * far + vec3f(vertexInputs.color.y - .5, .5, vertexInputs.color.z - .5) * .5 * far;
    size = step(-.02, above) * step(above, .3) * (.05 + .1 * vertexInputs.color.y) * smoothstep(0., .3, t);
    vertexOutputs.vLight = vec4f(mix(vec3f(.3, .75, 1.), vec3f(.9, 1., 1.), t), .35 + .6 * t);
  }
  var view: vec4f = uniforms.worldView * vec4f(at, 1.);
  view = vec4f(view.xy+(vertexInputs.uv * size), view.zw);
  vertexOutputs.position = select(vec4f(0., 0., -2., 1.), uniforms.projection * view, size > 0.);
}`,
  fragmentSource: /* wgsl */ `
varying vLight: vec4f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  fragmentOutputs.color = fragmentInputs.vLight;
}`,
};

const projectionWGSL = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute normal: vec3f;
attribute color: vec4f;
uniform worldView: mat4x4f;
uniform projection: mat4x4f;
varying vPlace: vec3f;
varying vAxis: vec3f;
varying vNormal: vec3f;
varying vEye: vec3f;
varying vDetail: vec4f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let view = uniforms.worldView * vec4f(vertexInputs.position, 1.);
  vertexOutputs.position = uniforms.projection * view;
  vertexOutputs.vPlace = vertexInputs.position;
  vertexOutputs.vAxis = vertexInputs.normal;
  vertexOutputs.vNormal = mat3x3f(uniforms.worldView[0].xyz, uniforms.worldView[1].xyz, uniforms.worldView[2].xyz) * vertexInputs.normal;
  vertexOutputs.vEye = -view.xyz;
  vertexOutputs.vDetail = vertexInputs.color;
}`,
  fragmentSource: /* wgsl */ `
varying vPlace: vec3f;
varying vAxis: vec3f;
varying vNormal: vec3f;
varying vEye: vec3f;
varying vDetail: vec4f;
uniform work: vec4f;
uniform finish: vec4f;
uniform line: vec3f;
uniform body: vec3f;
fn hash(pIn: vec3f) -> f32 {
  var p = pIn;
  p = fract(p * .1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let axis = abs(fragmentInputs.vAxis);
  let n = normalize(fragmentInputs.vNormal);
  let state = uniforms.work.y;
  let time = uniforms.work.z;
  let above = fragmentInputs.vPlace.y - uniforms.work.x;
  let flat_ = step(.7, axis.y);
  let run = mix(fragmentInputs.vPlace.y, fragmentInputs.vPlace.x, flat_);
  let pixel = fwidth(fragmentInputs.vDetail.xyz);
  let step_ = fwidth(run);
  let near = 1. - smoothstep(pixel * .45, pixel * 1.25, fragmentInputs.vDetail.xyz);
  var drawn: f32 = max(near.x, max(near.y, near.z));
  let far = smoothstep(.006, .02, fwidth(fragmentInputs.vPlace.x) + fwidth(fragmentInputs.vPlace.y) + fwidth(fragmentInputs.vPlace.z));
  drawn *= 1. - .6 * smoothstep(.02, .08, max(pixel.x, max(pixel.y, pixel.z)));
  let rim = pow(1. - clamp(abs(dot(n, normalize(fragmentInputs.vEye))), 0., 1.), 2.5);
  let key = max(0., dot(n, vec3f(-.52, .65, .54)));
  if (state > 3.5) {
    let at = (fragmentInputs.vPlace.y - uniforms.finish.x) / uniforms.finish.y;
    let left = 1. - uniforms.work.w;
    let wave = exp(-pow((at - uniforms.work.w * 1.5) * 4., 2.));
    let coat = left * left * (.35 + .4 * rim + .6 * drawn) + wave * .7 * left;
    fragmentOutputs.color = vec4f(mix(uniforms.body, uniforms.line, clamp(coat + wave, 0., 1.)), clamp(coat, 0., .92));
    return fragmentOutputs;
  }
  let cell = floor(fragmentInputs.vPlace * 16. + .001);
  let reach = .04 + .24 * hash(cell);
  let busy = 1. - step(.5, state);
  var glow: f32 = 0.;
  if (above < 0.) {
    glow = 1. + above / .38;
    let ember = state > 1.5 && state < 2.5;
    if (glow <= 0. || (busy < .5 && !ember)) { discard; }
    glow *= glow;
    if (ember) {
      fragmentOutputs.color = vec4f(mix(vec3f(.8, .16, .02), vec3f(1., .72, .3), glow), glow * .9);
      return fragmentOutputs;
    }
    let heat = mix(vec3f(.1, .55, 1.), vec3f(.95, 1., 1.), smoothstep(.2, .7, glow));
    fragmentOutputs.color = vec4f(heat, glow * .92);
    return fragmentOutputs;
  }
  var scan: f32 = pow(.5 + .5 * cos(100.53 * run - time * 1.5), 3.) * (1. - smoothstep(.014, .03, step_));
  scan += (.5 + .5 * cos(402.12 * run)) * .5 * (1. - smoothstep(.003, .007, step_));
  scan *= uniforms.finish.w;
  var wide: f32 = pow(.5 + .5 * cos(2.1 * (fragmentInputs.vPlace.y + .35 * fragmentInputs.vPlace.x) - time * .8), 14.);
  var shown: f32 = uniforms.finish.z;
  var stripe: f32 = 0.;
  if (state > 2.5) {
    stripe = smoothstep(.46, .54, abs(fract((fragmentInputs.vPlace.x + fragmentInputs.vPlace.y + fragmentInputs.vPlace.z) * 1.6) - .5) * 2.);
    shown = .7 + .6 * stripe;
  } else if (state > 1.5) {
    let slice = hash(vec3f(floor(run * 5.), 3., floor(time * 1.5)));
    shown = mix(.22, 1.1, step(.45, slice));
    wide = 0.;
  } else if (state > .5) {
    drawn *= .25 + .75 * step(.42, fract((fragmentInputs.vPlace.x + fragmentInputs.vPlace.y + fragmentInputs.vPlace.z) * 4.));
    shown = .84 + .16 * cos(time * 1.4);
  }
  let light = .2 * scan + .85 * drawn + .55 * rim + .22 * wide + .16 * fragmentInputs.vDetail.w + .3 * stripe;
  var shade: vec3f = uniforms.body * (.55 + .5 * fragmentInputs.vDetail.w + .4 * key) + uniforms.line * light * (1. - .3 * far);
  let alpha = .36 + .34 * far + .12 * scan + .5 * drawn + .28 * rim + .1 * wide;
  let solid = busy * (1. - smoothstep(reach * .6, reach, above));
  let ahead = busy * exp(-above * 7.) * .35;
  shade = mix(shade + uniforms.line * ahead, vec3f(.82, .97, 1.), solid * .85);
  fragmentOutputs.color = vec4f(shade, clamp(alpha * shown + ahead + solid, 0., .96));
}`,
};
