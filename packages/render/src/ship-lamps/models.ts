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
import { planFrame, type ShownHead } from "./ships";

const JOINTS = ["roof", "side", "head", "glass"] as const;
type Joint = (typeof JOINTS)[number];
type Look = Partial<Record<Joint, VertexData>>;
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
    look[joint] = rest.length ? first!.merge(rest, true) : first!;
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
    { mesh: Mesh; matrices: Float32Array; shown: number }
  >();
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

  return {
    /** Once a frame. True when more or fewer pieces are drawn than before. */
    update(
      lamps: readonly ShownHead[],
      /** Whether this lamp has a halo of its own. The others shine through the glow of the picture, which
       * costs the more the emptier it is: one bright glass alone switches it on. */
      hasHalo: (id: string) => boolean = () => false,
    ): boolean {
      const wanted = new Map<string, { data: VertexData; at: Matrix[] }>();
      for (const { id, ship, place, lit, angle } of lamps) {
        const theme = ship.doc.theme,
          model = look(place.componentId, theme);
        if (!model) continue;
        const world = ship.root.getWorldMatrix(),
          frame = planFrame(ship.doc),
          add = (joint: Joint, name: string, at: Mat4) => {
            const data = model[joint];
            if (!data) return;
            const key = `${place.componentId}/${theme}/${name}`;
            let group = wanted.get(key);
            if (!group) wanted.set(key, (group = { data, at: [] }));
            group.at.push(
              Matrix.FromArray(multiply(at, frame)).multiply(world),
            );
          },
          head = turned(angle, place.head);
        if (place.out === undefined) add("roof", "roof", turned(0, place.foot));
        else add("side", "side", turned(place.out + Math.PI, place.foot));
        add("head", "head", head);
        add(
          "glass",
          !lit
            ? "out"
            : hasHalo(id) || shareOf(ship.root) < 1
              ? "bright"
              : "glowing",
          head,
        );
      }
      let changed = false;
      for (const [key, { data, at }] of wanted) {
        let group = drawn.get(key);
        if (!group) {
          const mesh = createCompactMesh(`ship-lamp:${key}`, scene, data),
            finish = key.slice(key.lastIndexOf("/") + 1);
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
            (group = { mesh, matrices: new Float32Array(0), shown: 0 }),
          );
        }
        const { mesh } = group;
        if (group.matrices.length < at.length * MATRIX) {
          group.matrices = new Float32Array((at.length + 4) * MATRIX);
          mesh.thinInstanceSetBuffer("matrix", group.matrices, MATRIX, false);
        }
        at.forEach((matrix, i) =>
          matrix.copyToArray(group.matrices, i * MATRIX),
        );
        mesh.thinInstanceCount = at.length;
        mesh.thinInstanceBufferUpdated("matrix");
        changed ||= group.shown !== at.length;
        group.shown = at.length;
        if (!mesh.isEnabled()) mesh.setEnabled(true);
      }
      for (const [key, group] of drawn)
        if (group.shown && !wanted.has(key)) {
          group.shown = 0;
          group.mesh.setEnabled(false);
          changed = true;
        }
      return changed;
    },
    /** Pieces drawn now (review, tests). */
    get pieces() {
      return new Map([...drawn].map(([key, { shown }]) => [key, shown]));
    },
    dispose() {
      disposed = true;
      for (const { mesh } of drawn.values()) mesh.dispose();
      drawn.clear();
      if (finishes)
        for (const finish of Object.values(finishes)) finish.dispose();
    },
  };
}
