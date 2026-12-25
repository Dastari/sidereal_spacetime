/**
 * Whatever hides the player from the camera is drawn as a fine pattern of dots in
 * a soft circle around them, and stays solid everywhere else (#754). A solid part
 * keeps its depth, so nothing is sorted and lamps behind it look as they should.
 * It only takes parts of the picture away: a room that is not sent stays black.
 *
 * At a berth the station also makes way for the whole ship that the player is in:
 * what hides its deck is left out, with an edge of the same dots.
 */
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { Material } from "@babylonjs/core/Materials/material";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { RegisterMaterialPlugin } from "@babylonjs/core/Materials/materialPluginManager";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import {
  prefabBounds,
  prefabOrigin,
  volumeGeometry,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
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

/** The edge of the opening over a ship: from its deck outwards, metres. */
const SHIP_EDGE_M: readonly [number, number] = [0.8, 2.2],
  /** Parts of a station up to this height over the deck stay, such as a floor. */
  SHIP_ABOVE_M = 0.3;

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

/** For parts of a station outside its rooms: they make way for the ship. */
export function opensOverShip(mesh: Pick<AbstractMesh, "metadata">) {
  mesh.metadata = { ...mesh.metadata, overShip: true };
}
export const isOpenOverShip = ({
  metadata,
}: Pick<AbstractMesh, "metadata">): boolean => metadata?.overShip === true;

/** The deck of a ship as it lies in the picture. */
export interface ShipDeck {
  /** Middle of its floor. */
  at: Vector3;
  /** Which way "across the ship" is, along x and z; of length one. */
  across: readonly [x: number, z: number];
  /** Half its width and half its length, metres. */
  half: readonly [number, number];
}
const decks = new WeakMap<ShipPrefabDocumentV1, readonly number[]>();
/** The origin of a ship on its plan, and the edges of its lowest deck. */
function measure(doc: ShipPrefabDocumentV1) {
  const found = [
    ...prefabOrigin(doc),
    ...prefabBounds(
      doc.volumes.filter((v) => v.deck === 0).map(volumeGeometry),
    ),
  ] as const;
  decks.set(doc, found);
  return found;
}
/** Where the deck of the ship lies on which this person walks. */
export function deckInView(
  doc: ShipPrefabDocumentV1,
  root: TransformNode,
  { position }: Pick<TransformNode, "position">,
): ShipDeck {
  const world = root.computeWorldMatrix(true),
    side = Vector3.TransformNormal(Vector3.Right(), world),
    [ox, oy, x0, y0, x1, y1] = decks.get(doc) ?? measure(doc),
    // The bow of a ship is up in its own frame, and up is away along -Z.
    middle = new Vector3(oy - (y0 + y1) / 2, position.y, ox - (x0 + x1) / 2);
  return {
    at: Vector3.TransformCoordinates(middle, world),
    across: [side.x, side.z],
    half: [(y1 - y0) / 2, (x1 - x0) / 2],
  };
}
interface Circle {
  readonly middle: Vector3;
  readonly ship: {
    at: Vector3;
    across: readonly [number, number];
    half: readonly [number, number];
    strength: number;
  };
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

/** The same for the opening over the ship, for parts that `isOpenOverShip`. */
export function openedOverShip(
  scene: Scene,
  eye: Vector3,
  direction: Vector3,
): number {
  const ship = circles.get(scene)?.ship;
  if (!ship?.strength || !(direction.y < 0)) return 0;
  const { at, across, half, strength } = ship,
    to = (at.y - eye.y) / direction.y,
    x = eye.x + direction.x * to - at.x,
    z = eye.z + direction.z * to - at.z,
    off = Math.max(
      Math.abs(x * across[0] + z * across[1]) - half[0],
      Math.abs(z * across[0] - x * across[1]) - half[1],
    );
  return strength * (1 - smooth(...SHIP_EDGE_M, off)) < 0.5
    ? 0
    : Math.max(0, (at.y + SHIP_ABOVE_M - eye.y) / direction.y);
}

/** The code is always present: the first wall never waits for a shader. */
class SeePlayer extends MaterialPluginBase {
  private readonly middle = new Vector3();
  private readonly deck = new Vector3();
  private lastShip = "";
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
    super(material, NAME, 301, {
      SEE_PLAYER: false,
      SEE_SHIP: false,
    });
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
    defines.SEE_SHIP = isOpenOverShip(mesh);
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    const names = ["seePlayer", "seePlayerDots", "seeShip", "seeShipSize"];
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
    const { strength, cell } = this.circle,
      // The game draws around the camera, so far places stay exact.
      middle = this.circle.middle.subtractToRef(
        scene.floatingOriginOffset,
        this.middle,
      ),
      { ship } = this.circle,
      deck = ship.at.subtractToRef(scene.floatingOriginOffset, this.deck),
      [ax, az] = ship.across,
      [hx, hz] = ship.half,
      shipNow = ship.strength
        ? `${deck.x},${deck.y},${deck.z},${ship.strength},${ax},${az},${hx},${hz}`
        : "";
    if (
      buffer.useUbo &&
      buffer.isSync &&
      this.lastBuf === buffer &&
      this.lastX === middle.x &&
      this.lastY === middle.y &&
      this.lastZ === middle.z &&
      this.lastStrength === strength &&
      this.lastCell === cell &&
      this.lastShip === shipNow
    )
      return;
    this.lastBuf = buffer;
    this.lastX = middle.x;
    this.lastY = middle.y;
    this.lastZ = middle.z;
    this.lastStrength = strength;
    this.lastCell = cell;
    this.lastShip = shipNow;
    buffer.updateFloat4("seePlayer", middle.x, middle.y, middle.z, strength);
    buffer.updateFloat4("seePlayerDots", cell, 0, 0, 0);
    buffer.updateFloat4("seeShip", deck.x, deck.y, deck.z, ship.strength);
    buffer.updateFloat4("seeShipSize", ax, az, hx, hz);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    if (type !== "fragment") return null;
    const gpu = language === ShaderLanguage.WGSL,
      circle = gpu ? "uniforms.seePlayer" : "seePlayer",
      dots = gpu ? "uniforms.seePlayerDots" : "seePlayerDots",
      ship = gpu ? "uniforms.seeShip" : "seeShip",
      size = gpu ? "uniforms.seeShipSize" : "seeShipSize",
      eye = gpu ? "scene.vEyePosition" : "vEyePosition",
      place = gpu ? "fragmentInputs.vPositionW" : "vPositionW",
      pixel = gpu ? "fragmentInputs.position" : "gl_FragCoord";
    const v2 = gpu ? "vec2f" : "vec2";
    const set = (kind: "float" | "vec2" | "vec3", name: string, to: string) =>
      gpu ? `let ${name} = ${to};` : `${kind} ${name} = ${to};`;
    const dot = (name: string) =>
      set(
        "vec2",
        name,
        `fract(${v2}(${pixel}.x + ${pixel}.y, ${pixel}.x - ${pixel}.y) * 0.7071 / ${dots}.x) - ${v2}(0.5)`,
      );
    return {
      CUSTOM_FRAGMENT_MAIN_BEGIN: `
#ifdef SEE_SHIP
if (${ship}.w > 0.0 && ${place}.y > ${ship}.y + ${SHIP_ABOVE_M} && ${eye}.y > ${place}.y + 0.01) {
  ${set("vec3", "shWay", `${place}.xyz - ${eye}.xyz`)}
  ${set("vec2", "shAt", `${eye}.xz + shWay.xz * ((${ship}.y - ${eye}.y) / shWay.y) - ${ship}.xz`)}
  ${set("vec2", "shOff", `abs(${v2}(dot(shAt, ${size}.xy), shAt.y * ${size}.x - shAt.x * ${size}.y)) - ${size}.zw`)}
  ${set("float", "shOpen", `${ship}.w * (1.0 - smoothstep(${SHIP_EDGE_M.map((v) => v.toFixed(2)).join(", ")}, max(shOff.x, shOff.y)))`)}
  ${dot("shCell")}
  if (shOpen > 0.01 && (shOpen > 0.99 || dot(shCell, shCell) > 0.5 * (1.0 - shOpen))) { discard; }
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
    ${dot("spCell")}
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
    middle: new Vector3(),
    ship: { at: new Vector3(), across: [1, 0], half: [0, 0], strength: 0 },
    strength: 0,
    cell: 4,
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
    ) {
      const before = circle.strength;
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
      return circle.strength !== before;
    },
    /** The ship at a berth that the player is in; undefined: none. True while the
     * picture still changes. */
    showShip(
      deck: ShipDeck | undefined,
      dt: number,
      reducedMotion = false,
    ): boolean {
      const { ship } = circle,
        before = ship.strength,
        step = reducedMotion ? 1 : dt / EASE_S;
      if (deck) {
        ship.at.copyFrom(deck.at);
        ship.across = deck.across;
        ship.half = deck.half;
      }
      ship.strength = deck
        ? Math.min(1, before + step)
        : Math.max(0, before - step);
      return ship.strength !== before;
    },
    /** Something is open, or still closing. */
    get active() {
      return circle.strength > 0 || circle.ship.strength > 0;
    },
    get strength() {
      return circle.strength;
    },
  };
}
