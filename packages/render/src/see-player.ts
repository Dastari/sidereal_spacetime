/**
 * Whatever hides the player from the camera is drawn as a fine pattern of dots in
 * a soft circle around them, and stays solid everywhere else (#754). A solid part
 * keeps its depth, so nothing is sorted and lamps behind it look as they should.
 * It only takes parts of the picture away: a room that is not sent stays black.
 *
 * At a berth the station can stand between the camera and the whole ship. Then it opens
 * where the line of sight goes on to the ship, for as long as the player looks at the
 * ship's deck. In a hangar such a line has to end on the floor of that hangar: so no
 * neighbour room is cut open beside the ship, and nobody looks through one into space.
 */
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { Material } from "@babylonjs/core/Materials/material";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { RegisterMaterialPlugin } from "@babylonjs/core/Materials/materialPluginManager";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Node } from "@babylonjs/core/node";
import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { createBlockedTest } from "./combat-pick";

/** Metres around the middle of the body, as seen from the camera. */
export const SEE_PLAYER_RADIUS_M = 1.5;
const OPEN_M = 0.7,
  /** Share of a part that is left in the middle, as dots. */
  LEFT = 0.1,
  EASE_S = 0.2,
  /** Middle of the body over its feet. */
  MIDDLE_M = 0.95,
  /** What stands in front of the upright body is this much nearer to the camera
   * along the floor. The slope of the view does not count: the foot of a wall
   * beside the player hides their legs. */
  AHEAD_M = 0.2,
  /** Dots per picture pixel are the same on every screen. */
  DOT_CSS_PX = 4;
/** Where a ray must reach the camera: across the view and up from the feet. No
 * two lie on one upright line, so a post or a pipe hides one of them at most. */
const POINTS: readonly (readonly [across: number, up: number])[] = [
  [0, 1.6],
  [-0.22, 1.3],
  [0.22, 1.3],
  [-0.12, 0.85],
  [0.12, 0.85],
];

const NAME = "SeePlayer";
/** What the circle never opens: people, the ground, and what lies far away. */
const SOLID_ROLES = new Set([
  "crew",
  "floor",
  "planet",
  "environment",
  "effect",
  "proxy",
]);
/** `metadata.seePlayer` says it for one part: door leaves never open up. */
export const opensForPlayer = ({ metadata }: Pick<AbstractMesh, "metadata">) =>
  (metadata?.seePlayer as boolean | undefined) ??
  !SOLID_ROLES.has(metadata?.role);
/** For what the player walks through, such as the leaves of a door. */
export function staysSolid(mesh: Pick<AbstractMesh, "metadata">) {
  mesh.metadata = { ...mesh.metadata, seePlayer: false };
}

/** For what hangs over people though it is no wall, such as a lit sign. */
export function alwaysOpens(mesh: Pick<AbstractMesh, "metadata">) {
  mesh.metadata = { ...mesh.metadata, seePlayer: true };
}

/** The outside of a station: all below this node opens for a docked ship. */
export function opensForShip(root: Node) {
  root.metadata = { ...root.metadata, seeShip: true };
}
export function hidesShip(mesh: Node) {
  for (let node: Node | null = mesh; node; node = node.parent)
    if (node.metadata?.seeShip) return true;
  return false;
}
/** Open so far round the deck of the ship, and then closing (m). */
const SHIP_ROUND_M = 0.4,
  SHIP_EDGE_M = 2,
  /** Closed at the walls of its hangar, and open so far inside of them. */
  BAY_EDGE_M = 0.6,
  /** Heights over the floor where the line of sight is looked at: the ship's walls and its deck. */
  SHIP_LEVELS_M = [2.8, 1.4, 0],
  /** The floor round the ship stays, and what lies on it. */
  SHIP_FLOOR_M = [0.2, 0.8] as const;

/** A rectangle on the floor: its middle, the way of its first side and half of both sides (m). */
export interface SeeArea {
  x: number;
  z: number;
  way: readonly [x: number, z: number];
  half: readonly [number, number];
}
export interface SeeShip extends SeeArea {
  /** Height of its deck and of the floor beside it. */
  floor: number;
  /** The hangar it stands in. */
  bay?: SeeArea;
}
/** As good as no walls (m). */
const OPEN_AIR_M = 1e4;
const NO_SHIP: SeeShip = { x: 0, z: 0, way: [1, 0], half: [0, 0], floor: 0 };
/** Metres outside of a rectangle, less than 0 inside. */
function outside(x: number, z: number, { way, half, ...at }: SeeArea) {
  const [dx, dz] = [x - at.x, z - at.z],
    a = Math.abs(dx * way[0] + dz * way[1]) - half[0],
    b = Math.abs(dz * way[0] - dx * way[1]) - half[1];
  return (
    Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0)
  );
}
/** How far it opens for a line of sight that comes by here. */
const shown = (x: number, z: number, ship: SeeShip) =>
  (1 - smooth(SHIP_ROUND_M, SHIP_ROUND_M + SHIP_EDGE_M, outside(x, z, ship))) *
  (ship.bay ? 1 - smooth(-BAY_EDGE_M, 0, outside(x, z, ship.bay)) : 1);

interface Circle {
  /** The ship at a berth, and how far it is opened for it. */
  ship: SeeShip;
  shipStrength: number;
  readonly middle: Vector3;
  strength: number;
  /** Size of one dot with its gap, in drawn pixels. */
  cell: number;
}
const circles = new WeakMap<Scene, Circle>();

const smooth = (from: number, to: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
/** How far one sees along a view ray through what the circle has opened: for a
 * cursor, which must find what shows there. 0 outside of the circle. The same
 * rule as in the shader, from the place where it leaves less than half. */
export function openedForPlayer(
  scene: Scene,
  eye: Vector3,
  direction: Vector3,
): number {
  const circle = circles.get(scene);
  if (!circle?.strength) return 0;
  const { middle, strength } = circle,
    [x, y, z] = [eye.x - middle.x, eye.y - middle.y, eye.z - middle.z],
    far = Math.hypot(x, y, z),
    flat = Math.hypot(x, z),
    // Straight towards the body, and over the floor.
    speed = -(direction.x * x + direction.y * y + direction.z * z) / far,
    over = -(direction.x * x + direction.z * z) / flat;
  if (!(speed > 0) || !(over > 0)) return 0;
  const to = far / speed,
    off = Math.hypot(
      x + direction.x * to,
      y + direction.y * to,
      z + direction.z * to,
    );
  if (strength * (1 - smooth(OPEN_M, SEE_PLAYER_RADIUS_M, off)) < 0.5) return 0;
  const ahead = (flat - AHEAD_M - 0.05) / over,
    foot = direction.y < 0 ? (0.375 - MIDDLE_M - y) / direction.y : Infinity;
  return Math.max(0, Math.min(ahead, foot));
}

/** The same through a part that `hidesShip`: down to the lowest place that shows. */
export function openedForShip(
  scene: Scene,
  eye: Vector3,
  direction: Vector3,
): number {
  const circle = circles.get(scene);
  if (!circle?.shipStrength) return 0;
  if (!(direction.y < 0)) return 0;
  const { ship } = circle;
  for (const level of [...SHIP_LEVELS_M].reverse()) {
    const to = (ship.floor + level - eye.y) / direction.y;
    if (!(to > 0)) continue;
    const open =
      circle.shipStrength *
      shown(eye.x + direction.x * to, eye.z + direction.z * to, ship);
    if (open >= 0.5)
      // What lies on the floor stays.
      return Math.min(to, (ship.floor + SHIP_FLOOR_M[1] - eye.y) / direction.y);
  }
  return 0;
}

/** The code is always present: the first wall never waits for a shader. */
class SeePlayer extends MaterialPluginBase {
  private readonly middle = new Vector3();
  private readonly ship = new Vector3();
  private readonly lastShip = new Vector4(NaN, 0, 0, 0);
  private lastArea: SeeShip | undefined;
  private lastBuf: UniformBuffer | null = null;
  private lastX = NaN;
  private lastY = NaN;
  private lastZ = NaN;
  private lastStrength = NaN;
  private lastCell = NaN;
  constructor(
    material: Material,
    private readonly circle: Circle,
  ) {
    super(material, NAME, 301, { SEE_PLAYER: false, SEE_SHIP: false });
    this.doNotSerialize = true;
    // Without this `hardBindForSubMesh` is never called. Before `_enable`.
    this.registerForExtraEvents = true;
    this._enable(true);
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getClassName() {
    return NAME;
  }
  override prepareDefines(
    defines: MaterialDefines,
    _scene: Scene,
    mesh: AbstractMesh,
  ) {
    defines.SEE_PLAYER = opensForPlayer(mesh);
    defines.SEE_SHIP = hidesShip(mesh);
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    const names = [
      "seePlayer",
      "seePlayerDots",
      "seeShip",
      "seeShipBox",
      "seeBay",
      "seeBaySize",
    ];
    return {
      ubo: names.map((name) => ({ name, size: 4, type: "vec4" })),
      fragment:
        language === ShaderLanguage.GLSL
          ? names.map((n) => `uniform vec4 ${n};`).join("\n")
          : "",
    };
  }
  /** Called for every draw, also of a frozen material. */
  override hardBindForSubMesh(buffer: UniformBuffer, scene: Scene) {
    const { strength, cell, shipStrength } = this.circle,
      area = shipStrength ? this.circle.ship : NO_SHIP,
      middle = this.middle.setAll(0),
      ship = this.ship.setAll(0);
    // The game draws around the camera, so far places stay exact. While closed the
    // shader asks for no place: one that moves with the camera would send all
    // settings of every material again for each picture.
    if (strength)
      this.circle.middle.subtractToRef(scene.floatingOriginOffset, middle);
    if (shipStrength)
      ship
        .set(area.x, area.floor, area.z)
        .subtractInPlace(scene.floatingOriginOffset);
    if (
      buffer.useUbo &&
      buffer.isSync &&
      this.lastBuf === buffer &&
      this.lastX === middle.x &&
      this.lastY === middle.y &&
      this.lastZ === middle.z &&
      this.lastStrength === strength &&
      this.lastCell === cell &&
      this.lastArea === area &&
      this.lastShip.equalsToFloats(ship.x, ship.y, ship.z, shipStrength)
    )
      return;
    this.lastBuf = buffer;
    this.lastX = middle.x;
    this.lastY = middle.y;
    this.lastZ = middle.z;
    this.lastStrength = strength;
    this.lastCell = cell;
    this.lastArea = area;
    this.lastShip.set(ship.x, ship.y, ship.z, shipStrength);
    buffer.updateFloat4("seePlayer", middle.x, middle.y, middle.z, strength);
    buffer.updateFloat4("seePlayerDots", cell, 0, 0, 0);
    buffer.updateFloat4("seeShip", ship.x, ship.y, ship.z, shipStrength);
    const { way, half, bay } = area;
    buffer.updateFloat4("seeShipBox", way[0], way[1], half[0], half[1]);
    // Both rectangles from the middle of the ship, so that far places stay exact.
    buffer.updateFloat4(
      "seeBay",
      bay ? bay.x - area.x : 0,
      bay ? bay.z - area.z : 0,
      bay?.way[0] ?? 1,
      bay?.way[1] ?? 0,
    );
    buffer.updateFloat4(
      "seeBaySize",
      bay?.half[0] ?? OPEN_AIR_M,
      bay?.half[1] ?? OPEN_AIR_M,
      0,
      0,
    );
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    if (type !== "fragment") return null;
    const gpu = language === ShaderLanguage.WGSL,
      circle = gpu ? "uniforms.seePlayer" : "seePlayer",
      ship = gpu ? "uniforms.seeShip" : "seeShip",
      shipBox = gpu ? "uniforms.seeShipBox" : "seeShipBox",
      bay = gpu ? "uniforms.seeBay" : "seeBay",
      baySize = gpu ? "uniforms.seeBaySize" : "seeBaySize",
      dots = gpu ? "uniforms.seePlayerDots" : "seePlayerDots",
      eye = gpu ? "scene.vEyePosition" : "vEyePosition",
      place = gpu ? "fragmentInputs.vPositionW" : "vPositionW",
      pixel = gpu ? "fragmentInputs.position" : "gl_FragCoord";
    const v2 = gpu ? "vec2f" : "vec2";
    const set = (kind: "float" | "vec2" | "vec3", name: string, to: string) =>
      gpu ? `let ${name} = ${to};` : `${kind} ${name} = ${to};`;
    const v4 = gpu ? "vec4f" : "vec4",
      fn = (name: string, args: [string, string][], body: string) =>
        gpu
          ? `fn ${name}(${args.map(([type, arg]) => `${arg}: ${type}`).join(", ")}) -> f32 {${body}}`
          : `float ${name}(${args.map(([type, arg]) => `${type} ${arg}`).join(", ")}) {${body}}`;
    return {
      // The same as `outside` and `shown` above.
      CUSTOM_FRAGMENT_DEFINITIONS: `
#ifdef SEE_SHIP
${fn(
  "ssOutside",
  [
    [v2, "at"],
    [v2, "way"],
    [v2, "halves"],
  ],
  `
  ${set("vec2", "q", `abs(${v2}(dot(at, way), at.y * way.x - at.x * way.y)) - halves`)}
  return length(max(q, ${v2}(0.0))) + min(max(q.x, q.y), 0.0);
`,
)}
${fn(
  "ssShown",
  [
    [v2, "at"],
    [v4, "box"],
    [v4, "bay"],
    [v4, "bayHalves"],
  ],
  `
  return (1.0 - smoothstep(${SHIP_ROUND_M.toFixed(2)}, ${(SHIP_ROUND_M + SHIP_EDGE_M).toFixed(2)}, ssOutside(at, box.xy, box.zw)))
    * (1.0 - smoothstep(${(-BAY_EDGE_M).toFixed(2)}, 0.0, ssOutside(at - bay.xy, bay.zw, bayHalves.xy)));
`,
)}
#endif
`,
      CUSTOM_FRAGMENT_MAIN_BEGIN: `
#ifdef SEE_SHIP
if (${ship}.w > 0.0) {
  ${set("vec2", "ssSlope", `(${place}.xz - ${eye}.xz) / max(0.01, ${eye}.y - ${place}.y)`)}
  ${set("float", "ssUp", `${place}.y - ${ship}.y`)}
  ${gpu ? "var" : "float"} ssOpen = 0.0;
${SHIP_LEVELS_M.map(
  (level) => `  {
    ${set("float", "ssDrop", `ssUp - min(ssUp, ${level.toFixed(2)})`)}
    ${set("vec2", "ssAt", `${place}.xz + ssSlope * ssDrop - ${ship}.xz`)}
    ssOpen = max(ssOpen, step(0.0, ssDrop - 0.001) * ssShown(ssAt, ${shipBox}, ${bay}, ${baySize}));
  }`,
).join("\n")}
  ssOpen = ssOpen * ${ship}.w * smoothstep(${SHIP_FLOOR_M[0].toFixed(2)}, ${SHIP_FLOOR_M[1].toFixed(2)}, ssUp) * step(0.01, ${eye}.y - ${place}.y);
  ${set("vec2", "ssCell", `fract(${v2}(${pixel}.x + ${pixel}.y, ${pixel}.x - ${pixel}.y) * 0.7071 / ${dots}.x) - ${v2}(0.5)`)}
  if (ssOpen > 0.01 && dot(ssCell, ssCell) >= 0.5 * (1.0 - ssOpen)) { discard; }
}
#endif
#ifdef SEE_PLAYER
if (${circle}.w > 0.0) {
  ${set("vec3", "spWay", `${eye}.xyz - ${circle}.xyz`)}
  ${set("float", "spFar", "length(spWay)")}
  ${set("vec3", "spAt", `${place}.xyz - ${circle}.xyz`)}
  ${set("float", "spNear", "dot(spAt, spWay) / spFar")}
  ${set("float", "spAhead", "dot(spAt.xz, normalize(spWay.xz))")}
  if (spAhead > ${AHEAD_M} && spNear < spFar) {
    ${set("float", "spOff", "length(spAt - spWay * (spNear / spFar)) * spFar / (spFar - spNear)")}
    ${set(
      "float",
      "spOpen",
      `${circle}.w * (1.0 - smoothstep(${OPEN_M}, ${SEE_PLAYER_RADIUS_M}, spOff)) * smoothstep(${AHEAD_M}, ${AHEAD_M + 0.1}, spAhead) * smoothstep(${0.25 - MIDDLE_M}, ${0.5 - MIDDLE_M}, spAt.y)`,
    )}
    ${set("vec2", "spCell", `fract(${v2}(${pixel}.x + ${pixel}.y, ${pixel}.x - ${pixel}.y) * 0.7071 / ${dots}.x) - ${v2}(0.5)`)}
    if (spOpen > 0.01 && dot(spCell, spCell) > 0.5 * (1.0 - ${1 - LEFT} * spOpen)) { discard; }
  }
}
#endif
`,
    };
  }
}

/** Call before the scene's first material is made. */
export function createSeePlayer(scene: Scene) {
  const circle: Circle = {
    ...{ middle: new Vector3(), strength: 0, cell: 4 },
    ...{ ship: NO_SHIP, shipStrength: 0 },
  };
  circles.set(scene, circle);
  // Registered per process, so other scenes are left alone.
  RegisterMaterialPlugin(NAME, (material) => {
    const own = circles.get(material.getScene());
    return own && /^(PBR|Standard)Material$/.test(material.getClassName())
      ? new SeePlayer(material, own)
      : null;
  });
  const blocked = createBlockedTest(),
    way = new Vector3(),
    from = new Vector3(),
    hits = POINTS.map(() => false),
    lastHits: (AbstractMesh | undefined)[] = POINTS.map(() => undefined);
  let next = 0,
    hidden = false;
  function blocks(mesh: AbstractMesh, maxDist: number): boolean {
    return (
      opensForPlayer(mesh) &&
      mesh.visibility > 0.5 &&
      blocked(mesh, from, way, maxDist) &&
      (mesh.metadata?.seePlayer ||
        !mesh.material?.needAlphaBlendingForMesh(mesh))
    );
  }
  /** One ray in each frame, over what was drawn in the last one. */
  function look(feet: Vector3, eye: Vector3) {
    const [across, up] = POINTS[next]!;
    from.set(feet.x, feet.y + up, feet.z);
    eye.subtractToRef(from, way);
    const flat = Math.hypot(way.x, way.z) || 1;
    from.x += (-way.z / flat) * across;
    from.z += (way.x / flat) * across;
    eye.subtractToRef(from, way);
    const length = way.length(),
      clear = (AHEAD_M * length) / (Math.hypot(way.x, way.z) || 1);
    if (length <= clear) return;
    way.scaleInPlace(1 / length);
    from.addInPlaceFromFloats(way.x * clear, way.y * clear, way.z * clear);
    const maxDist = length - clear;
    const drawn = scene.getActiveMeshes();
    let hit = false;
    const prior = lastHits[next];
    if (
      prior &&
      !prior.isDisposed() &&
      prior.isVisible &&
      prior.isEnabled() &&
      blocks(prior, maxDist)
    ) {
      hit = true;
    } else {
      lastHits[next] = undefined;
      for (let i = 0; i < drawn.length && !hit; i++) {
        const mesh = drawn.data[i]!;
        if (mesh !== prior && blocks(mesh, maxDist)) {
          hit = true;
          lastHits[next] = mesh;
        }
      }
    }
    hits[next] = hit;
    next = (next + 1) % POINTS.length;
    const count = hits.filter(Boolean).length;
    // Most of the body hides it, and most of it must show again to end it.
    hidden = hidden ? count > 1 : count > 2;
  }
  return {
    /** True while the picture still changes. `feet` undefined: nobody to show. */
    update(
      feet: Vector3 | undefined,
      eye: Vector3,
      dt: number,
      reducedMotion = false,
      /** The player's own ship at a berth, while its deck is shown. */
      docked?: SeeShip,
    ) {
      const before = circle.strength,
        shipBefore = circle.shipStrength;
      if (docked) circle.ship = docked;
      const shipStep = reducedMotion ? 1 : dt / EASE_S;
      circle.shipStrength = docked
        ? Math.min(1, shipBefore + shipStep)
        : Math.max(0, shipBefore - shipStep);
      if (feet) {
        look(feet, eye);
        circle.middle.set(feet.x, feet.y + MIDDLE_M, feet.z);
      } else if (hidden || hits.some(Boolean)) {
        hidden = false;
        hits.fill(false);
      }
      const engine = scene.getEngine();
      circle.cell = Math.max(3, DOT_CSS_PX / engine.getHardwareScalingLevel());
      const step = reducedMotion || !feet ? 1 : dt / EASE_S;
      circle.strength = hidden
        ? Math.min(1, before + step)
        : Math.max(0, before - step);
      return circle.strength !== before || circle.shipStrength !== shipBefore;
    },
    /** The body is hidden, or the circle is still closing. */
    get active() {
      return circle.strength > 0;
    },
    get strength() {
      return circle.strength;
    },
  };
}
