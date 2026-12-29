/**
 * (#2969) The solid parts of one ship in the one material. It hands out the numbers that the corners of its meshes carry,
 * one copy of the material for each group of lamps, and keeps how each part is doing.
 */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import {
  SURFACE_MATERIALS,
  surfaceRow,
} from "@sidereal/content/surface-materials";
import { shipSurface, structureSurface } from "@sidereal/content/surface-parts";
import { applySurfaceFinish } from "../molded-plastic";
import type { Playback } from "../orbital-motion";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "../pbr-light-budget";
import {
  putKeys,
  putSurface,
  SurfaceBatch,
  type SurfaceShape,
} from "./surface-batch";
import { joinLamps } from "./lamp-batch";
import { surfaceOf } from "./open-surfaces";
import type { BurntPlace, SurfaceState } from "./surface-plugin";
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
  /** The parts of the ship in it. */
  parts: ReadonlySet<string>;
  /** How the light of the room is worked into its corners: like cloth, like painted fittings, or not at all. */
  light: "fabric_blue" | "primary" | "solid";
}

/** Parts of a ship that something can happen to: each device, and what stands in one room. */
export const shipPart = (object: string, room?: string | null) => {
  const device = /^(?:mount|propulsion|core):(.+)$/.exec(object)?.[1];
  return device ? `mount:${device}` : `room:${(room ?? "").toLowerCase()}`;
};
export interface ShipRooms {
  /** The room that a placed object stands in. */
  of(object: string): string | null | undefined;
  /** What kind of room it is, when its name does not say so. */
  kind?(room: string): string | undefined;
}
/** Height of the main deck in a ship's own metres: boots and carts leave their marks above it. */
const DECK = 3 / 16;

export class ShipSurfaces {
  private readonly parts = new Map<string, number>();
  /** Parts of batches that are no mesh yet. */
  private readonly building = new Set<ReadonlySet<string>>();
  private readonly materials = new Map<string, PBRMaterial>();
  /** How many hold each of those: a mesh, a batch that is no mesh yet, or the floors and walls of a room. */
  private readonly wearers = new Map<PBRMaterial, number>();
  private readonly lost = new Map<string, number>();
  private closed = false;
  private users = 1;
  private constructor(
    private readonly system: SurfaceSystem,
    /** Its own row of the palette. */
    readonly paint: number,
    private rooms: ShipRooms,
  ) {}
  /** Nothing when the scene has no places left: that ship keeps the materials of today. */
  static open(system: SurfaceSystem | undefined, rooms: ShipRooms) {
    const paint = system?.store.takePaint();
    if (!system || paint === undefined) return undefined;
    system.store.place(paint, DECK);
    return new ShipSurfaces(system, paint, rooms);
  }
  /** For another view of the same ship that keeps some of its meshes. Each of them lets go of it once. */
  share(rooms: ShipRooms) {
    this.users++;
    this.rooms = rooms;
    return this;
  }
  /** Everything that can have a state of its own. */
  get names() {
    return [...this.parts.keys()];
  }
  get store() {
    return this.system.store;
  }
  private part(name: string) {
    let at = this.parts.get(name);
    if (at === undefined) {
      at = this.system.store.takePart();
      this.parts.set(name, at);
    }
    return at;
  }
  private colours(colour: RGB, raised: boolean) {
    const { store } = this.system,
      first = store.nearest(this.paint, colour);
    // Grips are a little paler than their plate, tone in tone.
    return [
      first,
      raised
        ? store.nearest(
            this.paint,
            colour.map((x) => x * 1.14 + 0.006),
          )
        : first,
    ] as const;
  }
  /** `wears`: what `material` gave for this batch. It is let go with the mesh. */
  start(light: SurfaceMesh["light"] = "solid", wears?: PBRMaterial) {
    const spans: Span[] = [],
      batch = new SurfaceBatch(),
      parts = new Set<string>();
    this.building.add(parts);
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
          room = this.rooms.of(object),
          material = surfaceRow(
            shipSurface(piece, paint, of.family, this.kind(room)),
          ),
          raised = SURFACE_MATERIALS[material]!.second === "raised",
          [first, second] = this.colours(colour, raised),
          name = shipPart(object, room),
          at = batch.add(shape, matrix, {
            ...{
              paint: this.paint,
              material,
              first,
              second,
              part: this.part(name),
            },
          });
        parts.add(name);
        spans.push({ start: at.corner, name: paint, piece, colour, raised });
        return at.index;
      },
      mesh: (name: string): Mesh => {
        const { mesh, keys } = batch.mesh(name, this.system.store.scene);
        mesh.metadata = {
          surface: {
            ...{ ship: this, spans, keys, parts, light },
          } satisfies SurfaceMesh,
        };
        this.building.delete(parts);
        if (wears)
          mesh.onDisposeObservable.addOnce(() => this.freeMaterial(wears));
        return mesh;
      },
      /** No mesh comes of it, as when the player left before the room was there. Its places go with the view. */
      drop: () => {
        if (this.building.delete(parts) && wears) this.freeMaterial(wears);
      },
    };
  }
  private kind(room: string | null | undefined) {
    return room && this.rooms.kind ? this.rooms.kind(room) : room;
  }
  /** Floors and walls built from layers: their paint stays in the corners, so a theme colours them as today. */
  layered(
    mesh: Mesh,
    {
      spans,
      borders,
      edges,
    }: {
      spans: readonly {
        start: number;
        slot: string;
        layer: { part: string; zone: string };
      }[];
      borders: Uint16Array;
      edges: Uint8Array;
    },
  ) {
    const corners = edges.length,
      names = new Set<string>(),
      keys = new Uint8Array(corners * 4),
      parts = new Uint16Array(corners * 2);
    spans.forEach(({ start, slot, layer: { part, zone } }, i) => {
      const end = spans[i + 1]?.start ?? corners,
        material = surfaceRow(structureSurface(part, slot, this.kind(zone))),
        name = shipPart("", zone),
        own = this.part(name);
      names.add(name);
      for (let at = start; at < end; at++) {
        keys[at * 4] = material;
        keys[at * 4 + 3] = edges[at]!;
        parts[at * 2] = own;
        parts[at * 2 + 1] = this.paint;
      }
    });
    putSurface(mesh, keys, parts, borders);
    mesh.metadata = {
      ...mesh.metadata,
      surface: {
        ...{ ship: this, spans: [], keys, parts: names, light: "solid" },
      } satisfies SurfaceMesh,
    };
  }
  /** One copy for each group of lamps: Babylon works a material out anew when its lamps change from draw to draw. A room
   * that is built again has lamps of its own, so whoever asks for one lets go of it (`freeMaterial`). */
  material(
    lamps: string,
    like: Pick<PBRMaterial, "backFaceCulling" | "twoSidedLighting">,
    skin?: (material: PBRMaterial) => unknown,
  ) {
    const key = JSON.stringify([
      ...[lamps, !!skin],
      ...[like.backFaceCulling, like.twoSidedLighting],
    ]);
    let m = this.materials.get(key);
    if (!m) {
      m = this.system.make(skin);
      m.backFaceCulling = like.backFaceCulling;
      m.twoSidedLighting = like.twoSidedLighting;
      setPbrLightBudget(m, GAME_PBR_LIGHT_LIMIT);
      this.materials.set(key, m);
    }
    return this.worn(m);
  }
  /** The same for its lamps: they shine by the palette (`shine`), and mirror nothing of the studio in a room. */
  lampMaterial(family: string, like: PBRMaterial) {
    const key = "lamps:" + family;
    let m = this.materials.get(key);
    if (!m) {
      m = this.system.make();
      m.name = "surface:lamps";
      applySurfaceFinish(m, "emissive");
      m.environmentIntensity = like.environmentIntensity;
      m.backFaceCulling = like.backFaceCulling;
      m.twoSidedLighting = like.twoSidedLighting;
      setPbrLightBudget(m, GAME_PBR_LIGHT_LIMIT);
      this.materials.set(key, m);
    }
    return this.worn(m);
  }
  private worn(m: PBRMaterial) {
    this.wearers.set(m, (this.wearers.get(m) ?? 0) + 1);
    return m;
  }
  freeMaterial(m: PBRMaterial) {
    const left = (this.wearers.get(m) ?? 0) - 1;
    if (left > 0) return void this.wearers.set(m, left);
    // A ship that is gone has taken them all with it.
    if (!this.wearers.delete(m)) return;
    for (const [key, one] of this.materials)
      if (one === m) this.materials.delete(key);
    m.dispose(false, false);
  }
  /** A place for one lamp, and back. */
  lamp() {
    return this.closed ? undefined : this.store.takeLamp(this.paint);
  }
  freeLamp(at: number) {
    // Its row may be another ship's by now.
    if (!this.closed) this.store.freeLamp(this.paint, at);
  }
  shine(at: number, look: ArrayLike<number>) {
    if (!this.closed) this.store.shine(this.paint, at, look);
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
  /** The paint of each corner, for whoever draws a part by itself. Nothing where the corners carry their own. */
  paintOf({ spans, keys }: SurfaceMesh) {
    if (!spans.length) return undefined;
    const paint = new Float32Array(keys.length);
    for (let at = 0; at < keys.length; at += 4)
      paint.set(this.store.colourAt(this.paint, keys[at + 1]!), at);
    return paint;
  }
  /** What happened to a part, from what the server says about it. Nothing: it looks new again. */
  state(name: string, state: Partial<SurfaceState> = {}) {
    const at = this.parts.get(name);
    if (at === undefined || this.closed) return;
    this.system.store.set(at, state);
    this.system.store.send();
  }
  /** Lost share of the health of each device, 0 to 1. A device that is not in the list is whole. */
  damage(lost: ReadonlyMap<string, number>) {
    for (const name of this.parts.keys()) {
      if (!name.startsWith("mount:")) continue;
      const now = lost.get(name) ?? 0;
      if (now === (this.lost.get(name) ?? 0)) continue;
      this.lost.set(name, now);
      this.state(name, wounds(now));
    }
  }
  /** The lamps among these meshes that stand still, in one mesh or a few. */
  joinLamps(...of: [readonly AbstractMesh[], Playback?]) {
    return joinLamps(this, ...of);
  }
  /** One of its views is gone: the places of parts that no mesh has any more are free for others. */
  private tidy() {
    const used = [...this.building];
    for (const mesh of this.system.store.scene.meshes) {
      const surface = surfaceOf(mesh);
      if (surface?.ship === this) used.push(surface.parts);
    }
    for (const [name, at] of this.parts) {
      if (used.some((names) => names.has(name))) continue;
      this.system.store.freePart(at);
      this.parts.delete(name);
      this.lost.delete(name);
    }
  }
  /** Where fire was. An empty list: clean again. */
  burn(places: readonly BurntPlace[]) {
    if (this.closed) return;
    this.system.store.burn(this.paint, places);
    this.system.store.send();
  }
  dispose() {
    if (this.closed) return;
    if (--this.users) return this.tidy();
    this.closed = true;
    for (const m of this.materials.values()) m.dispose(false, false);
    this.wearers.clear();
    for (const at of this.parts.values()) this.system.store.freePart(at);
    this.system.store.freePaint(this.paint);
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
