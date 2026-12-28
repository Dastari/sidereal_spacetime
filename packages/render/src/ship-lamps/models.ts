/** The lamps themselves, on all ships in the picture: every foot, head and glass of one look is drawn at once. */
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import { componentPaint } from "@sidereal/content/ship-component-paint";
import { shipHeadModel } from "@sidereal/content/ship-cameras";
import { LAMP_COLOUR } from "@sidereal/content/ship-lamps";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { canAppear, shareOf } from "../appear-fade";
import { createCompactMesh } from "../compact-geometry";
import { setGlowStrength } from "../glow-strength";
import { setMeshRole } from "../mesh-roles";
import { applySurfaceFinish } from "../molded-plastic";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "../pbr-light-budget";
import {
  basisMatrix,
  GLTF_TO_ZUP,
  multiply,
  type Mat4,
} from "../prefab-ship/frames";
import { painted, still } from "../station-shops/bake";
import { sendThinInstances } from "../thin-instance-send";
import { dotsPerMetre } from "../screen-detail";
import { lampDetail, lampPart, type LampPart } from "./detail";
import { planFrame, type ShownHead } from "./ships";

const JOINTS = ["roof", "side", "head", "glass"] as const;
type Joint = (typeof JOINTS)[number];
type Look = Partial<Record<Joint, LampPart>>;
const MATRIX = 16;

/** Of a thing that looks along +y: to the direction `angle` on the plan, at a place of the plan. */
const turned = (
  angle: number,
  [x, y, z]: readonly [number, number, number],
): Mat4 => {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return multiply(
    GLTF_TO_ZUP,
    basisMatrix([s, -c, 0], [c, s, 0], [0, 0, 1], [x, y, z]),
  );
};

/** One model in the paint of a faction, in up to four pieces. */
async function readLook(
  scene: Scene,
  componentId: string,
  theme: ShipThemeId,
): Promise<Look> {
  const asset = await LoadAssetContainerAsync(
      shipHeadModel(componentId),
      scene,
    ),
    pieces = new Map<Joint, VertexData[]>();
  for (const mesh of asset.meshes) {
    if (!(mesh instanceof Mesh) || !mesh.getTotalVertices()) continue;
    const material = mesh.material as PBRMaterial,
      [slot = "", joint = "head"] = material.name.split("~"),
      paint = componentPaint(theme, `module.${componentId}`, slot);
    if (paint) material.albedoColor = Color3.FromArray(paint);
    const { part } = painted(mesh, still(mesh), mesh.computeWorldMatrix(true)),
      to = slot === "emit_w" ? "glass" : (joint as Joint);
    pieces.set(to, [...(pieces.get(to) ?? []), part]);
  }
  asset.dispose();
  const look: Look = {};
  for (const [joint, [first, ...rest]] of pieces)
    look[joint] = await lampPart(
      rest.length ? first!.merge(rest, true) : first!,
      joint === "glass",
    );
  return look;
}

export function createShipLampModels(
  scene: Scene,
  onGlow?: (mesh: AbstractMesh) => void,
) {
  const material = (name: string) => {
    const made = new PBRMaterial(`ship-lamp:${name}`, scene);
    setPbrLightBudget(made, GAME_PBR_LIGHT_LIMIT);
    return made;
  };
  let finishes: Record<"body" | "bright" | "out", PBRMaterial> | undefined;
  const paints = () => {
    if (finishes) return finishes;
    const body = material("body"),
      bright = material("bright"),
      out = material("out");
    applySurfaceFinish(body, "rubber");
    bright.albedoColor = Color3.Black();
    bright.emissiveColor = Color3.FromArray([...LAMP_COLOUR]);
    setGlowStrength(bright, 3.2);
    // Glass that is not lit.
    out.albedoColor = new Color3(0.16, 0.17, 0.19);
    out.metallic = 0;
    out.roughness = 0.18;
    return (finishes = { body, bright, out });
  };
  const looks = new Map<string, Look | "coming" | "missing">();
  const drawn = new Map<
    string,
    {
      mesh: Mesh;
      matrices: Float32Array;
      shown: number;
      count: number;
      bind: boolean;
      ranges: LampPart["ranges"];
      nearest: number;
      detail: number;
    }
  >();
  // Dynamic buffers can lose their contents with the graphics context. A new
  // array also invalidates the copy held by sendThinInstances, even if hidden.
  const restored = scene.getEngine().onContextRestoredObservable.add(() => {
    for (const group of drawn.values()) group.matrices = new Float32Array(0);
  });
  let disposed = false;

  function look(componentId: string, theme: ShipThemeId) {
    const key = `${componentId}/${theme}`,
      known = looks.get(key);
    if (known) return typeof known === "string" ? undefined : known;
    looks.set(key, "coming");
    readLook(scene, componentId, theme).then(
      (made) => !disposed && looks.set(key, made),
      (error) => {
        looks.set(key, "missing");
        console.warn(error);
      },
    );
  }

  // A plan shares its mount positions across ships. Only cache local transforms:
  // two ships using the same mount can turn their heads in different directions.
  const local = new WeakMap<
    ShownHead["place"],
    { frame: Mat4; foot: Matrix; head: Matrix; angle: number }
  >();
  function localPose(place: ShownHead["place"], frame: Mat4, angle: number) {
    let pose = local.get(place);
    if (!pose || pose.frame !== frame) {
      const footAngle = place.out === undefined ? 0 : place.out + Math.PI;
      pose = {
        frame,
        foot: Matrix.FromArray(multiply(turned(footAngle, place.foot), frame)),
        head: Matrix.FromArray(multiply(turned(angle, place.head), frame)),
        angle,
      };
      local.set(place, pose);
    } else if (pose.angle !== angle) {
      Matrix.FromArrayToRef(
        multiply(turned(angle, place.head), frame),
        0,
        pose.head,
      );
      pose.angle = angle;
    }
    return pose;
  }

  const result = new Matrix();
  function add(
    modelKey: string,
    finish: string,
    part: LampPart | undefined,
    at: Matrix,
    world: Matrix,
    view: Matrix | undefined,
  ) {
    if (!part) return;
    const key = `${modelKey}/${finish}`;
    let group = drawn.get(key);
    if (!group) {
      const mesh = createCompactMesh(`ship-lamp:${key}`, scene, part.data);
      const glass =
        finish === "out"
          ? "out"
          : finish === "bright" || finish === "glowing"
            ? "bright"
            : undefined;
      mesh.material = paints()[glass ?? "body"];
      if (glass) mesh.useVertexColors = false;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.doNotSyncBoundingInfo = true;
      canAppear(setMeshRole(mesh, "equipment"));
      if (finish === "glowing") onGlow?.(mesh);
      drawn.set(
        key,
        (group = {
          mesh,
          matrices: new Float32Array(0),
          shown: 0,
          count: 0,
          bind: false,
          ranges: part.ranges,
          nearest: Infinity,
          detail: 0,
        }),
      );
    }
    const offset = group.count++ * MATRIX;
    if (offset === group.matrices.length) {
      const larger = new Float32Array(Math.max(4 * MATRIX, offset * 2));
      larger.set(group.matrices);
      group.matrices = larger;
      group.bind = true;
    }
    at.multiplyToRef(world, result).copyToArray(group.matrices, offset);
    // Keep one draw for the whole group, at the detail of its closest member.
    if (view) {
      // View depth, so looking off-axis never shrinks a nearby lamp.
      const m = view.m,
        p = result.m;
      const depth = p[12] * m[2] + p[13] * m[6] + p[14] * m[10] + m[14];
      group.nearest = Math.min(group.nearest, Math.abs(depth));
    }
  }

  return {
    /** Once a frame. True when more or fewer pieces are drawn than before. */
    update(
      lamps: readonly ShownHead[],
      /** Whether this lamp has a halo of its own. The others shine through the glow of the picture, which
       * costs the more the emptier it is: one bright glass alone switches it on. */
      hasHalo: (id: string) => boolean = () => false,
    ): boolean {
      for (const group of drawn.values()) {
        group.count = 0;
        group.nearest = Infinity;
      }
      const view = scene.activeCamera?.getViewMatrix();
      for (const { id, ship, place, lit, angle } of lamps) {
        const theme = ship.doc.theme,
          model = look(place.componentId, theme);
        if (!model) continue;
        const world = ship.root.getWorldMatrix(),
          key = `${place.componentId}/${theme}`,
          { foot, head } = localPose(place, planFrame(ship.doc), angle),
          base = place.out === undefined ? "roof" : "side",
          glass = !lit
            ? "out"
            : hasHalo(id) || shareOf(ship.root) < 1
              ? "bright"
              : "glowing";
        add(key, base, model[base], foot, world, view);
        add(key, "head", model.head, head, world, view);
        add(key, glass, model.glass, head, world, view);
      }
      let changed = false;
      for (const group of drawn.values()) {
        const { mesh, count, matrices } = group;
        changed ||= group.shown !== count;
        group.shown = count;
        if (!count) {
          if (mesh.isEnabled()) mesh.setEnabled(false);
          continue;
        }
        if (!mesh.isEnabled()) mesh.setEnabled(true);
        const level = lampDetail(
          dotsPerMetre(scene, group.nearest),
          group.detail,
        );
        const range = group.ranges[level] ?? group.ranges[0]!;
        const sub = mesh.subMeshes[0]!;
        changed ||=
          sub.indexStart !== range.start || sub.indexCount !== range.count;
        sub.indexStart = range.start;
        sub.indexCount = range.count;
        group.detail = level;
        if (group.bind) {
          mesh.thinInstanceSetBuffer("matrix", matrices, MATRIX, false);
          group.bind = false;
        }
        mesh.thinInstanceCount = count;
        sendThinInstances(mesh, "matrix", matrices, MATRIX, count);
      }
      return changed;
    },
    /** Pieces drawn now (review, tests). */
    get pieces() {
      return new Map([...drawn].map(([key, { shown }]) => [key, shown]));
    },
    dispose() {
      disposed = true;
      scene.getEngine().onContextRestoredObservable.remove(restored);
      for (const { mesh } of drawn.values()) mesh.dispose();
      drawn.clear();
      if (finishes)
        for (const finish of Object.values(finishes)) finish.dispose();
    },
  };
}
