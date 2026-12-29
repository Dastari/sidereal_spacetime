/**
 * Plain black around the rooms in view while the player is inside a station.
 * One triangle follows the line of sight of every pixel. It is clear only
 * where that goes out through glass that is drawn, or through an open mouth, and
 * black everywhere else, also where a wall in front of the camera is cut low.
 * Its depth is that of the point where the sight leaves the last room, so it
 * covers what lies behind the walls and nothing inside them. In front of a window
 * or a way out it lies lower, so that a docked ship stands there on black.
 */
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPoint } from "@sidereal/content/station-plan";
import { stationChamber } from "@sidereal/sim/station-airlock";
import { berthFrame, berthHoldsShip } from "@sidereal/sim/station-docking";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { setMeshRole } from "../mesh-roles";
import { enqueueWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { stationWallIsLow } from "./layout";
import {
  BELOW_SHIPS_M,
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
  /** Aboard a landed ship, the station rises around the ship in the render frame. */
  hangar?: { x: number; z: number; heading: number; liftM: number };
}
const ROOMS = 32,
  OPENINGS = 24,
  PITS = 24,
  FADE_S = 0.4,
  /** Walls, and what hangs on their outer face. */
  WALL_M = 0.6,
  /** So far below a floor the black starts at the edge of a room. */
  BELOW_M = 0.3,
  /** Through gratings and glass one sees to the bottom of the channel (0.62 m). */
  CHANNEL_M = 0.65,
  /** Signs stand above the walls. */
  ABOVE_M = 3,
  /** Beside its gate and out from the wall, with the way there: what the
   * largest ship that a berth takes needs. */
  SHIP_M = { S: [12, 45], M: [16, 60], L: [28, 80], XL: [40, 110] },
  /** The same for its height, seen from above. */
  SHIP_TOP_M = 5,
  /** Going out, ships and the station itself are there at once and the far sky fades in. */
  NEARBY_M = 260;

/** What stands before a window, seen past its edge, and what the camera moves in one frame. */
const BESIDE_M = 3;
/** Past the edge of the picture a window counts this much longer, so that nothing comes and goes
 * with every small move of the camera. */
const STAYS_S = 1;
/** Whether any of a window can be in the picture. A plane of the picture with all its corners on
 * the far side says no, also for corners behind the camera. */
export function windowInPicture(
  { a, b, floor, top }: Pick<SpaceOpening, "a" | "b" | "floor" | "top">,
  /** From the station frame of the renderer to the picture. */
  toClip: Matrix,
): boolean {
  const m = toClip.m,
    length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
    [x, y] = [
      ((b[0] - a[0]) / length) * BESIDE_M,
      ((b[1] - a[1]) / length) * BESIDE_M,
    ];
  /** Corners beyond the left, right, lower and upper edge, and behind the camera. */
  const past = [0, 0, 0, 0, 0];
  for (const [px, py] of [
    [a[0] - x, a[1] - y],
    [b[0] + x, b[1] + y],
  ] as const)
    for (const h of [floor - BESIDE_M, top + BESIDE_M]) {
      const at = (k: number) =>
          px * m[k]! + h * m[4 + k]! - py * m[8 + k]! + m[12 + k]!,
        [u, v, w] = [at(0), at(1), at(3)];
      if (u < -w) past[0]!++;
      if (u > w) past[1]!++;
      if (v < -w) past[2]!++;
      if (v > w) past[3]!++;
      if (w <= 0) past[4]!++;
    }
  return !past.includes(4);
}

/** Berths with a ship that are kept in view at once. */
const SHIPS = 16;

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
uniform vec4 shipPlace[${SHIPS}];
uniform vec4 shipSize[${SHIPS}];
uniform vec3 eye;
uniform vec4 look; // black 0..1, half depth range, near depth, distance without rooms
uniform vec4 counts;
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
  for (int i=0;i<int(counts.x);i++) {
    vec4 place = roomPlace[i], size = roomSize[i];
    // Not "from": WebGPU keeps that word for itself.
    vec2 start = eye.xz-place.xy, u = place.zw, v = vec2(-u.y,u.x);
    vec3 p = vec3(dot(start,u),eye.y,dot(start,v));
    vec3 d = vec3(dot(dir.xz,u),dir.y,dot(dir.xz,v));
    d += vec3(lessThan(abs(d),vec3(1e-5)))*2e-5;
    vec3 t0 = (vec3(-size.x,size.z,-size.y)-p)/d, t1 = (vec3(size.x,size.w,size.y)-p)/d;
    vec3 near = min(t0,t1), far = max(t0,t1);
    float enter = max(max(near.x,near.y),near.z), leave = min(min(far.x,far.y),far.z);
    // Down through the floor itself: to the bottom of the channels in it.
    float ground = (size.z+${BELOW_M.toFixed(2)}-p.y)/d.y;
    vec2 at = abs(p.xz+d.xz*ground);
    if (d.y<0.0&&ground>0.0&&at.x<size.x-${WALL_M.toFixed(2)}&&at.y<size.y-${WALL_M.toFixed(2)})
      leave = max(leave,ground-${CHANNEL_M.toFixed(2)}/d.y);
    if (leave>max(enter,0.0)) leaves = max(leaves,leave);
  }
  // Through the hole of a stair or shaft one sees down to the next floor. Only
  // through the hole: past the edge of the deck the pit stays covered.
  if (dir.y<0.0) for (int i=0;i<int(counts.z);i++) {
    vec4 place = pitPlace[i], size = pitSize[i];
    float t = (size.z-eye.y)/dir.y;
    vec2 at = eye.xz+dir.xz*t-place.xy, u = place.zw;
    if (t>0.0&&abs(dot(at,u))<size.x&&abs(dot(at,vec2(-u.y,u.x)))<size.y)
      leaves = max(leaves,(size.w-eye.y)/dir.y);
  }
  float clear = 0.0;
  for (int i=0;i<int(counts.y);i++) {
    vec4 ends = openingEnds[i], size = openingSize[i];
    vec2 along = ends.zw-ends.xy;
    float width = length(along);
    along /= width;
    vec2 out2 = vec2(-along.y,along.x);
    // Out through the glass, as the last thing the sight does in the station.
    float outward = dot(dir.xz,out2);
    if (outward>0.0) {
      float t = dot(ends.xy-eye.xz,out2)/outward;
      vec3 hit = eye+dir*t;
      float u = dot(hit.xz-ends.xy,along);
      if (t>0.0&&hit.y>size.x&&hit.y<size.z&&u>0.0&&u<width
        &&dot(eye.xz+dir.xz*leaves-ends.xy,out2)<1.2) clear = max(clear,size.y);
    }
  }
  // A docked ship and its collar stand on black.
  float under = 0.0;
  if (dir.y<0.0) for (int i=0;i<int(counts.w);i++) {
    vec4 place = shipPlace[i], size = shipSize[i];
    float ground = (size.z-eye.y)/dir.y;
    vec2 at = eye.xz+dir.xz*ground-place.xy;
    float away = dot(at,place.zw), side = abs(dot(at,vec2(-place.w,place.z)));
    if (away>-${SHIP_TOP_M.toFixed(1)}&&away<size.y&&side<size.x)
      under = max(under,ground-${BELOW_SHIPS_M.toFixed(1)}/dir.y);
  }
  float alpha = look.x*(1.0-clear);
  if (alpha<0.002) discard;
  float reach = leaves>0.0 ? leaves : look.w;
  if (under>0.0) reach = max(reach,under);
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
  let openings: (SpaceOpening & { shown: number; drawn: boolean })[] = [];
  /** Some of them are in the picture: those that show the sky, and those with something before them. */
  let skySeen = false,
    outsideSeen = false,
    skyS = 0,
    outsideS = 0;
  /** Berths that hold a ship, and those of them at a room in view. */
  let held: readonly string[] = [],
    chambers: readonly string[] = [],
    ships = 0,
    shipsOf = "";
  const hangarWorld = new Matrix(),
    local = new Matrix(),
    toClip = new Matrix(),
    fromClip = new Matrix(),
    eye = new Vector3(),
    player = new Vector3(),
    look = new Vector4(),
    counts = new Vector4();
  const build = () => {
    material = new ShaderMaterial(
      "station-surround",
      scene,
      useNativeShaders(scene) ? nativeSource : { vertexSource, fragmentSource },
      {
        shaderLanguage: useNativeShaders(scene)
          ? ShaderLanguage.WGSL
          : ShaderLanguage.GLSL,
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
          "shipPlace",
          "shipSize",
        ],
        needAlphaBlending: true,
      },
    );
    material.backFaceCulling = false;
    // Sparks, dust and engine light outside come later and stay behind it.
    material.forceDepthWrite = true;
    material.alphaMode = Constants.ALPHA_COMBINE;
    for (const name of ["shipPlace", "shipSize"])
      material.setArray4(name, fill([], SHIPS));
    mesh = setMeshRole(new Mesh("station-surround", scene), "effect");
    const data = new VertexData();
    // Clip one oversized triangle to the screen. A quad runs the room
    // search twice for pixels split across its diagonal under MSAA.
    data.positions = [-1, -1, 0, 3, -1, 0, -1, 3, 0];
    data.indices = [0, 1, 2];
    data.applyToMesh(mesh);
    // The shader uses clip coordinates directly. Keep the world bounds
    // centred at the origin for transparent sorting against floor shade.
    mesh.position.set(-1, -1, 0);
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
          from - BELOW_M,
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
  // The full list drives fades and outside visibility. Only drawn panes in the
  // padded view can clear the black. Cache their 24 bits across camera moves.
  let packedMask = -1,
    liveCount = 0;
  function setOpenings(mask: number) {
    if (mask === packedMask) return;
    packedMask = mask;
    const live = openings.filter((_, i) => mask & (1 << i));
    liveCount = live.length;
    // Keep one inert vec4 bound when there are no visible openings.
    material!.setArray4(
      "openingEnds",
      liveCount
        ? live.flatMap(({ a, b }) => [a[0], -a[1], b[0], -b[1]])
        : [0, 0, 0, 0],
    );
    material!.setArray4(
      "openingSize",
      liveCount
        ? live.flatMap(({ floor, top, shown }) => [floor, shown, top, 0])
        : [0, 0, 0, 0],
    );
  }

  function setShips(inside: StationInside | undefined) {
    const plan = inside?.station.plan,
      near = (plan?.berths ?? [])
        .filter(
          ({ id, room }) =>
            (held.includes(id) || chambers.includes(id)) &&
            inside!.visible.has(room),
        )
        .slice(0, SHIPS),
      key = near.map(({ id }) => id + (held.includes(id) ? "" : "-")).join();
    if (key === shipsOf) return false;
    shipsOf = key;
    ships = near.length;
    const frames = near.map((berth) => berthFrame(plan!, berth));
    material!.setArray4(
      "shipPlace",
      fill(
        frames.flatMap(({ at, out }) => [at[0], -at[1], out[0], -out[1]]),
        SHIPS,
      ),
    );
    material!.setArray4(
      "shipSize",
      fill(
        near.flatMap(({ id, kind, room, maxClass }) => [
          ...(held.includes(id)
            ? SHIP_M[maxClass]
            : [
                stationChamber(kind).halfM + SHIP_TOP_M,
                stationChamber(kind).endM + SHIP_TOP_M,
              ]),
          inside!.station.decks.get(inside!.station.rooms.get(room)!.deck)!
            .elevationM,
          0,
        ]),
        SHIPS,
      ),
    );
    return true;
  }

  return {
    /** The berths of the station; a ship that one of them holds stays in view. */
    berths(
      state: readonly { berthId: string; phase: string }[] | undefined,
      /** Hatches in use as airlocks: their chambers stay in view too. */
      hatches: readonly { berthId: string }[] = [],
    ) {
      held = (state ?? [])
        .filter(({ phase }) => berthHoldsShip(phase))
        .map(({ berthId }) => berthId);
      chambers = hatches
        .map(({ berthId }) => berthId)
        .filter((id) => !held.includes(id));
    },
    /** Before the rooms show, so that no picture waits for the shader. */
    prepare() {
      if (mesh) return;
      const cover = build();
      material!.isReady(cover);
      enqueueWebGPUPipelinePrewarm(scene, cover, "eva");
    },
    /** `inside` is undefined anywhere but inside a station; the same sets while
     * nothing changes. `dt` Infinity: the first look, nothing fades. True when
     * the picture changed other than by the camera. */
    update(
      inside: StationInside | undefined,
      root: TransformNode,
      /** It looks at the player. */
      camera: Camera & { target: Vector3 },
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
      if (setShips(inside)) changed = true;
      // Both in the station frame.
      const hangar = inside?.hangar;
      const world = hangar
        ? Matrix.RotationYToRef(
            hangar.heading,
            hangarWorld,
          ).setTranslationFromFloats(hangar.x, hangar.liftM, hangar.z)
        : root.computeWorldMatrix(!root.isSynchronized());
      world.invertToRef(local);
      Vector3.TransformCoordinatesToRef(camera.globalPosition, local, eye);
      Vector3.TransformCoordinatesToRef(camera.target, local, player);
      const away = Math.hypot(eye.x - player.x, eye.z - player.z) || 1,
        toCamera: StationPoint = [
          (eye.x - player.x) / away,
          (player.z - eye.z) / away,
        ],
        isDrawn = ({ a, b }: SpaceOpening) => {
          const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
          return !stationWallIsLow(
            {
              normal: [(a[1] - b[1]) / length, (b[0] - a[0]) / length],
              at: a,
            },
            [player.x, -player.z],
            toCamera,
          );
        };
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
          drawn: isDrawn(opening),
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
            ({ id, shown, drawn }, i) =>
              id !== openings[i]!.id ||
              shown !== openings[i]!.shown ||
              drawn !== openings[i]!.drawn,
          )
        ) {
          openings = next;
          packedMask = -1;
          changed = true;
        }
      } else {
        dark = Math.max(0, dark - step);
        if (openings.length) {
          openings = [];
          packedMask = -1;
          changed = true;
        }
      }
      last = inside;
      const was = [skySeen, outsideSeen];
      skyS -= dt;
      outsideS -= dt;
      scene.clearColor = inside ? black : outside;
      if (mesh!.isEnabled() !== dark > 0) mesh!.setEnabled(dark > 0);
      if (dark) {
        world.multiplyToRef(camera.getViewMatrix(), local);
        local.multiplyToRef(camera.getProjectionMatrix(), toClip);
        toClip.invertToRef(fromClip);
        let mask = 0;
        for (let i = 0; i < openings.length; i++) {
          const opening = openings[i]!;
          const seen = windowInPicture(opening, toClip);
          if (seen && opening.drawn) {
            skyS = STAYS_S;
            if (opening.shown > 0) mask |= 1 << i;
          }
          // Pads and collars stand at a way out and are seen from its room without it.
          if (seen || opening.way) outsideS = STAYS_S;
        }
        setOpenings(mask);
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
          .setVector4("counts", counts.set(rooms, liveCount, pits, ships));
      }
      skySeen = !!openings.length && skyS > 0;
      outsideSeen = !!openings.length && outsideS > 0;
      return (
        changed ||
        dark !== before ||
        was[0] !== skySeen ||
        was[1] !== outsideSeen
      );
    },
    /** Nothing outside can be seen, so it need not be drawn. */
    get complete() {
      return dark === 1 && !outsideSeen && !ships;
    },
    /** No glass or mouth in the picture shows the sky; a docked ship may still be seen. */
    get skyless() {
      return dark === 1 && !skySeen;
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

const nativeSource = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
uniform fromClip: mat4x4f;
varying vFar: vec4f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vFar = uniforms.fromClip * vec4f(vertexInputs.position.xy, 0.9, 1.0);
  vertexOutputs.position = vec4f(vertexInputs.position.xy, 0.5, 1.0);
}`,
  fragmentSource: /* wgsl */ `
varying vFar: vec4f;
uniform toClip: mat4x4f;
uniform shipPlace: array<vec4f, ${SHIPS}>;
uniform shipSize: array<vec4f, ${SHIPS}>;
uniform eye: vec3f;
uniform look: vec4f;
uniform counts: vec4f;
uniform roomPlace: array<vec4f, ${ROOMS}>;
uniform roomSize: array<vec4f, ${ROOMS}>;
uniform pitPlace: array<vec4f, ${PITS}>;
uniform pitSize: array<vec4f, ${PITS}>;
uniform openingEnds: array<vec4f, ${OPENINGS}>;
uniform openingSize: array<vec4f, ${OPENINGS}>;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  var dir: vec3f = normalize(fragmentInputs.vFar.xyz / fragmentInputs.vFar.w - uniforms.eye);
  dir += select(vec3f(0.0), vec3f(1.0), abs(dir) < vec3f(1e-5)) * 2e-5;
  var leaves: f32 = -1.0;
  for (var i: i32 = 0; i < i32(uniforms.counts.x); i++) {
    let place = uniforms.roomPlace[i];
    let size = uniforms.roomSize[i];
    let start = uniforms.eye.xz - place.xy;
    let u = place.zw;
    let v = vec2f(-u.y, u.x);
    let p = vec3f(dot(start, u), uniforms.eye.y, dot(start, v));
    var d: vec3f = vec3f(dot(dir.xz, u), dir.y, dot(dir.xz, v));
    d += select(vec3f(0.0), vec3f(1.0), abs(d) < vec3f(1e-5)) * 2e-5;
    let t0 = (vec3f(-size.x, size.z, -size.y) - p) / d;
    let t1 = (vec3f(size.x, size.w, size.y) - p) / d;
    let near = min(t0, t1);
    let far = max(t0, t1);
    let enter = max(max(near.x, near.y), near.z);
    var leave: f32 = min(min(far.x, far.y), far.z);
    let ground = (size.z + ${BELOW_M.toFixed(2)} - p.y) / d.y;
    let at = abs(p.xz + d.xz * ground);
    if (d.y < 0.0 && ground > 0.0 && at.x < size.x - ${WALL_M.toFixed(2)} && at.y < size.y - ${WALL_M.toFixed(2)}) { leave = max(leave, ground - ${CHANNEL_M.toFixed(2)} / d.y); }
    if (leave > max(enter, 0.0)) { leaves = max(leaves, leave); }
  }
  if (dir.y < 0.0) { for (var i: i32 = 0; i < i32(uniforms.counts.z); i++) {
    let place = uniforms.pitPlace[i];
    let size = uniforms.pitSize[i];
    let t = (size.z - uniforms.eye.y) / dir.y;
    let at = uniforms.eye.xz + dir.xz * t - place.xy;
    let u = place.zw;
    if (t > 0.0 && abs(dot(at, u)) < size.x && abs(dot(at, vec2f(-u.y, u.x))) < size.y) { leaves = max(leaves, (size.w - uniforms.eye.y) / dir.y); }
  } }
  var clear: f32 = 0.0;
  for (var i: i32 = 0; i < i32(uniforms.counts.y); i++) {
    let ends = uniforms.openingEnds[i];
    let size = uniforms.openingSize[i];
    var along: vec2f = ends.zw - ends.xy;
    let width = length(along);
    along /= width;
    let out2 = vec2f(-along.y, along.x);
    let outward = dot(dir.xz, out2);
    if (outward > 0.0) {
      let t = dot(ends.xy - uniforms.eye.xz, out2) / outward;
      let hit = uniforms.eye + dir * t;
      let u = dot(hit.xz - ends.xy, along);
      if (t > 0.0 && hit.y > size.x && hit.y < size.z && u > 0.0 && u < width && dot(uniforms.eye.xz + dir.xz * leaves - ends.xy, out2) < 1.2) { clear = max(clear, size.y); }
    }
  }
  var under: f32 = 0.0;
  if (dir.y < 0.0) { for (var i: i32 = 0; i < i32(uniforms.counts.w); i++) {
    let place = uniforms.shipPlace[i];
    let size = uniforms.shipSize[i];
    let ground = (size.z - uniforms.eye.y) / dir.y;
    let at = uniforms.eye.xz + dir.xz * ground - place.xy;
    let away = dot(at, place.zw);
    let side = abs(dot(at, vec2f(-place.w, place.z)));
    if (away > -${SHIP_TOP_M.toFixed(1)} && away < size.y && side < size.x) { under = max(under, ground - ${BELOW_SHIPS_M.toFixed(1)} / dir.y); }
  } }
  let alpha = uniforms.look.x * (1.0 - clear);
  if (alpha < 0.002) { discard; }
  var reach: f32 = select(uniforms.look.w, leaves, leaves > 0.0);
  if (under > 0.0) { reach = max(reach, under); }
  var depth: f32 = uniforms.look.z;
  if (reach > 0.0) {
    let at = uniforms.toClip * vec4f(uniforms.eye + dir * reach, 1.0);
    depth = at.z / at.w;
    if (uniforms.look.y < 0.5) { depth = depth * 0.5 + 0.5; }
  }
  fragmentOutputs.fragDepth = clamp(depth, 0.0, 1.0);
  fragmentOutputs.color = vec4f(0.0, 0.0, 0.0, alpha);
}`,
};
