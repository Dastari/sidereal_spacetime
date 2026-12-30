import { cabinClothing } from "./crew/crew-colour";
import { copyCabinBounce } from "./prefab-ship/orbital-bounce";
import { cloneShipMaterial } from "./prefab-ship/ship-finishes";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import type { Light } from "@babylonjs/core/Lights/light";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { isCabinVisual } from "./cabin-visibility";
import { protectPbrLight } from "./pbr-light-budget";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { DARK_ROOM, toDark } from "./prefab-ship/running-dark";

// Babylon cameras use the low 28 bits. Do not change camera visibility or
// allocate a second shadow map for a roof only hidden by the cutaway.
const COVERED = 0x10000000;
export function cabinReceiver(m: AbstractMesh) {
  const role = m.metadata?.role;
  return (
    !!m.metadata?.sheltered ||
    isCabinVisual(m) ||
    role === "floor" ||
    role === "wall" ||
    role === "cargo" ||
    m.name.startsWith("prefab-doors:") ||
    m.name.includes(":batch:deck|")
  );
}
/** Outer doors belong to the hull and take the sun. In the dark they would stand bright
 * between blue walls, so there they are lit like the room. */
const outerDoor = (m: AbstractMesh) => !!m.metadata?.authoredAccessDoor;

export interface ParkedCabinLighting {
  dispose(): void;
}

type ParkedCabinState = {
  deck: AbstractMesh[];
  doors: AbstractMesh[];
  copies: Map<PBRMaterial, PBRMaterial>;
  originals: Map<AbstractMesh, PBRMaterial>;
  covered: Set<AbstractMesh>;
  finish: Map<PBRMaterial, { environment: number; coat: boolean }>;
  disposed: boolean;
  dispose(): void;
};

export function cabinLighting(scene: Scene, exterior: readonly Light[]) {
  const clothing = cabinClothing();
  const fill = new HemisphericLight("cabin-ceiling", Vector3.Up(), scene);
  fill.includeOnlyWithLayerMask = COVERED;
  fill.intensity = 1.48;
  fill.diffuse = new Color3(0.86, 0.91, 1);
  fill.specular = Color3.Black();
  fill.groundColor = new Color3(0.23, 0.26, 0.33);
  protectPbrLight(fill, 0);
  const normal = {
      intensity: fill.intensity,
      sky: fill.diffuse.clone(),
      ground: fill.groundColor.clone(),
    },
    night = {
      sky: Color3.FromArray(DARK_ROOM.fill),
      ground: Color3.FromArray(DARK_ROOM.up),
    };
  let darkness = 0,
    gone = 0,
    rim: DirectionalLight | undefined;
  const forward = new Vector3();
  /** Only people and gear on the floor get the rim, and only while the rooms are dark. */
  function rimPeople() {
    if (!rim) return;
    rim.includedOnlyMeshes = [
      ...new Set(
        crew
          .filter((m) => !m.isDisposed())
          .map((m) => (m instanceof InstancedMesh ? m.sourceMesh : m)),
      ),
    ];
  }
  /** `unlit`: how far the ship has lost all power. */
  function dim(amount: number, unlit = 0) {
    if (amount && !rim) {
      const { colour, shine } = DARK_ROOM.rim;
      rim = new DirectionalLight("cabin-rim", Vector3.Down(), scene);
      rim.diffuse = Color3.FromArray(colour);
      rim.specular = rim.diffuse.scale(shine);
      rim.shadowEnabled = false;
      protectPbrLight(rim, 1);
      rimPeople();
    }
    if (rim && amount) {
      // From behind the subject, whichever way the camera looks.
      scene.activeCamera?.getDirectionToRef(
        Vector3.Forward(scene.useRightHandedSystem),
        forward,
      );
      forward.y = 0;
      if (forward.lengthSquared() < 1e-6) forward.set(0, 0, 1);
      forward.normalize();
      rim.direction.set(-forward.x, -DARK_ROOM.rim.lift, -forward.z);
    }
    if (amount === darkness && unlit === gone) return;
    if (!amount !== !darkness) dirty = true;
    clothing.dim(Math.max(amount, unlit));
    darkness = amount;
    gone = unlit;
    fill.intensity =
      toDark(normal.intensity, DARK_ROOM.fillIntensity, amount) *
      toDark(1, DARK_ROOM.unlit, unlit);
    Color3.LerpToRef(normal.sky, night.sky, amount, fill.diffuse);
    Color3.LerpToRef(normal.ground, night.ground, amount, fill.groundColor);
    if (!rim) return;
    rim.intensity = DARK_ROOM.rim.intensity * amount;
    rim.setEnabled(amount > 0);
  }
  for (const light of exterior) light.excludeWithLayerMask |= COVERED;
  let doors: AbstractMesh[] = [];
  let deck: AbstractMesh[] = [],
    deckSet = new Set<AbstractMesh>(),
    crew: AbstractMesh[] = [];
  const covered = new Set<AbstractMesh>();
  // Trim, emissive inserts and door paints can also belong to a different
  // vessel. Split only shared receivers, once per deck load. Equipment still
  // drives the source colours and power, even while its cabin copy is frozen.
  let copies = new Map<PBRMaterial, PBRMaterial>();
  let originals = new Map<AbstractMesh, PBRMaterial>();
  function disposeCopies(
    targetOriginals: Map<AbstractMesh, PBRMaterial>,
    targetCopies: Map<PBRMaterial, PBRMaterial>,
  ) {
    for (const [mesh, source] of targetOriginals)
      if (!mesh.isDisposed() && mesh.material === targetCopies.get(source))
        mesh.material = source;
    targetOriginals.clear();
    for (const [source, copy] of targetCopies) {
      const shared = source.getActiveTextures();
      for (const texture of copy.getActiveTextures())
        if (!shared.includes(texture) && texture !== scene.environmentTexture)
          texture.dispose();
      copy.dispose(false, false);
    }
    targetCopies.clear();
  }
  function separateInto(
    receivers: Set<AbstractMesh>,
    targetOriginals: Map<AbstractMesh, PBRMaterial>,
    targetCopies: Map<PBRMaterial, PBRMaterial>,
  ) {
    const outside = new Set(
      scene.meshes.filter((m) => !receivers.has(m)).map((m) => m.material),
    );
    for (const mesh of receivers) {
      if (mesh instanceof InstancedMesh) continue;
      const source = mesh.material;
      if (
        !(source instanceof PBRMaterial) ||
        targetOriginals.has(mesh) ||
        !outside.has(source)
      )
        continue;
      let copy = targetCopies.get(source);
      if (!copy) {
        copy = cloneShipMaterial(source);
        targetCopies.set(source, copy);
      }
      copyCabinBounce(mesh, source, copy);
      targetOriginals.set(mesh, source);
      mesh.material = copy;
    }
  }
  function separate(receivers: Set<AbstractMesh>) {
    separateInto(receivers, originals, copies);
  }
  function release() {
    disposeCopies(originals, copies);
  }
  const syncObserver = scene.onBeforeRenderObservable.add(() => {
    if (!visible || !copies.size) return;
    for (const [source, copy] of copies) {
      if (
        copy.emissiveIntensity !== source.emissiveIntensity ||
        copy.alpha !== source.alpha ||
        !copy.emissiveColor.equals(source.emissiveColor) ||
        !copy.albedoColor.equals(source.albedoColor)
      ) {
        if (copy.isFrozen) copy.unfreeze();
        copy.emissiveIntensity = source.emissiveIntensity;
        copy.alpha = source.alpha;
        copy.emissiveColor.copyFrom(source.emissiveColor);
        copy.albedoColor.copyFrom(source.albedoColor);
      }
    }
  });
  const finish = new Map<PBRMaterial, { environment: number; coat: boolean }>();
  let visible = false,
    dirty = true;
  function update(next: boolean) {
    if (!dirty && next === visible) return;
    dirty = false;
    visible = next;
    const receivers = new Set(
      next
        ? [...deck, ...crew, ...(darkness ? doors : [])].filter(
            (m) => !m.isDisposed() && m.layerMask !== 0,
          )
        : [],
    );
    // Hardware instances draw with their source material and light list.
    for (const m of receivers)
      if (m instanceof InstancedMesh) receivers.add(m.sourceMesh);
    if (next) separate(receivers);
    const materials = new Set<PBRMaterial>();
    for (const m of receivers) {
      if (!covered.has(m)) {
        m.layerMask |= COVERED;
        m._resyncLightSources();
        covered.add(m);
      }
      if (m.material instanceof PBRMaterial) materials.add(m.material);
    }
    // Hidden deck-only meshes stay disabled in flight/EVA view. Keeping their
    // COVERED mask and non-clearcoat finish avoids unfreezing materials and
    // triggering a full shader/pipeline recompile storm on every view toggle.
    const retainedMaterials = new Set<PBRMaterial>();
    for (const m of covered) {
      if (receivers.has(m)) continue;
      if (!next && !m.isDisposed() && deckSet.has(m) && !m.isEnabled()) {
        if (m.material instanceof PBRMaterial)
          retainedMaterials.add(m.material);
        continue;
      }
      if (!m.isDisposed()) {
        m.layerMask &= ~COVERED;
        m._resyncLightSources();
      }
      covered.delete(m);
    }
    if (retainedMaterials.size) {
      for (let i = 0; i < scene.meshes.length; i++) {
        const m = scene.meshes[i];
        if (
          !covered.has(m) &&
          !m.isDisposed() &&
          m.isEnabled() &&
          m.material instanceof PBRMaterial &&
          retainedMaterials.has(m.material)
        )
          retainedMaterials.delete(m.material);
      }
    }
    for (const [m, base] of finish)
      if (!materials.has(m) && !retainedMaterials.has(m)) {
        if (scene.materials.includes(m)) {
          if (m.isFrozen) m.unfreeze();
          clothing.release(m);
          m.environmentIntensity = base.environment;
          m.clearCoat.isEnabled = base.coat;
        }
        finish.delete(m);
      }
    for (const m of materials) {
      clothing.cover(m);
      if (
        !finish.has(m) ||
        m.environmentIntensity !== 0 ||
        m.clearCoat.isEnabled
      )
        finish.set(m, {
          environment: m.environmentIntensity,
          coat: m.clearCoat.isEnabled,
        });
      if (m.environmentIntensity !== 0 || m.clearCoat.isEnabled) {
        if (m.isFrozen) m.unfreeze();
        m.environmentIntensity = 0;
        // The studio clear-coat pass blacks out covered PBR surfaces on
        // both backends. Keep the underlying polymer and its local highlights.
        m.clearCoat.isEnabled = false;
      }
    }
  }
  return {
    structure(meshes: AbstractMesh[], sameDeck = false) {
      if (sameDeck) {
        // A room changed. Keep copies on the retained receivers and release
        // those whose last receiver belonged to a replaced placeholder.
        for (const mesh of originals.keys())
          if (mesh.isDisposed()) originals.delete(mesh);
        const used = new Set(originals.values());
        const spare = new Map<PBRMaterial, PBRMaterial>();
        for (const [source, copy] of copies)
          if (!used.has(source)) {
            copies.delete(source);
            spare.set(source, copy);
          }
        disposeCopies(new Map(), spare);
      } else release();
      deck = meshes.filter(cabinReceiver);
      doors = meshes.filter((m) => outerDoor(m) && !cabinReceiver(m));
      deckSet = new Set(deck);
      dirty = true;
    },
    /** Prepare cabin materials, light masks and finish on a background-loaded
     * ship without disturbing the live deck, so shaders/pipelines prewarm with
     * the real cabin lighting and boarding needs no full cache wipe. */
    prepareStructure(meshes: AbstractMesh[]): ParkedCabinLighting {
      const parkedDeck = meshes.filter(cabinReceiver);
      const parkedDoors = meshes.filter(
        (m) => outerDoor(m) && !cabinReceiver(m),
      );
      const receivers = new Set(
        parkedDeck.filter((m) => !m.isDisposed() && m.layerMask !== 0),
      );
      for (const m of receivers)
        if (m instanceof InstancedMesh) receivers.add(m.sourceMesh);
      const parkedCopies = new Map<PBRMaterial, PBRMaterial>();
      const parkedOriginals = new Map<AbstractMesh, PBRMaterial>();
      separateInto(receivers, parkedOriginals, parkedCopies);
      const parkedCovered = new Set<AbstractMesh>();
      const parkedMaterials = new Set<PBRMaterial>();
      for (const m of receivers) {
        m.layerMask |= COVERED;
        m._resyncLightSources();
        parkedCovered.add(m);
        if (m.material instanceof PBRMaterial) parkedMaterials.add(m.material);
      }
      const parkedFinish = new Map<
        PBRMaterial,
        { environment: number; coat: boolean }
      >();
      for (const m of parkedMaterials) {
        parkedFinish.set(m, {
          environment: m.environmentIntensity,
          coat: m.clearCoat.isEnabled,
        });
        if (m.environmentIntensity !== 0 || m.clearCoat.isEnabled) {
          if (m.isFrozen) m.unfreeze();
          m.environmentIntensity = 0;
          m.clearCoat.isEnabled = false;
        }
      }
      const state: ParkedCabinState = {
        deck: parkedDeck,
        doors: parkedDoors,
        copies: parkedCopies,
        originals: parkedOriginals,
        covered: parkedCovered,
        finish: parkedFinish,
        disposed: false,
        dispose() {
          if (state.disposed) return;
          state.disposed = true;
          const ownedCopies = new Set(state.copies.values());
          disposeCopies(state.originals, state.copies);
          for (const [m, base] of state.finish) {
            if (!ownedCopies.has(m) && scene.materials.includes(m)) {
              if (m.isFrozen) m.unfreeze();
              m.environmentIntensity = base.environment;
              m.clearCoat.isEnabled = base.coat;
            }
          }
          state.covered.clear();
          state.finish.clear();
          state.deck.length = 0;
          state.doors.length = 0;
        },
      };
      return state;
    },
    /** Preserve cloned cabin materials and compiled shaders across EVA parking. */
    detachStructure(): ParkedCabinLighting {
      const parkedCovered = new Set<AbstractMesh>();
      const parkedMaterials = new Set<PBRMaterial>();
      for (const m of covered) {
        if (deckSet.has(m)) {
          parkedCovered.add(m);
          covered.delete(m);
          if (!m.isDisposed() && m.material instanceof PBRMaterial)
            parkedMaterials.add(m.material);
        }
      }
      const parkedFinish = new Map<
        PBRMaterial,
        { environment: number; coat: boolean }
      >();
      for (const m of parkedMaterials) {
        const base = finish.get(m);
        if (base) {
          parkedFinish.set(m, base);
          finish.delete(m);
        }
      }
      const parkedCopies = copies;
      const parkedOriginals = originals;
      const parkedDeck = deck;
      const parkedDoors = doors;
      copies = new Map();
      originals = new Map();
      deck = [];
      doors = [];
      deckSet = new Set();
      dirty = true;
      const state: ParkedCabinState = {
        deck: parkedDeck,
        doors: parkedDoors,
        copies: parkedCopies,
        originals: parkedOriginals,
        covered: parkedCovered,
        finish: parkedFinish,
        disposed: false,
        dispose() {
          if (state.disposed) return;
          state.disposed = true;
          disposeCopies(state.originals, state.copies);
          state.covered.clear();
          state.finish.clear();
          state.deck.length = 0;
          state.doors.length = 0;
        },
      };
      return state;
    },
    attachStructure(parked: ParkedCabinLighting) {
      const state = parked as ParkedCabinState;
      release();
      deck = state.deck;
      doors = state.doors;
      deckSet = new Set(deck);
      copies = state.copies;
      originals = state.originals;
      for (const m of state.covered) if (!m.isDisposed()) covered.add(m);
      for (const [m, base] of state.finish) finish.set(m, base);
      state.covered.clear();
      state.finish.clear();
      dirty = true;
    },
    /** Rooms that will be shown: the cabin's light instead of the outside lamps, so that
     * their shaders can be built before. */
    cover(meshes: readonly AbstractMesh[]) {
      if (!visible) return;
      for (const m of meshes)
        if (cabinReceiver(m) && !covered.has(m)) {
          m.layerMask |= COVERED;
          m._resyncLightSources();
          covered.add(m);
        }
    },
    actors(meshes: AbstractMesh[]) {
      crew = meshes;
      rimPeople();
      dirty = true;
    },
    /** Start the EVA variant of a dressed crew mesh: under the loading cover, and when other clothes are put
     * on. No draw or await may see the temporary light list. False when it is not in cabin light yet. */
    prepareOutside(mesh: AbstractMesh) {
      if (mesh.isDisposed() || !mesh.getTotalVertices()) return true;
      if (!covered.has(mesh)) return false;
      const mask = mesh.layerMask;
      const material = mesh.material;
      const coat =
        material instanceof PBRMaterial && finish.get(material)?.coat;
      const restore =
        material instanceof PBRMaterial
          ? clothing.outside(material)
          : undefined;
      const everyCall = material?.checkReadyOnEveryCall;
      try {
        mesh.layerMask &= ~COVERED;
        mesh._resyncLightSources();
        if (coat) material.clearCoat.isEnabled = true;
        // PushMaterial otherwise accepts the cabin draw's readiness for
        // this render id, without checking the new light and shadow list.
        if (material) material.checkReadyOnEveryCall = true;
        mesh.isReady(true);
      } finally {
        restore?.();
        if (material) material.checkReadyOnEveryCall = everyCall!;
        if (coat) material.clearCoat.isEnabled = false;
        mesh.layerMask = mask;
        mesh._resyncLightSources();
      }
      return true;
    },
    refresh() {
      // F3 just reapplied the preferred finish, including an explicit OFF.
      for (const m of finish.keys())
        if (m.metadata?.moldedFinish) finish.delete(m);
      dirty = true;
    },
    update,
    /** 0: normal room light, 1: the low blue light of a ship that runs dark. */
    dim,
    dispose() {
      scene.onBeforeRenderObservable.remove(syncObserver);
      release();
      for (const [m, base] of finish) {
        if (scene.materials.includes(m)) {
          if (m.isFrozen) m.unfreeze();
          clothing.release(m);
          m.environmentIntensity = base.environment;
          m.clearCoat.isEnabled = base.coat;
        }
      }
      finish.clear();
      for (const m of covered) {
        if (!m.isDisposed()) {
          m.layerMask &= ~COVERED;
          m._resyncLightSources();
        }
      }
      covered.clear();
      deck = [];
      doors = [];
      crew = [];
      deckSet = new Set();
      visible = false;
      fill.dispose();
      rim?.dispose();
      rim = undefined;
    },
  };
}
