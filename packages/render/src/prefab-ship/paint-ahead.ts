/**
 * Shaders that a ship needs when it breaks. The torn hull has colours in its corners, and a piece that flies
 * off is a mesh of its own: both need another shader than the whole ship. Here a triangle with the same paint
 * stands in for each of them while the ship is still whole, one new shader in a picture.
 */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { canAppear } from "../appear-fade";
import { moldedLightRig } from "../molded-plastic";
import { shaderBudget } from "../shader-budget";
import {
  backgroundPrepRemainingMs,
  chargeBackgroundPrep,
  isFirstMinute,
  isStationWorkActive,
} from "../station/build-budget";

/** What decides which shader a mesh gets, besides its paint and its corners. */
export interface Wears {
  mesh: AbstractMesh;
  role?: string;
  /** It has colours in its corners, whether the whole one has them or not. */
  coloured: boolean;
  /** Another paint than the one that it wears now. */
  material?: Material;
}
/** So many pictures at most for one of them. */
const MOST_PICTURES = 300;
/** Milliseconds in one picture. Most paints share a shader that is there already, and take next to nothing. */
const SHARE_MS = 0.5,
  MOST_AT_ONCE = 6;
const done = new WeakMap<Material, Set<string>>();
type CheckedWear = {
  material: Material;
  role: string | undefined;
  coloured: boolean;
  copied: boolean;
  receiveShadows: boolean;
  hasVertexAlpha: boolean;
  kinds: readonly string[];
  sizes: readonly number[];
};
const checkedMeshes = new WeakMap<AbstractMesh, CheckedWear[]>();

function buffersMatch(
  from: Mesh,
  kinds: readonly string[],
  sizes: readonly number[],
): boolean {
  const buffers = from.geometry?.getVertexBuffers();
  if (!buffers) return kinds.length === 0;
  let count = 0;
  for (const kind in buffers) {
    const vb = from.getVertexBuffer(kind) as VertexBuffer | null;
    if (vb && !vb.getIsInstanced()) count++;
  }
  if (count !== kinds.length) return false;
  for (let i = 0; i < kinds.length; i++) {
    const vb = from.getVertexBuffer(kinds[i]) as VertexBuffer | null;
    if (!vb || vb.getIsInstanced() || vb.getSize() !== sizes[i]) return false;
  }
  return true;
}

function alreadyChecked(
  mesh: AbstractMesh,
  from: Mesh,
  material: Material,
  role: string | undefined,
  coloured: boolean,
  copied: boolean,
): boolean {
  const list = checkedMeshes.get(mesh);
  if (!list) return false;
  const receiveShadows = from.receiveShadows;
  const hasVertexAlpha = from.hasVertexAlpha;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (
      e.material === material &&
      e.role === role &&
      e.coloured === coloured &&
      e.copied === copied &&
      e.receiveShadows === receiveShadows &&
      e.hasVertexAlpha === hasVertexAlpha &&
      buffersMatch(from, e.kinds, e.sizes)
    )
      return true;
  }
  return false;
}

function markChecked(
  mesh: AbstractMesh,
  from: Mesh,
  material: Material,
  role: string | undefined,
  coloured: boolean,
  copied: boolean,
  kinds: readonly string[],
  sizes: readonly number[],
) {
  let list = checkedMeshes.get(mesh);
  if (!list) {
    list = [];
    checkedMeshes.set(mesh, list);
  }
  list.push({
    material,
    role,
    coloured,
    copied,
    receiveShadows: from.receiveShadows,
    hasVertexAlpha: from.hasVertexAlpha,
    kinds,
    sizes,
  });
}

export function paintAhead(scene: Scene) {
  const waiting: Wears[] = [],
    budget = shaderBudget(scene);
  interface Stand {
    stand: Mesh;
    from: Mesh;
    copied: boolean;
  }
  let head = 0,
    now: Stand | undefined,
    pictures = 0;
  const end = () => {
    now?.stand.dispose(false, false);
    now = undefined;
  };
  function standIn({ mesh, role, coloured, material: other }: Wears) {
    const from = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh,
      material = other ?? from.material;
    if (!(from instanceof Mesh) || !material || from.isDisposed()) return;
    const copied = mesh !== from;
    if (alreadyChecked(mesh, from, material, role, coloured, copied)) return;
    const kinds = from.getVerticesDataKinds();
    kinds.sort();
    let hasColor = false;
    let key = `${copied ? 1 : 0}|${from.receiveShadows ? 1 : 0}|${from.hasVertexAlpha ? 1 : 0}|${role ?? ""}`;
    const rawKinds: string[] = [];
    const rawSizes: number[] = [];
    const sizeKinds: string[] = [];
    const sizeValues: number[] = [];
    for (let i = 0; i < kinds.length; i++) {
      const kind = kinds[i];
      const buffer = from.getVertexBuffer(kind) as VertexBuffer | null;
      if (buffer && !buffer.getIsInstanced()) {
        const size = buffer.getSize();
        rawKinds.push(kind);
        rawSizes.push(size);
        sizeKinds.push(kind);
        sizeValues.push(size);
        if (kind === VertexBuffer.ColorKind) hasColor = true;
      }
    }
    if (coloured && !hasColor) {
      // Maintain sorted key order when injecting synthetic color channel.
      let insertAt = sizeKinds.length;
      for (let i = 0; i < sizeKinds.length; i++) {
        if (VertexBuffer.ColorKind < sizeKinds[i]) {
          insertAt = i;
          break;
        }
      }
      sizeKinds.splice(insertAt, 0, VertexBuffer.ColorKind);
      sizeValues.splice(insertAt, 0, 4);
    }
    for (let i = 0; i < sizeKinds.length; i++)
      key += `|${sizeKinds[i]}:${sizeValues[i]}`;
    markChecked(
      mesh,
      from,
      material,
      role,
      coloured,
      copied,
      rawKinds,
      rawSizes,
    );
    let known = done.get(material);
    if (!known) done.set(material, (known = new Set()));
    if (known.has(key)) return;
    known.add(key);
    const stand = canAppear(new Mesh("ship-shader", scene));
    for (let i = 0; i < sizeKinds.length; i++)
      stand.setVerticesData(
        sizeKinds[i],
        new Float32Array(3 * sizeValues[i]),
        false,
        sizeValues[i],
      );
    stand.setIndices([0, 1, 2]);
    stand.metadata = { ...stand.metadata, role };
    stand.material = material;
    stand.sideOrientation = from.sideOrientation;
    stand.hasVertexAlpha = from.hasVertexAlpha;
    stand.useVertexColors = coloured || from.useVertexColors;
    stand.receiveShadows = from.receiveShadows;
    stand.isVisible = stand.isPickable = false;
    return { stand, from, copied };
  }
  return {
    ask(wears: readonly Wears[]) {
      for (let i = 0; i < wears.length; i++) {
        const w = wears[i];
        const from =
          w.mesh instanceof InstancedMesh ? w.mesh.sourceMesh : w.mesh;
        if (!(from instanceof Mesh) || from.isDisposed()) continue;
        const material = w.material ?? from.material;
        if (
          material &&
          alreadyChecked(
            w.mesh,
            from,
            material,
            w.role,
            w.coloured,
            w.mesh !== from,
          )
        )
          continue;
        waiting.push(w);
      }
    },
    /** Call in each picture. `urgent` bypasses background pauses once a ship is actually damaged. */
    step(urgent = false) {
      if (!now && head >= waiting.length) return;
      const firstMinute = !urgent && isFirstMinute(scene);
      let remain = Infinity;
      if (!urgent) {
        if (isStationWorkActive(scene)) return;
        remain = backgroundPrepRemainingMs(scene);
        if (remain <= 0) return;
      }
      const priority = firstMinute ? "background" : "combat";
      const limit = firstMinute ? 1 : MOST_AT_ONCE;
      const share = Math.min(SHARE_MS, remain);
      const begun = performance.now();
      for (let i = 0; i < limit; i++) {
        // One new shader in a picture for everything that prepares some.
        if ((!now && head >= waiting.length) || budget.due(priority)) return;
        const started = performance.now();
        look();
        budget.charge(started);
        if (!urgent) chargeBackgroundPrep(scene, started);
        // Still waiting for the graphics card, or it took its time over this one.
        if (now || performance.now() - begun > share) return;
      }
    },
    dispose() {
      waiting.length = 0;
      head = 0;
      end();
    },
  };
  function look() {
    while (!now && head < waiting.length) {
      now = standIn(waiting[head++]!);
      pictures = 0;
    }
    if (head >= waiting.length) {
      waiting.length = 0;
      head = 0;
    }
    if (!now) return;
    if (isReady(now) || ++pictures > MOST_PICTURES) end();
  }
  function isReady({ stand, from, copied }: Stand) {
    if (from.isDisposed()) return true;
    // What is torn and what flies off stands in the light of the rig. The rig counts each mesh that it
    // lights, and this one only has to look like one of them.
    for (const light of moldedLightRig(scene).globalLights)
      if (light.isEnabled() && !stand.lightSources.includes(light))
        stand.lightSources.push(light);
    return stand.isReady(true, copied);
  }
}
