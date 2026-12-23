/**
 * The covers fitted over the outside parts of a ship (content `ship-covers`): engine hoods, radiator
 * doors, thruster shutters and dish hoods. A layer of its own over the finished ship, so that fitting
 * one or taking it off never builds the ship again. Each cover sits in the frame of its part.
 */
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { coverKindOf, readShipCovers } from "@sidereal/content/ship-covers";
import { hullPaint } from "@sidereal/content/ship-hull-paint";
import {
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { dressShip } from "@sidereal/sim/ship-dresser";
import { assetSha256 } from "../asset-digest";
import { setMeshRole } from "../mesh-roles";
import { MOLDED_FINISH_KEY } from "../molded-plastic";
import {
  authoredTemplatePropulsion,
  type TemplatePropulsionInstance,
} from "./authored-template-propulsion";
import { fleetBytes } from "./fleet-components";
import { coatingUV, orbitalSurface } from "./orbital-surface";
import fleet from "./orbital-kit.json";
import manifest from "./part-covers.json";
import { shipBatchesEnabled, tintShipPaint } from "./ship-palette";
import {
  authoredThemeSlot,
  loadAuthoredStudy,
} from "./wayfarer-authored-study";

const pins = new Map(manifest.pieces.map((pin) => [pin.part, pin]));
export const shipCoverUrl = (part: string) =>
  `/assets/ship-components/${manifest.revision}/${part}.glb`;

const cache = new Map<string, Promise<Uint8Array>>();
function coverBytes(part: string) {
  let pending = cache.get(part);
  if (!pending) {
    pending = (async () => {
      const response = await fetch(shipCoverUrl(part));
      if (!response.ok) throw Error(`Ship cover unavailable: ${part}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if ((await assetSha256(bytes)) !== pins.get(part)!.sha256)
        throw Error(`Ship cover digest mismatch: ${part}`);
      return bytes;
    })().catch((error) => {
      cache.delete(part);
      throw error;
    });
    cache.set(part, pending);
  }
  return pending;
}

/** Where the covers of these kinds sit on a ship, and the models that they need. */
export async function placeShipCovers(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  kinds: string,
) {
  const wanted = new Set<string>(readShipCovers(kinds));
  const dressed = dressShip(doc, { catalog });
  const components = dressed.components.filter(
    ({ component }) =>
      pins.has(component) && wanted.has(coverKindOf(component) ?? ""),
  );
  const parts = [...new Set(components.map(({ component }) => component))];
  const kit = new Map<
    string,
    { sha256: string; triangles: number; bytes: Uint8Array }
  >(
    (
      await Promise.all(
        parts.map(async (part) => {
          const { sha256, triangles } = pins.get(part)!;
          const model = { sha256, triangles, bytes: await coverBytes(part) };
          return [
            [`drive.${part}`, model],
            [`module.${part}`, model],
          ] as const;
        }),
      )
    ).flat(),
  );
  const plan = authoredTemplatePropulsion(
    { ...dressed, components },
    new Map(),
    catalog,
    kit,
    true,
  );
  return { ...plan, kit };
}

export interface ShipCovers {
  /** `engines,dishes` as the server sends it. Says if the ship looks different since the last call. */
  set(kinds: string): boolean;
  setView(view: "deck" | "flight"): void;
  setEnabled(enabled: boolean): void;
  meshes(): readonly Mesh[];
  dispose(): void;
}

export function createShipCovers(
  scene: Scene,
  root: TransformNode,
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  options: {
    view?: "deck" | "flight";
    /** Another player's ship: the view from outside only. */
    exteriorOnly?: boolean;
    /** New meshes, before the first frame that draws them. */
    onMeshes?: (meshes: readonly Mesh[]) => void;
    onError?: (error: unknown) => void;
  } = {},
): ShipCovers {
  type Bank = {
    view: "deck" | "flight";
    parent: TransformNode;
    loaded?: Awaited<ReturnType<typeof loadAuthoredStudy>>;
  };
  let view = options.view ?? "flight",
    enabled = true,
    disposed = false,
    changed = false,
    wanted = "",
    generation = 0;
  let banks: Bank[] = [];
  const release = (old: readonly Bank[]) => {
    for (const bank of old) {
      bank.loaded?.dispose();
      bank.parent.dispose();
    }
  };
  const show = () => {
    for (const bank of banks)
      bank.parent.setEnabled(enabled && bank.view === view);
  };
  const theme = SHIP_THEMES[doc.theme];
  const paint = (name: string) => {
    const slot = authoredThemeSlot(name, {});
    return slot ? theme.slots[slot].colour : hullPaint(theme, name);
  };

  async function build(kinds: string, mine: number) {
    const made: Bank[] = [];
    const current = () =>
      !disposed && mine === generation && !root.isDisposed();
    try {
      const plan = await placeShipCovers(doc, catalog, kinds);
      const finish = plan.instances.length
        ? orbitalSurface(
            scene,
            await fleetBytes(fleet.surfaceSha256, 512 * 512 * 12),
          )
        : undefined;
      for (const tag of options.exteriorOnly
        ? (["flight"] as const)
        : (["deck", "flight"] as const)) {
        const rows: TemplatePropulsionInstance[] = plan.instances.filter(
          (row) => row.view === "both" || row.view === tag,
        );
        if (!rows.length || !current()) continue;
        const parent = new TransformNode(`ship-covers:${tag}`, scene);
        parent.parent = root;
        parent.setEnabled(false);
        const bank: Bank = { view: tag, parent };
        made.push(bank);
        const used = new Set(rows.map((row) => row.piece));
        bank.loaded = await loadAuthoredStudy(
          scene,
          plan.pieces.filter(({ id }) => used.has(id)),
          rows,
          {},
          prefabOrigin(doc),
          (piece) => Promise.resolve(plan.kit.get(piece.id)!.bytes),
          {
            parent,
            themed: true,
            reuseSources: true,
            paintKit: shipBatchesEnabled(scene) ? plan.kit : undefined,
            transformGeometry: (row, geometry, transform, material) => ({
              transform,
              geometry: geometry.uvs
                ? {
                    ...geometry,
                    uvs: coatingUV(
                      row.piece,
                      material,
                      geometry.uvs,
                      geometry.positions,
                      row.matrix,
                      geometry.normals,
                    ),
                  }
                : geometry,
            }),
          },
        );
        for (const mesh of bank.loaded.meshes) {
          mesh.parent = parent;
          mesh.isPickable = false;
          mesh.receiveShadows = true;
          setMeshRole(mesh, options.exteriorOnly ? "remote" : "equipment");
          const { material } = mesh;
          if (!(material instanceof PBRMaterial)) continue;
          finish!(mesh, material, tag);
          if (material.metadata?.[MOLDED_FINISH_KEY]?.startsWith("plastic"))
            material.metallicF0Factor = theme.gloss ?? 1;
          if (tintShipPaint(mesh, paint)) continue;
          const colour = paint(material.name);
          if (colour) material.albedoColor = Color3.FromArray(colour);
        }
      }
      if (!current()) return release(made);
      release(banks);
      banks = made;
      options.onMeshes?.(made.flatMap((bank) => bank.loaded?.meshes ?? []));
      show();
      changed = true;
    } catch (error) {
      release(made);
      if (current()) options.onError?.(error);
    }
  }

  return {
    set(kinds) {
      if (kinds !== wanted && !disposed) {
        wanted = kinds;
        generation++;
        if (kinds) void build(kinds, generation);
        else if (banks.length) {
          release(banks);
          banks = [];
          options.onMeshes?.([]);
          changed = true;
        }
      }
      const result = changed;
      changed = false;
      return result;
    },
    setView(next) {
      view = next;
      show();
    },
    setEnabled(next) {
      if (next === enabled) return;
      enabled = next;
      show();
    },
    meshes: () => banks.flatMap((bank) => bank.loaded?.meshes ?? []),
    dispose() {
      disposed = true;
      release(banks);
      banks = [];
    },
  };
}
