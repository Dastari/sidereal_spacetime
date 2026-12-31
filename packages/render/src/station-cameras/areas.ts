/** Draws the seen areas of watchers as soft light on the floor (#728). */
import { Constants } from "@babylonjs/core/Engines/constants";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { PrefabBeamModel } from "@sidereal/sim/prefab-beam";
import { SIGHT, type SightProfile } from "@sidereal/sim/watch-sight";
import { setMeshRole } from "../mesh-roles";
import { buildWhenQuiet } from "../shader-keeping";
import {
  FAN,
  fanLight,
  seenMask,
  softMask,
  type SeenArea,
  type SeenMask,
} from "./shown";

type Colour = readonly [number, number, number];
/** Calm like the camera's own lamp, amber while it makes up its mind, then the
 * colour of an alarm. Steady: nothing on the floor blinks. */
const CALM: Colour = [0.14, 0.5, 0.95],
  NOTICES: Colour = [1, 0.55, 0.1],
  ALERT: Colour = [1, 0.17, 0.1],
  /** How much of the floor the colour takes at its strongest. It covers instead of
   * adding light: added light is lost on a white floor such as in Medical. */
  COVER = 0.75;
export function areaColour({
  level,
  stage,
  quiet,
}: Pick<SeenArea, "level" | "stage" | "quiet">): Colour {
  if (quiet) return [0.37, 0.6, 0.58];
  if (stage === "alerted") return ALERT;
  const k = Math.min(1, level / 0.5);
  return [0, 1, 2].map(
    (i) => CALM[i]! + (NOTICES[i]! - CALM[i]!) * k,
  ) as unknown as Colour;
}
const FADE_S = 0.25,
  /** Above the floor and the light pools of the drones. */
  OVER_M = 0.035,
  /** A walking watcher asks for new shadows after this much. */
  STEP_M = 0.25,
  /** How far beyond its own edge a mask reaches, for an eye that turns freely. */
  MARGIN = 0.45;

interface Drawn {
  mesh: Mesh;
  material: StandardMaterial;
  texture?: RawTexture;
  mask?: SeenMask;
  beam?: PrefabBeamModel;
  at: [number, number];
  bodyM: number;
  /** Span and size the corners were made for. */
  shape: string;
  /** Light of each corner, before the colour. */
  light: number[];
  colour: Colour;
  shown: number;
  /** What the corners wear now. */
  tint: string;
}
/** Where an eye that swings can look; other eyes turn as they like. */
export type SwingOf = (
  watcherId: string,
) => { yaw: number; swing: number } | undefined;

export function createSeenAreas(scene: Scene, parent: TransformNode) {
  const drawn = new Map<string, Drawn>();
  function make(id: string): Drawn {
    const material = new StandardMaterial(`seen-area:${id}`, scene);
    material.disableLighting = true;
    material.emissiveColor = Color3.White();
    material.alphaMode = Constants.ALPHA_COMBINE;
    material.disableDepthWrite = true;
    material.backFaceCulling = false;
    const mesh = new Mesh(`seen-area:${id}`, scene);
    mesh.parent = parent;
    mesh.material = material;
    mesh.isPickable = false;
    mesh.hasVertexAlpha = true;
    // Over the lines on the floor, but before faded signs and glass, which would
    // hide what is drawn after them.
    mesh.alphaIndex = -800;
    setMeshRole(mesh, "effect");
    mesh.setEnabled(false);
    return {
      mesh,
      material,
      at: [0, 0],
      bodyM: 0,
      shape: "",
      light: [],
      colour: CALM,
      shown: 0,
      tint: "",
    };
  }
  // A watcher that notices somebody, such as after a shot, shows its area at once.
  let sample: Drawn | undefined;
  const forget = buildWhenQuiet(scene, () => {
    if (!sample) {
      sample = make("sample");
      for (const [kind, size] of [
        [VertexBuffer.PositionKind, 3],
        [VertexBuffer.NormalKind, 3],
        [VertexBuffer.UVKind, 2],
        [VertexBuffer.ColorKind, 4],
      ] as const)
        sample.mesh.setVerticesData(kind, new Float32Array(3 * size), false);
      sample.mesh.setIndices([0, 1, 2]);
      const texture = RawTexture.CreateRGBATexture(
        new Uint8Array(4),
        1,
        1,
        scene,
        false,
      );
      texture.getAlphaFromRGB = true;
      // A picture that lies elsewhere than its corners say has another shader.
      texture.uOffset = 0.1;
      sample.material.opacityTexture = sample.texture = texture;
    }
    return [sample.mesh];
  });
  function drop(id: string, d: Drawn) {
    d.mesh.dispose();
    d.texture?.dispose();
    d.material.dispose();
    drawn.delete(id);
  }
  /** Shadows of walls and cover. Says if it had to look. */
  function look(
    d: Drawn,
    area: SeenArea,
    beam: PrefabBeamModel,
    swing: ReturnType<SwingOf>,
    may: boolean,
  ) {
    const { watcher: w, reachM, bodyM } = area,
      { halfAngle } = SIGHT[w.kind],
      m = d.mask,
      near = Math.hypot(w.x - d.at[0], w.y - d.at[1]) < STEP_M,
      turned = m ? w.yaw - (m.from + m.to) / 2 : 0,
      middle = m
        ? (m.from + m.to) / 2 + Math.atan2(Math.sin(turned), Math.cos(turned))
        : 0,
      inside =
        !!m &&
        middle - halfAngle >= m.from - 1e-6 &&
        middle + halfAngle <= m.to + 1e-6;
    const fresh =
      inside &&
      near &&
      d.beam === beam &&
      d.bodyM === bodyM &&
      Math.abs(m!.reachM - reachM) < 0.01;
    if (fresh || (m && !may)) return { looked: false, yaw: middle, inside };
    const from = swing
        ? swing.yaw - swing.swing - halfAngle
        : w.yaw - halfAngle - MARGIN,
      to = swing
        ? swing.yaw + swing.swing + halfAngle
        : w.yaw + halfAngle + MARGIN,
      mask = seenMask(beam, w, { from, to }, reachM, bodyM),
      soft = softMask(mask),
      pixels = new Uint8Array(mask.rays * mask.steps * 4);
    // A picture lies on its side: rays across, distance up.
    for (let r = 0; r < mask.rays; r++)
      for (let s = 0; s < mask.steps; s++) {
        const v = soft[r * mask.steps + s]!;
        pixels.set([v, v, v, 255], (s * mask.rays + r) * 4);
      }
    if (m && m.rays === mask.rays && m.steps === mask.steps)
      d.texture!.update(pixels);
    else {
      d.texture?.dispose();
      d.texture = RawTexture.CreateRGBATexture(
        pixels,
        mask.rays,
        mask.steps,
        scene,
        false,
        false,
        Texture.BILINEAR_SAMPLINGMODE,
      );
      d.texture.wrapU = d.texture.wrapV = Texture.CLAMP_ADDRESSMODE;
      d.texture.getAlphaFromRGB = true;
      d.material.opacityTexture = d.texture;
    }
    d.mask = mask;
    d.beam = beam;
    d.at = [w.x, w.y];
    d.bodyM = bodyM;
    return { looked: true, yaw: w.yaw, inside: true };
  }
  function shape(d: Drawn, p: SightProfile) {
    const { reachM, from, to, rays } = d.mask!,
      key = [reachM, to - from, p.halfAngle].join();
    if (key === d.shape) return;
    d.shape = key;
    const positions: number[] = [],
      uvs: number[] = [],
      light: number[] = [],
      indices: number[] = [],
      row = FAN.rings + 1;
    for (let t = 0; t <= FAN.turns; t++) {
      // Corners crowd at both sides, where the light falls off.
      const part = (2 * t) / FAN.turns - 1,
        off = Math.sign(part) * (1 - (1 - Math.abs(part)) ** 1.6),
        angle = off * p.halfAngle;
      for (let r = 0; r <= FAN.rings; r++) {
        const out = 1 - (1 - r / FAN.rings) ** 1.4,
          v = fanLight(p, reachM, off, out);
        positions.push(
          Math.sin(angle) * out * reachM,
          0,
          -Math.cos(angle) * out * reachM,
        );
        // The first and last ray stand in the middle of their texel.
        uvs.push(
          (((angle + p.halfAngle) / (to - from)) * (rays - 1)) / rays,
          out,
        );
        light.push(v);
        if (t < FAN.turns && r < FAN.rings) {
          const i = t * row + r;
          indices.push(i, i + 1, i + row, i + 1, i + row + 1, i + row);
        }
      }
    }
    const data = new VertexData();
    data.positions = positions;
    data.normals = positions.map((_, i) => (i % 3 === 1 ? 1 : 0));
    data.uvs = uvs;
    data.colors = light.flatMap(() => [0, 0, 0, 0]);
    data.indices = indices;
    data.applyToMesh(d.mesh, true);
    d.light = light;
  }
  /** Colour and strength are in the corners. */
  function tint(d: Drawn) {
    const [r, g, b] = d.colour.map((v) => Math.round(v * 200) / 200),
      cover = Math.round(d.shown * COVER * 200) / 200,
      key = [d.shape, r, g, b, cover].join();
    if (key === d.tint) return;
    d.tint = key;
    d.mesh.updateVerticesData(
      VertexBuffer.ColorKind,
      new Float32Array(d.light.flatMap((v) => [r!, g!, b!, v * cover])),
    );
  }
  return {
    /** Once per frame. True when other meshes are drawn than before. */
    update(
      areas: readonly SeenArea[],
      floorM: number,
      beam: PrefabBeamModel | undefined,
      swingOf: SwingOf,
      dt: number,
    ): boolean {
      let changed = false,
        may = true;
      const step = Number.isFinite(dt) ? dt / FADE_S : 1,
        here = new Set<string>();
      if (beam)
        for (const area of areas) {
          const w = area.watcher;
          here.add(w.id);
          let d = drawn.get(w.id);
          if (!d) drawn.set(w.id, (d = make(w.id)));
          // One new look a frame: many watchers never cost one long frame.
          if (!d.mask && !may) continue;
          const { looked, yaw } = look(d, area, beam, swingOf(w.id), may);
          if (looked) may = false;
          shape(d, SIGHT[w.kind]);
          const { from, to, rays } = d.mask!;
          d.texture!.uOffset =
            (((yaw - SIGHT[w.kind].halfAngle - from) / (to - from)) *
              (rays - 1) +
              0.5) /
            rays;
          d.mesh.position.set(w.x, floorM + OVER_M, -w.y);
          d.mesh.rotation.y = -w.yaw;
          d.shown = Math.min(area.quiet ? 0.3 : 1, d.shown + step);
          d.colour = areaColour(area);
          tint(d);
          if (!d.mesh.isEnabled()) {
            d.mesh.setEnabled(true);
            changed = true;
          }
        }
      for (const [id, d] of drawn)
        if (!here.has(id)) {
          d.shown -= step;
          if (d.shown <= 0 || !beam) {
            drop(id, d);
            changed = true;
          } else tint(d);
        }
      return changed;
    },
    dispose() {
      forget();
      if (sample) drop("sample", sample);
      for (const [id, d] of [...drawn]) drop(id, d);
    },
  };
}
