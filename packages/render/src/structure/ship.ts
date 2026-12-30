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
  deriveInterior,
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
  type BuiltStructure,
} from "@sidereal/sim/structure/build";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import { floorShade, type FloorShade } from "./floor-shade";
import type { Hood } from "@sidereal/sim/structure/hood";
import { TEXELS, type StructureSlot } from "@sidereal/sim/structure/layers";
import type { DecalPlacement } from "@sidereal/sim/ship-dresser";
import { createCompactMesh, setCompactColors } from "../compact-geometry";
import type { Playback } from "../orbital-motion";
import { applySurfaceFinish, type SurfaceFamily } from "../molded-plastic";
import { setMeshRole } from "../mesh-roles";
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
import type { DrawnLayers, StructureHole } from "./draw";
import {
  shipBuffers,
  ROLE,
  type Kind,
  type ShipBuffers,
  type ShipPart,
} from "./ship-buffers";
import { surfacesWanted, surfaceTier } from "../surface/open-surfaces";
import { deviceQuality } from "../render-quality";
import type { ShipSurfaces } from "../surface/ship-surfaces";
import { deckLampWalls } from "../lamp-walls";
import { prepareStructure } from "./work";
export { cabinWeight } from "./ship-buffers";
import { ShipSkin, shipSkinOptions } from "./skin";

import { STRUCTURE_CUT, structureCockpit } from "./switch";
import { deckParts } from "./doorway";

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
const PREWARM_LIMIT = 4;
const builtCache = new Map<string, BuiltStructure>();
const builtPending = new Map<string, Promise<BuiltStructure | undefined>>();
const buffersCache = new Map<string, ShipBuffers>();
const buffersPending = new Map<string, Promise<ShipBuffers | undefined>>();

function rememberBounded<V>(map: Map<string, V>, key: string, value: V) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > PREWARM_LIMIT) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

/** Pre-build the ship's deck structure and flight mesh buffers off the main
 * thread in a one-shot worker while idle on the character screen so entering
 * after the departure beam hits warm buffers immediately. */
export function warmShipStructure(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  deck = 0,
): void {
  if (typeof Worker === "undefined") return;
  const whole = structureOfShip(doc, catalog, deck, STRUCTURE_CUT);
  const deckWalls = deckLampWalls(
    deriveInterior(doc, deck, catalog),
    prefabOrigin(doc),
  );
  const flightWhole = structureOfShip(doc, catalog, deck, undefined);
  const flightInput = {
    ...outsideOfStructure(flightWhole),
    cockpit: flightWhole.cockpit,
  };
  const deckInput = { ...whole, cockpit: whole.cockpit };
  const deckKey = JSON.stringify(deckInput);
  const deckSurfaces = surfacesWanted(
    undefined,
    surfaceTier(deviceQuality().preset),
  );
  const deckBufKey = `${deckKey}|1|1|${deckSurfaces ? 1 : 0}`;
  const flightKey = `${JSON.stringify(flightInput)}|0|1|0`;
  const needDeckBuf =
    !buffersCache.has(deckBufKey) && !buffersPending.has(deckBufKey);
  const needFlight =
    !buffersCache.has(flightKey) && !buffersPending.has(flightKey);
  if (!needDeckBuf && !needFlight) return;
  let worker: Worker;
  try {
    worker = new Worker(new URL("./work-thread.ts", import.meta.url), {
      type: "module",
    });
  } catch {
    return;
  }
  const waiters = new Map<number, (value: unknown) => void>();
  let settled = false;
  const close = () => {
    if (settled) return;
    settled = true;
    worker.terminate();
    for (const done of waiters.values()) done(undefined);
    waiters.clear();
  };
  worker.onmessage = ({
    data,
  }: MessageEvent<{ id: number; value?: unknown }>) => {
    const done = waiters.get(data.id);
    if (!done) return;
    waiters.delete(data.id);
    done(data.value);
    if (waiters.size === 0) close();
  };
  worker.onerror = worker.onmessageerror = close;
  let seq = 0;
  const run = <T>(
    request: import("./work").Request,
    extract: (v: unknown) => T | undefined,
  ) =>
    new Promise<T | undefined>((resolve) => {
      const id = ++seq;
      waiters.set(id, (v) => resolve(extract(v)));
      try {
        worker.postMessage({ id, request });
      } catch {
        close();
      }
    });
  if (needDeckBuf) {
    const task = run(
      {
        kind: "ship",
        task: {
          source: deckInput,
          walls: deckWalls,
          inside: true,
          origin: prefabOrigin(doc),
          decals: true,
          surfaces: deckSurfaces,
        },
      },
      (v) => (v as { ship?: ShipBuffers } | undefined)?.ship,
    ).then((ship) => {
      buffersPending.delete(deckBufKey);
      if (ship) rememberBounded(buffersCache, deckBufKey, ship);
      return ship;
    });
    buffersPending.set(deckBufKey, task);
  }
  if (needFlight) {
    const task = run(
      {
        kind: "ship",
        task: {
          source: flightInput,
          walls: [],
          inside: false,
          origin: prefabOrigin(doc),
          decals: true,
          surfaces: false,
        },
      },
      (v) => (v as { ship?: ShipBuffers } | undefined)?.ship,
    ).then((ship) => {
      buffersPending.delete(flightKey);
      if (ship) rememberBounded(buffersCache, flightKey, ship);
      return ship;
    });
    buffersPending.set(flightKey, task);
  }
}

/** Its walls, floors and plates before anything is drawn. */
export function planShipStructure(
  scene: Scene,
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  view: "deck" | "flight",
  { theme = doc.theme, deck = 0 }: { theme?: ShipThemeId; deck?: number },
) {
  const walls =
    view === "deck"
      ? deckLampWalls(deriveInterior(doc, deck, catalog), prefabOrigin(doc))
      : [];
  const whole = structureOfShip(
      { ...doc, theme },
      catalog,
      deck,
      view === "deck" ? STRUCTURE_CUT : undefined,
    ),
    input = {
      ...(view === "deck" ? whole : outsideOfStructure(whole)),
      cockpit: structureCockpit(scene) ?? whole.cockpit,
    },
    key = JSON.stringify(input);
  return {
    walls,
    /** The same text means the same structure. */
    key,
    cockpit: input.cockpit,
    tallHold: input.tallHold,
    skylights: input.mounts.some(({ glazed }) => glazed),
    shade: () => floorShade(input),
    build: () => builtCache.get(key) ?? buildStructure(input),
    buildAhead: async () =>
      builtCache.get(key) ??
      (await builtPending.get(key)) ??
      (await prepareStructure(scene, { kind: "plan", input }))?.built ??
      buildStructure(input),
    prepare: async (
      batch?: ReturnType<typeof buildStructure>,
      decals = true,
      surfaces = false,
    ) => {
      if (!batch) {
        const bKey = `${key}|${view === "deck" ? 1 : 0}|${decals ? 1 : 0}|${surfaces ? 1 : 0}`;
        const hit = buffersCache.get(bKey) ?? (await buffersPending.get(bKey));
        if (hit) return hit;
      }
      return (
        await prepareStructure(scene, {
          kind: "ship",
          task: {
            source: batch ?? input,
            walls,
            inside: view === "deck",
            origin: prefabOrigin(doc),
            decals,
            surfaces,
          },
        })
      )?.ship;
    },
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
    prepared?: ShipBuffers;
    /** Floors and walls in the one surface material (#2969). */
    surfaces?: ShipSurfaces;
    /** Name of the group of lamps that shines on this batch. */
    lampGroup?: string;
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
    built =
      options.prepared ??
      shipBuffers(
        {
          source: options.built ?? plan.build(),
          walls: plan.walls,
          origin,
          inside,
          decals: !!options.decals,
          surfaces: !!options.surfaces,
        },
        holes,
        options.drawn,
      ),
    parts = built.parts;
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
  /** For the floors and walls inside, when the one surface material is on. */
  const plates = options.surfaces?.material(
      `structure:${options.lampGroup ?? ""}`,
      paint,
      (m) => !shipSkinOptions(scene).off && new ShipSkin(m),
    ),
    worn = plates && (plates.pluginManager?.getPlugin("ShipSkin") as ShipSkin);
  const lampOf = (slot: "emit_a" | "emit_b") => {
      const m = structureLamp(scene, slot);
      materials.push(m);
      return m;
    },
    made: { mesh: Mesh; kind: Kind; part: ShipPart }[] = [];
  let glass: PBRMaterial | undefined;
  const hinge = built.hood && hoodNode(scene, parent, built.hood, ox);
  for (const [name, part] of parts) {
    const { kind } = part,
      data = new VertexData();
    data.positions = part.positions;
    data.normals = part.normals;
    data.indices = part.indices;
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
      const own =
        plates && part.borders && part.edges
          ? (options.surfaces!.layered(mesh, {
              ...{ spans: part.spans, borders: part.borders },
              edges: part.edges,
            }),
            plates)
          : paint;
      mesh.material = own;
      if (skin) mesh.setVerticesData("shipSkin", part.uvs, false, 2);
      if (register && kind !== "hull") {
        bindCabinBounce(mesh, own, controls, [], []);
        mesh.setVerticesData("cabinWeights", part.weights!, true, 4);
        register(mesh);
      }
    }
    if (inside && deck === 0 && (kind === "floor" || kind === "walls"))
      deckParts.set(mesh, { doc, catalog, part });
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
    for (const on of [skin, worn]) {
      on?.dark.splice(0, 3, ...hull.dark.map((v) => v + 0.008));
      on?.second.splice(0, 3, ...hull.accent);
    }
    for (const m of [paint, plates])
      if (m) tintCabinBounce(m, emit_b.colour, emit_a.colour);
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
    decals: built.decals,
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
      if (plates) options.surfaces!.freeMaterial(plates);
    },
  };
}
