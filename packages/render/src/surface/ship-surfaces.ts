/**
 * (#2969) The solid parts of one ship in the one material. It hands out the numbers that the corners of its meshes carry,
 * one copy of the material for each group of lamps, and keeps how each part is doing.
 */
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import {
  SURFACE_MATERIALS,
  surfaceRow,
} from "@sidereal/content/surface-materials";
import { shipSurface } from "@sidereal/content/surface-parts";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "../pbr-light-budget";
import { putKeys, SurfaceBatch, type SurfaceShape } from "./surface-batch";
import type { SurfaceState } from "./surface-plugin";
import type { SurfaceSystem } from "./surface-system";

type RGB = readonly number[];
interface Span {
  /** Its first corner. */
  start: number;
  /** Paint and model, for whoever looks up a colour. */
  name: string;
  piece: string;
  colour: RGB;
  raised: boolean;
}
/** Kept on `mesh.metadata.surface`. */
export interface SurfaceMesh {
  ship: ShipSurfaces;
  spans: readonly Span[];
  keys: Uint8Array;
  /** How the light of the room is worked into its corners: like cloth, like painted fittings, or not at all. */
  light: "fabric_blue" | "primary" | "solid";
}
export const surfaceOf = (mesh: { metadata: unknown }) =>
  (mesh.metadata as { surface?: SurfaceMesh } | null)?.surface;

/** Parts of a ship that something can happen to: each device, and what stands in one room. */
export const shipPart = (object: string, room?: string | null) => {
  const device = /^(?:mount|propulsion|core):(.+)$/.exec(object)?.[1];
  return device ? `mount:${device}` : `room:${(room ?? "").toLowerCase()}`;
};
/** So many parts are kept for one ship. The largest has some 90 devices and rooms. */
const SHIP_PARTS = 192;

export class ShipSurfaces {
  private readonly parts = new Map<string, number>();
  private readonly materials = new Map<string, PBRMaterial>();
  private readonly states = new Map<string, Partial<SurfaceState>>();
  private closed = false;
  private constructor(
    private readonly system: SurfaceSystem,
    private readonly first: number,
    /** Room of a placed object. */
    private readonly roomOf: (object: string) => string | null | undefined,
  ) {}
  /** Nothing when the scene has no places left: that ship keeps the materials of today. */
  static open(
    system: SurfaceSystem | undefined,
    roomOf: (object: string) => string | null | undefined,
  ) {
    // A ship has some 40 colours; leave room for those of another theme.
    if (!system || system.store.coloursLeft < 80) return undefined;
    const first = system.store.takeParts(SHIP_PARTS);
    return first === undefined
      ? undefined
      : new ShipSurfaces(system, first, roomOf);
  }
  /** Everything that can have a state of its own. */
  get names() {
    return [...this.parts.keys()];
  }
  get store() {
    return this.system.store;
  }
  private part(object: string) {
    const name = shipPart(object, this.roomOf(object));
    let at = this.parts.get(name);
    if (at === undefined) {
      // Whoever comes after the last place shares it.
      at = this.first + Math.min(this.parts.size, SHIP_PARTS - 1);
      this.parts.set(name, at);
    }
    return at;
  }
  private colours(colour: RGB, raised: boolean) {
    const { store } = this.system,
      first = store.nearest(colour);
    // Grips are a little paler than their plate, tone in tone.
    return [
      first,
      raised ? store.nearest(colour.map((x) => x * 1.14 + 0.006)) : first,
    ] as const;
  }
  start(light: SurfaceMesh["light"] = "solid") {
    const spans: Span[] = [],
      batch = new SurfaceBatch();
    return {
      add: (
        shape: SurfaceShape,
        matrix: ArrayLike<number>,
        of: {
          object: string;
          piece: string;
          paint: string;
          family: string;
          colour: RGB;
        },
      ) => {
        const { object, piece, paint, colour } = of,
          material = surfaceRow(
            shipSurface(piece, paint, of.family, this.roomOf(object)),
          ),
          raised = SURFACE_MATERIALS[material]!.second === "raised",
          [first, second] = this.colours(colour, raised),
          at = batch.add(shape, matrix, {
            ...{ material, first, second, part: this.part(object) },
          });
        spans.push({ start: at.corner, name: paint, piece, colour, raised });
        return at.index;
      },
      mesh: (name: string): Mesh => {
        const { mesh, keys } = batch.mesh(name, this.system.store.scene);
        mesh.metadata = {
          surface: { ship: this, spans, keys, light } satisfies SurfaceMesh,
        };
        return mesh;
      },
    };
  }
  /** One copy for each group of lamps: Babylon works a material out anew when its lamps change from draw to draw. */
  material(lamps: string, like: PBRMaterial) {
    const key = JSON.stringify([
      lamps,
      like.backFaceCulling,
      like.twoSidedLighting,
    ]);
    let m = this.materials.get(key);
    if (!m) {
      m = this.system.make();
      m.backFaceCulling = like.backFaceCulling;
      m.twoSidedLighting = like.twoSidedLighting;
      setPbrLightBudget(m, GAME_PBR_LIGHT_LIMIT);
      this.materials.set(key, m);
    }
    return m;
  }
  /** Other colours for the paints of a mesh, four bytes a corner. */
  tint(
    mesh: Mesh,
    colourOf: (name: string, piece?: string) => RGB | undefined,
  ) {
    const { spans, keys } = surfaceOf(mesh)!;
    let changed = false;
    spans.forEach(({ start, name, piece, colour, raised }, i) => {
      const end = spans[i + 1]?.start ?? keys.length / 4,
        [first, second] = this.colours(colourOf(name, piece) ?? colour, raised);
      if (keys[start * 4 + 1] === first && keys[start * 4 + 2] === second)
        return;
      changed = true;
      for (let at = start * 4; at < end * 4; at += 4) {
        keys[at + 1] = first;
        keys[at + 2] = second;
      }
    });
    if (changed) putKeys(mesh, keys);
    this.system.store.send();
  }
  /** What happened to a part, from what the server says about it. Nothing: it looks new again. */
  state(name: string, state: Partial<SurfaceState> = {}) {
    const at = this.parts.get(name);
    if (at === undefined || this.closed) return;
    this.states.set(name, state);
    this.system.store.set(at, state);
    this.system.store.send();
  }
  /** Lost share of the health of each device, 0 to 1. A device that is not in the list is whole. */
  damage(lost: ReadonlyMap<string, number>) {
    for (const name of this.parts.keys()) {
      if (!name.startsWith("mount:")) continue;
      const hit = lost.get(name) ?? 0,
        before = this.states.get(name)?.hit ?? 0;
      if (hit !== before) this.state(name, wounds(hit));
    }
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const m of this.materials.values()) m.dispose(false, false);
    this.system.store.freeParts(this.first, SHIP_PARTS);
  }
}

/** The look of a loss of health. The first scratches are plain at once; at the end it is black. */
export const wounds = (lost: number): Partial<SurfaceState> =>
  lost > 0
    ? {
        hit: Math.min(1, 0.25 + 0.75 * lost),
        burnt: Math.max(0, lost - 0.35) * 1.4,
        worn: 0.3 * lost,
      }
    : {};
