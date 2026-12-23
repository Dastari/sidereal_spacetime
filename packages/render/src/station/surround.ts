/**
 * Plain black around the rooms in view while the player is inside a station.
 * One full screen quad follows the line of sight of every pixel: black where it
 * leaves the rooms in view, clear where it looks at the space in front of an outer
 * window or a way out. Its depth is that of the point where
 * the sight leaves the last room, so it covers the sky, ships and planets behind
 * the walls and nothing inside them.
 */
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { setMeshRole } from "../mesh-roles";
import {
  stationSpaceOpenings,
  stationSpacePits,
  stationSpaceRooms,
  type SpaceOpening,
} from "./space-openings";

/** What the player inside a station sees now. */
export interface StationInside {
  station: CompiledStation;
  visible: ReadonlySet<string>;
  open: ReadonlySet<string>;
}
const ROOMS = 32,
  OPENINGS = 24,
  PITS = 24,
  FADE_S = 0.4,
  /** Walls, and what hangs on their outer face. */
  WALL_M = 0.6,
  /** Signs stand above the walls. */
  ABOVE_M = 3,
  /** Going out, ships and the station itself are there at once and the far sky fades in. */
  NEARBY_M = 260;

const vertexSource = `precision highp float;
attribute vec3 position;
uniform mat4 fromClip;
varying vec4 vFar;
void main() {
  vFar = fromClip*vec4(position.xy,0.9,1.0);
  gl_Position = vec4(position.xy,0.5,1.0);
}`;
const fragmentSource = `precision highp float;
varying vec4 vFar;
uniform mat4 toClip;
uniform vec3 eye;
uniform vec4 look; // black 0..1, half depth range, near depth, distance without rooms
uniform vec3 counts;
uniform vec4 roomPlace[${ROOMS}];
uniform vec4 roomSize[${ROOMS}];
uniform vec4 pitPlace[${PITS}];
uniform vec4 pitSize[${PITS}];
uniform vec4 openingEnds[${OPENINGS}];
uniform vec4 openingSize[${OPENINGS}];
void main() {
  vec3 dir = normalize(vFar.xyz/vFar.w-eye);
  dir += vec3(lessThan(abs(dir),vec3(1e-5)))*2e-5;
  float leaves = -1.0;
  for (int i=0;i<${ROOMS};i++) {
    if (float(i)>=counts.x) break;
    vec4 place = roomPlace[i], size = roomSize[i];
    vec2 from = eye.xz-place.xy, u = place.zw, v = vec2(-u.y,u.x);
    vec3 p = vec3(dot(from,u),eye.y,dot(from,v));
    vec3 d = vec3(dot(dir.xz,u),dir.y,dot(dir.xz,v));
    d += vec3(lessThan(abs(d),vec3(1e-5)))*2e-5;
    vec3 t0 = (vec3(-size.x,size.z,-size.y)-p)/d, t1 = (vec3(size.x,size.w,size.y)-p)/d;
    vec3 near = min(t0,t1), far = max(t0,t1);
    float enter = max(max(near.x,near.y),near.z), leave = min(min(far.x,far.y),far.z);
    if (leave>max(enter,0.0)) leaves = max(leaves,leave);
  }
  // Through the hole of a stair or shaft one sees down to the next floor. Only
  // through the hole: past the edge of the deck the pit stays covered.
  if (dir.y<0.0) for (int i=0;i<${PITS};i++) {
    if (float(i)>=counts.z) break;
    vec4 place = pitPlace[i], size = pitSize[i];
    float t = (size.z-eye.y)/dir.y;
    vec2 at = eye.xz+dir.xz*t-place.xy, u = place.zw;
    if (t>0.0&&abs(dot(at,u))<size.x&&abs(dot(at,vec2(-u.y,u.x)))<size.y)
      leaves = max(leaves,(size.w-eye.y)/dir.y);
  }
  float clear = 0.0;
  for (int i=0;i<${OPENINGS};i++) {
    if (float(i)>=counts.y) break;
    vec4 ends = openingEnds[i], size = openingSize[i];
    vec2 along = ends.zw-ends.xy;
    float width = length(along);
    along /= width;
    vec2 out2 = vec2(-along.y,along.x);
    // The floor in front of the opening, a little wider with the distance.
    vec2 at = eye.xz+dir.xz*((size.x-eye.y)/dir.y)-ends.xy;
    float away = dot(at,out2), side = abs(dot(at,along)-width*0.5)-width*0.5;
    if (dir.y<0.0&&away>0.0)
      clear = max(clear,size.y*(1.0-smoothstep(-0.5,1.0+away*0.1,side-away*0.35)));
  }
  float alpha = look.x*(1.0-clear);
  if (alpha<0.002) discard;
  float reach = leaves>0.0 ? leaves : look.w;
  float depth = look.z;
  if (reach>0.0) {
    vec4 at = toClip*vec4(eye+dir*reach,1.0);
    depth = at.z/at.w;
    if (look.y<0.5) depth = depth*0.5+0.5;
  }
  gl_FragDepth = clamp(depth,0.0,1.0);
  gl_FragColor = vec4(0.0,0.0,0.0,alpha);
}`;

export function createStationSurround(scene: Scene) {
  const engine = scene.getEngine(),
    outside = scene.clearColor.clone(),
    black = new Color4(0, 0, 0, 1);
  let mesh: Mesh | undefined, material: ShaderMaterial | undefined;
  let dark = 0,
    last: StationInside | undefined,
    rooms = 0,
    pits = 0;
  /** How far each opening has faded in. */
  let openings: (SpaceOpening & { shown: number })[] = [];
  const local = new Matrix(),
    toClip = new Matrix(),
    fromClip = new Matrix(),
    eye = new Vector3(),
    look = new Vector4(),
    counts = new Vector3();
  const build = () => {
    material = new ShaderMaterial(
      "station-surround",
      scene,
      { vertexSource, fragmentSource },
      {
        attributes: ["position"],
        uniforms: [
          "fromClip",
          "toClip",
          "eye",
          "look",
          "counts",
          "roomPlace",
          "roomSize",
          "pitPlace",
          "pitSize",
          "openingEnds",
          "openingSize",
        ],
        needAlphaBlending: true,
      },
    );
    material.backFaceCulling = false;
    // Sparks, dust and engine light outside come later and stay behind it.
    material.forceDepthWrite = true;
    material.alphaMode = Constants.ALPHA_COMBINE;
    mesh = setMeshRole(new Mesh("station-surround", scene), "effect");
    const data = new VertexData();
    data.positions = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];
    data.indices = [0, 1, 2, 0, 2, 3];
    data.applyToMesh(mesh);
    mesh.material = material;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    // Before glass, lamps and everything else that is see-through.
    mesh.alphaIndex = 0;
    mesh.setEnabled(false);
    return mesh;
  };
  const fill = (values: number[], count: number) =>
    values.concat(new Array(count * 4 - values.length).fill(0));
  function setRooms(inside: StationInside | undefined) {
    const found = inside
      ? stationSpaceRooms(inside.station, inside.visible).slice(0, ROOMS)
      : [];
    rooms = found.length;
    material!.setArray4(
      "roomPlace",
      fill(
        found.flatMap(({ center: [x, y], angle }) => [
          x,
          -y,
          Math.cos(angle),
          -Math.sin(angle),
        ]),
        ROOMS,
      ),
    );
    material!.setArray4(
      "roomSize",
      fill(
        found.flatMap(({ half: [u, v], from, to }) => [
          u + WALL_M,
          v + WALL_M,
          from - 0.3,
          to + ABOVE_M,
        ]),
        ROOMS,
      ),
    );
    const holes = inside
      ? stationSpacePits(inside.station, inside.visible).slice(0, PITS)
      : [];
    pits = holes.length;
    material!.setArray4(
      "pitPlace",
      fill(
        holes.flatMap(({ center: [x, y], angle }) => [
          x,
          -y,
          Math.cos(angle),
          -Math.sin(angle),
        ]),
        PITS,
      ),
    );
    material!.setArray4(
      "pitSize",
      fill(
        holes.flatMap(({ half: [u, v], top, bottom }) => [
          u,
          v,
          top,
          bottom - 0.3,
        ]),
        PITS,
      ),
    );
  }
  function setOpenings() {
    material!.setArray4(
      "openingEnds",
      fill(
        openings.flatMap(({ a, b }) => [a[0], -a[1], b[0], -b[1]]),
        OPENINGS,
      ),
    );
    material!.setArray4(
      "openingSize",
      fill(
        openings.flatMap(({ floor, shown }) => [floor, shown, 0, 0]),
        OPENINGS,
      ),
    );
  }

  return {
    /** `inside` is undefined anywhere but inside a station; the same sets while
     * nothing changes. `dt` Infinity: the first look, nothing fades. True when
     * the picture changed other than by the camera. */
    update(
      inside: StationInside | undefined,
      root: TransformNode,
      camera: Camera,
      dt: number,
      reducedMotion = false,
    ): boolean {
      if (!inside && !dark) return false;
      if (!mesh) build();
      const step = reducedMotion ? 1 : dt / FADE_S,
        before = dark;
      let changed = false;
      if (
        inside?.visible !== last?.visible ||
        inside?.station !== last?.station
      ) {
        setRooms(inside);
        changed = true;
      }
      if (inside) {
        dark = Math.min(1, dark + step);
        const now = stationSpaceOpenings(
          inside.station,
          inside.visible,
          inside.open,
        );
        const shown = new Map(openings.map((o) => [o.id, o]));
        const next = now.slice(0, OPENINGS).map((opening) => ({
          ...opening,
          shown: Math.min(1, (shown.get(opening.id)?.shown ?? 0) + step),
        }));
        // A lock that shuts fades; a room that is gone takes its windows along.
        for (const old of openings)
          if (
            old.way &&
            old.shown > step &&
            next.length < OPENINGS &&
            !next.some(({ id }) => id === old.id) &&
            inside.visible === last?.visible
          )
            next.push({ ...old, shown: old.shown - step });
        if (
          next.length !== openings.length ||
          next.some(
            ({ id, shown }, i) =>
              id !== openings[i]!.id || shown !== openings[i]!.shown,
          )
        ) {
          openings = next;
          setOpenings();
          changed = true;
        }
      } else {
        dark = Math.max(0, dark - step);
        if (openings.length) {
          openings = [];
          setOpenings();
          changed = true;
        }
      }
      last = inside;
      scene.clearColor = inside ? black : outside;
      if (mesh!.isEnabled() !== dark > 0) mesh!.setEnabled(dark > 0);
      if (dark) {
        root
          .computeWorldMatrix(true)
          .multiplyToRef(camera.getViewMatrix(), local);
        local.multiplyToRef(camera.getProjectionMatrix(), toClip);
        toClip.invertToRef(fromClip);
        root.getWorldMatrix().invertToRef(local);
        Vector3.TransformCoordinatesToRef(camera.globalPosition, local, eye);
        material!
          .setMatrix("toClip", toClip)
          .setMatrix("fromClip", fromClip)
          .setVector3("eye", eye)
          .setVector4(
            "look",
            look.set(
              dark,
              engine.isNDCHalfZRange ? 1 : 0,
              engine.useReverseDepthBuffer ? 1 : 0,
              inside ? 0 : NEARBY_M,
            ),
          )
          .setVector3("counts", counts.set(rooms, openings.length, pits));
      }
      return changed || dark !== before;
    },
    /** Nothing of space can be seen, so it need not be drawn. */
    get complete() {
      return dark === 1 && !openings.length;
    },
    get openings(): readonly SpaceOpening[] {
      return openings;
    },
    get mesh() {
      return mesh;
    },
    dispose() {
      mesh?.dispose();
      material?.dispose();
    },
  };
}
export type StationSurround = ReturnType<typeof createStationSurround>;
