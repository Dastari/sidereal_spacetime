/**
 * The structure of a ship in the game, built from layers (issue #509): hull, roof,
 * walls, floors, lamps and windows as a few merged meshes for each view. The paint
 * is in the vertex colours, so everything that reads a hull (the far versions, the
 * shutters, a ship that runs dark, a room without air) works on it as on any other.
 */
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Constants } from "@babylonjs/core/Engines/constants";
import {
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
  type ShipThemeId,
} from "@sidereal/content/ship-prefab";
import { shipStructurePaint } from "@sidereal/content/ship-structure-paint";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import {
  buildStructure,
  outsideOfStructure,
} from "@sidereal/sim/structure/build";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import { floorShade, type FloorShade } from "./floor-shade";
import type { Hood } from "@sidereal/sim/structure/hood";
import {
  TEXELS,
  type StructureLamp,
  type StructureLayer,
  type StructureSlot,
} from "@sidereal/sim/structure/layers";
import type { DecalPlacement } from "@sidereal/sim/ship-dresser";
import { createCompactMesh, setCompactColors } from "../compact-geometry";
import type { Playback } from "../orbital-motion";
import { applySurfaceFinish, type SurfaceFamily } from "../molded-plastic";
import { setMeshRole, type MeshRole } from "../mesh-roles";
import {
  bindCabinBounce,
  tintCabinBounce,
} from "../prefab-ship/orbital-bounce";
import {
  bindCabinLens,
  type CabinLamp,
} from "../prefab-ship/orbital-deck-light";
import { roomLightingIndex } from "../prefab-ship/pressure-light";
import { finishRow, ShipFinishes } from "../prefab-ship/ship-finishes";
import { finishAlpha } from "../prefab-ship/ship-palette";
import { drawLayers, type DrawnLayers, type StructureHole } from "./draw";
import { structureDecals } from "./marks";
import { ShipSkin, shipSkinOptions } from "./skin";
import { PLAIN_AT } from "./skin-map";
import { STRUCTURE_CUT, structureCockpit } from "./switch";

type Slot = StructureSlot;
const FINISH: Record<Slot, SurfaceFamily> = {
  // Large plates in gloss would show the lamps of the studio instead of their colour.
  primary: "rubber",
  secondary: "rubber",
  accent: "rubber",
  trim: "rubber",
  metal: "rubber",
  dark: "rubber",
  emit_a: "emissive",
  emit_b: "emissive",
  glass: "glass",
};
/** How much a pane hides that lies flat over a hall or a room. */
const FLAT_GLASS: Record<string, number> = {
  "hall.plain": 0.15,
  "sky.pane": 0.22,
  "sky.sheen": 0.1,
};
type Kind = "floor" | "walls" | "hull" | "emit_a" | "emit_b" | "glass";
interface Span {
  /** First vertex. */
  start: number;
  layer: Pick<StructureLayer, "part" | "slot" | "zone">;
  slot: Slot;
  shade: number;
}
interface Part {
  kind: Kind;
  /** It opens with the hood of a fighter. */
  moves: boolean;
  positions: number[];
  normals: number[];
  indices: number[];
  shades: number[];
  /** Places in the detail maps. */
  uvs: number[];
  spans: Span[];
  ranges: { object: string; role: string; from: number; inner: boolean }[];
}
const ROLE: Record<Kind, MeshRole> = {
  floor: "floor",
  walls: "wall",
  hull: "hull",
  emit_a: "wall",
  emit_b: "wall",
  glass: "hull",
};

/** Plants are green on every ship. */
const LEAF: [number, number, number] = [0.05, 0.36, 0.035],
  /** So are the marks on the floor amber. */
  MARK: [number, number, number] = [0.6, 0.27, 0.02],
  /** On black where a door is kept clear, as on a station. */
  BAND: [number, number, number] = [0.012, 0.013, 0.018];
const LAMP = 1.6,
  /** How much stronger the thin lamps are in the glow. */
  HALO = 4;
/** The dark frame of the ship, that the armour is bolted to. */
const BEAM =
    /^(deck\.|nose\.(sill|rib|deck)|mount\.frame|roof\.(edge|clamp|bar)|hull\.(skirt|post|brow|bay|rail|ledge|clamp))/,
  /** What lies behind the armour. */
  DEEP = /^(hull\.(deep|core|keel|throat))/;
/** Light of the lamps in a room, as the cool and the warm share of a vertex. */
const REACH_M = 5,
  LAMP_SHARE = 0.55,
  /** Of the light from the ceiling. */
  CEILING = { floor: 0.72, walls: 0.66 };
/** Light that a face at this place gets, in the ship's own frame: the cool lamps of its
 * room, the warm ones, screens, and the ceiling. */
export function cabinWeight(
  near: readonly StructureLamp[],
  [x, y, z]: readonly [number, number, number],
  [nx, ny, nz]: readonly [number, number, number],
  [ox, oy]: readonly [number, number],
  floor = false,
): [number, number, number, number] {
  const light: [number, number] = [0, 0];
  for (const { at, watts, slot } of near) {
    const dx = oy - at[1] - x,
      dy = at[2] - y,
      dz = ox - at[0] - z,
      square = dx * dx + dy * dy + dz * dz,
      edge = 1 - square / (REACH_M * REACH_M);
    if (edge <= 0) continue;
    const facing = (dx * nx + dy * ny + dz * nz) / Math.sqrt(square + 1e-6),
      lit = facing * 0.75 + 0.25;
    if (lit > 0)
      light[slot === "emit_a" ? 0 : 1] +=
        (LAMP_SHARE * watts * lit * edge * edge) / (square + 1);
  }
  // Undersides and the foot of a wall get less light from above.
  const ambient = floor
    ? CEILING.floor
    : CEILING.walls *
      (0.63 + 0.37 * ny) *
      (0.55 + 0.45 * Math.min(1, Math.max(0, y - 0.19) * 2.5));
  return [light[0], light[1], 0, ambient];
}
function cabinWeights(
  part: Part,
  floor: boolean,
  lamps: ReadonlyMap<string, readonly StructureLamp[]>,
  origin: readonly [number, number],
) {
  const { positions, normals, spans } = part,
    out = new Float32Array((positions.length / 3) * 4);
  spans.forEach(({ start, layer }, i) => {
    const near = lamps.get(layer.zone) ?? [],
      end = spans[i + 1]?.start ?? positions.length / 3;
    for (let v = start; v < end; v++) {
      const at = v * 3;
      out.set(
        cabinWeight(
          near,
          [positions[at]!, positions[at + 1]!, positions[at + 2]!],
          [normals[at]!, normals[at + 1]!, normals[at + 2]!],
          origin,
          floor,
        ),
        v * 4,
      );
    }
  });
  return out;
}

/** Paint or lamp of the structure: the vertex colours carry the faction. */
export function structureMaterial(
  scene: Scene,
  name: string,
  family: SurfaceFamily,
) {
  const m = new PBRMaterial(name, scene);
  m.metallic = 0;
  m.roughness = 0.4;
  applySurfaceFinish(m, family, { clearCoat: false });
  return m;
}
export function structureLamp(scene: Scene, slot: "emit_a" | "emit_b") {
  const m = structureMaterial(scene, slot, "emissive");
  m.albedoColor.set(0.01, 0.01, 0.01);
  // Brighter ones lose their colour; the light around them is the glow's.
  m.emissiveIntensity = LAMP;
  m.metadata = { ...m.metadata, authoredAssetEmission: {} };
  return m;
}
/** The fourth channel of a colour outside, which names its finish. */
export const outsideFinish = (slot: StructureSlot) =>
  finishAlpha(finishRow(FINISH[slot]));

export interface ShipStructureView {
  /** Where its name, number and sign are. */
  decals: readonly DecalPlacement[];
  /** All of them carry `metadata.shipStructure`. */
  meshes: readonly Mesh[];
  /** Their share that shines by itself. */
  lamps: readonly Mesh[];
  /** Lamps in the rooms, for the light on what stands beside them. */
  cabinLamps: readonly CabinLamp[];
  /** Soft shade along its walls, while one walks inside. */
  shade?: FloorShade;
  setTheme(theme: ShipThemeId): void;
  dispose(): void;
}
/** The hinge of a fighter's hood. `metadata.shipHood` turns it, from 0, shut, to 1. */
function hoodNode(
  scene: Scene,
  parent: TransformNode,
  { hinge: [x, z], turn, door }: Hood,
  ox: number,
) {
  const node = new TransformNode("ship-hood", scene),
    [y, aft] = [z / TEXELS, ox - x],
    pose = (open: number, on: TransformNode = node) => {
      const by = open * turn,
        [c, s] = [Math.cos(by), Math.sin(by)];
      on.rotation.x = by;
      // About the hinge, not about the middle of the ship.
      on.position.set(0, y - (y * c - aft * s), aft - (y * s + aft * c));
    };
  node.parent = parent;
  node.metadata = { shipHood: { door, pose } satisfies ShipHood };
  return node;
}
export interface ShipHood {
  /** The door that it opens with. */
  door?: string;
  /** `on`: the hinge of another ship of this design. */
  pose(open: number, on?: TransformNode): void;
}
/** Its walls, floors and plates before anything is drawn. */
export function planShipStructure(
  scene: Scene,
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  view: "deck" | "flight",
  { theme = doc.theme, deck = 0 }: { theme?: ShipThemeId; deck?: number },
) {
  const whole = structureOfShip(
      { ...doc, theme },
      catalog,
      deck,
      view === "deck" ? STRUCTURE_CUT : undefined,
    ),
    input = {
      ...(view === "deck" ? whole : outsideOfStructure(whole)),
      cockpit: structureCockpit(scene) ?? whole.cockpit,
    };
  return {
    /** The same text means the same structure. */
    key: JSON.stringify(input),
    cockpit: input.cockpit,
    tallHold: input.tallHold,
    skylights: input.mounts.some(({ glazed }) => glazed),
    shade: () => floorShade(input),
    build: () => buildStructure(input),
  };
}
/** One view of a ship, in the ship's own frame (X starboard, Y up, Z aft). */
export function createShipStructure(
  scene: Scene,
  parent: TransformNode,
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  view: "deck" | "flight",
  options: {
    theme?: ShipThemeId;
    controls: Playback;
    decals?: readonly DecalPlacement[];
    deck?: number;
    /** Places where a hit took cells away. */
    holes?: readonly StructureHole[];
    /** `planShipStructure`, when it was built before. */
    built?: ReturnType<typeof buildStructure>;
    planned?: ReturnType<typeof planShipStructure>;
    /** Room batches share the floor shade of the deck shell. */
    roomOnly?: boolean;
    /** Its layers, when they were drawn before (`drawAhead`). */
    drawn?: DrawnLayers;
  },
): ShipStructureView {
  const origin = prefabOrigin(doc),
    [ox, oy] = origin,
    inside = view === "deck",
    { controls, deck = 0, holes } = options;
  let theme = options.theme ?? doc.theme;
  const plan =
      options.planned ??
      planShipStructure(scene, doc, catalog, view, { theme, deck }),
    built = options.built ?? plan.build(),
    parts = new Map<string, Part>();
  let current: StructureLayer | undefined;
  const kindOf = (layer: StructureLayer, slot: Slot): Kind =>
    slot === "emit_a" || slot === "emit_b"
      ? slot
      : layer.role === "glass"
        ? "glass"
        : layer.zone === "outside"
          ? "hull"
          : layer.part.startsWith("floor.")
            ? "floor"
            : "walls";
  drawLayers(
    built.layers,
    (layer) => {
      // Doors move: `doors.ts` draws them.
      if (layer.role === "leaf") return;
      current = layer;
      return {
        mesh({ slot, positions, normals, shades, uvs, indices }) {
          const kind = kindOf(current!, slot as Slot);
          const moves = !!current!.moves,
            key = moves ? `hood:${kind}` : kind;
          let part = parts.get(key);
          if (!part)
            parts.set(
              key,
              (part = {
                kind,
                moves,
                positions: [],
                normals: [],
                indices: [],
                shades: [],
                uvs: [],
                spans: [],
                ranges: [],
              }),
            );
          const first = part.positions.length / 3,
            { zone, run, part: name } = current!,
            object = `structure:${run ?? zone}`,
            role = ROLE[kind];
          if (part.ranges.at(-1)?.object !== object)
            part.ranges.push({
              object,
              role,
              from: part.indices.length,
              // The lining of the hull belongs to no run.
              inner: !!run && zone !== "outside",
            });
          part.spans.push({
            start: first,
            layer: { part: name, slot: current!.slot, zone },
            slot: slot as Slot,
            shade: 1,
          });
          for (let i = 0; i < positions.length; i += 3) {
            part.positions.push(
              oy - positions[i + 1]!,
              positions[i + 2]!,
              ox - positions[i]!,
            );
            part.normals.push(-normals[i + 1]!, normals[i + 2]!, -normals[i]!);
            part.shades.push(shades?.[i / 3] ?? 1);
            const j = (i / 3) * 2;
            part.uvs.push(uvs?.[j] ?? PLAIN_AT[0], uvs?.[j + 1] ?? PLAIN_AT[1]);
          }
          for (let i = 0; i < indices.length; i++)
            part.indices.push(first + indices[i]!);
        },
      };
    },
    holes,
    false,
    options.drawn,
  );

  const lamps = new Map<string, StructureLamp[]>();
  for (const lamp of built.lamps) {
    const list = lamps.get(lamp.zone);
    if (list) list.push(lamp);
    else lamps.set(lamp.zone, [lamp]);
  }
  const register = inside
      ? roomLightingIndex(
          doc.rooms.filter((r) => r.deck === deck),
          origin,
        )
      : undefined,
    materials: PBRMaterial[] = [],
    material = (name: string, family: SurfaceFamily) => {
      const m = structureMaterial(scene, name, family);
      materials.push(m);
      return m;
    };
  const paint = material("structure", "plastic-light");
  paint.albedoColor.set(1, 1, 1);
  new ShipFinishes(paint);
  const skin = shipSkinOptions(scene).off ? undefined : new ShipSkin(paint);
  const lampOf = (slot: "emit_a" | "emit_b") => {
      const m = structureLamp(scene, slot);
      materials.push(m);
      return m;
    },
    made: { mesh: Mesh; kind: Kind; part: Part }[] = [];
  let glass: PBRMaterial | undefined;
  const hinge = built.hood && hoodNode(scene, parent, built.hood, ox);
  for (const [name, part] of parts) {
    const { kind } = part,
      data = new VertexData(),
      vertices = part.positions.length / 3;
    data.positions = Float32Array.from(part.positions);
    data.normals = Float32Array.from(part.normals);
    data.indices =
      vertices < 65_536
        ? Uint16Array.from(part.indices)
        : Uint32Array.from(part.indices);
    const mesh = createCompactMesh(
      `ship-structure:${doc.id}:${view}:${name}`,
      scene,
      data,
    );
    mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
    mesh.parent = part.moves && hinge ? hinge : parent;
    mesh.isPickable = false;
    const key = `structure:${kind}`,
      placementRanges = part.ranges.map(({ object, role, from, inner }, i) => ({
        object,
        piece: `hull.${key}`,
        role,
        ...(inner && { inner }),
        indexStart: from,
        indexCount: (part.ranges[i + 1]?.from ?? part.indices.length) - from,
      }));
    mesh.metadata = {
      shipStructure: kind,
      ...(kind.startsWith("emit") && { haloGain: HALO }),
      // Below the cut one stands in the room: its light, not the sun.
      ...(inside && { sheltered: true }),
      authoredStudy: { materialKey: key, placementRanges },
      roleRanges: placementRanges.map((r) => ({
        role: r.role,
        first: r.indexStart,
        count: r.indexCount,
      })),
    };
    setMeshRole(mesh, ROLE[kind]);
    if (kind === "emit_a" || kind === "emit_b") {
      const m = lampOf(kind);
      mesh.material = m;
      if (register) {
        bindCabinLens(mesh, m, controls, theme);
        register(mesh);
      }
    } else if (kind === "glass") {
      glass ??= material("glass_structure", "glass");
      glass.backFaceCulling = !inside;
      mesh.material = glass;
    } else {
      mesh.material = paint;
      if (skin)
        mesh.setVerticesData("shipSkin", Float32Array.from(part.uvs), false, 2);
      if (register && kind !== "hull") {
        bindCabinBounce(mesh, paint, controls, [], []);
        mesh.setVerticesData(
          "cabinWeights",
          cabinWeights(part, kind === "floor", lamps, origin),
          true,
          4,
        );
        register(mesh);
      }
    }
    made.push({ mesh, kind, part });
  }
  function setTheme(next: ShipThemeId) {
    theme = next;
    const {
        hull,
        rooms,
        slate,
        deep,
        floor,
        pane,
        parts: other,
      } = shipStructurePaint(theme),
      { emit_a, emit_b } = SHIP_THEMES[theme].slots;
    skin?.dark.splice(0, 3, ...hull.dark.map((v) => v + 0.008));
    skin?.second.splice(0, 3, ...hull.accent);
    tintCabinBounce(paint, emit_b.colour, emit_a.colour);
    for (const { mesh, kind, part } of made) {
      if (kind === "emit_a" || kind === "emit_b") {
        const m = mesh.material as PBRMaterial;
        m.emissiveColor = Color3.FromArray(
          (kind === "emit_a" ? emit_a : emit_b).colour,
        );
        if (inside) tintCabinBounce(m, emit_b.colour, emit_a.colour);
        continue;
      }
      if (kind === "glass") {
        glass!.albedoColor.copyFromFloats(
          ...(inside ? pane.colour : hull.glass),
        );
        if (!inside && (plan.cockpit || plan.tallHold || plan.skylights)) {
          // One sees the lamps and the desks behind it; higher up more of the sky.
          const rgba = new Float32Array(part.shades.length * 4);
          part.spans.forEach(({ start, layer }, i) => {
            const end = part.spans[i + 1]?.start ?? part.shades.length,
              streak = layer.part.startsWith("nose.glint");
            for (let v = start; v < end; v++) {
              const up = Math.min(
                  1,
                  Math.max(0, part.positions[v * 3 + 1]! / 1.6 - 0.7),
                ),
                light =
                  layer.part === "sky.pane"
                    ? 0.6
                    : streak || layer.part === "sky.sheen"
                      ? 9
                      : 0.3 + 2.4 * up * up,
                // The first two corners of its face lie at its start.
                middle = (v - start) % 4 < 2 === layer.part.endsWith("out"),
                alpha =
                  FLAT_GLASS[layer.part] ??
                  (streak
                    ? middle
                      ? 0.1 + 0.16 * up
                      : 0
                    : 0.12 + 0.4 * up * up);
              rgba.set([light, light, light, alpha], v * 4);
            }
          });
          setCompactColors(mesh, rgba);
          mesh.hasVertexAlpha = true;
          glass!.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
        }
        if (inside) {
          glass!.emissiveColor.copyFromFloats(...pane.shine);
          glass!.alpha = pane.alpha;
          glass!.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
        }
        continue;
      }
      const vertices = part.positions.length / 3,
        colours = new Float32Array(vertices * 4);
      part.spans.forEach(({ start, layer, slot }, i) => {
        const own = slot === layer.slot ? other[layer.part] : undefined,
          worn = own?.[0] ?? slot,
          [r, g, b] =
            layer.part === "floor.field"
              ? floor
              : layer.part === "floor.mark"
                ? MARK
                : layer.part === "floor.band"
                  ? BAND
                  : layer.part === "wall.leaf"
                    ? LEAF
                    : !own && layer.zone === "outside" && BEAM.test(layer.part)
                      ? slate
                      : !own &&
                          layer.zone === "outside" &&
                          DEEP.test(layer.part)
                        ? deep
                        : (layer.zone === "outside" ? hull : rooms)[worn],
          alpha = finishAlpha(finishRow(FINISH[worn])),
          end = part.spans[i + 1]?.start ?? vertices;
        for (let v = start; v < end; v++) {
          const shade = part.shades[v]! * (own?.[1] ?? 1);
          colours.set([r * shade, g * shade, b * shade, alpha], v * 4);
        }
      });
      setCompactColors(mesh, colours);
      // The fourth channel names the finish.
      mesh.hasVertexAlpha = false;
    }
  }
  setTheme(theme);
  return {
    decals: options.decals ? structureDecals(built) : [],
    meshes: made.map(({ mesh }) => mesh),
    lamps: made
      .filter(({ kind }) => kind === "emit_a" || kind === "emit_b")
      .map(({ mesh }) => mesh),
    cabinLamps: built.lamps
      .filter(({ zone }) => zone !== "outside")
      .map(({ at: [x, y, z], slot }) => ({
        x: oy - y,
        y: z,
        z: ox - x,
        channel: slot,
        power: 1,
      })),
    ...(inside && !options.roomOnly && { shade: plan.shade() }),
    setTheme,
    dispose() {
      for (const { mesh } of made) mesh.dispose();
      hinge?.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
