/**
 * The drone consoles of the arena (#768): what is alive on them. The room
 * brings the desk itself; this shows a small drone over its ring and the numbers
 * on its screen. Bright while drones stand in the arena, dim while none does,
 * and nothing at all without power.
 */
import { Constants } from "@babylonjs/core/Engines/constants";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { isScreenIdBroken } from "@sidereal/sim/broken-screens";
import { wingToStation } from "@sidereal/sim/station-structure";
import { setMeshRole } from "../mesh-roles";
import type { StationVessel } from "../station/vessel";
import { createConsoleScreen } from "./console-screen";
import { loadDroneModel, standInModel, type DroneModel } from "./model";

/** Places on the piece `console.drone`, metres: to the right, back and up. */
export const CONSOLE_SCREEN = {
  at: [0, -0.13, 0.76] as const,
  size: [0.72, 0.36] as const,
  /** So far it leans back, radians. */
  lean: 0.98,
};
export const CONSOLE_RING = [0, 0.18, 0.8] as const;
const FLOATS_M = 0.46,
  /** A scout of the arena, smaller. */
  SCALE = 0.72;
/** The arena's orange, a little lighter: shade makes it red. */
const ORANGE = "#ffa742";
const LOOK = {
  idle: { bright: 0.62, turnsPerS: 0.05 },
  busy: { bright: 1, turnsPerS: 0.16 },
};

export type ConsoleLook = keyof typeof LOOK | "off";
/** `standing`: drones in the arena, as far as this player is told. */
export const consoleLook = (powered: boolean, standing = 0): ConsoleLook =>
  !powered ? "off" : standing > 0 ? "busy" : "idle";

/** A drone as one mesh, lit from above in its own colours of light. */
function hologram(model: DroneModel): VertexData {
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const pivots: [number, number, number][] = [];
  model.parts.forEach(({ parent, pivot, far, body, light }, i) => {
    const on = i ? pivots[parent]! : [0, 0, 0],
      at = pivot.map((v, k) => v + on[k]!) as [number, number, number];
    pivots.push(at);
    for (const [data, lamp] of [
      [far?.body ?? body, false],
      [far?.light ?? light, true],
    ] as const) {
      if (!data?.positions || !data.normals || !data.indices) continue;
      const first = positions.length / 3;
      for (let k = 0; k < data.positions.length; k += 3) {
        for (const axis of [0, 1, 2] as const)
          positions.push(data.positions[k + axis]! + at[axis]);
        const up = data.normals[k + 1]!,
          side = Math.abs(data.normals[k]!),
          shade = lamp ? 1.5 : 0.5 + 0.45 * Math.max(0, up) + 0.15 * side;
        colors.push(shade, shade, shade, 1);
      }
      for (const index of data.indices) indices.push(index + first);
    }
  });
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  return Object.assign(new VertexData(), {
    positions,
    colors,
    indices,
    normals,
  });
}

function light(name: string, scene: Scene) {
  const material = new StandardMaterial(name, scene);
  material.disableLighting = true;
  material.specularColor = Color3.Black();
  return material;
}

export function createArenaConsoles(
  scene: Scene,
  parent: TransformNode,
  options: {
    modelUrl?: string;
    onMesh?: (mesh: Mesh) => void;
  } = {},
) {
  const color = Color3.FromHexString(ORANGE).toLinearSpace(),
    drone = light("drone console hologram", scene),
    beam = light("drone console beam", scene);
  drone.backFaceCulling = false;
  beam.backFaceCulling = false;
  beam.alphaMode = Constants.ALPHA_ADD;
  beam.disableDepthWrite = true;
  beam.alpha = 0.99;
  let shape: VertexData | undefined,
    disposed = false,
    turn = 0,
    screen: ReturnType<typeof createConsoleScreen> | undefined,
    of: StationVessel | undefined;
  type Place = {
    id: string;
    room: string;
    root: TransformNode;
    float: TransformNode;
    look: ConsoleLook;
  };
  let places: Place[] = [];

  function show(float: TransformNode) {
    if (!shape) return;
    const mesh = setMeshRole(
      new Mesh("drone console hologram", scene),
      "equipment",
    );
    shape.applyToMesh(mesh);
    mesh.material = drone;
    mesh.parent = float;
    mesh.scaling.setAll(SCALE);
    mesh.isPickable = false;
    options.onMesh?.(mesh);
  }
  const ready = (model: DroneModel) => {
    if (disposed) return;
    shape = hologram(model);
    for (const { float } of places) show(float);
  };
  /** The first station with a console asks for the model and the screen. */
  let asked = false;
  function ask() {
    asked = true;
    screen = createConsoleScreen(scene);
    const plain = () => ready(standInModel("scout"));
    if (options.modelUrl)
      loadDroneModel(scene, options.modelUrl).then(ready, plain);
    else plain();
  }

  function place(vessel: StationVessel) {
    const { plan, decks } = vessel.station.station;
    for (const f of plan.fixtures) {
      if (f.kind !== "drone-console") continue;
      const wing = plan.wings.find(({ id }) => id === f.wing);
      if (!wing) continue;
      if (!asked) ask();
      const [x, y] = wingToStation(wing, f.at),
        root = new TransformNode(`drone console ${f.id}`, scene);
      root.parent = parent;
      root.position.set(x, decks.get(f.deck)?.elevationM ?? 0, -y);
      // The plan says where a person looks who stands at it; a piece at 0 faces south.
      root.rotation.y = ((wing.angleDeg + f.rotationDeg + 180) * Math.PI) / 180;
      const float = new TransformNode("drone console float", scene);
      float.parent = root;
      float.position.set(
        CONSOLE_RING[0],
        CONSOLE_RING[2] + FLOATS_M,
        -CONSOLE_RING[1],
      );
      const cone = setMeshRole(
        CreateCylinder(
          "drone console beam",
          {
            height: FLOATS_M,
            diameterBottom: 0.24,
            diameterTop: 0.62,
            tessellation: 20,
            cap: Mesh.NO_CAP,
          },
          scene,
        ),
        "equipment",
      );
      const at = cone.getVerticesData("position")!,
        fade: number[] = [];
      for (let i = 1; i < at.length; i += 3) {
        const share = at[i]! > 0 ? 0 : 0.42;
        fade.push(share, share, share, 1);
      }
      cone.setVerticesData("color", fade);
      cone.material = beam;
      cone.parent = root;
      cone.position.set(
        CONSOLE_RING[0],
        CONSOLE_RING[2] + FLOATS_M / 2 + 0.005,
        -CONSOLE_RING[1],
      );
      const glass = setMeshRole(
        CreatePlane(
          "drone console screen",
          { width: CONSOLE_SCREEN.size[0], height: CONSOLE_SCREEN.size[1] },
          scene,
        ),
        "equipment",
      );
      glass.material = screen!.material;
      glass.parent = root;
      glass.position.set(
        CONSOLE_SCREEN.at[0],
        CONSOLE_SCREEN.at[2],
        -CONSOLE_SCREEN.at[1],
      );
      glass.rotation.x = -CONSOLE_SCREEN.lean;
      cone.isPickable = glass.isPickable = false;
      options.onMesh?.(cone);
      options.onMesh?.(glass);
      root.setEnabled(false);
      show(float);
      places.push({ id: f.id, room: f.room, root, float, look: "off" });
    }
  }
  const clear = () => {
    for (const { root } of places) root.dispose();
    places = [];
    of = undefined;
  };
  return {
    /** True when more or less is drawn than before. */
    update(
      vessel: StationVessel | undefined,
      numbers: { standing: number; wave: number } | undefined,
      dt: number,
      broken?: ReadonlySet<string>,
    ): boolean {
      let changed = false;
      if (vessel !== of) {
        clear();
        changed = true;
        if (vessel) {
          place(vessel);
          of = vessel;
        }
      }
      if (!vessel) return changed;
      const dark = vessel.dark(),
        standing = numbers?.standing ?? 0;
      let shown: ConsoleLook = "off";
      for (const p of places) {
        const near = vessel.station.rooms.visible.has(p.room);
        p.look =
          near && !isScreenIdBroken(broken, "console:" + p.id)
            ? consoleLook(!dark.has(p.room), standing)
            : "off";
        const on = p.look !== "off";
        if (p.root.isEnabled() !== on) {
          p.root.setEnabled(on);
          changed = true;
        }
        if (on) shown = p.look;
      }
      if (shown === "off") return changed;
      screen?.draw(standing, numbers?.wave ?? 0);
      const { bright, turnsPerS } = LOOK[shown];
      if (Number.isFinite(dt))
        turn = (turn + dt * turnsPerS * 2 * Math.PI) % (2 * Math.PI);
      color.scaleToRef(1.6 * bright, drone.emissiveColor);
      color.scaleToRef(bright, beam.emissiveColor);
      for (const { float } of places) float.rotation.y = turn;
      return changed;
    },
    dispose() {
      disposed = true;
      clear();
      drone.dispose();
      beam.dispose();
      screen?.dispose();
    },
  };
}
