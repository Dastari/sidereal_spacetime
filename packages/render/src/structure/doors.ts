/**
 * The moving leaves of a ship whose structure is built from layers (issue #509).
 * The leaves are the ones the rules draw; when and how fast they open, how far they
 * go and where they vanish into the wall is as on every other ship (`doors.ts`).
 * All leaves are thin instances of one box: three draws for the doors of the rooms,
 * panes included. Those stand in the light of their room, like its walls.
 */
import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import {
  deriveInterior,
  keepDerived,
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
  type ShipThemeId,
} from "@sidereal/content/ship-prefab";
import { shipStructurePaint } from "@sidereal/content/ship-structure-paint";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { WAYFARER_ACCESS_DOORS } from "@sidereal/content/wayfarer-access-profile";
import { usesFleetAccessDoors } from "@sidereal/sim/authored-template-plan";
import { structureLeaves } from "@sidereal/sim/structure/build";
import { hasHood, structureOfShip } from "@sidereal/sim/structure/from-ship";
import {
  TEXELS,
  type StructureFrame,
  type StructureLayer,
} from "@sidereal/sim/structure/layers";
import { applySurfaceFinish } from "../molded-plastic";
import { setMeshRole } from "../mesh-roles";
import type { Playback } from "../orbital-motion";
import { bindCabinBounce } from "../prefab-ship/orbital-bounce";
import { staysSolid } from "../see-player";
import { accessDoorPlacements } from "../prefab-ship/authored-access-doors";
import { createDoorFields } from "../prefab-ship/door-fields";
import {
  doorTarget,
  prefabDoorSpecs,
  rememberDoorPose,
  stepDoor,
  type DoorUpdate,
  type PrefabDoorSpec,
} from "../prefab-ship/doors";
import { ShipSkin, shipSkinOptions } from "./skin";
import type { ShipHood } from "./ship";
import { cabinSources, cabinWeight } from "./ship-buffers";
import { deckLampWalls } from "../lamp-walls";
import { tileOf } from "./skin-map";
import { STRUCTURE_CUT } from "./switch";
import { doorwayMesh, type EntryDeck } from "./doorway";

type View = "deck" | "flight";
/** One box of a leaf, metres: `u` along the wall from the middle of the door. */
interface Board {
  frame: StructureFrame;
  /** Middle of the door along the frame. */
  middle: number;
  u: [number, number];
  across: number;
  thick: number;
  y: number;
  high: number;
  side: -1 | 1;
  /** Which mesh draws it. */
  as: "leaf" | "slab" | "pane" | "gate" | "hatch";
  colour: [number, number, number];
  /** The room it looks into, and the light that falls on it there. */
  room: string;
  light: [number, number, number, number];
  /** Where it is now, for the outline of a chosen door. */
  pose: Matrix;
  /** Slot in this material, absent while hidden or inside the jamb. */
  slot?: number;
}
interface Door {
  spec: PrefabDoorSpec;
  open: number;
  doorway?: { mesh: Mesh; source?: TransformNode };
  /** By view; made when first shown. */
  boards: Partial<Record<View, { list: Board[]; half: number }>>;
}

/** In flight only the hull leaves are used. Interior wall-button placement
 * repeatedly walks the same deck, and cannot affect a hull leaf or its lamps.
 * Derive the shared outlines once and finish this pass before creating meshes. */
export function exteriorDoorPlan(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const hull = { ...doc, logic: undefined };
  return keepDerived(hull)(() => ({
    specs: prefabDoorSpecs(hull, catalog).filter((spec) => spec.exterior),
    leaves: structureLeaves(structureOfShip(hull, catalog)),
  }));
}

export function createStructureDoors(
  scene: Scene,
  parent: TransformNode,
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  options: {
    theme?: ShipThemeId;
    exteriorOnly?: boolean;
    exteriorPlan?: ReturnType<typeof exteriorDoorPlan>;
    view?: View;
    /** How far they stand open at the start, by door. */
    open?: ReadonlyMap<string, number>;
    /** Power and light of the ship: without it no lamp of a room falls on its doors. */
    controls?: Playback;
  } = {},
) {
  const theme = options.theme ?? doc.theme,
    paint = shipStructurePaint(theme),
    [ox, oy] = prefabOrigin(doc),
    plan = options.exteriorOnly
      ? (options.exteriorPlan ??
        exteriorDoorPlan(
          theme === doc.theme ? doc : { ...doc, theme },
          catalog,
        ))
      : undefined,
    specs = plan?.specs ?? prefabDoorSpecs(doc, catalog),
    /** Outer doors of these ships follow the ship's logic and hold the air back. */
    fleet = usesFleetAccessDoors(doc),
    /** The glass of a fighter opens with its side hatch. */
    hooded = hasHood(doc),
    fields = fleet
      ? createDoorFields(
          scene,
          parent,
          accessDoorPlacements(specs),
          WAYFARER_ACCESS_DOORS,
        )
      : undefined,
    doors: Door[] = specs.map((spec) => ({
      spec,
      open: options.open?.get(spec.id) ?? 0,
      boards: {},
    })),
    materials: PBRMaterial[] = [];
  const box = (name: string, glass: boolean, tile?: string) => {
    const mesh = CreateBox(
        `prefab-doors:${doc.id}:${name}`,
        { size: 1 },
        scene,
      ),
      material = new PBRMaterial(`structure-door-${name}`, scene);
    material.albedoColor.set(1, 1, 1);
    material.metallic = 0;
    material.roughness = 0.4;
    applySurfaceFinish(material, glass ? "glass" : "plastic-light", {
      clearCoat: false,
    });
    if (tile && !shipSkinOptions(scene).off) {
      const place = tileOf(tile),
        p = mesh.getVerticesData("position")!;
      mesh.setVerticesData(
        "shipSkin",
        Float32Array.from({ length: (p.length / 3) * 2 }, (_, i) =>
          i % 2
            ? place[1] +
              place[3] * (0.01 + 0.98 * (p[((i - 1) / 2) * 3 + 1]! + 0.5))
            : place[0] + place[2] * (0.01 + 0.98 * (p[(i / 2) * 3]! + 0.5)),
        ),
        false,
        2,
      );
      const skin = new ShipSkin(material);
      skin.dark.splice(0, 3, ...paint.hull.dark.map((v) => v + 0.008));
      skin.second.splice(0, 3, ...paint.hull.accent);
    }
    materials.push(material);
    mesh.material = material;
    mesh.parent = parent;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    // The ship moves every step. Only the leaves can change their local bounds.
    mesh.doNotSyncBoundingInfo = true;
    mesh.onAfterWorldMatrixUpdateObservable.add(() =>
      mesh.getBoundingInfo().update(mesh.worldMatrixFromCache),
    );
    setMeshRole(mesh, "equipment");
    if (name === "gate" || name === "hatch") mesh.metadata.flightDoor = true;
    staysSolid(mesh);
    return mesh;
  };
  const meshes = {
      leaf: box("leaf", false),
      slab: box("slab", false, "leaf.1x2.a"),
      pane: box("pane", true),
      // Outer doors, broad and slim, with their detail maps.
      gate: box("gate", false, "leaf.2x2.a"),
      hatch: box("hatch", false, "leaf.1x2.a"),
    },
    all = Object.values(meshes),
    /** Those of the rooms. The others wear the paint of the hull. */
    indoors = new Set<Mesh>([meshes.leaf, meshes.slab]);
  if (options.controls) {
    const { emit_a, emit_b } = SHIP_THEMES[theme].slots;
    for (const mesh of indoors)
      bindCabinBounce(
        mesh,
        mesh.material as PBRMaterial,
        options.controls,
        emit_b.colour,
        emit_a.colour,
      );
  }
  const read = new Set<View>();
  /** The boards of every door in one view, from the same rules as its walls. */
  function readBoards(view: View) {
    if (read.has(view)) return;
    read.add(view);
    const byDoor = new Map<string, StructureLayer[]>(),
      { layers, lamps } =
        plan?.leaves ??
        structureLeaves(
          structureOfShip(
            { ...doc, theme },
            catalog,
            0,
            view === "deck" ? STRUCTURE_CUT : undefined,
          ),
        ),
      sources = cabinSources(
        options.exteriorOnly
          ? []
          : deckLampWalls(deriveInterior(doc, 0, catalog), [ox, oy]),
        [ox, oy],
        lamps,
      );
    for (const layer of layers) {
      const id = layer.run!.slice("door:".length),
        list = byDoor.get(id);
      if (list) list.push(layer);
      else byDoor.set(id, [layer]);
    }
    for (const door of doors) {
      const list = (byDoor.get(door.spec.id) ?? []).map((layer): Board => {
        const { frame, points, from, to, part } = layer,
          us = points.map((p) => p[0] / TEXELS),
          vs = points.map((p) => p[1] / TEXELS),
          [u0, u1] = [Math.min(...us), Math.max(...us)],
          [v0, v1] = [Math.min(...vs), Math.max(...vs)],
          // The middle of the door, seen from this frame.
          px = ox + door.spec.center[1] - frame.x,
          py = oy - door.spec.center[0] - frame.y,
          middle = px * Math.cos(frame.turn) + py * Math.sin(frame.turn),
          own = paint.parts[part],
          slot = own?.[0] ?? layer.slot,
          shade = (layer.shade ?? 1) * (own?.[1] ?? 1),
          [r, g, b] = (layer.zone === "outside" ? paint.hull : paint.rooms)[
            slot
          ],
          glass = layer.slot === "glass",
          colour: [number, number, number] = [r * shade, g * shade, b * shade],
          pose = Matrix.Zero();
        const as = glass
            ? "pane"
            : part === "door.leaf"
              ? "slab"
              : part !== "gate.leaf"
                ? "leaf"
                : u1 - u0 > 1.1
                  ? "gate"
                  : "hatch",
          across = (from + to) / 2 / TEXELS,
          c = Math.cos(frame.turn),
          s = Math.sin(frame.turn),
          u = (u0 + u1) / 2;
        rememberDoorPose(meshes[as], door.spec.id, pose, colour);
        return {
          frame,
          middle,
          u: [u0 - middle, u1 - middle],
          across,
          thick: (to - from) / TEXELS,
          y: (v0 + v1) / 2,
          high: v1 - v0,
          side: (u0 + u1) / 2 < middle ? -1 : 1,
          as,
          pose,
          colour,
          room: layer.zone,
          light: cabinWeight(
            sources.get(layer.zone) ?? [],
            [
              oy - frame.y - u * s - across * c,
              (v0 + v1) / 2,
              ox - frame.x - u * c + across * s,
            ],
            [-c, 0, s],
            [ox, oy],
          ),
        };
      });
      door.boards[view] = {
        list,
        half: Math.max(0, ...list.flatMap(({ u }) => u.map(Math.abs))),
      };
    }
  }
  let view: View = options.exteriorOnly ? "flight" : (options.view ?? "deck"),
    shown: ((x: number, y: number) => boolean) | undefined,
    /** Rooms without air: their light is red, on the doors too. */
    alarm: readonly string[] = [],
    instances = 0;
  function visible(spec: PrefabDoorSpec) {
    return (
      spec.exterior || (view === "deck" && (!shown || shown(...spec.center)))
    );
  }
  function place(board: Board, half: number, open: number) {
    // Into the wall beside it: what has passed the jamb is not drawn.
    const by = board.side * open * half,
      u0 = Math.max(-half, board.u[0] + by),
      u1 = Math.min(half, board.u[1] + by),
      { frame, across, middle } = board,
      c = Math.cos(frame.turn),
      s = Math.sin(frame.turn);
    if (u1 - u0 <= 1e-6) return false;
    const u = middle + (u0 + u1) / 2,
      x = frame.x + u * c - across * s,
      y = frame.y + u * s + across * c,
      w = u1 - u0,
      // The two leaves face each other: half a turn.
      way = -board.side;
    // prettier-ignore
    Matrix.FromValuesToRef(
      -s * w * way, 0, -c * w * way, 0,
      0, board.high, 0, 0,
      c * board.thick * way, 0, -s * board.thick * way, 0,
      oy - y, board.y, ox - x, 1,
      board.pose,
    );
    return true;
  }
  function rebuild() {
    readBoards(view);
    const matrices = new Map<Mesh, number[]>(all.map((mesh) => [mesh, []])),
      colours = new Map<Mesh, number[]>(all.map((mesh) => [mesh, []])),
      lights = new Map<Mesh, number[]>([...indoors].map((mesh) => [mesh, []]));
    for (const { boards } of doors)
      for (const { list } of Object.values(boards))
        for (const board of list) {
          board.slot = undefined;
          Matrix.ScalingToRef(0, 0, 0, board.pose);
        }
    for (const { spec, open, boards } of doors) {
      if (!visible(spec)) continue;
      const { list, half } = boards[view]!;
      for (const board of list) {
        const mesh = meshes[board.as];
        if (!place(board, half, open)) continue;
        const to = matrices.get(mesh)!;
        board.slot = to.length / 16;
        board.pose.copyToArray(to, to.length);
        colours.get(mesh)!.push(...board.colour, 1);
        const [cool, warm, screen, sky] = board.light;
        lights
          .get(mesh)
          ?.push(cool, warm, screen, alarm.includes(board.room) ? -sky : sky);
      }
    }
    instances = 0;
    for (const [mesh, list] of matrices) {
      const n = list.length / 16;
      instances += n;
      mesh.setEnabled(n > 0);
      if (!n) {
        mesh.thinInstanceCount = 0;
        continue;
      }
      mesh.thinInstanceSetBuffer("matrix", new Float32Array(list), 16, false);
      mesh.thinInstanceRefreshBoundingInfo();
      mesh.thinInstanceSetBuffer(
        "color",
        new Float32Array(colours.get(mesh)!),
        4,
        false,
      );
      const light = options.controls && lights.get(mesh);
      if (light)
        mesh.thinInstanceSetBuffer(
          "cabinWeights",
          new Float32Array(light),
          4,
          false,
        );
    }
    poseHoods();
  }
  function poseHoods() {
    if (hooded)
      for (const node of parent.getChildTransformNodes(false)) {
        const hood = (node.metadata as { shipHood?: ShipHood } | null)
          ?.shipHood;
        hood?.pose(doors.find(({ spec }) => spec.id === hood.door)?.open ?? 0);
      }
  }
  /** While the same boards show, only their transforms move. A board entering
   * or leaving the wall changes the order of all three streams together. */
  function slide(moving: Door[]) {
    const spans = new Map<Mesh, { first: number; last: number }>();
    for (const { spec, boards, open } of moving) {
      if (!visible(spec)) continue;
      const { list, half } = boards[view]!;
      for (const board of list) {
        const { slot } = board;
        if (place(board, half, open) !== (slot !== undefined)) return rebuild();
        if (slot === undefined) continue;
        const mesh = meshes[board.as];
        mesh.thinInstanceSetMatrixAt(slot, board.pose, false);
        const span = spans.get(mesh);
        if (span) {
          span.first = Math.min(span.first, slot);
          span.last = Math.max(span.last, slot);
        } else spans.set(mesh, { first: slot, last: slot });
      }
    }
    for (const [mesh, { first, last }] of spans) {
      mesh.thinInstancePartialBufferUpdate("matrix", last - first + 1, first);
      mesh.thinInstanceRefreshBoundingInfo();
    }
    poseHoods();
  }
  rebuild();
  // Babylon retains the instance matrices, but a partially written GPU buffer
  // has no complete backing copy for context restoration.
  const restored = scene.getEngine().onContextRestoredObservable.add(rebuild);
  return {
    doors: () =>
      doors.map(({ spec, open }) => ({
        id: spec.id,
        open,
        airlock: spec.airlock,
      })),
    meshes: () => all,
    instances: () => instances,
    fields: () => fields?.states() ?? [],
    setView(next: View) {
      if (options.exteriorOnly || next === view) return;
      view = next;
      if (view === "deck")
        for (const door of doors) {
          door.doorway?.mesh.dispose();
          door.doorway = undefined;
        }
      rebuild();
    },
    /** Which interior doors a visitor may see (ship-local metres); every door when absent. */
    setShown(next: typeof shown) {
      if (!next && !shown) return;
      shown = next;
      rebuild();
    },
    update(input: DoorUpdate, deck?: EntryDeck) {
      let moving: Door[] | undefined;
      const now = input.alarm ?? [],
        relight =
          now.length !== alarm.length || now.some((id, i) => id !== alarm[i]);
      for (const door of doors) {
        const { spec } = door,
          logic = fleet && spec.exterior,
          next =
            logic && !input.logic
              ? 0
              : stepDoor(
                  door.open,
                  logic
                    ? Number(!!input.logic!.get(spec.id))
                    : doorTarget(spec, input),
                  input.dt,
                );
        if (view === "flight" && spec.airlock && !hooded) {
          const source = deck?.door === spec.id ? deck.root : undefined;
          if (door.doorway && (!next || door.doorway.source !== source)) {
            door.doorway.mesh.dispose();
            door.doorway = undefined;
          }
          if (next && !door.doorway)
            door.doorway = {
              mesh: doorwayMesh(parent, doc, spec, source),
              source,
            };
        }
        if (next === door.open) continue;
        door.open = next;
        (moving ??= []).push(door);
      }
      if (relight) {
        alarm = now;
        rebuild();
      } else if (moving) slide(moving);
      fields?.update(
        input.fields?.size
          ? doors.map(({ spec, open }) => ({ id: spec.id, open }))
          : [],
        input.fields,
      );
    },
    dispose() {
      scene.getEngine().onContextRestoredObservable.remove(restored);
      for (const door of doors) door.doorway?.mesh.dispose();
      fields?.dispose();
      for (const mesh of all) mesh.dispose();
      for (const material of materials) material.dispose();
    },
  };
}
