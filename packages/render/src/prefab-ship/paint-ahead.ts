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
import { framePassed } from "../mesh-readiness";
import { moldedLightRig } from "../molded-plastic";
import { shaderBudget } from "../shader-budget";
import {
  backgroundPrepRemainingMs,
  chargeBackgroundPrep,
  isFirstMinute,
  isStationBuilding,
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

export function paintAhead(scene: Scene) {
  const waiting: Wears[] = [],
    budget = shaderBudget(scene);
  interface Stand {
    stand: Mesh;
    from: Mesh;
    copied: boolean;
  }
  let now: Stand | undefined,
    pictures = 0,
    closed = false,
    early: Stand[] = [];
  const end = () => {
    now?.stand.dispose(false, false);
    now = undefined;
  };
  function standIn({ mesh, role, coloured, material: other }: Wears) {
    const from = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh,
      material = other ?? from.material;
    if (!(from instanceof Mesh) || !material || from.isDisposed()) return;
    const copied = mesh !== from,
      sizes = new Map<string, number>();
    for (const kind of from.getVerticesDataKinds()) {
      const buffer = from.getVertexBuffer(kind) as VertexBuffer | null;
      if (buffer && !buffer.getIsInstanced()) sizes.set(kind, buffer.getSize());
    }
    if (coloured && !sizes.has(VertexBuffer.ColorKind))
      sizes.set(VertexBuffer.ColorKind, 4);
    const key = JSON.stringify([
      ...[copied, from.receiveShadows, from.hasVertexAlpha, role],
      [...sizes].sort(),
    ]);
    let known = done.get(material);
    if (!known) done.set(material, (known = new Set()));
    if (known.has(key)) return;
    known.add(key);
    const stand = canAppear(new Mesh("ship-shader", scene));
    for (const [kind, size] of sizes)
      stand.setVerticesData(kind, new Float32Array(3 * size), false, size);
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
      waiting.push(...wears);
    },
    /** For the few shaders of the shared surfaces (#2969): all at once, while the loading screen stands before the
     * ship. It waits for them like for every other mesh of the scene. In play they take their turn like the others. */
    async askEarly(wears: readonly Wears[]) {
      if (budget.covered === false) return void waiting.push(...wears);
      // The lamps of the scene decide which shader it is, and they may come after the ship.
      await framePassed(scene);
      if (closed) return;
      for (const one of wears) {
        const made = standIn(one);
        if (made && !isUp(made, budget.covered)) early.push(made);
      }
      while (early.length) {
        await framePassed(scene);
        // Until the screen opens the lamps can still change.
        early = early.filter((made) => !isUp(made, budget.covered));
      }
    },
    /** Call in each picture. `urgent` bypasses background pauses once a ship is actually damaged. */
    step(urgent = false) {
      if (!now && !waiting.length) return;
      const firstMinute = !urgent && isFirstMinute(scene);
      let remain = Infinity;
      if (!urgent) {
        if (isStationBuilding(scene)) return;
        remain = backgroundPrepRemainingMs(scene);
        if (remain <= 0) return;
      }
      const priority = firstMinute ? "background" : "combat";
      const limit = firstMinute ? 1 : MOST_AT_ONCE;
      const share = Math.min(SHARE_MS, remain);
      const begun = performance.now();
      for (let i = 0; i < limit; i++) {
        // One new shader in a picture for everything that prepares some.
        if ((!now && !waiting.length) || budget.due(priority)) return;
        const started = performance.now();
        look();
        budget.charge(started);
        if (!urgent) chargeBackgroundPrep(scene, started);
        // Still waiting for the graphics card, or it took its time over this one.
        if (now || performance.now() - begun > share) return;
      }
    },
    dispose() {
      closed = true;
      waiting.length = 0;
      for (const { stand } of early) stand.dispose(false, false);
      early = [];
      end();
    },
  };
  function look() {
    while (!now && waiting.length) {
      now = standIn(waiting.shift()!);
      pictures = 0;
    }
    if (!now) return;
    if (isReady(now) || ++pictures > MOST_PICTURES) end();
  }
  /** Then it has done its work. */
  function isUp(made: Stand, keep = false) {
    if (!isReady(made) || keep) return false;
    made.stand.dispose(false, false);
    return true;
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
