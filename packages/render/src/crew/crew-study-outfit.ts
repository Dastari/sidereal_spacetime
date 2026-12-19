import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Scene } from "@babylonjs/core/scene";
import {
  fitStudyGoggles,
  fitStudyHair,
  fitStudyPack,
  type PackFit,
  flightlinePaint,
  loadFlightlinePart,
} from "./crew-flightline";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  CREW_STUDY,
  crewStudyEquipment,
  crewStudyHair,
  crewStudyPartFile,
  crewStudyUrl,
  type StudyPartRequest,
} from "@sidereal/content/crew-study";
import { flowingHair } from "./crew-hair-motion";
import type { CrewAppearance } from "./appearance";
import { resolveCrewAppearance } from "./appearance";
import type { createVoxelCrewVisual } from "./voxel-crew";
import { partitionCrewTriangles } from "./voxel-crew-regions";
import { studyCrewPalette, studyMaterials } from "./crew-study-materials";
import {
  composeCrewFace,
  hexToRgb255,
  loadCrewFaceAtlas,
} from "./crew-study-face";
import { toneCrewEmissive } from "./voxel-crew-outfit";
import { crewWardrobeItem } from "@sidereal/content/crew-wardrobe";

/** The Flightline EVA helmet has separate glass, with small reflection flecks
 * baked into its opaque paint mesh. Retract both without replacing the rig. */
function fitPressureVisor(meshes: AbstractMesh[]) {
  const glass = meshes.filter((m) => m.material?.name === "crew.visor");
  const shell = meshes.find(
    (m): m is Mesh =>
      m instanceof Mesh && m.material?.name === "crew.flightline",
  );
  const sealed = shell?.getIndices();
  const positions = shell?.getVerticesData(VertexBuffer.PositionKind);
  let raised: number[] | undefined;
  let open = false;
  return (next: boolean) => {
    if (next === open) return;
    open = next;
    glass.forEach((m) => m.setEnabled(!open));
    if (!shell || !sealed || !positions) return;
    if (!raised) {
      raised = [];
      // Local rest-space bounds of the glass decals, inside the cheek rails.
      const onLens = (index: number) => {
        const i = 3 * index;
        return (
          Math.abs(positions[i]) < 0.194 &&
          positions[i + 1] > 1.53 &&
          positions[i + 1] < 1.6 &&
          positions[i + 2] < -0.26
        );
      };
      for (let i = 0; i < sealed.length; i += 3) {
        const a = sealed[i],
          b = sealed[i + 1],
          c = sealed[i + 2];
        if (!(onLens(a) && onLens(b) && onLens(c))) raised.push(a, b, c);
      }
      shell.makeGeometryUnique();
    }
    shell.setIndices(open ? raised : sealed);
  };
}

type Crew = Awaited<ReturnType<typeof createVoxelCrewVisual>>;
type Attachment = {
  id: string;
  covers: string[];
  recolor(): void;
  stow(on: boolean): void;
  setVisor?(open: boolean): void;
  pack?: PackFit;
  fitHair?: ReturnType<typeof fitStudyHair>;
  occlude(regions: ReadonlySet<string>): void;
  dispose(): void;
};
type Wanted = StudyPartRequest & { mode?: string; state?: string };

// Dedicated eyewear uses the helmet slot. The recon helmet also has its
// own pair of night-vision lenses in the authored mesh.
function coversVisor(helmet?: string, visor?: string) {
  const shell = helmet && CREW_STUDY.parts[helmet];
  return (
    helmet?.startsWith("visor.") ||
    (shell && shell.hair_mode === "hidden" && !!shell.palette.visor) ||
    (helmet === "headwear.nv_helmet" && visor === "visor.nv_goggles")
  );
}

/** Successful loaded parts own coverage. Requests retain old visibility until they settle. */
export function createStudyCrewOutfit(
  scene: Scene,
  crew: Crew,
  options: {
    onChange?: () => void;
    load?: (url: string) => Promise<AssetContainer>;
    face?: false;
  } = {},
) {
  let disposed = false;
  let pending = 0;
  let appearance: CrewAppearance = {};
  let paletteKey = "";
  let hairState = "stand";
  let seated = false;
  let faceKey = "";
  // Edits to marks, expression and colour share the current face sheets.
  let sheets:
    | { variant: string; pending: ReturnType<typeof loadCrewFaceAtlas> }
    | undefined;
  let faceGeneration = 0;
  const wanted = new Map<string, string>();
  const generations = new Map<string, number>();
  const active = new Map<string, Attachment>();
  const rests = ["hair.1", "hair.2"].map((name) => {
    const joint = crew.joints.get(name);
    return {
      joint,
      q: joint?.rotationQuaternion?.clone(),
      p: joint?.position.clone(),
    };
  });
  const fitHeadwear = () => {
    // Only stow the visor once the outer mesh loads. It remains available
    // immediately when the helmet is removed.
    const visor = active.get("visor");
    const helmet = active.get("helmet")?.id;
    const integrated = coversVisor(helmet, visor?.id);
    visor?.stow(integrated);
    const hair = active.get("hair");
    const packed = active.has("back") && !seated && hairState === "stand";
    hair?.fitHair?.(
      integrated ? helmet : (visor?.id ?? helmet),
      packed ? active.get("back")?.pack : undefined,
    );
    crew.setHairMotion(
      hair?.fitHair && flowingHair(hair.id) && hairState === "stand"
        ? hair.id
        : undefined,
      packed,
    );
  };
  const changed = () => {
    if (disposed) return;
    fitHeadwear();
    // Owned clothing stays intact until covering equipment has actually loaded.
    active
      .get("uniform")
      ?.occlude(
        new Set(
          [...active]
            .filter(
              ([slot]) =>
                slot !== "uniform" && slot !== "hair" && slot !== "facial",
            )
            .flatMap(([, part]) => part.covers),
        ),
      );
    const covers = new Set([...active.values()].flatMap((part) => part.covers));
    const helmet = active.get("helmet");
    if (helmet?.setVisor) {
      const open = !!appearance.visorOpen;
      helmet.setVisor(open);
      if (open) {
        covers.delete("head");
        covers.add("scalp");
      }
    }
    crew.setStudyCoverage(covers);
    crew.setHiddenRegions(
      [...covers].filter(
        (region) =>
          region === "head" || region === "hands" || region === "hair",
      ) as ("head" | "hands" | "hair")[],
    );
    toneCrewEmissive(crew.root.getChildMeshes());
    options.onChange?.();
  };
  const load = (file: string) =>
    options.load
      ? options.load(crewStudyUrl(file))
      : loadFlightlinePart(scene, file);
  function garmentPalette(id: string) {
    const palette = studyCrewPalette(appearance, CREW_STUDY.parts[id].palette);
    // Vacuum gear reuses the pilot cut, heavy boots and marine pack. Match
    // by the actual item, so mixed loadouts retain the other role's paint.
    const gear = appearance.equippedComponents;
    const helmet =
      id === "headwear.eva_helmet" && gear?.helmet === "wardrobe-suit-helmet";
    const pack = id === "armor.back.t3" && gear?.back === "wardrobe-suit-pack";
    const suit =
      id === "uniform.pilot" && gear?.uniform === "wardrobe-suit-body";
    const boots = id === "boots.heavy" && gear?.boots === "wardrobe-suit-boots";
    if (helmet || pack || suit || boots) {
      palette.suit_primary = appearance.suit ?? "#edf4ff";
      palette.suit_secondary = appearance.trim ?? "#304577";
      palette.accent = appearance.insignia ?? "#ff9425";
      palette.dark = appearance.accent ?? "#171c36";
      palette.signal = appearance.light ?? "#43deff";
    }
    if (helmet) {
      palette.visor = appearance.visor ?? "#0c3067";
      palette.emit = appearance.light ?? "#ff9425";
    }
    if (pack) {
      palette.metal = appearance.suit ?? "#cfddf8";
      palette.emit = appearance.light ?? "#12bfff";
      palette.emit_b = appearance.light ?? "#ff9425";
    }
    if (id === "headwear.medic_helmet") {
      palette.emit = appearance.light ?? "#3376ad";
    }
    // T1 is a shared asymmetric pair. Pick up the matching sleeve/trim swatches
    // from the actual department garment when available.
    if (id === "armor.shoulders.t1") {
      const owned = appearance.equippedComponents;
      const role = owned?.chest && crewStudyEquipment("chest", owned.chest)?.id;
      const uniform =
        owned?.uniform && crewStudyEquipment("uniform", owned.uniform)?.id;
      const layer = role?.startsWith("uniform.") ? role : uniform;
      if (layer && layer.startsWith("uniform.")) {
        const fabric = studyCrewPalette(
          appearance,
          CREW_STUDY.parts[layer].palette,
        );
        palette.suit_primary = fabric.suit_primary;
        palette.suit_secondary = fabric.suit_secondary;
      }
    }
    return palette;
  }
  function sync(
    slot: string,
    request: Wanted | undefined,
    female: boolean,
    recolor: boolean,
  ) {
    const file =
      request &&
      crewStudyPartFile(request.id, female, request.mode, request.state);
    const key =
      request && file
        ? JSON.stringify([
            file.file,
            request.id,
            request.regions,
            request.mode,
            female,
          ])
        : "";
    if ((wanted.get(slot) ?? "") === key) {
      if (recolor) active.get(slot)?.recolor();
      return;
    }
    wanted.set(slot, key);
    const generation = (generations.get(slot) ?? 0) + 1;
    generations.set(slot, generation);
    if (!file || !request) {
      active.get(slot)?.dispose();
      active.delete(slot);
      changed();
      return;
    }
    pending++;
    void load(file.file)
      .then((container) => {
        if (disposed || generations.get(slot) !== generation) {
          container.dispose();
          return;
        }
        const meshes = container.meshes.filter(
          (mesh) => mesh.getTotalVertices() > 0,
        );
        if (
          !meshes.length ||
          container.skeletons.length !== 1 ||
          container.skeletons.some(
            (skin) =>
              skin.bones.length !== crew.joints.size ||
              skin.bones.some((bone) => !crew.joints.has(bone.name)),
          )
        ) {
          container.dispose();
          throw new Error(`Incompatible study part ${request.id}`);
        }
        if (request.regions) {
          for (const mesh of meshes)
            if (mesh instanceof Mesh) {
              const selected = [...partitionCrewTriangles(mesh, true)].filter(
                ([region]) => request.regions!.includes(region),
              );
              mesh.makeGeometryUnique();
              const indices = selected.flatMap(([, bucket]) => bucket);
              if (!indices.length) mesh.setEnabled(false);
              else mesh.setIndices(indices);
            }
          if (
            !meshes.some(
              (mesh) => mesh.isEnabled(false) && mesh.getTotalIndices(),
            )
          ) {
            container.dispose();
            throw new Error(`Empty study regions for ${request.id}`);
          }
        }
        const part = CREW_STUDY.parts[request.id];
        fitStudyGoggles(request.id, meshes);
        const swatches = meshes.flatMap((mesh) => {
          const apply = mesh instanceof Mesh && flightlinePaint(mesh);
          return apply ? [apply] : [];
        });
        const repaint = (palette: Record<string, string>) =>
          swatches.forEach((paint) => paint(palette));
        const initial = garmentPalette(request.id);
        repaint(initial);
        const unattach = crew.attachPart(container);
        const registry = studyMaterials(
          container.materials,
          initial,
          part.families,
        );
        const covers = request.regions
          ? part.covers.filter((region) => request.regions!.includes(region))
          : [...part.covers];
        covers.push(...(part.covers_by_mode?.[request.mode ?? "full"] ?? []));
        active.get(slot)?.dispose();
        // Staged crew can be hidden until entry completes. Preserve only each part’s own flag.
        const enabled = meshes.map((mesh) => mesh.isEnabled(false));
        const garmentRegions =
          slot === "uniform"
            ? meshes.map((mesh) =>
                mesh instanceof Mesh
                  ? partitionCrewTriangles(mesh, true)
                  : undefined,
              )
            : [];
        let occlusionKey = "";
        const setVisor =
          request.id === "headwear.eva_helmet"
            ? fitPressureVisor(meshes)
            : undefined;
        const attachment = {
          setVisor,
          id: request.id,
          covers,
          pack: slot === "back" ? fitStudyPack(meshes) : undefined,
          fitHair:
            slot === "hair" &&
            (request.mode === "full" || request.mode === "cap")
              ? fitStudyHair(meshes, request.id, request.mode)
              : undefined,
          recolor() {
            const palette = garmentPalette(request.id);
            registry.setPalette(palette);
            repaint(palette);
          },
          stow(on: boolean) {
            meshes.forEach((mesh, i) => mesh.setEnabled(!on && enabled[i]));
          },
          occlude(regions: ReadonlySet<string>) {
            const key = [...regions].sort().join(",");
            if (key === occlusionKey) return;
            occlusionKey = key;
            meshes.forEach((mesh, i) => {
              const buckets = garmentRegions[i];
              if (!(mesh instanceof Mesh) || !buckets) return;
              mesh.makeGeometryUnique();
              const indices = [...buckets]
                .filter(([region]) => !regions.has(region))
                .flatMap(([, bucket]) => bucket);
              mesh.setIndices(indices);
              mesh.setEnabled(enabled[i] && indices.length > 0);
            });
          },
          dispose: unattach,
        };
        // Equipped back gear stays loaded and authoritative while its visual is
        // stowed against a chair. A late load must honor the current seat state.
        if (slot === "back") attachment.stow(seated);
        active.set(slot, attachment);
        changed();
      })
      .catch((error) => {
        if (disposed || generations.get(slot) !== generation) return;
        // An obsolete old outfit must not survive a rejected new request or hide base fallback.
        active.get(slot)?.dispose();
        active.delete(slot);
        changed();
        console.warn(`Crew study part ${request.id} unavailable`, error);
      })
      .finally(() => {
        pending--;
      });
  }
  function apply(next: CrewAppearance) {
    if (disposed) return;
    const visorChanged = !!appearance.visorOpen !== !!next.visorOpen;
    appearance = next;
    const look = resolveCrewAppearance(next);
    const female = look.bodyType === "female";
    const requests = new Map<string, Wanted>();
    const chestId = next.equippedComponents?.chest;
    const wearerRole =
      chestId &&
      crewStudyEquipment("chest", chestId)?.id === "uniform.scientist"
        ? "scientist"
        : undefined;
    for (const [slot, id] of Object.entries(next.equippedComponents ?? {})) {
      if (!id) continue;
      const part = crewStudyEquipment(slot, id, female, wearerRole);
      if (part) requests.set(slot, part);
    }
    // The sealed body item includes its pressure gloves. A separately equipped
    // glove item may replace that presentation; no inventory slot or grant is added.
    if (
      next.equippedComponents?.uniform === "wardrobe-suit-body" &&
      !requests.has("gloves")
    )
      requests.set("gloves", { id: "gloves.flight" });
    // A full uniform owns garment regions already represented by a role chest or legs.
    if (requests.has("uniform"))
      for (const slot of ["chest", "legs"]) {
        if (
          requests.get(slot)?.id.startsWith("uniform.") &&
          !crewWardrobeItem(
            next.equippedComponents?.[slot as "chest" | "legs"] ?? "",
          )?.pressureCoverage
        )
          requests.delete(slot);
      }
    // Existing armor items own their authored underlayers without granting a uniform item.
    const chest = requests.get("chest");
    if (!requests.has("uniform") && chest?.id.startsWith("armor.chest."))
      requests.set("chest-cloth", {
        id:
          chest.id === "armor.chest.t3" ? "uniform.marine" : "uniform.civilian",
        regions: ["torso", "upperArms", "forearms"],
      });
    if (
      !requests.has("uniform") &&
      requests.get("legs")?.id === "armor.legs.t3"
    )
      requests.set("legs-cloth", {
        id: "uniform.marine",
        regions: ["hips", "legs"],
      });
    // The body study includes an anatomy layer for rig review. The game uses
    // civilian clothing where no equipped garment owns the region. Both
    // pieces are presentation only, with no armour or pressure coverage.
    if (next.civilianBase) {
      if (!requests.has("uniform")) {
        const regions = [];
        if (!requests.has("chest"))
          regions.push("torso", "upperArms", "forearms");
        if (!requests.has("legs")) regions.push("hips", "legs");
        if (regions.length)
          requests.set("base-cloth", {
            id: "uniform.civilian",
            regions: regions.length === 5 ? undefined : regions,
          });
      }
      if (!requests.has("boots"))
        requests.set("base-shoes", { id: "boots.dress" });
    }
    const ranking = ["full", "cap", "fringe", "hidden"];
    let mode = "full";
    for (const [slot, request] of requests) {
      if (
        slot === "visor" &&
        coversVisor(requests.get("helmet")?.id, request.id)
      )
        continue;
      const part = CREW_STUDY.parts[request.id];
      const candidate = part.hair_mode ?? "full";
      if (ranking.indexOf(candidate) > ranking.indexOf(mode)) mode = candidate;
    }
    const rolePart = requests.get("uniform")?.id ?? requests.get("chest")?.id;
    const defaultRole =
      appearance.hairStyle === undefined
        ? rolePart === "uniform.scientist"
          ? "scientist"
          : rolePart === "armor.chest.t3"
            ? "marine"
            : undefined
        : undefined;
    const hair = crewStudyHair(look.hairStyle, female, defaultRole);
    // The catalogue's cap and fringe cuts describe available meshes. Both
    // hardhats cover the back of the head, but still allow separate eyewear
    // and facial hair. Only open hats expose a fitted scalp mesh.
    const headwear = requests.get("helmet")?.id;
    const hardhat =
      headwear === "headwear.hardhat_lamp" ||
      headwear === "headwear.salvage_hardhat";
    if (hair && mode !== "hidden" && !hardhat)
      requests.set("hair", { id: hair, mode, state: hairState });
    const facial = look.facialHair;
    if (mode !== "hidden" && facial && facial !== "none") {
      const id = `facial.${facial === "moustache" ? "moustache" : facial}`;
      if (CREW_STUDY.parts[id]) requests.set("facial", { id, mode: "full" });
    }
    // Omitted and explicit role-default values differ: clearing a custom
    // swatch restores each part's palette, even when the swatch matched the role.
    const nextPaletteKey = JSON.stringify([
      next.outfit,
      next.equippedComponents?.chest,
      next.equippedComponents?.uniform,
      next.equippedComponents?.helmet,
      next.equippedComponents?.boots,
      next.equippedComponents?.back,
      next.suit,
      next.trim,
      next.insignia,
      next.accent,
      next.light,
      next.visor,
      next.skin,
      next.hair,
      next.eyes,
    ]);
    const recolor = paletteKey !== nextPaletteKey;
    paletteKey = nextPaletteKey;
    for (const slot of new Set([...wanted.keys(), ...requests.keys()]))
      sync(slot, requests.get(slot), female, recolor);
    if (visorChanged && active.get("helmet")?.setVisor) changed();
    else if (recolor) options.onChange?.();
    if (options.face !== false) {
      const variant = look.faceVariant;
      const key = JSON.stringify([
        look.bodyType,
        variant,
        look.skin,
        look.hair,
        look.eyes,
        look.faceAge,
        look.faceDetail,
        look.expression,
      ]);
      if (key !== faceKey) {
        faceKey = key;
        const generation = ++faceGeneration;
        const face = CREW_STUDY.face[variant];
        pending++;
        if (sheets?.variant !== variant) {
          sheets = {
            variant,
            pending: loadCrewFaceAtlas(
              crewStudyUrl(face.json),
              crewStudyUrl(face.png),
            ),
          };
        }
        void sheets.pending
          .then(({ atlas, image }) => {
            if (disposed || generation !== faceGeneration) return;
            // Full and low scalp meshes share a face material per body.
            // A saved face shape is independent of the head it sits on.
            const material = crew.root
              .getChildMeshes()
              .filter((mesh) =>
                mesh.name.startsWith("GEO-crew-head-" + look.bodyType),
              )
              .map((mesh) => mesh.material)
              .find(
                (m): m is PBRMaterial =>
                  m instanceof PBRMaterial && /^crew\.face/.test(m.name),
              );
            if (!material) return;
            crew.face.setComposer(material, (state) =>
              composeCrewFace(
                atlas,
                image,
                {
                  ...state,
                  // Authored reactions still take precedence over the resting look.
                  expression:
                    !state.expression || state.expression === "neutral"
                      ? look.expression
                      : state.expression,
                  detail: look.faceDetail,
                  age:
                    look.faceAge === "mature"
                      ? "lines"
                      : look.faceAge === "elder"
                        ? "older"
                        : "none",
                },
                {
                  skin: hexToRgb255(look.skin),
                  hair: hexToRgb255(look.hair),
                  eye: hexToRgb255(look.eyes),
                },
              ),
            );
            // A reduced-motion portrait may already be asleep by this point.
            options.onChange?.();
          })
          .catch((error) => {
            if (disposed || generation !== faceGeneration) return;
            faceKey = "";
            sheets = undefined;
            console.warn("Crew study face unavailable", error);
          })
          .finally(() => {
            pending--;
          });
      }
    }
  }
  // The live mapper supplies seated/dead/downed states. Clip bone attitude also covers lying poses.
  let candidateState = "stand";
  let heldFor = 0;
  const observer = scene.onBeforeRenderObservable.add(() => {
    const clips = crew.activeClips;
    const nextSeated = clips.some((clip) => /sit|pilot_/.test(clip));
    if (nextSeated !== seated) {
      seated = nextSeated;
      active.get("back")?.stow(seated);
      fitHeadwear();
    }
    let nextState = nextSeated ? "seated" : "stand";
    const chest = crew.joints.get("chest");
    if (
      nextState === "stand" &&
      chest &&
      clips.some((clip) => /death|knocked_out|sleep|lying/.test(clip))
    ) {
      const world = chest.computeWorldMatrix(true);
      const up = Vector3.TransformNormal(Vector3.Up(), world).normalize();
      const forward = Vector3.TransformNormal(
        new Vector3(0, 0, -1),
        world,
      ).normalize();
      if (Math.abs(up.y) < 0.35)
        nextState =
          Math.abs(forward.y) > 0.6
            ? "lying"
            : forward.x > 0
              ? "lying_r"
              : "lying_l";
    }
    if (nextState !== candidateState) {
      candidateState = nextState;
      heldFor = 0;
    } else heldFor += Math.min(0.1, scene.getEngine().getDeltaTime() / 1000);
    if (nextState !== hairState && heldFor >= 0.1) {
      hairState = nextState;
      apply(appearance);
    }
  });
  const hairObserver = scene.onAfterAnimationsObservable.add(() => {
    if (hairState === "stand") return;
    for (const { joint, q, p } of rests)
      if (joint) {
        joint.rotationQuaternion = q?.clone() ?? Quaternion.Identity();
        if (p) joint.position.copyFrom(p);
      }
  });
  return {
    apply,
    get pending() {
      return pending;
    },
    get armour() {
      return Object.fromEntries(
        [...active]
          .filter(
            ([slot]) =>
              !["hair", "facial", "base-cloth", "base-shoes"].includes(slot),
          )
          .map(([slot, part]) => [slot, part.id]),
      );
    },
    get headArtStatus() {
      return { revision: CREW_STUDY.revision, error: undefined };
    },
    get hairState() {
      return hairState;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      faceGeneration++;
      scene.onBeforeRenderObservable.remove(observer);
      scene.onAfterAnimationsObservable.remove(hairObserver);
      for (const part of active.values()) part.dispose();
      active.clear();
      crew.setHairMotion(undefined, false);
      crew.setStudyCoverage([]);
      crew.setHiddenRegions([]);
    },
  };
}
